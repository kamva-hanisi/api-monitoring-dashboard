export type RequestMetrics = { method: string; url: string; statusCode: number; durationMs: number; success: boolean; timestamp: string };
export type MonitoringOptions = { onRequest?: (metrics: RequestMetrics) => void | Promise<void>; retries?: number; baseDelayMs?: number; timeoutMs?: number; fetchImpl?: typeof fetch };
export class HttpStatusError extends Error {
  constructor(public readonly statusCode: number) { super(`HTTP ${statusCode}`); this.name = 'HttpStatusError'; }
}
function aborted(signal?: AbortSignal | null) { if (signal?.aborted) throw signal.reason ?? new DOMException('Request aborted', 'AbortError'); }
function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    try { aborted(signal); } catch (error) { reject(error); return; }
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(signal?.reason ?? new DOMException('Request aborted', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
export class MonitoringClient {
  constructor(private readonly options: MonitoringOptions = {}) {}
  async request(url: string, init: RequestInit = {}): Promise<Response> {
    const method = (init.method ?? 'GET').toUpperCase();
    const safeMethod = ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'].includes(method);
    const configured = this.options.retries ?? 2;
    const retries = safeMethod && Number.isFinite(configured) ? Math.min(5, Math.max(0, Math.floor(configured))) : 0;
    const timeoutMs = Math.min(120000, Math.max(1, this.options.timeoutMs ?? 10000));
    const fetcher = this.options.fetchImpl ?? fetch;
    const started = performance.now();
    let statusCode = 0;
    try {
      for (let attempt = 0; ; attempt++) {
        aborted(init.signal);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);
        const abort = () => controller.abort(init.signal?.reason);
        init.signal?.addEventListener('abort', abort, { once: true });
        let retryAfter = 0;
        try {
          statusCode = 0;
          const response = await fetcher(url, { ...init, signal: controller.signal });
          statusCode = response.status;
          if (![429, 502, 503, 504].includes(statusCode) || attempt >= retries) return response;
          const header = response.headers.get('Retry-After');
          if (header) retryAfter = /^\d+$/.test(header) ? Number(header) * 1000 : Math.max(0, Date.parse(header) - Date.now());
          await response.body?.cancel();
        } catch (error) {
          if (attempt >= retries || init.signal?.aborted || controller.signal.aborted) throw error;
        } finally {
          clearTimeout(timeout);
          init.signal?.removeEventListener('abort', abort);
        }
        const backoff = Math.min(30000, Math.max(0, this.options.baseDelayMs ?? 250) * 2 ** attempt);
        await delay(Math.min(30000, Math.max(backoff, retryAfter || 0)), init.signal);
      }
    } finally {
      const metric: RequestMetrics = { method, url, statusCode, durationMs: Math.round(performance.now() - started), success: statusCode >= 200 && statusCode < 400, timestamp: new Date().toISOString() };
      try { void Promise.resolve(this.options.onRequest?.(metric)).catch(() => {}); } catch { /* Reporting must not affect the original request. */ }
    }
  }
}
