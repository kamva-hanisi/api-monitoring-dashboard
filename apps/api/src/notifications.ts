import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isPublicIPv4 } from './monitor.js';
import { prisma } from './db.js';

type DeliveryPayload = {
  event: 'incident.opened' | 'incident.resolved';
  incident: { id: string; kind: string; message: string; openedAt: Date; resolvedAt: Date | null };
  service: { id: string; name: string; endpoint: string; status: string };
};

export function webhookEnabled() { return Boolean(process.env.ALERT_WEBHOOK_URL); }

export async function postWebhook(payload: DeliveryPayload, target = process.env.ALERT_WEBHOOK_URL): Promise<void> {
  if (!target) return;
  const url = new URL(target);
  if (url.protocol !== 'https:' || url.username || url.password || !['', '443'].includes(url.port)) throw new Error('ALERT_WEBHOOK_URL must be public HTTPS on port 443');
  const records = await lookup(url.hostname, { all: true, family: 4 });
  if (!records.length || records.some(record => !isPublicIPv4(record.address))) throw new Error('ALERT_WEBHOOK_URL must resolve only to public IPv4 addresses');
  const body = JSON.stringify(payload);
  await new Promise<void>((resolve, reject) => {
    const request = https.request(url, {
      method: 'POST', agent: false, family: 4, signal: AbortSignal.timeout(10000),
      lookup: (_host, _options, callback) => callback(null, records[0].address, 4),
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'Pulseboard-Alerts/1.0', Connection: 'close' }
    }, response => {
      response.resume();
      if ((response.statusCode ?? 500) >= 200 && (response.statusCode ?? 500) < 300) resolve();
      else reject(new Error(`Webhook returned HTTP ${response.statusCode ?? 0}`));
    });
    request.on('error', reject); request.end(body);
  });
}

export async function deliverPendingNotifications(limit = 20) {
  if (!webhookEnabled()) return 0;
  const now = new Date();
  const candidates = await prisma.notificationDelivery.findMany({ where: { deliveredAt: null, nextAttemptAt: { lte: now }, OR: [{ lockUntil: null }, { lockUntil: { lte: now } }] }, take: limit, orderBy: { nextAttemptAt: 'asc' }, select: { id: true } });
  await Promise.all(candidates.map(delivery => deliverNotification(delivery.id)));
  return candidates.length;
}

export async function deliverNotification(id: string) {
  const now = new Date();
  const claimed = await prisma.notificationDelivery.updateMany({ where: { id, deliveredAt: null, nextAttemptAt: { lte: now }, OR: [{ lockUntil: null }, { lockUntil: { lte: now } }] }, data: { attempts: { increment: 1 }, lockUntil: new Date(now.getTime() + 30000) } });
  if (!claimed.count) return false;
  const delivery = await prisma.notificationDelivery.findUnique({ where: { id }, include: { incident: { include: { service: { select: { id: true, name: true, endpoint: true, status: true } } } } } });
  if (!delivery) return false;
  try {
    await postWebhook({ event: delivery.event === 'resolved' ? 'incident.resolved' : 'incident.opened', incident: { id: delivery.incident.id, kind: delivery.incident.kind, message: delivery.incident.message, openedAt: delivery.incident.openedAt, resolvedAt: delivery.incident.resolvedAt }, service: delivery.incident.service });
    await prisma.notificationDelivery.update({ where: { id }, data: { deliveredAt: new Date(), lockUntil: null, lastError: null } });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : 'Unknown notification failure';
    const delayMs = Math.min(3600000, 1000 * 2 ** Math.min(delivery.attempts, 11));
    await prisma.notificationDelivery.update({ where: { id }, data: { lockUntil: null, nextAttemptAt: new Date(Date.now() + delayMs), lastError: message } });
    console.error(JSON.stringify({ event: 'notification_failed', deliveryId: id, attempts: delivery.attempts, message }));
    return false;
  }
}
