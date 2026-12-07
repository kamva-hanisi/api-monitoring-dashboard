import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Badge, PasswordField } from './WorkspaceUi';
import { api, formatDate, signupPasswordMinLength, type Page, type Service, type WorkspaceRequest } from './workspace';

type Role = 'owner' | 'editor' | 'viewer';
type Props = { request: WorkspaceRequest; role: Role; services: Service[]; emailEnabled: boolean };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Try again.';
const json = (method: string, data?: unknown): RequestInit => ({ method, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });

function useSettings() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(revision => revision + 1);
  async function perform<T>(action: () => Promise<T>, success: string) {
    setBusy(true); setError(''); setMessage('');
    try { const result = await action(); setMessage(success); refresh(); return result; }
    catch (error) { setError(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return { busy, revision, refresh, perform, feedback: <>{error && <p className="inline-error" role="alert">{error}</p>}{message && <p className="settings-success" role="status">{message}</p>}</> };
}

function useLoad<T>(request: WorkspaceRequest, path: string, revision = 0) {
  const [value, setValue] = useState<T>();
  const [failure, setFailure] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void request<T>(path, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setValue(result); setFailure(''); }
    }).catch(error => { if (!controller.signal.aborted) setFailure(errorMessage(error)); });
    return () => controller.abort();
  }, [request, path, revision]);
  return { value, failure: failure && <p className="inline-error" role="alert">{failure}</p> };
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return <section className="panel settings-panel"><header className="panel-head"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div></header><div className="settings-panel-body">{children}</div></section>;
}

