import { app, prisma } from './index.js';
import { provisionUser } from './auth.js';
import { startWorker } from './monitor.js';
const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? '127.0.0.1';
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const existing = await prisma.user.findUnique({ where: { email: process.env.ADMIN_EMAIL.toLowerCase() } });
  if (!existing) {
    const user = await provisionUser(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
    if (process.env.CLAIM_LEGACY_SERVICES === 'true') await prisma.service.updateMany({ where: { ownerId: null }, data: { ownerId: user.id } });
  }
}
if (process.env.NODE_ENV === 'production') {
  if (!process.env.WEB_ORIGIN?.startsWith('https://')) throw new Error('Production requires an HTTPS WEB_ORIGIN');
  if (await prisma.user.count() === 0) throw new Error('Provision an administrator before production startup');
}
const stopWorker = process.env.MONITOR_WORKER === 'false' ? async () => {} : startWorker();
const server = app.listen(port, host, () => console.log(`API ready at http://${host}:${port}`));
let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => process.exit(1), 15000); deadline.unref();
  server.close(() => { void stopWorker().then(() => prisma.$disconnect()).finally(() => clearTimeout(deadline)); });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
