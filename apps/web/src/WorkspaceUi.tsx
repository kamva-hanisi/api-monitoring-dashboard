import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Activity, AudioLines, CircleAlert, CircleCheck, CircleHelp, CircleMinus, Clock3, Copy, Database, Eye, EyeOff, Gauge, Globe2, KeyRound, Layers3, Radio, Server, Settings2, Target, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { formatDate, formatNumber, ranges, type Incident, type Overview, type Range, type Service } from './workspace';

export function Brand() {
  return <div className="brand"><span className="brand-mark"><Activity size={22} strokeWidth={2.5}/></span><span>Pulseboard</span></div>;
}

export function PasswordField({ label, autoComplete, value, onChange, minLength, placeholder }: {
  label: string;
  autoComplete: 'current-password' | 'new-password';
  value: string;
  onChange: (value: string) => void;
  minLength?: number;
  placeholder?: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const action = (visible ? 'Hide ' : 'Show ') + label.toLowerCase();
  const Icon = visible ? EyeOff : Eye;
  return <div className="auth-password">
    <label htmlFor={id}>{label}</label>
    <div className="auth-password-field">
      <input id={id} type={visible ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} placeholder={placeholder} minLength={minLength} maxLength={256} required value={value} onChange={event => onChange(event.target.value)}/>
      <button type="button" className="auth-password-toggle" aria-label={action} aria-controls={id} title={action} onClick={() => setVisible(shown => !shown)}><Icon size={18} aria-hidden="true"/></button>
    </div>
  </div>;
}

export function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}><span aria-hidden="true" className="badge-dot"/>{children}</span>;
}

export function serviceState(service: Service) {
  if (!service.monitoringEnabled) return { label: 'Checks off', tone: 'neutral' };
  switch (service.status) {
    case 'healthy': return { label: 'Operational', tone: 'good' };
    case 'degraded': return { label: 'Degraded', tone: 'warn' };
    case 'down': return { label: 'Down', tone: 'bad' };
    default: return { label: 'Awaiting check', tone: 'neutral' };
  }
}

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={21}/></span><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function OverviewStats({ data, range }: { data: Overview | null; range: Range }) {
  const number = (value: number | undefined) => value == null ? '—' : formatNumber(value);
  const period = ranges[range];
  const metrics = [
    { label: 'Total requests', value: number(data?.totalRequests), detail: period, icon: AudioLines, tone: 'teal' },
    { label: 'Average latency', value: number(data?.totalRequests ? data.avgLatencyMs : undefined), unit: data?.totalRequests ? 'ms' : undefined, detail: 'Mean response time', icon: Gauge, tone: 'indigo' },
    { label: 'Error rate', value: number(data?.totalRequests ? data.errorRate : undefined), unit: data?.totalRequests ? '%' : undefined, detail: 'HTTP errors and network failures', icon: TriangleAlert, tone: 'orange' },
    { label: 'Endpoint availability', value: number(data?.uptimePercent ?? undefined), unit: data?.uptimePercent != null ? '%' : undefined, detail: data?.uptimePercent == null ? 'Awaiting endpoint checks' : 'Successful scheduled and manual checks', icon: Radio, tone: 'teal' },
  ];

  return <section className="metrics" aria-label="Key metrics">{metrics.map(({ label, value, detail, icon: Icon, tone, unit }) =>
    <article className="metric panel" key={label}>
      <div className="metric-top"><h2>{label}</h2><span className={`tile-icon tile-${tone}`}><Icon size={17}/></span></div>
      <div className="metric-value">{value}{unit && <span className={unit === '%' ? 'percent' : undefined}>{unit}</span>}</div>
      <p>{detail}</p>
    </article>
  )}</section>;
}

export function ServiceHealth({ services, total, onView, onAdd, busy }: { services: Service[]; total: number; onView: () => void; onAdd?: () => void; busy: boolean }) {
  return <section className="panel health-panel" aria-labelledby="service-health">
    <header className="panel-head"><div><h2 id="service-health">Service health</h2><p>{formatNumber(total)} {total === 1 ? 'service' : 'services'}</p></div><span className="tile-icon tile-teal"><Layers3 size={17}/></span></header>
    {services.length ? <ul className="health-list">{services.slice(0, 4).map(service => {
      const state = serviceState(service);
      return <li key={service.id}>
        <span className="service-icon"><Server size={16}/></span>
        <div className="health-name"><strong>{service.name}</strong><span title={service.endpoint}>{URL.canParse(service.endpoint) ? new URL(service.endpoint).host || service.endpoint : service.endpoint}</span></div>
        <Badge tone={state.tone}>{state.label}</Badge>
      </li>;
    })}</ul> : <Empty icon={Server} title={busy ? 'Loading services…' : 'No services yet'}>{!busy && 'Add an endpoint to start monitoring.'}</Empty>}
    {(services.length > 0 || onAdd) && <div className="panel-foot"><button className="text-button" onClick={services.length ? onView : onAdd}>{services.length ? 'View all services' : 'Add your first service'}</button></div>}
  </section>;
}

