import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
config({ path: 'apps/api/.env', quiet: true });
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to a local development PostgreSQL database.');
const url = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Benchmark requires a local development database.');
const schema = `benchmark_${randomBytes(12).toString('hex')}`;
url.searchParams.set('schema', schema);
const prisma = new PrismaClient({ datasourceUrl: url.href });
const baseURL = 'http://127.0.0.1:4401';
let server;
let cookie = '';
const sampleCount = 100;
const concurrency = 10;
async function measure(path, options) {
  const one = async () => {
    const start = performance.now();
    const response = await fetch(`${baseURL}${path}`, { ...options, headers: { ...options?.headers, Cookie: cookie }, signal: AbortSignal.timeout(10000) });
    await response.arrayBuffer();
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return performance.now() - start;
  };
  for (let i = 0; i < 10; i++) await one();
  const values = [];
  let next = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => { while (next++ < sampleCount) values.push(await one()); }));
  const elapsedMs = performance.now() - start;
  values.sort((a, b) => a - b);
  const percentile = p => Number(values[Math.ceil(values.length * p) - 1].toFixed(3));
  return { path, method: options?.method ?? 'GET', samples: values.length, concurrency, warmup: 10, elapsedMs: Number(elapsedMs.toFixed(3)),
    requestsPerSecond: Number((sampleCount * 1000 / elapsedMs).toFixed(2)), p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99), maxMs: percentile(1), errors: 0,
    sortedSamplesMs: values.map(value => Number(value.toFixed(3))) };
}
try {
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const migration = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy', '--schema', 'apps/api/prisma/schema.prisma'], { env: { ...process.env, DATABASE_URL: url.href }, encoding: 'utf8' });
  if (migration.status !== 0) throw new Error(migration.stderr || migration.stdout);
  const password = randomBytes(24).toString('hex');
  const salt = randomBytes(16).toString('hex');
  const user = await prisma.user.create({ data: { email: 'benchmark@pulseboard.local', passwordHash: `${salt}:${scryptSync(password, salt, 64).toString('hex')}` } });
  const services = Array.from({ length: 10 }, (_, i) => ({ id: `bench-service-${i}`, name: `Benchmark ${i}`, endpoint: `https://example.com/${i}`, ownerId: user.id }));
  await prisma.service.createMany({ data: services });
  const epoch = Date.now() - 3600000;
  for (let offset = 0; offset < 10000; offset += 1000) await prisma.requestLog.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({ id: `bench-log-${offset + i}`, serviceId: services[(offset + i) % 10].id, method: 'GET', path: '/benchmark', statusCode: (offset + i) % 20 === 0 ? 500 : 200, durationMs: (offset + i) % 250, createdAt: new Date(epoch + offset + i) })) });
  const [version] = await prisma.$queryRaw`SELECT version()`;
  const plan = await prisma.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM "RequestLog" ORDER BY "createdAt" DESC LIMIT 100`;
  server = spawn(process.execPath, ['apps/api/dist/server.js'], { env: { ...process.env, DATABASE_URL: url.href, HOST: '127.0.0.1', PORT: '4401', MONITOR_WORKER: 'false', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('API startup timed out')), 15000);
    server.once('error', error => { clearTimeout(timeout); reject(error); });
    server.once('exit', code => { clearTimeout(timeout); reject(new Error(`API exited: ${code}`)); });
    server.stderr.on('data', data => process.stderr.write(data));
    server.stdout.on('data', data => { if (data.toString().includes('API ready')) { clearTimeout(timeout); resolve(); } });
  });
  const login = await fetch(`${baseURL}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: user.email, password }) });
  if (!login.ok) throw new Error('Benchmark login failed');
  cookie = login.headers.get('set-cookie').split(';')[0]; await login.arrayBuffer();
  const results = [];
  for (const path of ['/api/health', '/api/services', '/api/overview?range=24h']) results.push(await measure(path));
  results.push(await measure('/api/requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ serviceId: services[0].id, method: 'GET', path: '/benchmark', statusCode: 200, durationMs: 12 }) }));
  const report = { measuredAt: new Date().toISOString(), scenario: 'authenticated-v2-24h', environment: { node: process.version, os: `${platform()} ${release()}`, cpu: cpus()[0].model, logicalCPUs: cpus().length, postgres: version.version, prisma: require('@prisma/client/package.json').version }, dataset: { services: 10, initialRequestLogs: 10000, schemaIsolation: true, recordsInSelectedRange: 10000 }, notes: ['Local loopback HTTP; client and API share a host.', 'Closed-loop load, concurrency 10. Session authentication and rate limiting enabled; worker disabled.', '100 measured requests and 10 warmups per endpoint stay within security rate limits.', 'This workload differs from the earlier baseline and is not a before/after improvement comparison.'], results, queryPlan: plan };
  await mkdir('docs/benchmarks', { recursive: true });
  const path = `docs/benchmarks/${new Date().toISOString().replaceAll(':', '-')}.json`;
  await writeFile(path, JSON.stringify(report, null, 2) + '\n');
  console.table(results.map(({ sortedSamplesMs, ...result }) => result)); console.log(`Report: ${path}`);
} finally {
  if (server && server.exitCode === null) { const stopped = once(server, 'exit'); server.kill(); await stopped; }
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await prisma.$disconnect();
}
