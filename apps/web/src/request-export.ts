import type { Page, RequestLog, WorkspaceRequest } from './workspace';

const pageSize = 100;
export const exportLimit = 1000;

function csvField(value: string | number) {
  if (typeof value === 'number') return String(value);
  const safe = /^[\t\r\n]|^[\s\uFEFF]*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export async function exportRequests(request: WorkspaceRequest, filters: URLSearchParams, signal: AbortSignal) {
  const query = new URLSearchParams(filters);
  query.set('limit', String(pageSize));
  const rows: Array<Array<string | number>> = [['Recorded at (UTC)', 'Service', 'Method', 'Path', 'Status code', 'Latency (ms)']];
  let truncated = false;

  for (let offset = 0; offset < exportLimit; offset += pageSize) {
    signal.throwIfAborted();
    const page = await request<Page<RequestLog>>('/api/requests?' + query, { signal });
    for (const log of page.items) {
      rows.push([log.createdAt, log.service.name, log.method, log.path, log.statusCode, log.durationMs]);
    }
    truncated = page.nextCursor !== null;
    if (!page.nextCursor) break;
    query.set('cursor', page.nextCursor);
  }

  signal.throwIfAborted();
  const count = rows.length - 1;
  if (!count) return { count, truncated };

  const csv = '\uFEFF' + rows.map(row => row.map(csvField).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pulseboard-requests-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { count, truncated };
}