export function IncidentTable({ incidents, title, subtitle, busy, saving, onAcknowledge, onView }: { incidents: Incident[]; title: string; subtitle: string; busy: boolean; saving: boolean; onAcknowledge: (id: string) => void; onView?: () => void }) {
  return <section className="panel" aria-label={title}>
    <header className="panel-head"><div><h2>{title}</h2><p>{subtitle}</p></div>{onView && <button className="button button-quiet" onClick={onView}>View incidents</button>}</header>
    {incidents.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label={`${title} table`}><table className="incident-table" role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader">Incident</th><th role="columnheader">Service</th><th role="columnheader">Opened</th><th role="columnheader">Status</th><th role="columnheader">Action</th></tr></thead>
      <tbody role="rowgroup">{incidents.map(incident => <tr key={incident.id} role="row">
        <td role="cell" className="incident-description"><div className="table-identity"><span className={`tile-icon ${incident.kind === 'latency' ? 'tile-orange' : 'tile-red'}`}><CircleAlert size={16}/></span><div><strong>{incident.message}</strong><small>{incident.kind === 'latency' ? 'Latency alert' : 'Availability alert'}</small></div></div></td>
        <td role="cell" className="incident-service">{incident.service.name}</td><td role="cell" className="date-cell incident-opened">{formatDate(incident.openedAt)}</td>
        <td role="cell" className="incident-status">{incident.resolvedAt ? <Badge tone="good">Resolved</Badge> : <Badge tone="warn">Open</Badge>}</td>
        <td role="cell" className="incident-action">{incident.acknowledgedAt ? 'Acknowledged' : <button className="button button-small" onClick={() => onAcknowledge(incident.id)} disabled={saving}>Acknowledge</button>}</td>
      </tr>)}</tbody>
    </table></div> : <Empty icon={CircleCheck} title={busy ? 'Loading incidents…' : 'No incidents found.'}>{!busy && 'Incident activity will appear here.'}</Empty>}
  </section>;
}

export function Dialog({ title, description, children, onClose, busy = false }: { title: string; description: string; children: ReactNode; onClose: () => void; busy?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="dialog-head"><div><h2 id={titleId}>{title}</h2><p id={descriptionId}>{description}</p></div><button type="button" className="button icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={20}/></button></header>
    {children}
  </dialog>;
}

export function KeyContent({ value, status, onCopy, onClose }: { value: string; status: string; onCopy: () => void; onClose: () => void }) {
  return <div className="dialog-body">
    <div className="key-value"><KeyRound size={18}/><code>{value}</code></div>
    <p className="key-help">Send this key as a Bearer token when posting request telemetry to <code>/api/requests</code>.</p>
    {status && <p role="status">{status}</p>}
    <div className="dialog-actions"><button type="button" className="button" onClick={onClose}>Close key</button><button type="button" className="button primary" onClick={onCopy}><Copy size={16}/> Copy key</button></div>
  </div>;
}

export function AuthArtwork() {
  const bars = [24, 37, 29, 42, 48, 41, 65, 55, 76, 60, 69, 83, 72, 93, 80, 95, 72, 85, 66, 77, 83, 76, 94, 87];
  return <aside className="auth-art">
    <div className="auth-art-inner">
      <span className="auth-art-icon"><Activity size={25}/></span>
      <h2>Know how your APIs are doing.</h2>
      <p>Track performance, catch downtime, and follow incidents in one monitoring workspace.</p>
      <div className="auth-preview" aria-hidden="true">
        <div className="auth-preview-head"><span><Globe2 size={16}/> API Gateway</span><Badge tone="good">Operational</Badge></div>
        <div className="auth-preview-metric"><small>Average response time</small><strong>142 <span>ms</span></strong></div>
        <div className="auth-bars">{bars.map((height, index) => <i key={index} style={{ height: `${height}%` }}/>)}</div>
        <div className="auth-preview-foot"><span><Clock3 size={13}/> Last 24 hours</span><span>Sample data</span></div>
      </div>
    </div>
  </aside>;
}

export const workspaceIcons = { Overview: Activity, Services: Layers3, Reliability: Target, 'Request logs': Database, Incidents: CircleAlert, Settings: Settings2 };
export const connectionIcons = { online: CircleCheck, loading: CircleHelp, offline: CircleMinus };
