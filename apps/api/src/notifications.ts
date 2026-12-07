import https from 'node:https';
import type { Incident, Prisma, Service } from '@prisma/client';
import { prisma } from './db.js';
import { publicIPv4, webhookUrl } from './network.js';

type AlertService = Pick<Service, 'id' | 'ownerId' | 'name' | 'endpoint' | 'status'>;
type IncidentService = Omit<AlertService, 'ownerId'>;
const maxAttempts = 8;

function incidentPayload(incident: Incident, service: IncidentService, event: string): Prisma.InputJsonObject {
  const endpoint = new URL(service.endpoint);
  endpoint.search = '';
  endpoint.hash = '';
  return {
    event: 'incident.' + event,
    incident: { id: incident.id, kind: incident.kind, message: incident.message, openedAt: incident.openedAt.toISOString(), resolvedAt: incident.resolvedAt?.toISOString() ?? null },
    service: { id: service.id, name: service.name, endpoint: endpoint.href, status: service.status },
  };
}

export async function queueIncident(tx: Prisma.TransactionClient, incident: Incident, service: AlertService, event: 'opened' | 'resolved') {
  if (!service.ownerId) return;
  const destinations = await tx.alertDestination.findMany({
    where: { ownerId: service.ownerId, OR: [{ serviceId: null }, { serviceId: service.id }] },
    select: { id: true, enabled: true },
  });
  const payload = incidentPayload(incident, service, event);
  const deliveries = destinations.filter(destination => destination.enabled)
    .map(destination => ({ incidentId: incident.id, destinationId: destination.id, event, payload }));
  if (deliveries.length) await tx.notificationDelivery.createMany({ data: deliveries });
  if (!destinations.length && process.env.ALERT_WEBHOOK_URL) {
    await tx.notificationDelivery.create({ data: { incidentId: incident.id, event, payload } });
  }
}

export async function resolveIncident(tx: Prisma.TransactionClient, incident: Incident, service: AlertService, resolvedAt: Date) {
  const result = await tx.incident.updateMany({ where: { id: incident.id, resolvedAt: null }, data: { resolvedAt } });
  if (result.count) await queueIncident(tx, { ...incident, resolvedAt }, service, 'resolved');
}

export async function postWebhook(payload: unknown, target: string, id: string) {
  const url = webhookUrl(target);
  const address = await publicIPv4(url.hostname);
  const body = JSON.stringify(payload);
  await new Promise<void>((resolve, reject) => {
    const request = https.request(url, {
      method: 'POST', agent: false, family: 4, signal: AbortSignal.timeout(10000),
      lookup: (_host, _options, callback) => callback(null, address, 4),
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'Pulseboard-Alerts/1.0', 'X-Pulseboard-Delivery': id },
    }, response => {
      response.destroy();
      const status = response.statusCode ?? 0;
      if (status >= 200 && status < 300) resolve();
      else reject(new Error('Webhook returned HTTP ' + status));
    });
    request.on('error', reject);
    request.end(body);
  });
}

export async function deliverPendingNotifications(limit = 20) {
  const now = new Date();
  const candidates = await prisma.notificationDelivery.findMany({
    where: { deliveredAt: null, failedAt: null, nextAttemptAt: { lte: now }, OR: [{ lockUntil: null }, { lockUntil: { lte: now } }] },
    take: limit, orderBy: { nextAttemptAt: 'asc' }, select: { id: true },
  });
  const outcomes = await Promise.allSettled(candidates.map(delivery => deliverNotification(delivery.id)));
  if (outcomes.some(outcome => outcome.status === 'rejected')) console.error(JSON.stringify({ event: 'notification_state_write_failed' }));
}

export async function deliverNotification(id: string, send = postWebhook) {
  const now = new Date();
  const lockUntil = new Date(now.getTime() + 30000);
  const claimed = await prisma.notificationDelivery.updateMany({
    where: { id, deliveredAt: null, failedAt: null, nextAttemptAt: { lte: now }, OR: [{ lockUntil: null }, { lockUntil: { lte: now } }] },
    data: { attempts: { increment: 1 }, lockUntil },
  });
  if (!claimed.count) return false;
  const delivery = await prisma.notificationDelivery.findUnique({ where: { id }, include: { destination: true, incident: { include: { service: true } } } });
  if (!delivery || delivery.failedAt || delivery.lockUntil?.getTime() !== lockUntil.getTime()) return false;
  const target = delivery.destination ? delivery.destination.enabled && delivery.destination.url : process.env.ALERT_WEBHOOK_URL;
  const payload = delivery.payload ?? (delivery.incident && incidentPayload(delivery.incident, delivery.incident.service, delivery.event));
  if (!target || !payload) {
    await prisma.notificationDelivery.updateMany({ where: { id, lockUntil }, data: { lockUntil: null, failedAt: new Date(), lastError: 'Webhook destination is unavailable' } });
    return false;
  }
  try {
    await send(payload, target, id);
  } catch (error) {
    const message = error instanceof Error && /^Webhook returned HTTP \d{1,3}$/.test(error.message) ? error.message : 'Webhook connection or destination validation failed';
    const delayMs = Math.min(3600000, 1000 * 2 ** Math.min(delivery.attempts, 11));
    await prisma.notificationDelivery.updateMany({
      where: { id, lockUntil }, data: { lockUntil: null, nextAttemptAt: new Date(Date.now() + delayMs), lastError: message, failedAt: delivery.attempts >= maxAttempts ? new Date() : null },
    });
    return false;
  }
  await prisma.notificationDelivery.updateMany({ where: { id, lockUntil }, data: { deliveredAt: new Date(), lockUntil: null, lastError: null } });
  return true;
}
