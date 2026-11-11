import { describe, expect, it, vi } from 'vitest';
import { MonitoringClient } from './index.js';
describe('MonitoringClient cancellation and retries', () => {
  it('never fetches when the caller already aborted', async () => {
    const controller = new AbortController(); controller.abort();
    const fetchImpl = vi.fn();
    await expect(new MonitoringClient({ fetchImpl }).request('https://example.com', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('stops a pending retry delay when cancelled', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn().mockResolvedValue(new Response('', { status: 503 }));
    const promise = new MonitoringClient({ fetchImpl, baseDelayMs: 10000 }).request('https://example.com', { signal: controller.signal });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it('enforces timeouts without retrying an aborted attempt', async () => {
    const fetchImpl = vi.fn((_url, init) => new Promise<Response>((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))));
    await expect(new MonitoringClient({ fetchImpl, timeoutMs: 5 }).request('https://example.com')).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it('does not leak an earlier HTTP code after a final network failure', async () => {
    const onRequest = vi.fn();
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 })).mockRejectedValueOnce(new Error('network'));
    await expect(new MonitoringClient({ fetchImpl, onRequest, retries: 1, baseDelayMs: 0 }).request('https://example.com')).rejects.toThrow('network');
    expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 0, success: false }));
  });
});
