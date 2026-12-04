import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
const { mock, identity } = vi.hoisted(() => ({ identity: { id: 'owner-1' as string | null }, mock: {
  service: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  requestLog: { create: vi.fn(), findMany: vi.fn() }, incident: { count: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn() }, session: { findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() }, $queryRaw: vi.fn()
} }));
vi.mock('./db.js', () => ({ prisma: mock }));
vi.mock('./auth.js', async importOriginal => {
  const original = await importOriginal<typeof import('./auth.js')>();
  return { ...original, authenticate: vi.fn(async () => identity.id), requireUser: vi.fn((_req, res, next) => {
    if (!identity.id) { res.status(401).json({ error: 'Sign in required' }); return; }
    res.locals.userId = identity.id; next();
  }) };
});
import { app } from './index.js';
beforeEach(() => { vi.clearAllMocks(); identity.id = 'owner-1'; });
describe('API HTTP contracts', () => {
  it('keeps liveness public and readiness database-aware', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200); expect(health.headers['x-powered-by']).toBeUndefined();
    expect(health.headers['x-request-id']).toBeTruthy();
    mock.$queryRaw.mockRejectedValueOnce(new Error('offline'));
    expect((await request(app).get('/api/ready')).status).toBe(503);
  });
  it('requires authentication on read endpoints and metrics', async () => {
    identity.id = null;
    for (const path of ['/api/services', '/api/overview', '/api/requests', '/api/incidents', '/metrics']) expect((await request(app).get(path)).status).toBe(401);
  });
  it('creates a signed-in self-service account with a six-character password', async () => {
    mock.user.create.mockResolvedValue({ id: 'new-user', email: 'new@example.com' });
    const response = await request(app).post('/api/auth/signup').send({ email: 'New@example.com', password: 'A1b!2c' });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ email: 'new@example.com' });
    expect(response.headers['set-cookie'][0]).toContain('pulseboard_session=');
    expect(mock.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: 'new@example.com' }) }));
  });
  it('refuses self-service passwords shorter than six characters before persistence', async () => {
    const response = await request(app).post('/api/auth/signup').send({ email: 'new@example.com', password: 'short' });
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('6–256 characters');
    expect(mock.user.create).not.toHaveBeenCalled();
  });
  it.each(['invalid', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user:secret@example.com'])('rejects unsafe endpoint %s', async endpoint => {
    expect((await request(app).post('/api/services').send({ name: 'Payments', endpoint })).status).toBe(400);
    expect(mock.service.create).not.toHaveBeenCalled();
  });
  it('rejects malformed JSON and oversized payloads', async () => {
    const malformed = await request(app).post('/api/services').set('Content-Type', 'application/json').send('{"secret":');
    expect(malformed.status).toBe(400); expect(malformed.body).toEqual({ error: 'Invalid JSON body' });
    expect((await request(app).post('/api/services').send({ name: 'x'.repeat(33000) })).status).toBe(413);
  });
  it('blocks cross-origin writes', async () => {
    expect((await request(app).post('/api/services').set('Origin', 'https://attacker.example').send({})).status).toBe(403);
    expect(mock.service.create).not.toHaveBeenCalled();
  });
  it('sets ownership when creating a service and translates duplicates', async () => {
    mock.service.create.mockResolvedValueOnce({ id: 'svc1' });
    const body = { name: 'Payments', endpoint: 'https://example.com' };
    expect((await request(app).post('/api/services').send(body)).status).toBe(201);
    expect(mock.service.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ ownerId: 'owner-1' }) }));
    mock.service.create.mockRejectedValueOnce({ code: 'P2002' });
    expect((await request(app).post('/api/services').send(body)).status).toBe(409);
  });
  it('scopes service listing and validates page limits', async () => {
    mock.service.findMany.mockResolvedValue([]);
    expect((await request(app).get('/api/services')).body).toEqual({ items: [], nextCursor: null });
    expect(mock.service.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ ownerId: 'owner-1' }) }));
    expect((await request(app).get('/api/services?limit=9999')).status).toBe(400);
  });
  it('hides other owners services from ingestion and deletion', async () => {
    mock.service.findUnique.mockResolvedValue({ id: 'svc1', ownerId: 'owner-2' });
    const body = { serviceId: 'svc1', method: 'GET', path: '/health', statusCode: 200, durationMs: 10 };
    expect((await request(app).post('/api/requests').send(body)).status).toBe(404);
    expect(mock.requestLog.create).not.toHaveBeenCalled();
    mock.service.deleteMany.mockResolvedValue({ count: 0 });
    expect((await request(app).delete('/api/services/svc1')).status).toBe(404);
  });
  it('persists authorized metrics with query secrets removed', async () => {
    mock.service.findUnique.mockResolvedValue({ id: 'svc1', ownerId: 'owner-1' });
    mock.requestLog.create.mockResolvedValue({ id: 'log1' });
    const response = await request(app).post('/api/requests').send({ serviceId: 'svc1', method: 'GET', path: '/health?token=secret#private', statusCode: 200, durationMs: 10 });
    expect(response.status).toBe(201);
    expect(mock.requestLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ path: '/health' }) });
  });
});
