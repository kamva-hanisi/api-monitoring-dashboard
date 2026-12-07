import { createMonitoringClient } from './monitoring';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';
export const signupPasswordMinLength = 6;

export type Service = {
  id: string;
  name: string;
  endpoint: string;
  status: string;
  monitoringEnabled: boolean;
  intervalSeconds: number;
  latencyThresholdMs: number;
  expectedStatusCode?: number | null;
  failureThreshold?: number;
  availabilityTargetBps: number;
  lastCheckedAt: string | null;
};
export type RequestLog = { id: string; method: string; path: string; statusCode: number; durationMs: number; checkSucceeded?: boolean | null; createdAt: string; service: { name: string } };
export type Incident = { id: string; kind: string; message: string; openedAt: string; resolvedAt: string | null; acknowledgedAt: string | null; service: { name: string } };
export type Page<T> = { items: T[]; nextCursor: string | null };
export type ReliabilityService = Pick<Service, 'id' | 'name' | 'monitoringEnabled' | 'availabilityTargetBps'> & {
  totalChecks: number;
  failedChecks: number;
};
export type MetricPoint = { timestamp: string; latency: number; requests: number };
export type Overview = {
  services: number;
  totalRequests: number;
  avgLatencyMs: number;
  errorRate: number;
  recentP95Ms: number;
  recentP99Ms: number;
  uptimePercent: number | null;
  openIncidents: number;
  chart: MetricPoint[];
};

export const ranges = { '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days' };
export type Range = keyof typeof ranges;
export const defaultForm = { name: '', endpoint: '', monitoringEnabled: false, intervalSeconds: 60, latencyThresholdMs: 1000, expectedStatusCode: null as number | null, failureThreshold: 1 };
export const emptyPage = { items: [], nextCursor: null };
export const formatNumber = new Intl.NumberFormat().format;
const dateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const formatDate = (value: string) => dateFormatter.format(new Date(value));

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function api<T>(path: string, init: RequestInit = {}, serviceId = ''): Promise<T> {
  const deadline = AbortSignal.timeout(15000);
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const options: RequestInit = { ...init, signal, credentials: 'include', headers };
  const response = serviceId ? await createMonitoringClient(serviceId, headers.get('X-Pulseboard-Workspace')).request(`${API}${path}`, options) : await fetch(`${API}${path}`, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
    const message = response.status === 401 && !path.startsWith('/api/auth/') ? 'Session expired. Sign in again.' : body.error ?? `HTTP ${response.status}`;
    throw new ApiError(message, response.status);
  }
  return response.status === 204 ? undefined as T : response.json();
}

export type WorkspaceRequest = typeof api;
