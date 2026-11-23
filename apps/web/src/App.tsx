import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import { createMonitoringClient } from './monitoring';
const LatencyChart = lazy(() => import('./LatencyChart'));
const API = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';
type Service = { id: string; name: string; endpoint: string; status: string; monitoringEnabled: boolean; intervalSeconds: number; latencyThresholdMs: number; lastCheckedAt: string | null };
type Log = { id: string; method: string; path: string; statusCode: number; durationMs: number; createdAt: string; service: { name: string } };
type Incident = { id: string; kind: string; message: string; openedAt: string; resolvedAt: string | null; acknowledgedAt: string | null; service: { name: string } };
type Page<T> = { items: T[]; nextCursor: string | null };
type Overview = { services: number; totalRequests: number; avgLatencyMs: number; errorRate: number; recentP95Ms: number; recentP99Ms: number; uptimePercent: number | null; openIncidents: number; chart: { timestamp: string; latency: number; requests: number }[] };
type View = 'Overview' | 'Services' | 'Request logs' | 'Incidents';
const emptyPage = { items: [], nextCursor: null };
async function api<T>(path: string, init: RequestInit = {}, serviceId = ''): Promise<T> {
  const deadline = AbortSignal.timeout(15000);
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  const options: RequestInit = { ...init, signal, credentials: 'include', headers: { 'Content-Type': 'application/json', ...init.headers } };
  const response = serviceId ? await createMonitoringClient(serviceId).request(`${API}${path}`, options) : await fetch(`${API}${path}`, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
    throw new Error(response.status === 401 && path !== '/api/auth/login' ? 'Session expired. Sign in again.' : body.error ?? `HTTP ${response.status}`);
  }
  return response.status === 204 ? undefined as T : response.json();
}
const defaultForm = { name: '', endpoint: '', monitoringEnabled: false, intervalSeconds: 60, latencyThresholdMs: 1000 };
export default function App() {
  const [user, setUser] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [signupEnabled, setSignupEnabled] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [view, setView] = useState<View>('Overview');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connected, setConnected] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [services, setServices] = useState<Page<Service>>(emptyPage);
  const [options, setOptions] = useState<Service[]>([]);
  const [logs, setLogs] = useState<Page<Log>>(emptyPage);
  const [incidents, setIncidents] = useState<Page<Incident>>(emptyPage);
  const [range, setRange] = useState('24h');
  const [serviceId, setServiceId] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [cursor, setCursor] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [monitorId, setMonitorId] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(defaultForm);
  const [newKey, setNewKey] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<{ email: string }>('/api/auth/me', { signal: controller.signal }).then(result => setUser(result.email)).catch(() => {}),
      api<{ signupEnabled: boolean }>('/api/auth/config', { signal: controller.signal }).then(result => setSignupEnabled(result.signupEnabled)).catch(() => {})
    ]).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      setBusy(true);
      const filters = new URLSearchParams({ range, ...(serviceId ? { serviceId } : {}) });
      const paging = new URLSearchParams({ search, ...(cursor ? { cursor } : {}) });
      try {
        const [o, s, choices, l, i] = await Promise.all([
          api<Overview>(`/api/overview?${filters}`, { signal: controller.signal }, monitorId),
          api<Page<Service>>(`/api/services?${view === 'Services' ? paging : ''}`, { signal: controller.signal }),
          api<Page<Service>>('/api/services?limit=100', { signal: controller.signal }),
          view === 'Request logs' ? api<Page<Log>>(`/api/requests?${filters}&${paging}&status=${status}`, { signal: controller.signal }) : Promise.resolve(emptyPage as Page<Log>),
          api<Page<Incident>>(`/api/incidents?${view === 'Incidents' ? paging : 'open=true'}${serviceId ? `&serviceId=${encodeURIComponent(serviceId)}` : ''}`, { signal: controller.signal })
        ]);
        if (controller.signal.aborted) return;
        setOverview(o); setServices(s); setOptions(choices.items); setLogs(l); setIncidents(i); setConnected(true); setError('');
      } catch (e) {
        if (!controller.signal.aborted) { setConnected(false); setError(e instanceof Error ? e.message : 'Unable to load data'); }
      } finally {
        if (!controller.signal.aborted) { setBusy(false); timer = setTimeout(() => void load(), 15000); }
      }
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [user, view, range, serviceId, search, status, cursor, refresh, monitorId]);
  const reload = useCallback(() => setRefresh(v => v + 1), []);
  async function login(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError('');
    try { const result = await api<{ email: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }); setUser(result.email); setPassword(''); }
    catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }
  async function signup(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const result = await api<{ email: string }>('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password }) });
      setUser(result.email); setPassword('');
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }
  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); setUser(null); setOverview(null); setServices(emptyPage); setOptions([]); setLogs(emptyPage); setIncidents(emptyPage); setNewKey(null); setMonitorId(''); setConnected(false); setError(''); }
    catch (e) { setError((e as Error).message); }
  }
  async function mutate(action: () => Promise<unknown>, message: string) {
    setSaving(true); setError('');
    try { await action(); setNotice(message); reload(); return true; }
    catch (e) { setError((e as Error).message); return false; }
    finally { setSaving(false); }
  }
  async function saveService(event: FormEvent) {
    event.preventDefault();
    const ok = await mutate(() => api(`/api/services${editing ? `/${editing}` : ''}`, { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(form) }), editing ? 'Service updated' : 'Service created');
    if (ok) { setShowForm(false); setForm(defaultForm); setEditing(null); }
  }
  function navigate(next: View) { setView(next); setCursor(''); setSearch(''); setNotice(''); }
  if (checking) return <main className="login"><p>Checking session…</p></main>;
  if (!user) return <main className="login"><form className="panel login-form" onSubmit={event => void (authMode === 'signin' ? login(event) : signup(event))}><h1>Pulseboard</h1><p>{authMode === 'signin' ? 'Sign in to your monitoring workspace.' : 'Create your monitoring workspace.'}</p>{error && <p role="alert" className="bad">{error}</p>}<label>Email<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)}/></label><label>Password<input type="password" autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'} minLength={authMode === 'signup' ? 12 : undefined} required value={password} onChange={e => setPassword(e.target.value)}/></label>{authMode === 'signup' && <p className="auth-help">Use at least 12 characters. You will be signed in immediately.</p>}<button className="primary" disabled={saving}>{saving ? 'Please wait…' : authMode === 'signin' ? 'Sign in' : 'Create account'}</button>{signupEnabled && <button type="button" className="auth-switch" onClick={() => { setAuthMode(mode => mode === 'signin' ? 'signup' : 'signin'); setError(''); setPassword(''); }}>{authMode === 'signin' ? 'Create an account' : 'Already have an account? Sign in'}</button>}</form></main>;
  const currentPage = view === 'Services' ? services : view === 'Request logs' ? logs : incidents;
  return <div className="shell"><aside className="sidebar"><div className="brand">pulseboard.</div><nav aria-label="Main navigation">{(['Overview', 'Services', 'Request logs', 'Incidents'] as View[]).map(item => <button key={item} className={`nav-item ${item === view ? 'selected' : ''}`} onClick={() => navigate(item)}>{item}</button>)}</nav><div className="sidebar-bottom">{user}<button onClick={() => void logout()}>Sign out</button></div></aside><main className="main">
    <header className="topbar"><strong>{view}</strong><div className="top-right"><span role="status" className={connected ? 'good' : 'bad'}>{connected ? 'Connected to API' : busy ? 'Connecting…' : 'API unavailable'}</span><button onClick={reload} disabled={busy}>Refresh data</button></div></header>
    <div className="mobile-nav">{(['Overview', 'Services', 'Request logs', 'Incidents'] as View[]).map(item => <button key={item} onClick={() => navigate(item)}>{item}</button>)}<button onClick={() => void logout()}>Sign out</button></div>
    <div className="content"><div className="heading"><div><div className="eyebrow">MONITORING WORKSPACE</div><h1>{view === 'Overview' ? 'API Overview' : view}</h1><p>Availability, request activity, and incidents.</p></div><button className="primary" onClick={() => { setForm(defaultForm); setEditing(null); setShowForm(true); }}>Add service</button></div>
    {error && <div className="error" role="alert">{error}<button onClick={reload}>Retry</button>{error.includes('Session expired') && <button onClick={() => void logout()}>Sign in again</button>}</div>}
    {notice && <p className="notice" role="status">{notice}<button onClick={() => setNotice('')}>Dismiss</button></p>}
    {newKey && <section role="dialog" aria-modal="true" aria-label="New ingestion key" className="panel key-dialog"><h2>Save your ingestion key</h2><p>Shown once. Rotating a key revokes its predecessor. Send it in Authorization: Bearer with POST /api/requests.</p><code>{newKey}</code><button onClick={() => setNewKey(null)}>Close key</button></section>}
    {showForm && <form className="service-form" onSubmit={event => void saveService(event)}><label>Service name<input required minLength={2} maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/></label><label>Endpoint URL<input type="url" required maxLength={500} value={form.endpoint} onChange={e => setForm({ ...form, endpoint: e.target.value })}/></label><label>Check interval (seconds)<input type="number" min={30} max={86400} required value={form.intervalSeconds} onChange={e => setForm({ ...form, intervalSeconds: Number(e.target.value) })}/></label><label>Latency alert (ms)<input type="number" min={50} max={60000} required value={form.latencyThresholdMs} onChange={e => setForm({ ...form, latencyThresholdMs: Number(e.target.value) })}/></label><label className="checkbox"><input type="checkbox" checked={form.monitoringEnabled} onChange={e => setForm({ ...form, monitoringEnabled: e.target.checked })}/>Enable endpoint checks</label><button className="primary" disabled={saving}>Save service</button><button type="button" onClick={() => setShowForm(false)}>Cancel</button></form>}
    <div className="filters"><label>Time range<select value={range} onChange={e => { setRange(e.target.value); setCursor(''); }}>{['1h', '24h', '7d', '30d'].map(value => <option key={value}>{value}</option>)}</select></label><label>Service filter<select value={serviceId} onChange={e => { setServiceId(e.target.value); setCursor(''); }}><option value="">All services</option>{options.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{(view === 'Services' || view === 'Request logs') && <label>Search<input value={search} onChange={e => { setSearch(e.target.value); setCursor(''); }} placeholder={view === 'Services' ? 'Service name' : 'Request path'}/></label>}{view === 'Request logs' && <label>Request type<select value={status} onChange={e => { setStatus(e.target.value); setCursor(''); }}><option value="all">All requests</option><option value="errors">Errors</option><option value="checks">Endpoint checks</option></select></label>}</div>
    {view === 'Overview' && <><div className="monitor-control"><label>Track dashboard requests under <select value={monitorId} onChange={e => setMonitorId(e.target.value)}><option value="">Off</option>{options.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label><span>Dashboard instrumentation is separate from endpoint checks.</span></div><div className="stats"><Stat label="Total services" value={overview?.services}/><Stat label="Requests in range" value={overview?.totalRequests}/><Stat label="Average latency" value={overview ? `${overview.avgLatencyMs} ms` : undefined}/><Stat label="Error rate" value={overview ? `${overview.errorRate}%` : undefined}/><Stat label="Check availability" value={overview?.uptimePercent == null ? 'No checks yet' : `${overview.uptimePercent}%`}/><Stat label="Open incidents" value={overview?.openIncidents}/></div><p className="latency-note">Selected {range}: p95 {overview?.recentP95Ms ?? 0} ms · p99 {overview?.recentP99Ms ?? 0} ms. Availability is the percentage of successful checks. Refreshes after each load, every 15 seconds.</p><section className="panel"><div className="panel-heading"><h2>Request latency over time</h2></div><div className="chart-wrap">{overview?.chart.length ? <Suspense fallback={<p>Loading chart…</p>}><LatencyChart points={overview.chart}/></Suspense> : <p className="empty-table">No requests in this time range.</p>}</div></section></>}
    {view === 'Services' && <section className="panel table-scroll"><table><thead><tr><th>Name / endpoint</th><th>Status</th><th>Last checked</th><th>Actions</th></tr></thead><tbody>{services.items.map(service => <tr key={service.id}><td><strong>{service.name}</strong><div className="endpoint">{service.endpoint}</div></td><td>{service.monitoringEnabled ? service.status : 'Checks off'}</td><td>{service.lastCheckedAt ? new Date(service.lastCheckedAt).toLocaleString() : 'Never'}</td><td className="actions"><button disabled={saving} onClick={() => { setEditing(service.id); setForm({ name: service.name, endpoint: service.endpoint, monitoringEnabled: service.monitoringEnabled, intervalSeconds: service.intervalSeconds, latencyThresholdMs: service.latencyThresholdMs }); setShowForm(true); }}>Edit</button><button disabled={saving || !service.monitoringEnabled} onClick={() => void mutate(() => api(`/api/services/${service.id}/check`, { method: 'POST', body: '{}' }), 'Check requested; scheduled checks respect the interval')}>Check</button><button disabled={saving} onClick={() => { if (confirm('Rotate the ingestion key? The previous key will stop working.')) void mutate(async () => { const result = await api<{ key: string }>(`/api/services/${service.id}/key`, { method: 'POST', body: '{}' }); setNewKey(result.key); }, 'Key rotated'); }}>Rotate key</button><button disabled={saving} onClick={() => { if (confirm(`Delete ${service.name} and all its request logs and incidents?`)) void mutate(async () => { await api(`/api/services/${service.id}`, { method: 'DELETE' }); if (monitorId === service.id) setMonitorId(''); if (serviceId === service.id) setServiceId(''); }, 'Service deleted'); }}>Delete</button></td></tr>)}{!services.items.length && <tr><td colSpan={4} className="empty-table">No services found. Add a service to get started.</td></tr>}</tbody></table></section>}
    {view === 'Request logs' && <section className="panel table-scroll"><table><thead><tr><th>Service</th><th>Method</th><th>Path</th><th>Status</th><th>Latency</th><th>Time</th></tr></thead><tbody>{logs.items.map(log => <tr key={log.id}><td>{log.service.name}</td><td>{log.method}</td><td>{log.path}</td><td className={log.statusCode === 0 || log.statusCode >= 400 ? 'bad' : 'good'}>{log.statusCode || 'Network error'}</td><td>{log.durationMs} ms</td><td>{new Date(log.createdAt).toLocaleString()}</td></tr>)}{!logs.items.length && <tr><td colSpan={6} className="empty-table">No recorded requests match these filters.</td></tr>}</tbody></table></section>}
    {(view === 'Incidents' || view === 'Overview') && <section className="panel table-scroll"><div className="panel-heading"><h2>{view === 'Overview' ? 'Open alerts' : 'Incident history'}</h2></div><table><thead><tr><th>Service</th><th>Incident</th><th>Opened</th><th>Status</th><th>Action</th></tr></thead><tbody>{incidents.items.map(incident => <tr key={incident.id}><td>{incident.service.name}</td><td>{incident.message}</td><td>{new Date(incident.openedAt).toLocaleString()}</td><td>{incident.resolvedAt ? `Resolved ${new Date(incident.resolvedAt).toLocaleString()}` : 'Open'}</td><td>{incident.acknowledgedAt ? 'Acknowledged' : <button disabled={saving} onClick={() => void mutate(() => api(`/api/incidents/${incident.id}/acknowledge`, { method: 'PATCH', body: '{}' }), 'Incident acknowledged')}>Acknowledge</button>}</td></tr>)}{!incidents.items.length && <tr><td colSpan={5} className="empty-table">No incidents found.</td></tr>}</tbody></table></section>}
    {view !== 'Overview' && <div className="pagination"><button disabled={!cursor || busy} onClick={() => setCursor('')}>First page</button><button disabled={!currentPage.nextCursor || busy} onClick={() => setCursor(currentPage.nextCursor ?? '')}>Next page</button></div>}
    <footer>Pulseboard · Request metrics and public endpoint monitoring</footer></div></main></div>;
}
function Stat({ label, value }: { label: string; value?: string | number }) { return <div className="stat"><div className="stat-top">{label}</div><div className="stat-value">{value ?? '—'}</div></div>; }
