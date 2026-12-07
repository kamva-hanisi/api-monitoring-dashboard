import { useEffect, useState, type FormEvent } from 'react';
import { Activity, Clock3, Radio } from 'lucide-react';
import { AuthArtwork, Badge, Brand, PasswordField } from './WorkspaceUi';
import { api, formatDate, signupPasswordMinLength } from './workspace';

type AccountAction = 'forgot-password' | 'reset-password' | 'verify-email';
const actions = {
  'forgot-password': { title: 'Reset your password', description: 'Enter your account email to request a reset link.', submit: 'Send reset link', path: '/api/auth/password/forgot', success: 'If an account exists for that email, a reset link will be sent.' },
  'reset-password': { title: 'Choose a new password', description: 'Your other sessions will end when you save your new password.', submit: 'Save new password', path: '/api/auth/password/reset', success: 'Password updated. Sign in with your new password.' },
  'verify-email': { title: 'Verify your email', description: 'Confirm the email address on your Pulseboard account.', submit: 'Verify email', path: '/api/auth/email/verify', success: 'Your email address is verified.' },
};
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';

export function AccountActionPage({ action }: { action: AccountAction }) {
  const details = actions[action];
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const missingToken = action !== 'forgot-password' && !token;
  useEffect(() => { document.title = details.title + ' | Pulseboard'; }, [details.title]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const data = action === 'forgot-password' ? { email } : action === 'reset-password' ? { token, password } : { token };
    try {
      await api(details.path, { method: 'POST', body: JSON.stringify(data) });
      if (token) window.history.replaceState(null, '', window.location.pathname);
      setDone(true);
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <main className="auth-layout">
    <section className="auth-main">
      <Brand/>
      <div className="auth-card">
        <h1>{details.title}</h1>
        <p role={done ? 'status' : undefined}>{done ? details.success : details.description}</p>
        {missingToken && <p className="inline-error" role="alert">Open the link from your email.</p>}
        {!done && !missingToken && <form onSubmit={event => void submit(event)}>
          {error && <div className="inline-error" role="alert">{error}</div>}
          {action === 'forgot-password' && <label>Email<input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)}/></label>}
          {action === 'reset-password' && <PasswordField label="New password" autoComplete="new-password" minLength={signupPasswordMinLength} value={password} onChange={setPassword}/>}
          <button className="button primary" disabled={busy}>{busy ? 'Please wait…' : details.submit}</button>
        </form>}
        <a className="text-button auth-switch" href="/sign-in">Back to sign in</a>
      </div>
    </section>
    <AuthArtwork/>
  </main>;
}

type PublicService = { id: string; name: string; status: string; monitoringEnabled: boolean; lastCheckedAt: string | null; maintenanceUntil: string | null;
  incidents: { id: string; kind: string; openedAt: string; resolvedAt: string | null }[] };
type PublicStatus = { title: string; services: PublicService[] };

export function PublicStatusPage({ slug }: { slug: string }) {
  const [data, setData] = useState<PublicStatus | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const load = () => {
      void api<PublicStatus>('/api/public/status/' + encodeURIComponent(slug), { signal: controller.signal }).then(result => {
        if (controller.signal.aborted) return;
        setData(result);
        setError('');
        document.title = result.title + ' | Status';
      }).catch(error => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(errorText(error));
      });
    };
    load();
    const timer = setInterval(load, 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [slug]);
  const incidents = data?.services.flatMap(service => service.incidents.map(incident => ({ ...incident, service: service.name })))
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt)) ?? [];
  return <main className="public-status">
    <Brand/>
    <div className="page-heading"><div><h1>{data?.title ?? 'Service status'}</h1><p>Current service health and recent incidents</p></div><Radio size={24} aria-hidden="true"/></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {!error && !data && <p role="status">Loading service status…</p>}
    {data && <section className="panel" aria-label="Service health">
      {data.services.map(service => {
        const status = service.maintenanceUntil ? ['Maintenance', 'neutral'] : !service.monitoringEnabled ? ['Checks off', 'neutral'] :
          service.status === 'healthy' ? ['Operational', 'good'] : service.status === 'down' ? ['Down', 'bad'] :
          service.status === 'degraded' ? ['Degraded', 'warn'] : ['Awaiting checks', 'neutral'];
        return <article className="public-status-row" key={service.id}><Activity size={18}/><div><strong>{service.name}</strong>
          <p>{service.maintenanceUntil ? 'Until ' + formatDate(service.maintenanceUntil) : service.lastCheckedAt ? 'Last checked ' + formatDate(service.lastCheckedAt) : 'No recorded checks'}</p>
        </div><Badge tone={status[1]}>{status[0]}</Badge></article>;
      })}
      {!data.services.length && <div className="settings-empty"><p>No services are published.</p></div>}
    </section>}
    {data && <section className="panel" aria-label="Recent incidents">
      <header className="panel-head"><div><h2>Recent incidents</h2><p>Last 14 days and any open incidents</p></div></header>
      {incidents.map(incident => <article className="public-status-row" key={incident.id}><Clock3 size={18}/><div>
        <strong>{incident.service} · {incident.kind === 'latency' ? 'High latency' : 'Endpoint outage'}</strong><p>{formatDate(incident.openedAt)}</p>
      </div><Badge tone={incident.resolvedAt ? 'good' : 'warn'}>{incident.resolvedAt ? 'Resolved' : 'Open'}</Badge></article>)}
      {!incidents.length && <div className="settings-empty"><p>No incidents to report.</p></div>}
    </section>}
  </main>;
}
