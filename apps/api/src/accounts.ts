import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { digest, hashPassword, sessionToken, signupPasswordMinLength, verifyPassword } from './auth.js';
import { prisma } from './db.js';
import { rateLimit } from './security.js';

const tokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
const passwordSchema = z.string().min(signupPasswordMinLength).max(256);
export const accountEmailEnabled = () => Boolean(process.env.ACCOUNT_EMAIL_RELAY_URL);

type TokenKind = 'reset' | 'verify';
async function issueLink(userId: string, email: string, kind: TokenKind) {
  const relay = new URL(process.env.ACCOUNT_EMAIL_RELAY_URL!);
  const local = process.env.NODE_ENV !== 'production' && ['127.0.0.1', 'localhost', '[::1]'].includes(relay.hostname);
  if (relay.username || relay.password || (relay.protocol !== 'https:' && !(local && relay.protocol === 'http:'))) throw new Error('Invalid account email relay');
  const token = randomBytes(32).toString('hex');
  const hash = digest(token);
  const link = new URL(kind === 'reset' ? '/reset-password' : '/verify-email', process.env.WEB_ORIGIN ?? 'http://localhost:5173');
  link.hash = 'token=' + token;
  const minutes = kind === 'reset' ? 30 : 1440;
  await prisma.accountToken.create({ data: { hash, userId, kind, expiresAt: new Date(Date.now() + minutes * 60000) } });
  try {
    const subject = kind === 'reset' ? 'Reset your Pulseboard password' : 'Verify your Pulseboard email';
    const relayToken = process.env.ACCOUNT_EMAIL_RELAY_TOKEN;
    const response = await fetch(relay, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...(relayToken ? { Authorization: 'Bearer ' + relayToken } : {}) },
      body: JSON.stringify({ to: email, subject, text: subject + '\n\n' + link.href + '\n\nThis link expires in ' + minutes + ' minutes.' }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error('Email relay returned a failure');
  } catch (error) {
    await prisma.accountToken.deleteMany({ where: { hash } });
    throw error;
  }
}

export async function sendInitialVerification(user: { id: string; email: string }) {
  if (accountEmailEnabled()) await issueLink(user.id, user.email, 'verify');
}

export const publicAccountRoutes = Router();
publicAccountRoutes.post('/password/forgot', rateLimit(5, 900000), async (req, res) => {
  const email = z.string().email().max(254).safeParse(req.body?.email);
  if (!email.success) { res.status(400).json({ error: 'Enter a valid email address' }); return; }
  if (!accountEmailEnabled()) { res.status(503).json({ error: 'Account email is unavailable' }); return; }
  const address = email.data.toLowerCase();
  res.status(202).json({ accepted: true });
  void prisma.user.findUnique({ where: { email: address }, select: { id: true } })
    .then(user => user && issueLink(user.id, address, 'reset'))
    .catch(() => console.error(JSON.stringify({ event: 'account_reset_email_failed' })));
});

publicAccountRoutes.post('/password/reset', rateLimit(10, 900000), async (req, res) => {
  const body = z.object({ token: tokenSchema, password: passwordSchema }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: 'Provide a reset link and a password of at least ' + signupPasswordMinLength + ' characters' }); return; }
  const hash = digest(body.data.token);
  const token = await prisma.accountToken.findFirst({ where: { hash, kind: 'reset', expiresAt: { gt: new Date() } } });
  const passwordHash = token && await hashPassword(body.data.password);
  const changed = token && await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${token.userId} FOR UPDATE`;
    const claimed = await tx.accountToken.deleteMany({ where: { hash, kind: 'reset', expiresAt: { gt: new Date() } } });
    if (!claimed.count) return false;
    await tx.user.update({ where: { id: token.userId }, data: { passwordHash: passwordHash! } });
    await tx.accountToken.deleteMany({ where: { userId: token.userId, kind: 'reset' } });
    await tx.session.deleteMany({ where: { userId: token.userId } });
    return true;
  });
  if (!changed) { res.status(400).json({ error: 'This password reset link has expired or been used' }); return; }
  res.sendStatus(204);
});

publicAccountRoutes.post('/email/verify', rateLimit(15, 900000), async (req, res) => {
  const parsed = tokenSchema.safeParse(req.body?.token);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid verification link' }); return; }
  const verified = await prisma.$transaction(async tx => {
    const hash = digest(parsed.data);
    const token = await tx.accountToken.findFirst({ where: { hash, expiresAt: { gt: new Date() }, kind: 'verify' } });
    if (!token) return false;
    const claimed = await tx.accountToken.deleteMany({ where: { hash, expiresAt: { gt: new Date() }, kind: 'verify' } });
    if (!claimed.count) return false;
    await tx.user.update({ where: { id: token.userId }, data: { emailVerifiedAt: new Date() } });
    return true;
  });
  if (!verified) { res.status(400).json({ error: 'This verification link has expired or been used' }); return; }
  res.sendStatus(204);
});

export const accountRoutes = Router();
accountRoutes.post('/email/verification', rateLimit(5, 900000), async (_req, res) => {
  if (!accountEmailEnabled()) { res.status(503).json({ error: 'Account email is unavailable' }); return; }
  const user = await prisma.user.findUnique({ where: { id: res.locals.userId }, select: { id: true, email: true, emailVerifiedAt: true } });
  if (!user) { res.status(401).json({ error: 'Sign in required' }); return; }
  if (user.emailVerifiedAt) { res.sendStatus(204); return; }
  try { await issueLink(user.id, user.email, 'verify'); }
  catch { res.status(502).json({ error: 'Could not send the verification email. Try again.' }); return; }
  res.status(202).json({ accepted: true });
});

accountRoutes.post('/password', rateLimit(8, 900000), async (req, res) => {
  const body = z.object({ currentPassword: z.string().min(1).max(256), password: passwordSchema }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: 'Provide your current password and a new password of at least ' + signupPasswordMinLength + ' characters' }); return; }
  const userId = res.locals.userId as string;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!user || !await verifyPassword(body.data.currentPassword, user.passwordHash)) { res.status(400).json({ error: 'Current password is incorrect' }); return; }
  const passwordHash = await hashPassword(body.data.password);
  const token = sessionToken(req);
  const changed = await prisma.$transaction(async tx => {
    const result = await tx.user.updateMany({ where: { id: userId, passwordHash: user.passwordHash }, data: { passwordHash } });
    if (!result.count) return false;
    await tx.accountToken.deleteMany({ where: { userId, kind: 'reset' } });
    await tx.session.deleteMany({ where: { userId, ...(token ? { tokenHash: { not: digest(token) } } : {}) } });
    return true;
  });
  if (!changed) { res.status(409).json({ error: 'Password changed during this request. Sign in again.' }); return; }
  res.sendStatus(204);
});
