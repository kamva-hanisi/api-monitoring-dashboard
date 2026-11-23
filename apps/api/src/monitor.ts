import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { prisma } from './db.js';
import { deliverPendingNotifications, webhookEnabled } from './notifications.js';
export function isPublicIPv4(address: string) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}
export async function probe(endpoint: string): Promise<{ statusCode: number; durationMs: number }> {
  const started = performance.now();
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !['', '80', '443'].includes(url.port)) throw new Error('Only public HTTP(S) endpoints on ports 80/443 can be monitored');
  // IPv4 only: reject all private/reserved answers and pin the checked address.
  const records = await Promise.race([
    lookup(url.hostname, { all: true, family: 4 }),
    new Promise<never>((_, reject) => { const timer = setTimeout(() => reject(new Error('DNS timeout')), 5000); timer.unref(); })
  ]);
  if (!records.length || records.some(record => !isPublicIPv4(record.address))) throw new Error('Endpoint must resolve only to public IPv4 addresses');
  const address = records[0].address;
  const statusCode = await new Promise<number>((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(url, {
      method: 'GET', agent: false, family: 4, signal: AbortSignal.timeout(5000),
      lookup: (_host, _options, callback) => callback(null, address, 4),
      headers: { 'User-Agent': 'Pulseboard-Monitor/1.0', Connection: 'close' }
    }, response => {
      resolve(response.statusCode ?? 0);
      response.destroy(); // Don't download arbitrary bodies or follow redirects.
    });
    req.on('error', reject); req.end();
  });
  return { statusCode, durationMs: Math.round(performance.now() - started) };
}
export async function checkService(id: string, checker = probe) {
  const service = await prisma.service.findUnique({ where: { id } });
  if (!service || !service.monitoringEnabled) return false;
  const now = new Date();
  const claimed = await prisma.service.updateMany({ where: { id, monitoringEnabled: true, nextCheckAt: { lte: now } },
    data: { nextCheckAt: new Date(now.getTime() + service.intervalSeconds * 1000) } });
  if (!claimed.count) return false;
  let result = { statusCode: 0, durationMs: 0 };
  const started = performance.now();
  try { result = await checker(service.endpoint); }
  catch { result.durationMs = Math.round(performance.now() - started); }
  const down = result.statusCode === 0 || result.statusCode >= 400;
  const slow = !down && result.durationMs > service.latencyThresholdMs;
  const status = down ? 'down' : slow ? 'degraded' : 'healthy';
  // Recheck the endpoint/configuration in the transaction so an edit cannot store stale results.
  await prisma.$transaction(async tx => {
    const current = await tx.service.findUnique({ where: { id } });
    if (!current || !current.monitoringEnabled || current.endpoint !== service.endpoint || current.latencyThresholdMs !== service.latencyThresholdMs) return;
    await tx.requestLog.create({ data: { serviceId: id, method: 'CHECK', path: new URL(service.endpoint).pathname, ...result } });
    await tx.service.update({ where: { id }, data: { status, lastCheckedAt: new Date() } });
    const kind = down ? 'downtime' : slow ? 'latency' : null;
    const open = await tx.incident.findMany({ where: { serviceId: id, resolvedAt: null } });
    for (const incident of open) {
      if (incident.kind !== kind) {
        await tx.incident.update({ where: { id: incident.id }, data: { resolvedAt: new Date() } });
        if (webhookEnabled()) await tx.notificationDelivery.create({ data: { incidentId: incident.id, event: 'resolved' } });
      }
    }
    if (kind && !open.some(incident => incident.kind === kind)) {
      const incident = await tx.incident.create({ data: { serviceId: id, kind, message: down ? `Endpoint check failed (HTTP ${result.statusCode || 'unavailable'})` : `Latency exceeded ${service.latencyThresholdMs} ms` } });
      if (webhookEnabled()) await tx.notificationDelivery.create({ data: { incidentId: incident.id, event: 'opened' } });
    }
  });
  return true;
}
export function startWorker() {
  let busy = false;
  let stopped = false;
  let lastCleanup = 0;
  let active: Promise<void> = Promise.resolve();
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const due = await prisma.service.findMany({ where: { monitoringEnabled: true, ownerId: { not: null }, nextCheckAt: { lte: new Date() } }, take: 20, orderBy: { nextCheckAt: 'asc' }, select: { id: true } });
      for (let i = 0; i < due.length; i += 4) await Promise.all(due.slice(i, i + 4).map(service => checkService(service.id).catch(() => console.error(JSON.stringify({ event: 'monitor_check_failed', serviceId: service.id })))));
      await deliverPendingNotifications().catch(() => console.error(JSON.stringify({ event: 'notification_worker_failed' })));
      if (Date.now() - lastCleanup > 3600000) {
        const days = Math.min(365, Math.max(1, Number(process.env.RETENTION_DAYS) || 30));
        const cutoff = new Date(Date.now() - days * 86400000);
        // Bound deletes to avoid an unbounded transaction after extended downtime.
        const old = await prisma.requestLog.findMany({ where: { createdAt: { lt: cutoff } }, take: 5000, select: { id: true } });
        await prisma.requestLog.deleteMany({ where: { id: { in: old.map(row => row.id) } } });
        await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
        await prisma.incident.deleteMany({ where: { resolvedAt: { lt: cutoff } } });
        if (old.length < 5000) lastCleanup = Date.now();
      }
    } catch { console.error(JSON.stringify({ event: 'worker_failed' })); }
    finally { busy = false; }
  };
  const timer = setInterval(() => { if (!busy) active = tick(); }, 5000);
  timer.unref(); active = tick();
  return async () => { stopped = true; clearInterval(timer); await active; };
}
