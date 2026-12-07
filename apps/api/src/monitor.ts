import http from 'node:http';
import https from 'node:https';
import { prisma } from './db.js';
import { publicIPv4 } from './network.js';
import { deliverPendingNotifications, queueIncident, resolveIncident } from './notifications.js';
import { enqueueDueReports } from './operations.js';
export { isPublicIPv4 } from './network.js';

export async function probe(endpoint: string): Promise<{ statusCode: number; durationMs: number }> {
  const started = performance.now();
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !['', '80', '443'].includes(url.port)) throw new Error('Only public HTTP(S) endpoints on ports 80/443 can be monitored');
  const address = await publicIPv4(url.hostname);
  const statusCode = await new Promise<number>((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(url, {
      method: 'GET', agent: false, family: 4, signal: AbortSignal.timeout(5000),
      lookup: (_host, _options, callback) => callback(null, address, 4),
      headers: { 'User-Agent': 'Pulseboard-Monitor/1.0', Connection: 'close' },
    }, response => {
      resolve(response.statusCode ?? 0);
      response.destroy();
    });
    req.on('error', reject);
    req.end();
  });
  return { statusCode, durationMs: Math.round(performance.now() - started) };
}

const activeMaintenance = (at: Date) => ({ startsAt: { lte: at }, endsAt: { gt: at } });

export async function checkService(id: string, checker = probe) {
  const service = await prisma.service.findUnique({ where: { id } });
  if (!service?.monitoringEnabled) return false;
  const now = new Date();
  const nextCheckAt = new Date(now.getTime() + service.intervalSeconds * 1000);
  const claimed = await prisma.service.updateMany({
    where: { id, monitoringEnabled: true, endpoint: service.endpoint, intervalSeconds: service.intervalSeconds, expectedStatusCode: service.expectedStatusCode, failureThreshold: service.failureThreshold, latencyThresholdMs: service.latencyThresholdMs, nextCheckAt: { lte: now }, maintenance: { none: activeMaintenance(now) } },
    data: { nextCheckAt },
  });
  if (!claimed.count) return false;
  let result = { statusCode: 0, durationMs: 0 };
  const started = performance.now();
  try { result = await checker(service.endpoint); }
  catch { result.durationMs = Math.round(performance.now() - started); }
  const succeeded = service.expectedStatusCode == null ? result.statusCode >= 200 && result.statusCode < 400 : result.statusCode === service.expectedStatusCode;
  const failures = succeeded ? 0 : service.consecutiveFailures + 1;
  const confirmed = succeeded || failures >= service.failureThreshold;
  const slow = succeeded && result.durationMs > service.latencyThresholdMs;
  const status = !confirmed ? service.status : !succeeded ? 'down' : slow ? 'degraded' : 'healthy';
  const checkedAt = new Date();

  await prisma.$transaction(async tx => {
    const { endpoint, expectedStatusCode, failureThreshold, latencyThresholdMs } = service;
    const current = await tx.service.updateMany({
      where: { id, endpoint, expectedStatusCode, failureThreshold, latencyThresholdMs, monitoringEnabled: true, nextCheckAt, maintenance: { none: activeMaintenance(checkedAt) } },
      data: { status, lastCheckedAt: checkedAt, consecutiveFailures: failures },
    });
    if (!current.count) return;
    await tx.requestLog.create({ data: { serviceId: id, method: 'CHECK', path: new URL(endpoint).pathname, ...result, checkSucceeded: succeeded } });
    if (!confirmed) return;
    // Load mutable display fields after taking the service lock.
    const alertService = await tx.service.findUniqueOrThrow({ where: { id } });
    const kind = !succeeded ? 'downtime' : slow ? 'latency' : null;
    const open = await tx.incident.findMany({ where: { serviceId: id, resolvedAt: null } });
    for (const incident of open) {
      if (incident.kind !== kind) await resolveIncident(tx, incident, alertService, checkedAt);
    }
    if (kind && !open.some(incident => incident.kind === kind)) {
      const actual = result.statusCode ? 'HTTP ' + result.statusCode : 'no response';
      const expected = expectedStatusCode == null ? '' : ', expected HTTP ' + expectedStatusCode;
      const message = !succeeded ? 'Endpoint check failed (' + actual + expected + ')' : 'Latency exceeded ' + latencyThresholdMs + ' ms';
      const incident = await tx.incident.create({ data: { serviceId: id, kind, message } });
      await queueIncident(tx, incident, alertService, 'opened');
    }
  });
  return true;
}

function workerLoop(task: () => Promise<void>, failure: string) {
  let pending: Promise<void> | undefined;
  const tick = () => {
    if (pending) return;
    pending = task().catch(() => console.error(JSON.stringify({ event: failure }))).finally(() => { pending = undefined; });
  };
  const timer = setInterval(tick, 5000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); await pending; };
}

export function startWorker() {
  let lastCleanup = 0;
  const stopChecks = workerLoop(async () => {
    const now = new Date();
    const due = await prisma.service.findMany({
      where: { monitoringEnabled: true, ownerId: { not: null }, nextCheckAt: { lte: now }, maintenance: { none: activeMaintenance(now) } },
      take: 20, orderBy: { nextCheckAt: 'asc' }, select: { id: true },
    });
    for (let i = 0; i < due.length; i += 4) await Promise.all(due.slice(i, i + 4).map(service => checkService(service.id).catch(() => console.error(JSON.stringify({ event: 'monitor_check_failed', serviceId: service.id })))));
    if (Date.now() - lastCleanup < 3600000) return;
    const days = Math.min(365, Math.max(1, Number(process.env.RETENTION_DAYS) || 30));
    const cutoff = new Date(Date.now() - days * 86400000);
    const old = await prisma.requestLog.findMany({ where: { createdAt: { lt: cutoff } }, take: 5000, select: { id: true } });
    await prisma.requestLog.deleteMany({ where: { id: { in: old.map(row => row.id) } } });
    await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } });
    await prisma.accountToken.deleteMany({ where: { expiresAt: { lt: now } } });
    await prisma.workspaceInvitation.deleteMany({ where: { expiresAt: { lt: now } } });
    await prisma.incident.deleteMany({ where: { resolvedAt: { lt: cutoff } } });
    await prisma.maintenanceWindow.deleteMany({ where: { endsAt: { lt: cutoff } } });
    await prisma.notificationDelivery.deleteMany({ where: { createdAt: { lt: cutoff }, OR: [{ deliveredAt: { not: null } }, { failedAt: { not: null } }] } });
    if (old.length < 5000) lastCleanup = Date.now();
  }, 'monitor_worker_failed');
  const stopAlerts = workerLoop(deliverPendingNotifications, 'notification_worker_failed');
  const stopReports = workerLoop(() => enqueueDueReports(), 'report_scheduler_failed');
  return async () => { await Promise.all([stopChecks(), stopAlerts(), stopReports()]); };
}
