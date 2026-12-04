import type { Incident, MetricPoint, Overview, Page, Range, ReliabilityService, RequestLog, Service, WorkspaceRequest } from './workspace';

export const demoEmail = 'demo@pulseboard.example';
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const windows: Record<Range, number> = { '1h': hour, '24h': day, '7d': 7 * day, '30d': 30 * day };
const methods = ['GET', 'POST', 'GET', 'CHECK', 'GET', 'PATCH', 'GET'];
const paths = ['/v1/users', '/v1/payments', '/v1/events', '/health', '/v1/search', '/v1/settings', '/v1/products'];
type SampleLog = RequestLog & { serviceId: string; time: number };
type SampleIncident = Incident & { serviceId: string };

function page<T>(items: T[], query: URLSearchParams): Page<T> {
  const offset = Number(query.get('cursor')) || 0;
  const next = offset + (Number(query.get('limit')) || 25);
  return { items: items.slice(offset, next), nextCursor: next < items.length ? String(next) : null };
}

export function createDemoRequest(): WorkspaceRequest {
  const now = Date.now();
  const timestamp = (ago: number) => new Date(now - ago).toISOString();
  let services: Service[] = [
    { id: 'gateway', name: 'API Gateway', endpoint: 'https://api.example.com/health', status: 'healthy', availabilityTargetBps: 9900 },
    { id: 'payments', name: 'Payments API', endpoint: 'https://payments.example.com/health', status: 'healthy', availabilityTargetBps: 9950 },
    { id: 'identity', name: 'Identity Service', endpoint: 'https://identity.example.com/health', status: 'degraded', availabilityTargetBps: 9990 },
    { id: 'webhooks', name: 'Webhooks', endpoint: 'https://hooks.example.com/health', status: 'healthy', availabilityTargetBps: 9850 },
  ].map((service, index) => ({ ...service, monitoringEnabled: true, intervalSeconds: 60, latencyThresholdMs: 400, lastCheckedAt: timestamp((index + 1) * 9_000) }));

  let incidents: SampleIncident[] = [
    { id: 'latency', serviceId: 'identity', kind: 'latency', message: 'Response latency exceeded 400 ms', openedAt: timestamp(27 * minute), resolvedAt: null, acknowledgedAt: null, service: { name: 'Identity Service' } },
    { id: 'downtime', serviceId: 'payments', kind: 'downtime', message: 'Endpoint returned HTTP 503', openedAt: timestamp(4 * hour), resolvedAt: timestamp(3.5 * hour), acknowledgedAt: timestamp(3.75 * hour), service: { name: 'Payments API' } },
  ];

  let logs: SampleLog[] = [];
  let seed = 73;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const sampleInterval = 45_000;
  for (let index = 0; index < 30 * day / sampleInterval; index++) {
    const traffic = .73 + .18 * Math.sin(index / 170) + .07 * Math.sin(index / 48);
    if (random() > traffic) continue;
    const service = services[Math.floor(random() * services.length)];
    const route = Math.floor(random() * paths.length);
    const wave = 18 * Math.sin(index / 92) + 15 * Math.sin(index / 31) + 22 * Math.sin(index / 270);
    const spike = Math.max(0, 1 - Math.abs(index % 1240 - 480) / 85) * 110;
    const durationMs = Math.round(110 + wave + spike + 46 * random() + (service.id === 'identity' && index < 28 ? 245 : 0));
    const time = now - (index + 0.5) * sampleInterval;
    logs.push({ id: `sample-${index}`, serviceId: service.id, service: { name: service.name }, method: methods[route], path: paths[route], statusCode: random() < 0.008 ? 503 : route === 1 ? 201 : 200, durationMs, time, createdAt: new Date(time).toISOString() });
  }

  let nextId = 0;
  return async <T>(path: string, init: RequestInit = {}) => {
    const url = new URL(path, 'https://pulseboard.example');
    const [, , resource, id, action] = url.pathname.split('/');
    const query = url.searchParams;
    const method = init.method ?? 'GET';
    const selected = query.get('serviceId');
    const search = query.get('search')?.toLowerCase() ?? '';
    const range = (query.get('range') ?? '24h') as Range;
    const since = now - windows[range];
    const matchesService = (item: { serviceId: string }) => !selected || item.serviceId === selected;
    let result: unknown;

    if (resource === 'services') {
      if (method === 'GET') {
        result = page(services.filter(service => service.name.toLowerCase().includes(search) || service.endpoint.toLowerCase().includes(search)), query);
      } else if (method === 'DELETE') {
        services = services.filter(service => service.id !== id);
        incidents = incidents.filter(incident => incident.serviceId !== id);
        logs = logs.filter(log => log.serviceId !== id);
      } else if (action === 'key') {
        result = { key: `demo_${crypto.randomUUID().replaceAll('-', '')}` };
      } else if (action === 'check') {
        const service = services.find(item => item.id === id);
        if (!service?.monitoringEnabled) throw new Error('Enable monitoring first.');
        const time = Date.now();
        const createdAt = new Date(time).toISOString();
        const sample: SampleLog = { id: 'check-' + ++nextId, serviceId: service.id, service: { name: service.name }, method: 'CHECK', path: new URL(service.endpoint).pathname, statusCode: 200, durationMs: 132, time, createdAt };
        logs = [sample, ...logs];
        services = services.map(item => item.id === id ? { ...item, status: 'healthy', lastCheckedAt: createdAt } : item);
        incidents = incidents.map(incident => incident.serviceId === id && !incident.resolvedAt ? { ...incident, resolvedAt: createdAt } : incident);
      } else {
        const previous = services.find(service => service.id === id);
        const fields = { availabilityTargetBps: 9990, ...previous, ...JSON.parse(String(init.body)) } as Pick<Service, 'name' | 'endpoint' | 'monitoringEnabled' | 'intervalSeconds' | 'latencyThresholdMs' | 'availabilityTargetBps'>;
        if (services.some(service => service.id !== id && service.name.toLowerCase() === fields.name.trim().toLowerCase())) throw new Error('A service with this name already exists.');
        if (!['http:', 'https:'].includes(new URL(fields.endpoint).protocol)) throw new Error('Use an HTTP or HTTPS endpoint.');
        const reset = previous?.endpoint !== fields.endpoint || previous?.monitoringEnabled !== fields.monitoringEnabled;
        const service: Service = { ...fields, name: fields.name.trim(), id: id ?? `demo-${++nextId}`, status: reset ? 'unknown' : previous?.status ?? 'unknown', lastCheckedAt: reset ? null : previous?.lastCheckedAt ?? null };
        services = previous ? services.map(item => item.id === id ? service : item) : [...services, service];
        if (previous) {
          logs = logs.map(log => log.serviceId === id ? { ...log, service: { name: service.name } } : log);
          const resolveIncidents = previous.endpoint !== fields.endpoint || !fields.monitoringEnabled;
          incidents = incidents.map(incident => incident.serviceId === id ? { ...incident, service: { name: service.name }, resolvedAt: incident.resolvedAt ?? (resolveIncidents ? new Date().toISOString() : null) } : incident);
        }
        result = service;
      }
    } else if (resource === 'reliability') {
      const reports = services.filter(service => !selected || service.id === selected).map(({ id, name, monitoringEnabled, availabilityTargetBps }): ReliabilityService => ({ id, name, monitoringEnabled, availabilityTargetBps, totalChecks: 0, failedChecks: 0 }));
      const byId = new Map(reports.map(report => [report.id, report]));
      for (const log of logs) {
        const report = byId.get(log.serviceId);
        if (!report || log.method !== 'CHECK' || log.time < since) continue;
        report.totalChecks++;
        if (log.statusCode < 200 || log.statusCode >= 400) report.failedChecks++;
      }
      result = page(reports, query);
    } else if (resource === 'incidents') {
      if (method === 'PATCH') incidents = incidents.map(incident => incident.id === id ? { ...incident, acknowledgedAt: new Date().toISOString() } : incident);
      else result = page(incidents.filter(incident => matchesService(incident) && (!query.has('open') || !incident.resolvedAt)), query);
    } else if (resource === 'requests') {
      const status = query.get('status');
      result = page(logs.filter(log => log.time >= since && matchesService(log) && log.path.includes(search) && (status === 'errors' ? log.statusCode >= 400 : status !== 'checks' || log.method === 'CHECK')), query);
    } else if (resource === 'overview') {
      const samples = logs.filter(log => log.time >= since && matchesService(log));
      const durations = samples.map(log => log.durationMs).sort((a, b) => a - b);
      const checks = samples.filter(log => log.method === 'CHECK');
      const errors = samples.filter(log => log.statusCode >= 400).length;
      const bucketSize = range === '1h' ? minute : range === '24h' ? hour : day;
      const buckets = new Map<number, { total: number; count: number }>();
      for (const log of samples) {
        const time = Math.floor(log.time / bucketSize) * bucketSize;
        const bucket = buckets.get(time) ?? { total: 0, count: 0 };
        bucket.total += log.durationMs;
        bucket.count++;
        buckets.set(time, bucket);
      }
      const chart: MetricPoint[] = [...buckets].reverse().map(([time, bucket]) => ({ timestamp: new Date(time).toISOString(), latency: Math.round(bucket.total / bucket.count), requests: bucket.count }));
      result = {
        services: services.filter(service => !selected || service.id === selected).length,
        totalRequests: samples.length,
        avgLatencyMs: Math.round(durations.reduce((sum, duration) => sum + duration, 0) / (samples.length || 1)),
        errorRate: samples.length ? Number((errors * 100 / samples.length).toFixed(2)) : 0,
        recentP95Ms: durations[Math.ceil(durations.length * .95) - 1] ?? 0,
        recentP99Ms: durations[Math.ceil(durations.length * .99) - 1] ?? 0,
        uptimePercent: checks.length ? Number((checks.filter(check => check.statusCode < 400).length * 100 / checks.length).toFixed(2)) : null,
        openIncidents: incidents.filter(incident => matchesService(incident) && !incident.resolvedAt).length,
        chart,
      } satisfies Overview;
    }
    return result as T;
  };
}
