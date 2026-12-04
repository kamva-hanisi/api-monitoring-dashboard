import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { randomBytes, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import client from 'prom-client';
import { prisma } from './db.js';
import { authenticate, digest, matchesToken, registerUser, requireUser, sessionCookie, sessionToken, signupPasswordMinLength, signupValidationMessage, verifyPassword } from './auth.js';
import { originProtection, rateLimit } from './security.js';
import { checkService } from './monitor.js';

const app = express();
app.disable('x-powered-by');
const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });
const requestDuration = new client.Histogram({ name: 'pulseboard_http_request_duration_seconds', help: 'HTTP server request duration in seconds', labelNames: ['method', 'route', 'status'] as const, buckets: [.005,.01,.025,.05,.1,.25,.5,1,2,5], registers: [registry] });
app.use((req, res, next) => {
  const requestId = randomUUID();
  const started = performance.now();
  res.set({ 'X-Request-ID': requestId, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.locals.requestId = requestId;
  res.on('finish', () => {
    const route = req.route?.path ?? 'unmatched';
    if (req.path !== '/metrics') requestDuration.observe({ method: req.method, route, status: String(res.statusCode) }, (performance.now() - started) / 1000);
    if (process.env.NODE_ENV !== 'test') console.log(JSON.stringify({ event: 'http_request', requestId, method: req.method, route, status: res.statusCode, durationMs: Math.round(performance.now() - started) }));
  });
  next();
});
app.use(cors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173', credentials: true }));
app.use(originProtection);
app.use(express.json({ limit: '32kb' }));
app.use('/api', rateLimit(600));
app.get('/api/health', (_req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));
app.get('/api/ready', async (_req, res) => {
  try { await prisma.$queryRaw`SELECT 1`; res.json({ status: 'ready' }); }
  catch { res.status(503).json({ status: 'unavailable' }); }
});
const loginSchema = z.object({ email: z.string().email().max(254).transform(v => v.toLowerCase()), password: z.string().min(1).max(256) });
const signupSchema = z.object({ email: z.string().email().max(254).transform(v => v.toLowerCase()), password: z.string().min(signupPasswordMinLength).max(256) });
const signupEnabled = () => process.env.ALLOW_SIGNUP === 'true' || process.env.NODE_ENV !== 'production';
async function createSession(userId: string, res: express.Response) {
  const token = randomBytes(32).toString('hex');
  await prisma.session.create({ data: { tokenHash: digest(token), userId, expiresAt: new Date(Date.now() + 28800000) } });
  res.set('Set-Cookie', sessionCookie(token));
}
app.get('/api/auth/config', (_req, res) => res.json({ signupEnabled: signupEnabled() }));
app.post('/api/auth/login', rateLimit(10, 900000), async (req, res, next) => {
  try {
    const data = loginSchema.safeParse(req.body);
    if (!data.success) { res.status(400).json({ error: 'Email and password required' }); return; }
    const user = await prisma.user.findUnique({ where: { email: data.data.email } });
    // Always do a password derivation, including unknown accounts.
    const valid = await verifyPassword(data.data.password, user?.passwordHash ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`);
    if (!user || !valid) { res.status(401).json({ error: 'Invalid email or password' }); return; }
    await createSession(user.id, res); res.json({ email: user.email });
  } catch (error) { next(error); }
});
app.post('/api/auth/signup', rateLimit(5, 900000), async (req, res, next) => {
  try {
    if (!signupEnabled()) { res.status(403).json({ error: 'Sign-up is not enabled' }); return; }
    const data = signupSchema.safeParse(req.body);
    if (!data.success) { res.status(400).json({ error: signupValidationMessage }); return; }
    const user = await registerUser(data.data.email, data.data.password);
    await createSession(user.id, res);
    res.status(201).json({ email: user.email });
  } catch (error) { next(error); }
});
app.post('/api/auth/logout', async (req, res, next) => {
  try {
    const token = sessionToken(req);
    if (token) await prisma.session.deleteMany({ where: { tokenHash: digest(token) } });
    res.set('Set-Cookie', sessionCookie('', 0)); res.status(204).end();
  } catch (error) { next(error); }
});
app.get('/api/auth/me', requireUser, async (_req, res, next) => {
  try { const user = await prisma.user.findUnique({ where: { id: res.locals.userId }, select: { email: true } }); res.json(user); }
  catch (error) { next(error); }
});
const endpointSchema = z.string().url().max(500).refine(value => {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
}, 'Use HTTP(S) without embedded credentials');
const availabilityTargetSchema = z.number().int().min(1).max(10000);
const serviceSchema = z.object({ name: z.string().trim().min(2).max(80), endpoint: endpointSchema,
  monitoringEnabled: z.boolean().default(false), intervalSeconds: z.number().int().min(30).max(86400).default(60), latencyThresholdMs: z.number().int().min(50).max(60000).default(1000), availabilityTargetBps: availabilityTargetSchema.optional() });
const updateServiceSchema = z.object({ name: serviceSchema.shape.name.optional(), endpoint: endpointSchema.optional(),
  monitoringEnabled: z.boolean().optional(), intervalSeconds: z.number().int().min(30).max(86400).optional(), latencyThresholdMs: z.number().int().min(50).max(60000).optional(), availabilityTargetBps: availabilityTargetSchema.optional() });
const serviceSelect = { id: true, name: true, endpoint: true, status: true, createdAt: true, monitoringEnabled: true, intervalSeconds: true, latencyThresholdMs: true, availabilityTargetBps: true, lastCheckedAt: true } as const;
const pageSchema = z.object({ cursor: z.string().max(100).optional(), search: z.string().max(100).default(''), limit: z.coerce.number().int().min(1).max(100).default(25) });
const windowSchema = z.object({ range: z.enum(['1h', '24h', '7d', '30d']).default('24h'), serviceId: z.string().max(100).optional() });
function windowStart(range: string) { return new Date(Date.now() - ({ '1h': 3600000, '24h': 86400000, '7d': 604800000, '30d': 2592000000 }[range] ?? 86400000)); }
const metricSchema = z.object({ serviceId: z.string().min(1).max(100), method: z.string().regex(/^[A-Z]{1,10}$/).refine(value => value !== 'CHECK', 'CHECK is reserved for the monitoring worker'), path: z.string().min(1).max(2048), statusCode: z.number().int().min(0).max(599), durationMs: z.number().int().min(0).max(3600000) });
app.post('/api/requests', rateLimit(300), async (req, res, next) => {
  try {
    const parsed = metricSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid request metrics' }); return; }
    const service = await prisma.service.findUnique({ where: { id: parsed.data.serviceId } });
    const bearer = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const keyValid = Boolean(service?.ingestionKeyHash && bearer && matchesToken(bearer, service.ingestionKeyHash));
    const userId = keyValid ? null : await authenticate(req);
    if (!keyValid && !userId) { res.status(401).json({ error: 'Session or ingestion key required' }); return; }
    if (!service || (!keyValid && service.ownerId !== userId)) { res.status(404).json({ error: 'Service not found' }); return; }
    // Never retain URL query strings or fragments (often contain secrets).
    const path = parsed.data.path.split(/[?#]/)[0] || '/';
    const log = await prisma.requestLog.create({ data: { ...parsed.data, path } });
    res.status(201).json({ id: log.id });
  } catch (error) { next(error); }
});
app.use('/api', requireUser);
app.get('/metrics', rateLimit(120), async (req, res, next) => {
  try {
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    const configured = process.env.METRICS_TOKEN;
    if (!(configured && configured.length >= 32 && token && matchesToken(token, digest(configured))) && !await authenticate(req)) {
      res.status(401).json({ error: 'Metrics authentication required' }); return;
    }
    res.set('Content-Type', registry.contentType); res.send(await registry.metrics());
  } catch (error) { next(error); }
});
app.get('/api/services', async (req, res, next) => {
  try {
    const data = pageSchema.safeParse(req.query);
    if (!data.success) { res.status(400).json({ error: 'Invalid pagination' }); return; }
    const { cursor, search, limit } = data.data;
    const where = { ownerId: res.locals.userId as string, name: { contains: search, mode: 'insensitive' as const } };
    const rows = await prisma.service.findMany({ where, select: serviceSelect, orderBy: { id: 'asc' }, take: limit + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    res.json({ items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null });
  } catch (error) { next(error); }
});
app.post('/api/services', async (req, res, next) => {
  try {
    const parsed = serviceSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid service', details: parsed.error.flatten() }); return; }
    const service = await prisma.service.create({ data: { ...parsed.data, ownerId: res.locals.userId }, select: serviceSelect });
    res.status(201).json(service);
  } catch (error) { next(error); }
});
app.patch('/api/services/:id', async (req, res, next) => {
  try {
    const parsed = updateServiceSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid service' }); return; }
    const id = String(req.params.id);
    const result = await prisma.$transaction(async tx => {
      const service = await tx.service.findFirst({ where: { id, ownerId: res.locals.userId } });
      if (!service) return null;
      if (parsed.data.endpoint || parsed.data.monitoringEnabled === false) await tx.incident.updateMany({ where: { serviceId: id, resolvedAt: null }, data: { resolvedAt: new Date() } });
      return tx.service.update({ where: { id }, data: { ...parsed.data, ...(parsed.data.endpoint || parsed.data.monitoringEnabled !== undefined ? { status: 'unknown', lastCheckedAt: null, nextCheckAt: new Date() } : {}) }, select: serviceSelect });
    });
    if (!result) { res.status(404).json({ error: 'Service not found' }); return; }
    res.json(result);
  } catch (error) { next(error); }
});
app.delete('/api/services/:id', async (req, res, next) => {
  try {
    const result = await prisma.service.deleteMany({ where: { id: String(req.params.id), ownerId: res.locals.userId } });
    if (!result.count) { res.status(404).json({ error: 'Service not found' }); return; }
    res.status(204).end();
  } catch (error) { next(error); }
});
app.post('/api/services/:id/key', async (req, res, next) => {
  try {
    const key = randomBytes(32).toString('hex');
    const result = await prisma.service.updateMany({ where: { id: String(req.params.id), ownerId: res.locals.userId }, data: { ingestionKeyHash: digest(key) } });
    if (!result.count) { res.status(404).json({ error: 'Service not found' }); return; }
    res.json({ key });
  } catch (error) { next(error); }
});
app.post('/api/services/:id/check', async (req, res, next) => {
  try {
    const service = await prisma.service.findFirst({ where: { id: String(req.params.id), ownerId: res.locals.userId } });
    if (!service) { res.status(404).json({ error: 'Service not found' }); return; }
    if (!service.monitoringEnabled) { res.status(400).json({ error: 'Enable monitoring first' }); return; }
    // Preserve the lease: repeated manual checks cannot bypass the configured interval.
    const checked = await checkService(service.id);
    res.status(checked ? 200 : 202).json({ checked, message: checked ? 'Check complete' : 'Check already scheduled or in progress' });
  } catch (error) { next(error); }
});
app.get('/api/requests', async (req, res, next) => {
  try {
    const query = pageSchema.merge(windowSchema).extend({ status: z.enum(['all', 'errors', 'checks']).default('all') }).safeParse(req.query);
    if (!query.success) { res.status(400).json({ error: 'Invalid filters' }); return; }
    const { cursor, limit, search, serviceId, range, status } = query.data;
    const where: Prisma.RequestLogWhereInput = { service: { ownerId: res.locals.userId }, ...(serviceId ? { serviceId } : {}), createdAt: { gte: windowStart(range) }, path: { contains: search, mode: 'insensitive' }, ...(status === 'errors' ? { OR: [{ statusCode: 0 }, { statusCode: { gte: 400 } }] } : status === 'checks' ? { method: 'CHECK' } : {}) };
    const rows = await prisma.requestLog.findMany({ where, take: limit + 1, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), include: { service: { select: { name: true } } } });
    res.json({ items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null });
  } catch (error) { next(error); }
});
app.get('/api/overview', async (req, res, next) => {
  try {
    const parsed = windowSchema.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid time range' }); return; }
    const { range, serviceId } = parsed.data;
    const since = windowStart(range);
    const where: Prisma.RequestLogWhereInput = { service: { ownerId: res.locals.userId }, createdAt: { gte: since }, ...(serviceId ? { serviceId } : {}) };
    const scope = Prisma.sql`FROM "RequestLog" r JOIN "Service" s ON s.id = r."serviceId" WHERE s."ownerId" = ${String(res.locals.userId)} AND r."createdAt" >= ${since} ${serviceId ? Prisma.sql`AND s.id = ${serviceId}` : Prisma.empty}`;
    const bucket = range === '1h' ? 'minute' : range === '24h' ? 'hour' : 'day';
    const [services, totals, recent, chart, openIncidents] = await Promise.all([
      prisma.service.count({ where: { ownerId: res.locals.userId, ...(serviceId ? { id: serviceId } : {}) } }),
      prisma.$queryRaw<Array<{ total: number; failed: number; avg: number | null; p95: number | null; p99: number | null; checks: number; healthyChecks: number }>>(Prisma.sql`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE r."statusCode" = 0 OR r."statusCode" >= 400)::int AS failed, AVG(r."durationMs")::float AS avg, percentile_cont(0.95) WITHIN GROUP (ORDER BY r."durationMs") AS p95, percentile_cont(0.99) WITHIN GROUP (ORDER BY r."durationMs") AS p99, COUNT(*) FILTER (WHERE r.method = 'CHECK')::int AS checks, COUNT(*) FILTER (WHERE r.method = 'CHECK' AND r."statusCode" BETWEEN 200 AND 399)::int AS "healthyChecks" ${scope}`),
      prisma.requestLog.findMany({ where, take: 100, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: { service: { select: { name: true } } } }),
      prisma.$queryRaw<Array<{ timestamp: Date; latency: number; requests: number }>>(Prisma.sql`SELECT date_trunc(${bucket}, r."createdAt") AS timestamp, AVG(r."durationMs")::float AS latency, COUNT(*)::int AS requests ${scope} GROUP BY 1 ORDER BY 1`),
      prisma.incident.count({ where: { service: { ownerId: res.locals.userId }, resolvedAt: null, ...(serviceId ? { serviceId } : {}) } })
    ]);
    const t = totals[0];
    res.json({ services, totalRequests: t.total, failedRequests: t.failed, errorRate: t.total ? Math.round(t.failed / t.total * 10000) / 100 : 0,
      avgLatencyMs: Math.round(t.avg ?? 0), recentP95Ms: Math.round(t.p95 ?? 0), recentP99Ms: Math.round(t.p99 ?? 0), percentileWindow: range,
      uptimePercent: t.checks ? Math.round(t.healthyChecks / t.checks * 10000) / 100 : null, openIncidents, recent, chart });
  } catch (error) { next(error); }
});
app.get('/api/reliability', async (req, res, next) => {
  try {
    const parsed = pageSchema.merge(windowSchema).safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid reliability filters' }); return; }
    const { cursor, limit, range, serviceId } = parsed.data;
    const rows = await prisma.$queryRaw<Array<{
      id: string; name: string; monitoringEnabled: boolean; availabilityTargetBps: number; totalChecks: number; failedChecks: number;
    }>>(Prisma.sql`
      WITH selected AS (
        SELECT id, name, "monitoringEnabled", "availabilityTargetBps"
        FROM "Service"
        WHERE "ownerId" = ${String(res.locals.userId)}
          ${serviceId ? Prisma.sql`AND id = ${serviceId}` : Prisma.empty}
          ${cursor ? Prisma.sql`AND id > ${cursor}` : Prisma.empty}
        ORDER BY id
        LIMIT ${limit + 1}
      )
      SELECT s.id, s.name, s."monitoringEnabled", s."availabilityTargetBps",
        COUNT(r.id)::int AS "totalChecks",
        COUNT(*) FILTER (WHERE r."statusCode" NOT BETWEEN 200 AND 399)::int AS "failedChecks"
      FROM selected s
      LEFT JOIN "RequestLog" r ON r."serviceId" = s.id AND r.method = 'CHECK' AND r."createdAt" >= ${windowStart(range)}
      GROUP BY s.id, s.name, s."monitoringEnabled", s."availabilityTargetBps"
      ORDER BY s.id
    `);
    res.json({ items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null });
  } catch (error) { next(error); }
});
app.get('/api/incidents', async (req, res, next) => {
  try {
    const parsed = pageSchema.extend({ open: z.enum(['true', 'false']).optional(), serviceId: z.string().max(100).optional() }).safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid pagination' }); return; }
    const { cursor, limit, open, serviceId } = parsed.data;
    const items = await prisma.incident.findMany({ where: { service: { ownerId: res.locals.userId }, ...(open === 'true' ? { resolvedAt: null } : {}), ...(serviceId ? { serviceId } : {}) }, take: limit + 1, orderBy: [{ openedAt: 'desc' }, { id: 'desc' }], ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), include: { service: { select: { name: true } } } });
    res.json({ items: items.slice(0, limit), nextCursor: items.length > limit ? items[limit - 1].id : null });
  } catch (error) { next(error); }
});
app.patch('/api/incidents/:id/acknowledge', async (req, res, next) => {
  try {
    const result = await prisma.incident.updateMany({ where: { id: String(req.params.id), service: { ownerId: res.locals.userId } }, data: { acknowledgedAt: new Date() } });
    if (!result.count) { res.status(404).json({ error: 'Incident not found' }); return; }
    res.json({ acknowledged: true });
  } catch (error) { next(error); }
});
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const error = err as { type?: string; code?: string } | null;
  if (error?.type === 'entity.parse.failed') { res.status(400).json({ error: 'Invalid JSON body' }); return; }
  if (error?.type === 'entity.too.large') { res.status(413).json({ error: 'Request body too large' }); return; }
  if (error?.code === 'P2002') { res.status(409).json({ error: 'Service name already exists' }); return; }
  if (error?.code === 'P2025' || error?.code === 'P2003') { res.status(404).json({ error: 'Record not found' }); return; }
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : 'UNKNOWN';
  console.error(JSON.stringify({ event: 'request_failed', requestId: res.locals.requestId, code, category: err instanceof Error ? err.name : 'Error' }));
  res.status(500).json({ error: 'Internal server error', requestId: res.locals.requestId });
});
export { app, prisma };
