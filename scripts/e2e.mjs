import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
config({ path: 'apps/api/.env', quiet: true });
const databaseURL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseURL) throw new Error('Set TEST_DATABASE_URL or DATABASE_URL to a local development PostgreSQL database.');
const url = new URL(databaseURL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('E2E tests only accept local development databases.');
const schema = `e2e_${randomBytes(12).toString('hex')}`;
url.searchParams.set('schema', schema);
const prisma = new PrismaClient({ datasourceUrl: url.href });
const password = randomBytes(24).toString('hex');
const env = { ...process.env, DATABASE_URL: url.href, ADMIN_EMAIL: '', ADMIN_PASSWORD: '', CLAIM_LEGACY_SERVICES: 'false', E2E_EMAIL: 'test@pulseboard.local', E2E_PASSWORD: password, E2E_SECOND_EMAIL: 'second@pulseboard.local', E2E_SECOND_PASSWORD: randomBytes(24).toString('hex'), MONITOR_WORKER: 'false', NODE_ENV: 'test' };
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run via npm run test:e2e -w @monitor/web');
async function run(args) {
  const child = spawn(process.execPath, [npm, ...args], { env, stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
  if (code !== 0) throw new Error(`Command failed (${code}): npm ${args.join(' ')}`);
}
try {
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  await run(['exec', '-w', '@monitor/api', '--', 'prisma', 'migrate', 'deploy']);
  for (const [email, secret] of [[env.E2E_EMAIL, env.E2E_PASSWORD], [env.E2E_SECOND_EMAIL, env.E2E_SECOND_PASSWORD]]) {
    const salt = randomBytes(16).toString('hex');
    await prisma.user.create({ data: { email, passwordHash: `${salt}:${scryptSync(secret, salt, 64).toString('hex')}` } });
  }
  await run(['run', 'build', '-w', '@monitor/sdk']);
  await run(['run', 'build', '-w', '@monitor/api']);
  await run(['exec', '-w', '@monitor/web', '--', 'playwright', 'test']);
} finally {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await prisma.$disconnect();
}
