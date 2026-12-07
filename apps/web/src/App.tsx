import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { Activity, CalendarDays, ChartNoAxesCombined, ChevronDown, CircleAlert, CircleCheck, Download, FlaskConical, Layers3, LogOut, Pause, Play, Plus, RefreshCw, Search, Server, X } from 'lucide-react';
import { createDemoRequest, demoEmail } from './demo';
import ReliabilityReport from './ReliabilityReport';
import { exportLimit, exportRequests } from './request-export';
import { AuthArtwork, Badge, Brand, connectionIcons, Dialog, Empty, IncidentTable, KeyContent, OverviewStats, PasswordField, ServiceHealth, serviceState, workspaceIcons } from './WorkspaceUi';
import { api, ApiError, defaultForm, emptyPage, formatDate, formatNumber, ranges, signupPasswordMinLength, type Incident, type Overview, type Page, type Range, type ReliabilityService, type RequestLog, type Service, type WorkspaceRequest } from './workspace';
import type { ChartMetric } from './LatencyChart';

const LatencyChart = lazy(() => import('./LatencyChart'));
const Settings = lazy(() => import('./Settings'));
const views = ['Overview', 'Services', 'Reliability', 'Request logs', 'Incidents', 'Settings'] as const;
type View = (typeof views)[number];
type Workspace = { id: string; name: string; role: 'owner' | 'editor' | 'viewer' };
const descriptions: Record<View, string> = {
  Overview: 'Track API performance, availability, and incidents.',
  Services: 'Manage endpoints, scheduled checks, and ingestion keys.',
  Reliability: 'Track availability targets and error budgets across your services.',
  'Request logs': 'Inspect response codes, timing, and endpoint check results.',
  Incidents: 'Review alerts, acknowledge issues, and track recoveries.',
  Settings: 'Manage account access, alerts, maintenance, and publishing.',
};
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';
const authPaths = { signin: '/sign-in', signup: '/sign-up' } as const;
type AuthMode = keyof typeof authPaths;

function authModeFromLocation(): AuthMode {
  return window.location.pathname.replace(/\/+$/, '') === authPaths.signup ? 'signup' : 'signin';
}

function logQuery(range: Range, serviceId: string, search: string, status: string, cursor?: string) {
  return new URLSearchParams({ range, search, status, ...(serviceId ? { serviceId } : {}), ...(cursor ? { cursor } : {}) });
}

