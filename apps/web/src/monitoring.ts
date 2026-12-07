import { MonitoringClient } from '@monitor/sdk';
const API = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';
export function createMonitoringClient(serviceId: string, workspaceId: string | null = null) {
  return new MonitoringClient({ retries: 2, timeoutMs: 10000,
    onRequest: async metrics => {
      try {
        await fetch(`${API}/api/requests`, { method: 'POST', credentials: 'include', keepalive: true,
          headers: { 'Content-Type': 'application/json', ...(workspaceId ? { 'X-Pulseboard-Workspace': workspaceId } : {}) }, signal: AbortSignal.timeout(5000),
          body: JSON.stringify({ serviceId, method: metrics.method, path: new URL(metrics.url, location.origin).pathname, statusCode: metrics.statusCode, durationMs: metrics.durationMs }) });
      } catch { /* Reporting is best-effort and must never recurse. */ }
    }
  });
}
