import { Router } from 'express';
import { isIP } from 'node:net';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './db.js';
import { isPublicIPv4, webhookUrl } from './network.js';
import { rateLimit } from './security.js';
import { requireWorkspaceOwner } from './workspaces.js';

const nameSchema = z.string().trim().min(2).max(80);
const idSchema = z.string().min(1).max(100);
const destinationInput = z.object({ name: nameSchema, url: z.string().url().max(2000), serviceId: idSchema.nullable(), enabled: z.boolean() });
const safeDestination = ({ id, name, url, serviceId, enabled }: { id: string; name: string; url: string; serviceId: string | null; enabled: boolean }) =>
  ({ id, name, host: new URL(url).hostname, serviceId, enabled });

async function destinationError(ownerId: string, fields: { serviceId?: string | null; url?: string }) {
  if (fields.serviceId && !await prisma.service.findFirst({ where: { id: fields.serviceId, ownerId }, select: { id: true } })) return 'Service not found';
  if (fields.url) {
    try {
      const hostname = webhookUrl(fields.url).hostname.replace(/^\[|\]$/g, '');
      if (hostname === 'localhost' || (isIP(hostname) && !isPublicIPv4(hostname))) throw new Error('Private destination');
    } catch { return 'Use a public HTTPS webhook on port 443'; }
  }
  return null;
}

export const alertRoutes = Router();
alertRoutes.get('/destinations', async (_req, res) => {
  const destinations = await prisma.alertDestination.findMany({ where: { ownerId: res.locals.workspaceOwnerId }, orderBy: { createdAt: 'desc' }, take: 100 });
  res.json(destinations.map(safeDestination));
});
alertRoutes.post('/destinations', requireWorkspaceOwner, rateLimit(30), async (req, res) => {
  const fields = destinationInput.safeParse(req.body);
  if (!fields.success) { res.status(400).json({ error: 'Enter a name, scope, and valid webhook URL' }); return; }
  const ownerId = res.locals.workspaceOwnerId as string;
  const error = await destinationError(ownerId, fields.data);
  if (error) { res.status(400).json({ error }); return; }
  const item = await prisma.alertDestination.create({ data: { ...fields.data, ownerId } });
  res.status(201).json(safeDestination(item));
});
alertRoutes.patch('/destinations/:id', requireWorkspaceOwner, rateLimit(30), async (req, res) => {
  const fields = destinationInput.partial().safeParse(req.body);
  if (!fields.success || !Object.keys(fields.data).length) { res.status(400).json({ error: 'Enter valid destination settings' }); return; }
  const ownerId = res.locals.workspaceOwnerId as string;
  const error = await destinationError(ownerId, fields.data);
  if (error) { res.status(400).json({ error }); return; }
  const id = String(req.params.id);
  const item = await prisma.$transaction(async tx => {
    const updated = await tx.alertDestination.update({ where: { id, ownerId }, data: fields.data });
    if (fields.data.url !== undefined || fields.data.enabled === false) {
      await tx.notificationDelivery.updateMany({
        where: { destinationId: id, deliveredAt: null, failedAt: null },
        data: { failedAt: new Date(), lockUntil: null, lastError: 'Webhook destination changed before delivery' },
      });
    }
    return updated;
  });
  res.json(safeDestination(item));
});
alertRoutes.delete('/destinations/:id', requireWorkspaceOwner, async (req, res) => {
  const result = await prisma.alertDestination.deleteMany({ where: { id: String(req.params.id), ownerId: res.locals.workspaceOwnerId } });
  res.sendStatus(result.count ? 204 : 404);
});
alertRoutes.post('/destinations/:id/test', requireWorkspaceOwner, rateLimit(20), async (req, res) => {
  const destination = await prisma.alertDestination.findFirst({ where: { id: String(req.params.id), ownerId: res.locals.workspaceOwnerId, enabled: true } });
  if (!destination) { res.status(404).json({ error: 'Enabled webhook destination not found' }); return; }
  const delivery = await prisma.notificationDelivery.create({
    data: { destinationId: destination.id, event: 'test', payload: { event: 'alert.test', message: 'This is a Pulseboard test alert.', sentAt: new Date().toISOString() } },
    select: { id: true },
  });
  res.status(202).json(delivery);
});
alertRoutes.get('/deliveries', async (req, res) => {
  const query = z.object({ cursor: idSchema.optional() }).safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: 'Invalid delivery page' }); return; }
  const cursor = query.data.cursor;
  const ownerId = res.locals.workspaceOwnerId as string;
  const rows = await prisma.notificationDelivery.findMany({
    where: { OR: [{ destination: { ownerId } }, { destinationId: null, incident: { service: { ownerId } } }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 26,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: { id: true, event: true, attempts: true, nextAttemptAt: true, deliveredAt: true, failedAt: true, lastError: true, createdAt: true, destination: { select: { name: true } }, incident: { select: { service: { select: { name: true } } } } },
  });
  res.json({ items: rows.slice(0, 25), nextCursor: rows.length > 25 ? rows[24].id : null });
});