export default function App() {
  const [demo, setDemo] = useState(() => new URLSearchParams(window.location.search).get('demo') === '1' ? createDemoRequest() : null);
  const [user, setUser] = useState<string | null>(null);
  const [checking, setChecking] = useState(!demo);
  const [signupEnabled, setSignupEnabled] = useState<boolean | null>(null);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [workspaceRefresh, setWorkspaceRefresh] = useState(0);
  const [inviteToken, setInviteToken] = useState(() => new URLSearchParams(location.hash.slice(1)).get('invite') ?? '');
  const [authMode, setAuthMode] = useState(authModeFromLocation);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [view, setView] = useState<View>('Overview');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [paused, setPaused] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportController = useRef<AbortController | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [services, setServices] = useState<Page<Service>>(emptyPage);
  const [options, setOptions] = useState<Service[]>([]);
  const [logs, setLogs] = useState<Page<RequestLog>>(emptyPage);
  const [reliability, setReliability] = useState<Page<ReliabilityService>>(emptyPage);
  const [incidents, setIncidents] = useState<Page<Incident>>(emptyPage);
  const [range, setRange] = useState<Range>('24h');
  const [reportRange, setReportRange] = useState<Range>('30d');
  const [serviceId, setServiceId] = useState('');
  const [search, setSearch] = useState('');
  const [requestStatus, setRequestStatus] = useState('all');
  const [openOnly, setOpenOnly] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [monitorId, setMonitorId] = useState('');
  const [metric, setMetric] = useState<ChartMetric>('latency');
  const [editing, setEditing] = useState<Service | null>(null);
  const [target, setTarget] = useState<ReliabilityService | null>(null);
  const [targetPercent, setTargetPercent] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(defaultForm);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const request = useMemo<WorkspaceRequest>(() => {
    if (demo) return demo;
    if (!workspaceId) return api;
    return <T,>(path: string, init: RequestInit = {}, serviceId = '') => {
      const headers = new Headers(init.headers);
      headers.set('X-Pulseboard-Workspace', workspaceId);
      return api<T>(path, { ...init, headers }, serviceId);
    };
  }, [demo, workspaceId]);
  const workspaceRole = workspaces.find(item => item.id === workspaceId)?.role ?? (workspaceId ? 'viewer' : 'owner');
  const canWrite = workspaceRole !== 'viewer';
  const account = demo ? demoEmail : user;
  const cursor = cursors.at(-1);
  const reload = () => setRefresh(value => value + 1);

  useEffect(() => {
    function syncAuthLocation() {
      const url = new URL(window.location.href);
      const path = url.pathname.replace(/\/+$/, '');
      if (account && !demo && (path === authPaths.signin || path === authPaths.signup)) {
        url.pathname = '/';
        window.history.replaceState(null, '', url);
      } else if (!account && !checking && !path) {
        url.pathname = authPaths.signin;
        window.history.replaceState(null, '', url);
      }
      if (!account) setAuthMode(authModeFromLocation());
    }

    function restoreAuthPage() {
      syncAuthLocation();
      if (!account) {
        setPassword('');
        setActionError('');
      }
    }

    syncAuthLocation();
    window.addEventListener('popstate', restoreAuthPage);
    return () => window.removeEventListener('popstate', restoreAuthPage);
  }, [account, checking, demo]);

  useEffect(() => {
    document.title = account || checking ? 'Pulseboard | API Monitoring' : `${authMode === 'signup' ? 'Sign up' : 'Sign in'} | Pulseboard`;
  }, [account, authMode, checking]);

  useEffect(() => () => exportController.current?.abort(), []);

  useEffect(() => {
    if (!account || demo || paused || busy) return;
    const timer = setTimeout(() => setRefresh(value => value + 1), 15000);
    return () => clearTimeout(timer);
  }, [account, demo, paused, busy, lastUpdated]);

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    void Promise.all([
      api<{ email: string }>('/api/auth/me', { signal: controller.signal }).then(result => {
        if (!controller.signal.aborted) setUser(result.email);
      }).catch(() => {}),
      api<{ signupEnabled: boolean; accountEmailEnabled?: boolean }>('/api/auth/config', { signal: controller.signal }).then(result => {
        if (!controller.signal.aborted) {
          setSignupEnabled(typeof result.signupEnabled === 'boolean' ? result.signupEnabled : null);
          setEmailEnabled(result.accountEmailEnabled === true);
        }
      }).catch(() => {
        if (!controller.signal.aborted) { setSignupEnabled(null); setEmailEnabled(false); }
      })
    ]).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [demo]);

  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    const init = { signal: controller.signal };
    const filters = new URLSearchParams({ range, ...(serviceId ? { serviceId } : {}) });
    const paging = new URLSearchParams({ search, ...(cursor ? { cursor } : {}) });
    const objectives = new URLSearchParams({ range: reportRange, limit: '12', ...(serviceId ? { serviceId } : {}), ...(cursor ? { cursor } : {}) });
    const alerts = new URLSearchParams({
      ...(serviceId ? { serviceId } : {}),
      ...(view === 'Overview' || openOnly ? { open: 'true' } : {}),
      ...(view === 'Incidents' && cursor ? { cursor } : {}),
      ...(view === 'Overview' ? { limit: '4' } : {}),
    });

    async function load() {
      setBusy(true);
      try {
        const [summary, servicePage, choices, logPage, incidentPage, reportPage] = await Promise.all([
          view === 'Overview' ? request<Overview>('/api/overview?' + filters, init, monitorId) : null,
          view === 'Services' ? request<Page<Service>>('/api/services?' + paging, init, monitorId) : null,
          view !== 'Services' ? request<Page<Service>>('/api/services?limit=100', init) : null,
          view === 'Request logs' ? request<Page<RequestLog>>('/api/requests?' + logQuery(range, serviceId, search, requestStatus, cursor), init, monitorId) : null,
          view === 'Overview' || view === 'Incidents' ? request<Page<Incident>>('/api/incidents?' + alerts, init, view === 'Incidents' ? monitorId : '') : null,
          view === 'Reliability' ? request<Page<ReliabilityService>>('/api/reliability?' + objectives, init, monitorId) : null,
        ]);
        if (controller.signal.aborted) return;
        if (summary) setOverview(summary);
        if (servicePage) setServices(servicePage);
        if (choices) setOptions(choices.items);
        if (logPage) setLogs(logPage);
        if (incidentPage) setIncidents(incidentPage);
        if (reportPage) setReliability(reportPage);
        setConnected(true);
        setLastUpdated(new Date().toISOString());
        setLoadError('');
      } catch (error) {
        if (!controller.signal.aborted) { setConnected(false); setLoadError(messageOf(error)); }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [account, cursor, monitorId, openOnly, range, refresh, reportRange, request, requestStatus, search, serviceId, view]);

  useEffect(() => {
    if (!user || demo) return;
    const controller = new AbortController();
    void api<Workspace[]>('/api/workspaces', { signal: controller.signal }).then(items => {
      if (!controller.signal.aborted && Array.isArray(items)) setWorkspaces(items);
    }).catch(() => {});
    return () => controller.abort();
  }, [user, demo, workspaceRefresh]);

  function resetWorkspace() {
    setView('Overview');
    setRange('24h');
    setReportRange('30d');
    setServiceId('');
    setSearch('');
    setRequestStatus('all');
    setOpenOnly(false);
    setCursors([]);
    setOverview(null);
    setServices(emptyPage);
    setOptions([]);
    setLogs(emptyPage);
    setReliability(emptyPage);
    setIncidents(emptyPage);
    setConnected(false);
    setLastUpdated(null);
    setLoadError('');
    setActionError('');
    setNotice('');
    setNewKey(null);
    setShowForm(false);
    setMonitorId('');
    setMetric('latency');
    setBusy(false);
    setTarget(null);
    setPaused(false);
    exportController.current?.abort();
    exportController.current = null;
    setExporting(false);
  }

  function startDemo() {
    resetWorkspace();
    setWorkspaceId('');
    setPassword('');
    setDemo(() => createDemoRequest());
  }

  function openAuthPage(event: MouseEvent<HTMLAnchorElement>, mode: AuthMode) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (saving) return;
    window.history.pushState(null, '', authPaths[mode] + (inviteToken ? '#invite=' + encodeURIComponent(inviteToken) : ''));
    setAuthMode(mode);
    setActionError('');
    setPassword('');
  }

  async function authenticate(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setActionError('');
    try {
      const result = await api<{ email: string }>(authMode === 'signin' ? '/api/auth/login' : '/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password }) });
      setUser(result.email);
      setPassword('');
    } catch (error) { setActionError(messageOf(error)); }
    finally { setSaving(false); }
  }

  async function logout() {
    exportController.current?.abort();
    if (!demo) {
      try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); }
      catch (error) {
        if (!(error instanceof ApiError && error.status === 401)) { setActionError(messageOf(error)); return; }
      }
    } else {
      setChecking(true);
      setDemo(null);
    }
    window.history.replaceState(null, '', authPaths.signin);
    resetWorkspace();
    setWorkspaces([]);
    setWorkspaceId('');
    setInviteToken('');
    setUser(null);
    setAuthMode('signin');
  }

  async function mutate(action: () => Promise<unknown>, success: string) {
    setSaving(true);
    setActionError('');
    setNotice('');
    try { await action(); setNotice(success); reload(); return true; }
    catch (error) { setActionError(messageOf(error)); return false; }
    finally { setSaving(false); }
  }

  function switchWorkspace(id: string) {
    resetWorkspace();
    setWorkspaceId(id === workspaces[0]?.id ? '' : id);
  }

  function clearInvitation() {
    setInviteToken('');
    window.history.replaceState(null, '', location.pathname + location.search);
  }

  async function acceptInvitation() {
    let id = '';
    if (await mutate(async () => {
      const workspace = await api<{ id: string }>('/api/workspaces/invitations/accept', { method: 'POST', body: JSON.stringify({ token: inviteToken }) });
      id = workspace.id;
    }, 'Invitation accepted.')) {
      clearInvitation();
      switchWorkspace(id);
      setWorkspaceRefresh(value => value + 1);
      setNotice('Invitation accepted.');
    }
  }

  function openServiceForm(service: Service | null = null) {
    if (!canWrite) return;
    setActionError('');
    setEditing(service);
    if (service) {
      const { name, endpoint, monitoringEnabled, intervalSeconds, latencyThresholdMs, expectedStatusCode, failureThreshold } = service;
      setForm({ name, endpoint, monitoringEnabled, intervalSeconds, latencyThresholdMs, expectedStatusCode: expectedStatusCode ?? null, failureThreshold: failureThreshold ?? 1 });
    } else setForm(defaultForm);
    setShowForm(true);
  }

  function closeServiceForm() {
    setShowForm(false);
    setActionError('');
  }

  async function saveService(event: FormEvent) {
    event.preventDefault();
    const fields = { ...form, name: form.name.trim(), endpoint: form.endpoint.trim() };
    if (fields.name.length < 2) { setActionError('Enter a service name with at least two characters.'); return; }
    const changes = editing ? Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== editing[key as keyof typeof fields])) : fields;
    if (editing && !Object.keys(changes).length) { closeServiceForm(); return; }
    const success = await mutate(
      () => request('/api/services' + (editing ? '/' + editing.id : ''), { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(changes) }),
      editing ? 'Service updated' : 'Service created'
    );
    if (success) {
      if (!editing) { setCursors([]); setSearch(''); }
      closeServiceForm();
    }
  }

  function openTarget(service: ReliabilityService) {
    setActionError('');
    setTarget(service);
    setTargetPercent(String(service.availabilityTargetBps / 100));
  }

  function closeTarget() {
    setTarget(null);
    setActionError('');
  }

  async function saveTarget(event: FormEvent) {
    event.preventDefault();
    if (!target) return;
    const availabilityTargetBps = Math.round(Number(targetPercent) * 100);
    if (!Number.isInteger(availabilityTargetBps) || availabilityTargetBps < 1 || availabilityTargetBps > 10000) {
      setActionError('Enter an availability target from 0.01% to 100%.');
      return;
    }
    if (availabilityTargetBps === target.availabilityTargetBps || await mutate(
      () => request('/api/services/' + target.id, { method: 'PATCH', body: JSON.stringify({ availabilityTargetBps }) }),
      'Availability target updated'
    )) closeTarget();
  }

  async function downloadRequests() {
    if (exportController.current) return;
    const controller = new AbortController();
    exportController.current = controller;
    setExporting(true);
    setNotice('');
    setActionError('');
    try {
      const { count, truncated } = await exportRequests(request, logQuery(range, serviceId, search, requestStatus), controller.signal);
      if (!count) setNotice('No requests match these filters.');
      else setNotice(`Exported ${truncated ? 'the latest ' : ''}${formatNumber(count)} ${count === 1 ? 'request' : 'requests'}.`);
    } catch (error) {
      if (!controller.signal.aborted) setActionError(messageOf(error));
    } finally {
      if (exportController.current === controller) {
        exportController.current = null;
        setExporting(false);
      }
    }
  }

  function navigate(next: View) {
    if (next === view) return;
    setView(next);
    setCursors([]);
    setSearch('');
    setNotice('');
    setActionError('');
  }

  function rotateKey(service: Service) {
    if (!window.confirm('Rotate the ingestion key for ' + service.name + '? The previous key will stop working.')) return;
    void mutate(async () => {
      const result = await request<{ key: string }>('/api/services/' + service.id + '/key', { method: 'POST', body: '{}' });
      setCopyStatus('');
      setNewKey(result.key);
    }, 'Key rotated');
  }

  function deleteService(service: Service) {
    if (!window.confirm('Delete ' + service.name + ' and all its request logs and incidents?')) return;
    void mutate(async () => {
      await request('/api/services/' + service.id, { method: 'DELETE' });
      if (monitorId === service.id) setMonitorId('');
      if (serviceId === service.id) setServiceId('');
      if (services.items.length === 1) setCursors(history => history.slice(0, -1));
    }, 'Service deleted');
  }

  const acknowledge = (id: string) => void mutate(() => request('/api/incidents/' + id + '/acknowledge', { method: 'PATCH', body: '{}' }), 'Incident acknowledged');

  if (checking) return <main className="session-loading"><Brand/><p role="status">Checking session…</p></main>;

  const signupUnavailable = authMode === 'signup' && !signupEnabled;
  const signupDescription = signupEnabled ? 'Set up your Pulseboard monitoring workspace.' : signupEnabled === false
    ? 'Contact your workspace administrator for an account.' : 'Could not reach the Pulseboard API to check registration.';
  if (!account) return <main className="auth-layout">
    <section className="auth-main">
      <Brand/>
      <div className="auth-card">
        <h1>{authMode === 'signin' ? 'Sign in to Pulseboard' : signupUnavailable ? 'Sign-up unavailable' : 'Create your account'}</h1>
        <p>{authMode === 'signin' ? 'Access your monitoring workspace.' : signupDescription}</p>
        {!signupUnavailable && <form onSubmit={event => void authenticate(event)}>
          {actionError && <div className="inline-error" role="alert">{actionError}</div>}
          <label>Email<input type="email" autoComplete="username" placeholder="you@example.com" required value={email} onChange={event => setEmail(event.target.value)}/></label>
          <PasswordField key={authMode} label="Password" autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'} minLength={authMode === 'signup' ? signupPasswordMinLength : undefined} placeholder="Enter your password" value={password} onChange={setPassword}/>
          {authMode === 'signin' && emailEnabled && <a className="text-button forgot-password" href="/forgot-password">Forgot password?</a>}
          {authMode === 'signup' && <p className="auth-help">Use at least {signupPasswordMinLength} characters.</p>}
          <button className="button primary" type="submit" disabled={saving}>{saving ? 'Please wait…' : authMode === 'signin' ? 'Sign in' : 'Create account'}</button>
        </form>}
        {authMode === 'signin' && <a href={authPaths.signup} className="button auth-create-account" onClick={event => openAuthPage(event, 'signup')}>Create an account</a>}
        {authMode === 'signup' && <a href={authPaths.signin} className="text-button auth-switch" onClick={event => openAuthPage(event, 'signin')}>{signupUnavailable ? 'Back to sign in' : 'Already have an account? Sign in'}</a>}
        <div className="auth-demo"><button className="button" onClick={startDemo} disabled={saving}><FlaskConical size={17}/> Explore demo workspace</button></div>
      </div>
    </section>
    <AuthArtwork/>
  </main>;

  const online = connected ? 'online' : loadError ? 'offline' : 'loading';
  const ConnectionIcon = connectionIcons[online];
  const page = view === 'Services' ? services : view === 'Request logs' ? logs : view === 'Reliability' ? reliability : incidents;
  const nextCursor = page.nextCursor;
  const visibleServices = serviceId ? options.filter(service => service.id === serviceId) : options;
  const currentAlerts = overview?.openIncidents;
  const letters = account.split('@')[0].replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'PB';

  return <div className="shell">
    <a className="skip-link" href="#workspace">Skip to workspace</a>
    <aside className="sidebar">
      <Brand/>
      <nav aria-label="Main navigation">
        {views.filter(item => !demo || item !== 'Settings').map(item => {
          const Icon = workspaceIcons[item];
          return <button className={item === view ? 'nav-item selected' : 'nav-item'} aria-current={item === view ? 'page' : undefined} key={item} onClick={() => navigate(item)}><Icon size={18}/><span>{item}</span></button>;
        })}
      </nav>
      {workspaces.length > 1 && !demo && <label className="workspace-picker">Workspace<select value={workspaceId || workspaces[0].id} onChange={event => switchWorkspace(event.target.value)}>{workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <div className="account">
        <div className="account-info"><span className="avatar">{letters}</span><div><strong>{demo ? 'Demo workspace' : 'Your workspace'}</strong><small title={demo ? undefined : account}>{demo ? 'Sample data' : account}</small></div></div>
        <button className="sign-out" onClick={() => void logout()} disabled={saving} aria-label={demo ? 'Exit demo' : 'Sign out'} title={demo ? 'Exit demo' : 'Sign out'}><LogOut size={18}/></button>
      </div>
    </aside>
    <div className="workspace-shell">
      <header className="topbar">
        <div className="breadcrumbs"><Layers3 size={16}/><span>Workspace</span><span className="breadcrumb-divider" aria-hidden="true">/</span><strong>{view}</strong></div>
        <div className="top-actions">
          <span role="status" className={'connection connection-' + (demo ? 'demo' : online)}>{demo ? <FlaskConical size={15}/> : <ConnectionIcon size={15}/>}<span>{demo ? 'Demo workspace' : connected ? 'Connected to API' : loadError ? 'API unavailable' : 'Connecting…'}</span></span>
          {!demo && <button className={'button refresh-button' + (paused ? ' refresh-paused' : '')} aria-label={paused ? 'Resume live updates' : 'Pause live updates'} onClick={() => { setPaused(!paused); if (paused) reload(); }}>
            {paused ? <Play size={15}/> : <Pause size={15}/>}<span>{paused ? 'Updates paused' : 'Live updates'}</span>
          </button>}
          <button className="button refresh-button" onClick={reload} disabled={busy} aria-label="Refresh data"><RefreshCw size={15} className={busy ? 'spinning' : undefined}/><span>Refresh</span></button>
        </div>
      </header>

      <main className="content" id="workspace" tabIndex={-1}>
        <div className="page-heading">
          <div><h1>{view === 'Overview' ? 'API Overview' : view}</h1><p>{descriptions[view]}</p></div>
          {canWrite && view !== 'Settings' && <button className="button primary" onClick={() => openServiceForm()}><Plus size={18}/> Add service</button>}
        </div>
        {inviteToken && !demo && <section className="panel settings-invite"><div><h2>Workspace invitation</h2><p>Accept this invitation with the email address that received it.</p></div><div className="row-actions"><button className="button" onClick={clearInvitation}>Dismiss</button><button className="button primary" disabled={saving} onClick={() => void acceptInvitation()}>Accept invitation</button></div></section>}

        {loadError && <div className="message message-error" role="alert"><CircleAlert size={19}/><span>{loadError}</span><button className="button button-small" onClick={reload}>Retry</button>{loadError.includes('Session expired') && <button className="button button-small" onClick={() => void logout()}>Sign in again</button>}</div>}
        {actionError && !showForm && !target && <div className="message message-error" role="alert"><CircleAlert size={19}/><span>{actionError}</span><button className="button icon-button" aria-label="Dismiss error" onClick={() => setActionError('')}><X size={16}/></button></div>}
        {notice && <div className="message message-success" role="status"><CircleCheck size={19}/><span>{notice}</span><button className="button icon-button" aria-label="Dismiss notification" onClick={() => setNotice('')}><X size={16}/></button></div>}

        {view !== 'Settings' && <div className="toolbar">
          <div className="filters">
            {(view === 'Overview' || view === 'Request logs') && <SelectControl icon={CalendarDays} label="Time range" value={range} onChange={value => { setRange(value as Range); setCursors([]); }}>{Object.entries(ranges).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SelectControl>}
            {view === 'Reliability' && <SelectControl icon={CalendarDays} label="Time range" value={reportRange} onChange={value => { setReportRange(value as Range); setCursors([]); }}>{Object.entries(ranges).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SelectControl>}
            {view !== 'Services' && <SelectControl icon={Layers3} label="Service filter" value={serviceId} onChange={value => { setServiceId(value); setCursors([]); }}><option value="">All services</option>{options.map(service => <option key={service.id} value={service.id}>{service.name}</option>)}</SelectControl>}
            {(view === 'Services' || view === 'Request logs') && <div className="filter-control search-control"><Search size={17}/><input aria-label="Search" value={search} onChange={event => { setSearch(event.target.value); setCursors([]); }} placeholder={view === 'Services' ? 'Search services' : 'Search request paths'} maxLength={100}/></div>}
            {view === 'Request logs' && <SelectControl icon={Activity} label="Request type" value={requestStatus} onChange={value => { setRequestStatus(value); setCursors([]); }}><option value="all">All requests</option><option value="errors">Errors</option><option value="checks">Endpoint checks</option></SelectControl>}
            {view === 'Incidents' && <SelectControl icon={CircleAlert} label="Incident status" value={openOnly ? 'open' : 'all'} onChange={value => { setOpenOnly(value === 'open'); setCursors([]); }}><option value="all">All incidents</option><option value="open">Open incidents</option></SelectControl>}
          </div>
          {view === 'Overview' && lastUpdated && <p className="updated">{demo ? 'Sample telemetry' : 'Updated ' + new Date(lastUpdated).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</p>}
        </div>}

        {view === 'Settings' && <Suspense fallback={<p role="status">Loading settings…</p>}><Settings key={workspaceId} request={request} role={workspaceRole} services={options} emailEnabled={emailEnabled}/></Suspense>}

        {view === 'Overview' && <>
          <OverviewStats data={overview} range={range}/>
          <div className="overview-grid">
            <section className="panel chart-panel" aria-label="Request performance">
              <header className="panel-head chart-head">
                <div><h2>Request performance</h2><p>{metric === 'latency' ? 'Average response time over the selected range' : 'Requests per time bucket over the selected range'}</p></div>
                <div className="segments" role="group" aria-label="Chart metric"><button onClick={() => setMetric('latency')} aria-pressed={metric === 'latency'}>Latency</button><button onClick={() => setMetric('requests')} aria-pressed={metric === 'requests'}>Volume</button></div>
              </header>
              <div className="chart-wrap">{overview?.chart.length
                ? <Suspense fallback={<Empty icon={ChartNoAxesCombined} title="Loading chart…"/>}><LatencyChart points={overview.chart} range={range} metric={metric}/></Suspense>
                : <Empty icon={ChartNoAxesCombined} title={busy && !overview ? 'Loading request data…' : 'No requests in this time range.'}>{!(busy && !overview) && 'Request activity appears as telemetry arrives.'}</Empty>}
              </div>
              <div className="chart-foot">
                {metric === 'latency'
                  ? <><span><i/> Average latency</span><span><b>P95</b> {overview?.totalRequests ? formatNumber(overview.recentP95Ms) + ' ms' : '—'}</span><span><b>P99</b> {overview?.totalRequests ? formatNumber(overview.recentP99Ms) + ' ms' : '—'}</span></>
                  : <><span><i/> Request volume</span><span><b>Total</b> {overview ? formatNumber(overview.totalRequests) : '—'}</span></>}
              </div>
            </section>
            <ServiceHealth services={visibleServices} total={overview?.services ?? visibleServices.length} onView={() => navigate('Services')} onAdd={canWrite ? () => openServiceForm() : undefined} busy={busy}/>
          </div>
          <IncidentTable incidents={incidents.items.filter(incident => !incident.resolvedAt)} title="Open incidents" subtitle={currentAlerts === undefined ? 'Endpoint monitoring alerts' : formatNumber(currentAlerts) + (currentAlerts === 1 ? ' active alert' : ' active alerts')} busy={busy} saving={saving || !canWrite} onAcknowledge={acknowledge} onView={() => navigate('Incidents')}/>
          {!demo && canWrite && <details className="instrumentation"><summary>Dashboard instrumentation</summary><label>Track dashboard requests under
            <select value={monitorId} onChange={event => setMonitorId(event.target.value)}><option value="">Off</option>{options.map(service => <option key={service.id} value={service.id}>{service.name}</option>)}</select>
          </label></details>}
        </>}

        {view === 'Services' && <section className="panel" aria-label="Monitored services">
          <header className="panel-head"><div><h2>Monitored services</h2><p>Endpoint status and monitoring controls</p></div></header>
          {services.items.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Services table"><table>
            <thead><tr><th>Service</th><th>Status</th><th>Last checked</th><th>Actions</th></tr></thead>
            <tbody>{services.items.map(service => {
              const status = serviceState(service);
              return <tr key={service.id}>
                <td><div className="table-identity"><span className="service-icon"><Server size={17}/></span><div><strong>{service.name}</strong><small>{service.endpoint}</small></div></div></td>
                <td><Badge tone={status.tone}>{status.label}</Badge></td>
                <td className="date-cell">{service.lastCheckedAt ? formatDate(service.lastCheckedAt) : 'Never'}</td>
                <td><div className="row-actions">
                  <button className="button button-small" disabled={saving || !canWrite} onClick={() => openServiceForm(service)}>Edit</button>
                  <button className="button button-small" disabled={saving || !canWrite || !service.monitoringEnabled} onClick={() => void mutate(() => request('/api/services/' + service.id + '/check', { method: 'POST', body: '{}' }), demo ? 'Sample check complete' : 'Check requested; scheduled checks respect the interval')}>Check</button>
                  <button className="button button-small" disabled={saving || !canWrite} onClick={() => rotateKey(service)}>Rotate key</button>
                  <button className="button button-small button-danger" disabled={saving || !canWrite} onClick={() => deleteService(service)}>Delete</button>
                </div></td>
              </tr>;
            })}</tbody>
          </table></div> : <Empty icon={Server} title={busy ? 'Loading services…' : search ? 'No services match your search.' : 'No services found. Add a service to get started.'}/>}
        </section>}

        {view === 'Reliability' && <ReliabilityReport services={reliability.items} busy={busy} onEdit={canWrite ? openTarget : undefined}/>}

        {view === 'Request logs' && <section className="panel" aria-label="Recorded requests">
          <header className="panel-head"><div><h2>Recorded requests</h2><p>Application telemetry and endpoint checks</p></div>
            <button className="button button-quiet" onClick={() => void downloadRequests()} disabled={exporting || busy || !logs.items.length} title={`Download up to ${formatNumber(exportLimit)} matching requests`}><Download size={16}/>{exporting ? 'Exporting…' : 'Export CSV'}</button>
          </header>
          {logs.items.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Requests table"><table>
            <thead><tr><th>Method</th><th>Path</th><th>Service</th><th>Status</th><th>Latency</th><th>Time</th></tr></thead>
            <tbody>{logs.items.map(log => <tr key={log.id}>
              <td><code className="method">{log.method}</code></td><td className="request-path">{log.path}</td><td>{log.service.name}</td>
              <td><Badge tone={(log.checkSucceeded ?? (log.statusCode > 0 && log.statusCode < 400)) ? 'good' : 'bad'}>{log.statusCode || 'Network error'}</Badge></td><td className="date-cell">{formatNumber(log.durationMs)} ms</td><td className="date-cell">{formatDate(log.createdAt)}</td>
            </tr>)}</tbody>
          </table></div> : <Empty icon={Activity} title={busy ? 'Loading requests…' : 'No recorded requests match these filters.'}/>}
        </section>}

        {view === 'Incidents' && <IncidentTable incidents={incidents.items} title="Incident history" subtitle={openOnly ? 'Open alerts' : 'Open and resolved alerts'} busy={busy} saving={saving || !canWrite} onAcknowledge={acknowledge}/>}
        {view !== 'Overview' && (cursor || nextCursor) && <div className="pagination">
          <span>Page {cursors.length + 1}</span>
          <div><button className="button" disabled={!cursor || busy} onClick={() => setCursors([])}>First page</button><button className="button" disabled={!cursor || busy} onClick={() => setCursors(history => history.slice(0, -1))}>Previous</button><button className="button" disabled={!nextCursor || busy} onClick={() => { if (nextCursor) setCursors(history => [...history, nextCursor]); }}>Next page</button></div>
        </div>}
      </main>
    </div>

    {showForm && <Dialog title={editing ? 'Edit service' : 'Add service'} description={editing ? 'Update the endpoint and its monitoring settings.' : 'Connect an endpoint to your monitoring workspace.'} onClose={closeServiceForm} busy={saving}>
      <form className="dialog-body service-form" onSubmit={event => void saveService(event)}>
        {actionError && <div className="inline-error" role="alert">{actionError}</div>}
        <label>Service name<input autoFocus required minLength={2} maxLength={80} placeholder="Payments API" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })}/></label>
        <label>Endpoint URL<input type="url" required maxLength={500} placeholder="https://api.example.com/health" value={form.endpoint} onChange={event => setForm({ ...form, endpoint: event.target.value })}/></label>
        <label className="checkbox"><input type="checkbox" checked={form.monitoringEnabled} onChange={event => setForm({ ...form, monitoringEnabled: event.target.checked })}/> Enable endpoint checks</label>
        <div className="form-grid">
          <label>Check interval (seconds)<input type="number" min={30} max={86400} required value={form.intervalSeconds} onChange={event => setForm({ ...form, intervalSeconds: event.target.valueAsNumber })}/></label>
          <label>Latency alert (ms)<input type="number" min={50} max={60000} required value={form.latencyThresholdMs} onChange={event => setForm({ ...form, latencyThresholdMs: event.target.valueAsNumber })}/></label>
        </div>
        <div className="form-grid">
          <label>Expected HTTP status<input type="number" min={200} max={599} placeholder="Any 2xx or 3xx" value={form.expectedStatusCode ?? ''} onChange={event => setForm({ ...form, expectedStatusCode: event.target.value ? event.target.valueAsNumber : null })}/></label>
          <label>Failures before alert<input type="number" min={1} max={10} required value={form.failureThreshold || ''} onChange={event => setForm({ ...form, failureThreshold: Number(event.target.value) })}/></label>
        </div>
        <div className="dialog-actions"><button type="button" className="button" onClick={closeServiceForm} disabled={saving}>Cancel</button><button className="button primary" disabled={saving}>{saving ? 'Saving…' : 'Save service'}</button></div>
      </form>
    </Dialog>}
    {target && <Dialog title="Edit availability target" description={'Set the percentage of successful endpoint checks expected for ' + target.name + '.'} onClose={closeTarget} busy={saving}>
      <form className="dialog-body service-form" onSubmit={event => void saveTarget(event)}>
        {actionError && <div className="inline-error" role="alert">{actionError}</div>}
        <label>Availability target (%)<input autoFocus type="number" min="0.01" max="100" step="0.01" required value={targetPercent} onChange={event => setTargetPercent(event.target.value)}/></label>
        <div className="dialog-actions"><button type="button" className="button" onClick={closeTarget} disabled={saving}>Cancel</button><button className="button primary" disabled={saving}>{saving ? 'Saving…' : 'Save target'}</button></div>
      </form>
    </Dialog>}
    {newKey && <Dialog title="Save your ingestion key" description={demo ? 'Sample key for previewing the rotation workflow.' : 'This key is shown once. Store it somewhere secure.'} onClose={() => setNewKey(null)}>
      <KeyContent value={newKey} status={copyStatus} onClose={() => setNewKey(null)} onCopy={() => void (async () => {
        try { await navigator.clipboard.writeText(newKey); setCopyStatus('Key copied.'); }
        catch { setCopyStatus('Clipboard unavailable. Select the key to copy it manually.'); }
      })()}/>
    </Dialog>}
  </div>;
}

function SelectControl({ icon: Icon, label, value, onChange, children }: { icon: typeof Activity; label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return <div className="filter-control select-control"><Icon size={16}/><select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>{children}</select><ChevronDown className="select-chevron" size={15}/></div>;
}
