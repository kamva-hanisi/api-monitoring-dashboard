import { beforeEach, describe, expect, it, vi } from 'vitest';
const { mock, service, incidents, logs } = vi.hoisted(() => {
  const service = { id: 'svc', ownerId: 'owner', name: 'API', monitoringEnabled: true, endpoint: 'https://example.com', intervalSeconds: 60, latencyThresholdMs: 100, nextCheckAt: new Date(0), status: 'unknown', expectedStatusCode: null as number | null, failureThreshold: 1, consecutiveFailures: 0 };
  const incidents: Array<{ id: string; kind: string; resolvedAt: Date | null }> = [];
  const logs: unknown[] = [];
  const mock: any = {
    service: { findMany: vi.fn(async () => []), findUnique: vi.fn(async () => ({ ...service })), findUniqueOrThrow: vi.fn(async () => ({ ...service })), updateMany: vi.fn(async ({ where, data }) => {
      if (where.nextCheckAt instanceof Date ? +service.nextCheckAt !== +where.nextCheckAt || service.endpoint !== where.endpoint : service.nextCheckAt > where.nextCheckAt.lte) return { count: 0 };
      Object.assign(service, data); return { count: 1 };
    }), update: vi.fn(async ({ data }) => Object.assign(service, data)) },
    requestLog: { findMany: vi.fn(async () => [{ id: 'expired-log' }]), deleteMany: vi.fn(async () => ({ count: 1 })), create: vi.fn(async ({ data }) => logs.push(data)) },
    session: { deleteMany: vi.fn(async () => ({ count: 1 })) },
    accountToken: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    workspaceInvitation: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    maintenanceWindow: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    reliabilitySchedule: { findMany: vi.fn(async () => []) },
    alertDestination: { findMany: vi.fn(async () => [{ id: 'dest', enabled: true }]) },
    notificationDelivery: { findMany: vi.fn(async () => []), createMany: vi.fn(async () => ({ count: 1 })), deleteMany: vi.fn(async () => ({ count: 0 })) },
    incident: { findMany: vi.fn(async () => incidents.filter(row => !row.resolvedAt)), create: vi.fn(async ({ data }) => { const incident = { id: String(incidents.length), openedAt: new Date(), resolvedAt: null, ...data }; incidents.push(incident); return incident; }), updateMany: vi.fn(async ({ where, data }) => {
      const item = incidents.find(row => row.id === where.id && !row.resolvedAt);
      if (!item) return { count: 0 };
      Object.assign(item, data); return { count: 1 };
    }) }
  };
  mock.incident.deleteMany = vi.fn(async () => ({ count: 0 }));
  mock.$transaction = async (fn: any) => fn(mock);
  return { mock, service, incidents, logs };
});
vi.mock('./db.js', () => ({ prisma: mock }));
import { checkService, probe, startWorker } from './monitor.js';
beforeEach(() => { Object.assign(service, { nextCheckAt: new Date(0), monitoringEnabled: true, endpoint: 'https://example.com', status: 'unknown', expectedStatusCode: null, failureThreshold: 1, consecutiveFailures: 0 }); incidents.length = 0; logs.length = 0; vi.clearAllMocks(); });
describe('monitor lifecycle', () => {
  it('opens downtime once, resolves on recovery, and records check results', async () => {
    await checkService('svc', async () => ({ statusCode: 503, durationMs: 10 }));
    expect(service.status).toBe('down'); expect(incidents).toHaveLength(1);
    service.nextCheckAt = new Date(0);
    await checkService('svc', async () => ({ statusCode: 503, durationMs: 10 }));
    expect(incidents).toHaveLength(1);
    service.nextCheckAt = new Date(0);
    await checkService('svc', async () => ({ statusCode: 200, durationMs: 10 }));
    expect(service.status).toBe('healthy'); expect(incidents[0].resolvedAt).toBeInstanceOf(Date); expect(logs).toHaveLength(3);
    expect(mock.notificationDelivery.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ destinationId: 'dest', event: 'resolved' })] });
  });
  it('honors custom status and waits for the configured consecutive failures', async () => {
    service.expectedStatusCode = 404;
    service.failureThreshold = 2;
    await checkService('svc', async () => ({ statusCode: 404, durationMs: 10 }));
    expect(service.status).toBe('healthy');
    service.nextCheckAt = new Date(0);
    await checkService('svc', async () => ({ statusCode: 200, durationMs: 10 }));
    expect(incidents).toHaveLength(0);
    service.nextCheckAt = new Date(0);
    await checkService('svc', async () => ({ statusCode: 200, durationMs: 10 }));
    expect(service.status).toBe('down');
    expect(incidents).toHaveLength(1);
  });
  it('creates latency alerts and respects the check lease', async () => {
    const checker = vi.fn(async () => ({ statusCode: 200, durationMs: 150 }));
    await Promise.all([checkService('svc', checker), checkService('svc', checker)]);
    expect(checker).toHaveBeenCalledOnce(); expect(service.status).toBe('degraded'); expect(incidents[0].kind).toBe('latency');
  });
  it('discards results when monitoring configuration changes in flight', async () => {
    await checkService('svc', async () => { service.endpoint = 'https://changed.example'; return { statusCode: 200, durationMs: 10 }; });
    expect(logs).toHaveLength(0); expect(service.status).toBe('unknown');
  });
  it('rejects private endpoints and unsafe ports before making requests', async () => {
    await expect(probe('http://127.0.0.1')).rejects.toThrow('public IPv4');
    await expect(probe('http://example.com:8080')).rejects.toThrow('ports 80/443');
  });
  it('bounds retention deletes and preserves open incidents', async () => {
    const stop = startWorker();
    await stop();
    expect(mock.requestLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 5000, where: { createdAt: { lt: expect.any(Date) } } }));
    expect(mock.requestLog.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['expired-log'] } } });
    expect(mock.incident.deleteMany).toHaveBeenCalledWith({ where: { resolvedAt: { lt: expect.any(Date) } } });
    expect(mock.session.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: expect.any(Date) } } });
  });
});
