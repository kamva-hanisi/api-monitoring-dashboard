import { useId } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatNumber, type MetricPoint, type Range } from './workspace';

export type ChartMetric = 'latency' | 'requests';

export default function LatencyChart({ points, range, metric }: { points: MetricPoint[]; range: Range; metric: ChartMetric }) {
  const fillId = useId();
  const isLatency = metric === 'latency';
  const tickDate = new Intl.DateTimeFormat(undefined, range === '1h' || range === '24h' ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { month: 'short', day: 'numeric' });
  const tooltipDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const data = points.map(point => ({ ...point, time: Date.parse(point.timestamp) }));
  const first = data[0].time;
  const last = data.at(-1)!.time;
  const step = range === '1h' ? 60_000 : range === '24h' ? 3_600_000 : 86_400_000;
  const tickStep = Math.max(1, Math.ceil((last - first) / step / 5)) * step;
  const ticks = Array.from({ length: Math.floor((last - first) / tickStep) + 1 }, (_, index) => first + index * tickStep);
  const domain = first === last ? [first - step, last + step] : [first, last];
  return <ResponsiveContainer width="100%" height="100%" minWidth={0}>
    <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }} accessibilityLayer>
      <defs><linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#24ac84" stopOpacity={.26}/><stop offset="100%" stopColor="#24ac84" stopOpacity={.015}/></linearGradient></defs>
      <CartesianGrid stroke="#e5ebe7" strokeDasharray="4 4" vertical={false}/>
      <XAxis dataKey="time" type="number" domain={domain} ticks={ticks} minTickGap={14} tickFormatter={value => tickDate.format(value)} stroke="#65736c" tickLine={false} axisLine={false} tickMargin={10} tick={{ fontSize: 12 }}/>
      <YAxis width={56} tickCount={5} allowDecimals={false} tickFormatter={value => `${formatNumber(value)}${isLatency ? ' ms' : ''}`} stroke="#65736c" tickLine={false} axisLine={false} tickMargin={8} tick={{ fontSize: 12 }}/>
      <Tooltip labelFormatter={value => tooltipDate.format(Number(value))} formatter={(value: number) => [`${formatNumber(Math.round(value))}${isLatency ? ' ms' : ''}`, isLatency ? 'Average latency' : 'Requests']} contentStyle={{ border: '1px solid #dce6df', borderRadius: 10, boxShadow: '0 6px 24px #142f2314' }} cursor={{ stroke: '#81b09c', strokeDasharray: '4 4' }}/>
      <Area type="linear" dataKey={metric} stroke="#087c5c" strokeWidth={2.5} fill={`url(#${fillId})`} dot={data.length === 1 ? { r: 4, fill: '#087c5c' } : false} activeDot={{ r: 5, fill: '#087c5c', stroke: '#fff', strokeWidth: 2 }} isAnimationActive={false}/>
    </AreaChart>
  </ResponsiveContainer>;
}
