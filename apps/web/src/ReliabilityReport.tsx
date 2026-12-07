import { Gauge, Server, Target } from 'lucide-react';
import { Badge, Empty } from './WorkspaceUi';
import { formatNumber, type ReliabilityService } from './workspace';

const percent = new Intl.NumberFormat(undefined, { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function ReliabilityReport({ services, busy, onEdit }: { services: ReliabilityService[]; busy: boolean; onEdit?: (service: ReliabilityService) => void }) {
  return <>
    <div className="reliability-guide">
      <span className="tile-icon tile-teal"><Target size={20}/></span>
      <div><h2>Availability targets</h2><p>Measure each service against its target using endpoint checks in the selected range.</p>
        <details><summary>How error budgets work</summary><p>Your error budget is the number of checks that can fail before a service falls below its target. Pulseboard rounds that allowance down to a whole check.</p></details>
      </div>
    </div>
    {services.length ? <section className="reliability-grid" aria-label="Service availability targets">
      {services.map(service => <ObjectiveCard key={service.id} service={service} onEdit={onEdit ? () => onEdit(service) : undefined}/>)}
    </section> : <section className="panel"><Empty icon={Gauge} title={busy ? 'Loading availability targets…' : 'No services found.'}>{!busy && 'Add a service to track it against an availability target.'}</Empty></section>}
  </>;
}

function ObjectiveCard({ service, onEdit }: { service: ReliabilityService; onEdit?: () => void }) {
  const { name, totalChecks, failedChecks, availabilityTargetBps } = service;
  const allowed = Math.floor(totalChecks * (10000 - availabilityTargetBps) / 10000);
  const remaining = Math.max(0, allowed - failedChecks);
  const meetsTarget = failedChecks <= allowed;
  const budgetUsed = allowed ? Math.min(100, failedChecks * 100 / allowed) : failedChecks ? 100 : 0;
  const target = percent.format(availabilityTargetBps / 10000);
  const observed = totalChecks ? percent.format((totalChecks - failedChecks) / totalChecks) : '—';
  const availability = !meetsTarget && observed === target ? '<' + observed : observed;

  return <article className="panel objective-card" aria-label={name}>
    <header className="objective-head"><span className="service-icon"><Server size={17}/></span><div><h2>{name}</h2><p>{service.monitoringEnabled ? 'Endpoint checks enabled' : 'Endpoint checks off'}</p></div>
      <Badge tone={!totalChecks ? 'neutral' : meetsTarget ? 'good' : 'bad'}>{!totalChecks ? 'No checks' : meetsTarget ? 'Meets target' : 'Below target'}</Badge>
    </header>
    <dl className="objective-values"><div><dt>Availability</dt><dd>{availability}</dd></div><div><dt>Target</dt><dd>{target}</dd></div></dl>
    <div className="objective-budget"><div><strong>Error budget</strong><span>{!totalChecks ? 'Awaiting samples' : !allowed ? 'Zero failures allowed' : `${formatNumber(remaining)} of ${formatNumber(allowed)} remaining`}</span></div>
      {totalChecks > 0 && allowed > 0 && <progress className={meetsTarget ? '' : 'exceeded'} value={budgetUsed} max={100} aria-label={'Error budget used for ' + name}/>}
    </div>
    <footer className="objective-footer"><span>{totalChecks ? `${formatNumber(failedChecks)} of ${formatNumber(totalChecks)} ${totalChecks === 1 ? 'check' : 'checks'} failed` : 'No checks in this time range'}</span>{onEdit && <button className="button button-small" onClick={onEdit}>Edit target</button>}</footer>
  </article>;
}
