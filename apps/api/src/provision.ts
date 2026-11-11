import 'dotenv/config';
import { provisionUser } from './auth.js';
import { prisma } from './db.js';
try {
  const email = process.env.ADMIN_EMAIL ?? '';
  const password = process.env.ADMIN_PASSWORD ?? '';
  const user = await provisionUser(email, password);
  await prisma.session.deleteMany({ where: { userId: user.id } });
  if (process.env.CLAIM_LEGACY_SERVICES === 'true') await prisma.service.updateMany({ where: { ownerId: null }, data: { ownerId: user.id } });
  console.log('Account provisioned; existing sessions revoked.');
} finally { await prisma.$disconnect(); }