export const maintenanceRoutes = Router();
maintenanceRoutes.get('/', async (_req, res) => {
  const items = await prisma.maintenanceWindow.findMany({
    where: { service: { ownerId: res.locals.workspaceOwnerId }, endsAt: { gt: new Date() } },
    include: { service: { select: { name: true } } }, take: 100, orderBy: { startsAt: 'asc' },
  });
  res.json(items);
});
maintenanceRoutes.post('/', async (req, res) => {
  const parsed = z.object({ label: nameSchema, serviceId: idSchema, startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Enter a service, label, and valid start and end' }); return; }
  const startsAt = new Date(parsed.data.startsAt);
  const endsAt = new Date(parsed.data.endsAt);
  if (endsAt <= new Date() || endsAt <= startsAt || endsAt.getTime() - startsAt.getTime() > 31 * 86400000) {
    res.status(400).json({ error: 'Schedule a window that ends in the future and lasts at most 31 days' }); return;
  }
  const service = await prisma.service.findFirst({ where: { id: parsed.data.serviceId, ownerId: res.locals.workspaceOwnerId }, select: { id: true } });
  if (!service) { res.status(404).json({ error: 'Service not found' }); return; }
  res.status(201).json(await prisma.maintenanceWindow.create({ data: { label: parsed.data.label, serviceId: service.id, startsAt, endsAt } }));
});
maintenanceRoutes.delete('/:id', async (req, res) => {
  const result = await prisma.maintenanceWindow.deleteMany({ where: { id: String(req.params.id), service: { ownerId: res.locals.workspaceOwnerId } } });
  res.sendStatus(result.count ? 204 : 404);
});

const slugSchema = z.string().min(3).max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const statusRoutes = Router();
statusRoutes.get('/:slug', async (req, res) => {
  const slug = slugSchema.safeParse(req.params.slug);
  if (!slug.success) { res.status(404).json({ error: 'Status page not found' }); return; }
  const now = new Date();
  const page = await prisma.statusPage.findFirst({
    where: { slug: slug.data, published: true },
    select: {
      title: true, ownerId: true,
      services: { select: { service: { select: {
        id: true, ownerId: true, name: true, status: true, monitoringEnabled: true, lastCheckedAt: true,
        maintenance: { where: { startsAt: { lte: now }, endsAt: { gt: now } }, select: { endsAt: true }, orderBy: { endsAt: 'desc' }, take: 1 },
        incidents: { where: { OR: [{ resolvedAt: null }, { openedAt: { gte: new Date(now.getTime() - 14 * 86400000) } }] }, select: { id: true, kind: true, openedAt: true, resolvedAt: true }, take: 10, orderBy: { openedAt: 'desc' } },
      } } } },
    },
  });
  if (!page) { res.status(404).json({ error: 'Status page not found' }); return; }
  const services = page.services.map(item => item.service).filter(service => service.ownerId === page.ownerId)
    .map(({ ownerId: _owner, maintenance, ...service }) => ({ ...service, maintenanceUntil: maintenance[0]?.endsAt ?? null }));
  res.json({ title: page.title, services });
});

export const publicationRoutes = Router();
publicationRoutes.use(requireWorkspaceOwner);
publicationRoutes.get('/status-page', async (_req, res) => {
  const page = await prisma.statusPage.findUnique({ where: { ownerId: res.locals.workspaceOwnerId }, include: { services: { select: { serviceId: true } } } });
  res.json(page && { title: page.title, slug: page.slug, published: page.published, serviceIds: page.services.map(item => item.serviceId) });
});
publicationRoutes.put('/status-page', async (req, res) => {
  const parsed = z.object({ title: nameSchema, slug: slugSchema, published: z.boolean(), serviceIds: z.array(idSchema).max(100) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Enter a title, a lowercase URL slug, and selected services' }); return; }
  const ownerId = res.locals.workspaceOwnerId as string;
  const { serviceIds, ...fields } = parsed.data;
  const ids = [...new Set(serviceIds)];
  if (fields.published && !ids.length) { res.status(400).json({ error: 'Select at least one service before publishing' }); return; }
  if (await prisma.service.count({ where: { ownerId, id: { in: ids } } }) !== ids.length) { res.status(404).json({ error: 'A selected service was not found' }); return; }
  try {
    await prisma.$transaction(async tx => {
      await tx.statusPage.upsert({ where: { ownerId }, create: { ownerId, ...fields }, update: fields });
      await tx.statusPageService.deleteMany({ where: { ownerId } });
      if (ids.length) await tx.statusPageService.createMany({ data: ids.map(serviceId => ({ ownerId, serviceId })) });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') { res.status(409).json({ error: 'That public URL is already taken' }); return; }
    throw error;
  }
  res.json({ ...fields, serviceIds: ids });
});

const periodDays = { daily: 1, weekly: 7 } as const;
publicationRoutes.get('/report', async (_req, res) => {
  const report = await prisma.reliabilitySchedule.findUnique({ where: { ownerId: res.locals.workspaceOwnerId }, select: { destinationId: true, frequency: true, nextRunAt: true } });
  res.json(report);
});
publicationRoutes.put('/report', async (req, res) => {
  const parsed = z.object({ destinationId: idSchema, frequency: z.enum(['daily', 'weekly']) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Choose a workspace webhook and a delivery frequency' }); return; }
  const ownerId = res.locals.workspaceOwnerId as string;
  const data = parsed.data;
  if (!await prisma.alertDestination.findFirst({ where: { id: data.destinationId, ownerId, enabled: true, serviceId: null }, select: { id: true } })) {
    res.status(404).json({ error: 'Choose an enabled workspace webhook' }); return;
  }
  const fields = { ...data, nextRunAt: new Date(Date.now() + periodDays[data.frequency] * 86400000) };
  res.json(await prisma.reliabilitySchedule.upsert({ where: { ownerId }, create: { ownerId, ...fields }, update: fields }));
});
publicationRoutes.delete('/report', async (_req, res) => {
  await prisma.reliabilitySchedule.deleteMany({ where: { ownerId: res.locals.workspaceOwnerId } });
  res.sendStatus(204);
});

export async function enqueueDueReports(now = new Date()) {
  const schedules = await prisma.reliabilitySchedule.findMany({
    where: { nextRunAt: { lte: now }, destination: { enabled: true, serviceId: null } }, take: 10, orderBy: { nextRunAt: 'asc' },
  });
  for (const schedule of schedules) {
    const days = schedule.frequency === 'weekly' ? 7 : 1;
    const since = new Date(now.getTime() - days * 86400000);
    await prisma.$transaction(async tx => {
      const claimed = await tx.reliabilitySchedule.updateMany({
        where: { ownerId: schedule.ownerId, destinationId: schedule.destinationId, nextRunAt: schedule.nextRunAt },
        data: { nextRunAt: new Date(now.getTime() + days * 86400000) },
      });
      if (!claimed.count) return;
      const totals = await tx.$queryRaw<Array<{ name: string; checks: number; passed: number; targetBps: number }>>(Prisma.sql`
        SELECT s.name, s."availabilityTargetBps" AS "targetBps", COUNT(r.id)::int AS checks,
          COUNT(r.id) FILTER (WHERE COALESCE(r."checkSucceeded", r."statusCode" BETWEEN 200 AND 399))::int AS passed
        FROM "Service" s LEFT JOIN "RequestLog" r ON r."serviceId" = s.id AND r.method = 'CHECK' AND r."createdAt" >= ${since} AND r."createdAt" <= ${now}
        WHERE s."ownerId" = ${schedule.ownerId}
        GROUP BY s.id ORDER BY s.name
      `);
      const services = totals.map(item => ({ ...item, availabilityPercent: item.checks ? Math.round(item.passed * 10000 / item.checks) / 100 : null }));
      await tx.notificationDelivery.create({
        data: { destinationId: schedule.destinationId, event: 'report', payload: { event: 'reliability.report', from: since.toISOString(), to: now.toISOString(), services } },
      });
    });
  }
}
