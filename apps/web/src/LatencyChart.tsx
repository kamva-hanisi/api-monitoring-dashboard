import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
export default function LatencyChart({ points }: { points: { timestamp: string; latency: number; requests: number }[] }) {
  return <ResponsiveContainer width="100%" height={260}><LineChart data={points.map(point => ({ ...point, time: new Date(point.timestamp).getTime() }))}>
    <CartesianGrid stroke="#27344c"/>
    <XAxis dataKey="time" type="number" domain={['dataMin', 'dataMax']} tickFormatter={value => new Date(value).toLocaleString()} stroke="#8b9bb4"/>
    <YAxis unit="ms" stroke="#8b9bb4"/>
    <Tooltip labelFormatter={value => new Date(Number(value)).toLocaleString()}/>
    <Line type="monotone" dataKey="latency" stroke="#9587ff" dot={false}/>
  </LineChart></ResponsiveContainer>;
}