type Destination = { id: string; name: string; host: string; serviceId: string | null; enabled: boolean };
type Delivery = { id: string; event: string; deliveredAt: string | null; failedAt: string | null; lastError: string | null; attempts: number; createdAt: string; destination: { name: string } | null; incident: { service: { name: string } } | null };
function Alerts({ request, role, services }: Props) {
  const actions = useSettings();
  const destinations = useLoad<Destination[]>(request, '/api/alerts/destinations', actions.revision);
  const [cursor, setCursor] = useState('');
  const deliveries = useLoad<Page<Delivery>>(request, '/api/alerts/deliveries' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), actions.revision);
  const [editing, setEditing] = useState<Destination>();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [serviceId, setServiceId] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    const body = { name, serviceId: serviceId || null, ...(url ? { url } : {}), enabled: editing?.enabled ?? true };
    const result = await actions.perform(() => request<Destination>('/api/alerts/destinations' + (editing ? '/' + editing.id : ''), json(editing ? 'PATCH' : 'POST', body)), 'Webhook destination saved.');
    if (result) { setName(''); setUrl(''); setServiceId(''); setEditing(undefined); }
  }

  return <>
    <Panel title="Webhook destinations" subtitle="Send outage and recovery alerts to HTTPS endpoints.">
      {actions.feedback}{destinations.failure}
      {role === 'owner' && <form className="settings-form" onSubmit={event => void save(event)}>
        <div className="form-grid">
          <label>Destination name<input value={name} required minLength={2} maxLength={80} onChange={event => setName(event.target.value)}/></label>
          <label>Webhook URL<input type="url" value={url} required={!editing} placeholder={editing ? 'Leave blank to keep the saved URL' : 'https://alerts.example.com/webhook'} onChange={event => setUrl(event.target.value)}/></label>
        </div>
        <label>Alert scope<select value={serviceId} onChange={event => setServiceId(event.target.value)}><option value="">Entire workspace</option>{services.map(service => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
        <div className="row-actions"><button className="button primary" disabled={actions.busy}>{editing ? 'Save destination' : 'Add destination'}</button>
          {editing && <button className="button" type="button" onClick={() => { setEditing(undefined); setName(''); setUrl(''); setServiceId(''); }}>Cancel</button>}</div>
      </form>}
      <div className="settings-list">{destinations.value?.map(destination => <div className="settings-item" key={destination.id}>
        <div><strong>{destination.name}</strong><p>{destination.host} · {destination.serviceId ? services.find(service => service.id === destination.serviceId)?.name ?? 'Selected service' : 'Entire workspace'}</p></div>
        <Badge tone={destination.enabled ? 'good' : 'neutral'}>{destination.enabled ? 'Enabled' : 'Paused'}</Badge>
        {role === 'owner' && <div className="row-actions">
          <button className="button button-small" disabled={!destination.enabled || actions.busy} onClick={() => { setCursor(''); void actions.perform(() => request('/api/alerts/destinations/' + destination.id + '/test', json('POST', {})), 'Test alert queued. Refresh delivery history for the result.'); }}>Send test alert</button>
          <button className="button button-small" disabled={actions.busy} onClick={() => { setEditing(destination); setName(destination.name); setUrl(''); setServiceId(destination.serviceId ?? ''); }}>Edit</button>
          <button className="button button-small" disabled={actions.busy} onClick={() => void actions.perform(() => request('/api/alerts/destinations/' + destination.id, json('PATCH', { enabled: !destination.enabled })), 'Destination updated.')}>{destination.enabled ? 'Pause' : 'Enable'}</button>
          <button className="button button-small button-danger" disabled={actions.busy} onClick={() => { if (window.confirm('Remove this destination and its delivery history?')) void actions.perform(() => request('/api/alerts/destinations/' + destination.id, json('DELETE')), 'Destination removed.'); }}>Remove</button>
        </div>}
      </div>)}</div>
      {destinations.value?.length === 0 && <p>No webhook destinations yet.</p>}
    </Panel>
    <Panel title="Delivery history" subtitle="Inspect test, outage, recovery, and reliability report deliveries.">
      {deliveries.failure}
      <button className="button button-small" onClick={actions.refresh}>Refresh history</button>
      <div className="settings-list">{deliveries.value?.items.map(item => <div className="settings-item" key={item.id}><div>
        <strong>{({ opened: 'Outage opened', resolved: 'Incident resolved', test: 'Test alert', report: 'Reliability report' } as Record<string, string>)[item.event] ?? item.event}</strong>
        <p>{item.destination?.name ?? 'Server webhook'}{item.incident ? ' · ' + item.incident.service.name : ''} · {formatDate(item.createdAt)} · {item.attempts} attempts</p>
        {item.lastError && <p>{item.lastError}</p>}
      </div><Badge tone={item.deliveredAt ? 'good' : item.failedAt ? 'bad' : 'warn'}>{item.deliveredAt ? 'Delivered' : item.failedAt ? 'Failed' : item.attempts ? 'Retrying' : 'Queued'}</Badge></div>)}</div>
      {deliveries.value?.items.length === 0 && <p>No deliveries to show.</p>}
      <div className="row-actions">{cursor && <button className="button button-small" onClick={() => setCursor('')}>First page</button>}
        {deliveries.value?.nextCursor && <button className="button button-small" onClick={() => setCursor(deliveries.value?.nextCursor ?? '')}>Next page</button>}</div>
    </Panel>
  </>;
}

type Window = { id: string; label: string; startsAt: string; endsAt: string; service: { name: string } };
function Maintenance({ request, role, services }: Props) {
  const actions = useSettings();
  const windows = useLoad<Window[]>(request, '/api/maintenance', actions.revision);
  const [label, setLabel] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  return <Panel title="Maintenance windows" subtitle="Scheduled checks pause during active maintenance. Times use your browser’s time zone.">
    {actions.feedback}{windows.failure}
    {role !== 'viewer' && <form className="settings-form" onSubmit={event => {
      event.preventDefault();
      void actions.perform(() => request('/api/maintenance', json('POST', { label, serviceId, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() })), 'Maintenance scheduled.');
    }}>
      <div className="form-grid"><label>Maintenance name<input value={label} required minLength={2} maxLength={80} onChange={event => setLabel(event.target.value)}/></label>
        <label>Service<select required value={serviceId} onChange={event => setServiceId(event.target.value)}><option value="">Select a service</option>{services.map(service => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label></div>
      <div className="form-grid"><label>Starts at<input type="datetime-local" required value={startsAt} onChange={event => setStartsAt(event.target.value)}/></label>
        <label>Ends at<input type="datetime-local" required value={endsAt} onChange={event => setEndsAt(event.target.value)}/></label></div>
      <button className="button primary" disabled={actions.busy}>Schedule maintenance</button>
    </form>}
    <div className="settings-list">{windows.value?.map(item => <div className="settings-item" key={item.id}><div>
      <strong>{item.label}</strong><p>{item.service.name} · {formatDate(item.startsAt)} to {formatDate(item.endsAt)}</p></div>
      <Badge tone={Date.parse(item.startsAt) <= Date.now() ? 'warn' : 'neutral'}>{Date.parse(item.startsAt) <= Date.now() ? 'Active' : 'Scheduled'}</Badge>
      {role !== 'viewer' && <button className="button button-small" disabled={actions.busy} onClick={() => void actions.perform(() => request('/api/maintenance/' + item.id, json('DELETE')), 'Maintenance window removed.')}>Remove</button>}
    </div>)}</div>
    {windows.value?.length === 0 && <p>No scheduled maintenance.</p>}
  </Panel>;
}

type Team = { members: { id: string; email: string; role: Role }[]; invitations: { id: string; email: string; role: Role; expiresAt: string }[] };
function Team() {
  const actions = useSettings();
  const { value, failure } = useLoad<Team>(api, '/api/workspaces/members', actions.revision);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('viewer');
  const [link, setLink] = useState('');
  async function invite(event: FormEvent) {
    event.preventDefault();
    const result = await actions.perform(() => api<{ token: string }>('/api/workspaces/invitations', json('POST', { email, role })), 'Invitation created. Share the link with the invited person.');
    if (result) { setLink(location.origin + '/sign-in#invite=' + result.token); setEmail(''); }
  }
  return <Panel title="Workspace members" subtitle="Invite someone to your workspace as a viewer or editor.">
    {actions.feedback}{failure}
    <button className="button button-small" onClick={actions.refresh}>Refresh members</button>
    <form className="settings-form" onSubmit={event => void invite(event)}>
      <div className="form-grid"><label>Invite email<input type="email" value={email} required onChange={event => setEmail(event.target.value)}/></label>
        <label>Role<select value={role} onChange={event => setRole(event.target.value)}><option value="viewer">Viewer</option><option value="editor">Editor</option></select></label></div>
      <button className="button primary" disabled={actions.busy}>Create invitation</button>
    </form>
    {link && <div className="settings-form"><label>Invitation link<input readOnly value={link} onFocus={event => event.target.select()}/></label>
      <button className="button" onClick={() => void actions.perform(() => navigator.clipboard.writeText(link), 'Invitation link copied.')}>Copy link</button></div>}
    <div className="settings-list">
      {value?.members.map(item => <div className="settings-item" key={item.id}><strong>{item.email}</strong>
        <select aria-label={'Role for ' + item.email} value={item.role} disabled={actions.busy} onChange={event => void actions.perform(() => api('/api/workspaces/members/' + item.id, json('PATCH', { role: event.target.value })), 'Role updated.')}>
          <option value="viewer">Viewer</option><option value="editor">Editor</option>
        </select><button className="button button-small button-danger" disabled={actions.busy} onClick={() => { if (window.confirm('Remove this member from your workspace?')) void actions.perform(() => api('/api/workspaces/members/' + item.id, json('DELETE')), 'Member removed.'); }}>Remove</button></div>)}
      {value?.invitations.map(item => <div className="settings-item" key={item.id}><div><strong>{item.email}</strong><p>{item.role} · expires {formatDate(item.expiresAt)}</p></div>
        <Badge tone="neutral">Invited</Badge><button className="button button-small" disabled={actions.busy} onClick={() => void actions.perform(() => api('/api/workspaces/invitations/' + item.id, json('DELETE')), 'Invitation revoked.')}>Revoke</button></div>)}
    </div>
    {value && !value.members.length && !value.invitations.length && <p>No members or pending invitations.</p>}
  </Panel>;
}

function Account({ emailEnabled }: Props) {
  const actions = useSettings();
  const { value, failure } = useLoad<{ email: string; emailVerifiedAt: string | null }>(api, '/api/auth/me', actions.revision);
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  return <Panel title="Account">
    {actions.feedback}{failure}
    {value && <div className="settings-item"><div><strong>{value.email}</strong><p>{value.emailVerifiedAt ? 'Email verified' : emailEnabled ? 'Email verification pending' : 'Email verification unavailable'}</p></div>
      {!value.emailVerifiedAt && emailEnabled && <button className="button" disabled={actions.busy} onClick={() => void actions.perform(() => api('/api/account/email/verification', json('POST', {})), 'Verification email sent.')}>Send verification email</button>}</div>}
    <form className="settings-form" onSubmit={event => { event.preventDefault(); void actions.perform(async () => {
      await api('/api/account/password', json('POST', { currentPassword, password })); setCurrentPassword(''); setPassword('');
    }, 'Password changed. Other sessions ended.'); }}>
      <div className="form-grid">
        <PasswordField label="Current password" autoComplete="current-password" value={currentPassword} onChange={setCurrentPassword}/>
        <PasswordField label="New password" autoComplete="new-password" minLength={signupPasswordMinLength} value={password} onChange={setPassword}/>
      </div><button className="button primary" disabled={actions.busy}>Change password</button>
    </form>
  </Panel>;
}

type Publication = { title: string; slug: string; published: boolean; serviceIds: string[] };
type Schedule = { destinationId: string; frequency: string; nextRunAt: string };
function Publish({ request, services }: Props) {
  const actions = useSettings();
  const page = useLoad<Publication | null>(request, '/api/publication/status-page', actions.revision);
  const report = useLoad<Schedule | null>(request, '/api/publication/report', actions.revision);
  const destinations = useLoad<Destination[]>(request, '/api/alerts/destinations');
  const [draft, setDraft] = useState<Publication>();
  const [schedule, setSchedule] = useState<Pick<Schedule, 'destinationId' | 'frequency'>>();
  const current = draft ?? page.value ?? { title: '', slug: '', published: false, serviceIds: [] };
  const delivery = schedule ?? report.value ?? { destinationId: '', frequency: 'weekly' };
  return <>
    <Panel title="Public status page" subtitle="Choose the services visitors can see.">
      {actions.feedback}{page.failure}
      {page.value?.published && <p><a className="text-button" href={'/status/' + page.value.slug} target="_blank" rel="noreferrer">Open public status page</a></p>}
      <form className="settings-form" onSubmit={event => {
        event.preventDefault();
        void actions.perform(() => request('/api/publication/status-page', json('PUT', current)), 'Status page saved.');
      }}>
        <div className="form-grid"><label>Page title<input required value={current.title} minLength={2} maxLength={80} onChange={event => setDraft({ ...current, title: event.target.value })}/></label>
          <label>URL slug<input required minLength={3} maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={current.slug} onChange={event => setDraft({ ...current, slug: event.target.value })}/></label></div>
        <fieldset className="settings-checks"><legend>Published services</legend>
          {services.map(service => <label className="checkbox" key={service.id}><input type="checkbox" checked={current.serviceIds.includes(service.id)} onChange={event => setDraft({ ...current, serviceIds: event.target.checked ? [...current.serviceIds, service.id] : current.serviceIds.filter(id => id !== service.id) })}/>{service.name}</label>)}
        </fieldset>
        <label className="checkbox"><input type="checkbox" checked={current.published} onChange={event => setDraft({ ...current, published: event.target.checked })}/>Publish this page</label>
        <button className="button primary" disabled={actions.busy || page.value === undefined}>Save status page</button>
      </form>
    </Panel>
    <Panel title="Scheduled reliability report" subtitle="Send a summary of recorded checks and availability targets to a workspace webhook.">
      {report.failure}{destinations.failure}
      {report.value && <p>Next delivery · {formatDate(report.value.nextRunAt)}</p>}
      <form className="settings-form" onSubmit={event => {
        event.preventDefault();
        void actions.perform(() => request('/api/publication/report', json('PUT', delivery)), 'Report schedule saved.');
      }}>
        <div className="form-grid">
          <label>Report destination<select required value={delivery.destinationId} onChange={event => setSchedule({ ...delivery, destinationId: event.target.value })}>
            <option value="">Select a workspace webhook</option>{destinations.value?.filter(item => item.enabled && !item.serviceId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label>Frequency<select value={delivery.frequency} onChange={event => setSchedule({ ...delivery, frequency: event.target.value })}><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
        </div>
        <div className="row-actions"><button className="button primary" disabled={actions.busy}>Save schedule</button>
          {report.value && <button className="button" type="button" disabled={actions.busy} onClick={() => void actions.perform(async () => { await request('/api/publication/report', json('DELETE')); setSchedule(undefined); }, 'Report schedule stopped.')}>Stop reports</button>}</div>
      </form>
    </Panel>
  </>;
}

export default function Settings(props: Props) {
  const [tab, setTab] = useState('Account');
  const tabs = props.role === 'owner' ? ['Account', 'Alerts', 'Maintenance', 'Team', 'Publishing'] : ['Account', 'Alerts', 'Maintenance'];
  return <div className="settings-layout">
    <div className="segments settings-tabs" role="group" aria-label="Settings section">{tabs.map(item => <button key={item} aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</button>)}</div>
    {tab === 'Account' && <Account {...props}/>}
    {tab === 'Alerts' && <Alerts {...props}/>}
    {tab === 'Maintenance' && <Maintenance {...props}/>}
    {tab === 'Team' && props.role === 'owner' && <Team/>}
    {tab === 'Publishing' && props.role === 'owner' && <Publish {...props}/>}
  </div>;
}
