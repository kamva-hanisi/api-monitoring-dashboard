import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response, NextFunction } from 'express';
import { prisma } from './db.js';
const derive = promisify(scrypt);
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function matchesToken(token: string, expectedHash: string) {
  const actual = Buffer.from(digest(token), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(password: string, hash: string) {
  const [salt, encoded] = hash.split(':');
  if (!salt || !encoded) return false;
  const expected = Buffer.from(encoded, 'hex');
  const actual = await derive(password, salt, 64) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export const sessionCookie = (token: string, maxAge = 28800) =>
  `pulseboard_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
export function sessionToken(req: Request) {
  return req.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith('pulseboard_session='))?.slice('pulseboard_session='.length);
}
export async function authenticate(req: Request): Promise<string | null> {
  const token = sessionToken(req);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: digest(token) } });
  return session && session.expiresAt > new Date() ? session.userId : null;
}
export async function requireUser(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = await authenticate(req);
    if (!userId) { res.status(401).json({ error: 'Sign in required' }); return; }
    res.locals.userId = userId;
    next();
  } catch (error) { next(error); }
}
export async function provisionUser(email: string, password: string) {
  if (!email.includes('@') || password.length < 12 || password.length > 256) throw new Error('Use a valid email and a password of 12–256 characters');
  const passwordHash = await hashPassword(password);
  return prisma.user.upsert({ where: { email: email.toLowerCase() }, update: { passwordHash }, create: { email: email.toLowerCase(), passwordHash } });
}

export const signupPasswordMinLength = 6;
export const signupValidationMessage = `Use a valid email and a password of ${signupPasswordMinLength}–256 characters`;

export async function registerUser(email: string, password: string) {
  if (!email.includes('@') || password.length < signupPasswordMinLength || password.length > 256) throw new Error(signupValidationMessage);
  return prisma.user.create({ data: { email: email.toLowerCase(), passwordHash: await hashPassword(password) } });
}
