import { randomBytes } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { digest } from './auth.js';
import { prisma } from './db.js';
import { rateLimit } from './security.js';

const roleSchema = z.enum(['viewer', 'editor']);
const ownWorkspace = (actor: string) => ({ ownerId: actor, role: 'owner' });

export async function workspaceAccess(req: Request, actor: string) {
  const selected = req.get('X-Pulseboard-Workspace');
  if (!selected || selected === actor) return ownWorkspace(actor);
  if (selected.length > 100) return null;
  const membership = await prisma.workspaceMembership.findUnique({ where: { ownerId_memberId: { ownerId: selected, memberId: actor } } });
  return membership && roleSchema.safeParse(membership.role).success ? membership : null;
}

export const requireWorkspace: RequestHandler = async (req, res, next) => {
  const access = await workspaceAccess(req, res.locals.userId);
  if (!access) { res.status(404).json({ error: 'Workspace not found' }); return; }
  if (access.role === 'viewer' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    res.status(403).json({ error: 'This workspace is read-only for your account' }); return;
  }
  res.locals.workspaceOwnerId = access.ownerId;
  res.locals.workspaceRole = access.role;
  next();
};

export const requireWorkspaceOwner: RequestHandler = (_req, res, next) => {
  if (res.locals.workspaceRole !== 'owner') { res.status(403).json({ error: 'Only the workspace owner can change these settings' }); return; }
  next();
};

export const workspaceRoutes = Router();
workspaceRoutes.get('/', async (_req, res) => {
  const access = await prisma.workspaceMembership.findMany({ where: { memberId: res.locals.userId }, include: { owner: { select: { email: true } } }, orderBy: { ownerId: 'asc' } });
  res.json([{ id: res.locals.userId, name: 'My workspace', role: 'owner' }, ...access.map(item => ({ id: item.ownerId, name: item.owner.email, role: item.role }))]);
});

workspaceRoutes.get('/members', async (_req, res) => {
  const ownerId = res.locals.userId as string;
  const [members, invitations] = await Promise.all([
    prisma.workspaceMembership.findMany({ where: { ownerId }, include: { member: { select: { email: true } } }, orderBy: { memberId: 'asc' } }),
    prisma.workspaceInvitation.findMany({ where: { ownerId, expiresAt: { gt: new Date() } }, select: { id: true, email: true, role: true, expiresAt: true }, orderBy: { email: 'asc' } }),
  ]);
  res.json({ members: members.map(item => ({ id: item.memberId, email: item.member.email, role: item.role })), invitations });
});

workspaceRoutes.post('/invitations', rateLimit(30), async (req, res) => {
  const body = z.object({ email: z.string().email().max(254).transform(value => value.toLowerCase()), role: roleSchema }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: 'Enter a valid email and workspace role' }); return; }
  const ownerId = res.locals.userId as string;
  const account = await prisma.user.findUnique({ where: { email: body.data.email }, select: { id: true } });
  if (account?.id === ownerId) { res.status(400).json({ error: 'You already own this workspace' }); return; }
  if (account && await prisma.workspaceMembership.findUnique({ where: { ownerId_memberId: { ownerId, memberId: account.id } } })) {
    res.status(409).json({ error: 'This account is already a workspace member' }); return;
  }
  const token = randomBytes(32).toString('hex');
  const data = { ...body.data, tokenHash: digest(token), expiresAt: new Date(Date.now() + 7 * 86400000) };
  const invite = await prisma.workspaceInvitation.upsert({
    where: { ownerId_email: { ownerId, email: data.email } },
    create: { ...data, ownerId }, update: data, select: { expiresAt: true },
  });
  res.status(201).json({ token, expiresAt: invite.expiresAt });
});

workspaceRoutes.delete('/invitations/:id', async (req, res) => {
  const result = await prisma.workspaceInvitation.deleteMany({ where: { id: req.params.id, ownerId: res.locals.userId } });
  res.sendStatus(result.count ? 204 : 404);
});

workspaceRoutes.post('/invitations/accept', rateLimit(30), async (req, res) => {
  const body = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: 'Invalid invitation link' }); return; }
  const memberId = res.locals.userId as string;
  const ownerId = await prisma.$transaction(async tx => {
    const invite = await tx.workspaceInvitation.findUnique({ where: { tokenHash: digest(body.data.token) } });
    const member = await tx.user.findUnique({ where: { id: memberId }, select: { email: true } });
    if (!invite || invite.ownerId === memberId || invite.email !== member?.email) return null;
    const claimed = await tx.workspaceInvitation.deleteMany({ where: { id: invite.id, tokenHash: invite.tokenHash, expiresAt: { gt: new Date() } } });
    if (!claimed.count) return null;
    await tx.workspaceMembership.upsert({
      where: { ownerId_memberId: { ownerId: invite.ownerId, memberId } },
      create: { ownerId: invite.ownerId, memberId, role: invite.role }, update: {},
    });
    return invite.ownerId;
  });
  if (!ownerId) { res.status(404).json({ error: 'This invitation is expired or belongs to a different email address' }); return; }
  res.json({ id: ownerId });
});

workspaceRoutes.patch('/members/:id', async (req, res) => {
  const body = z.object({ role: roleSchema }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: 'Select a valid workspace role' }); return; }
  const result = await prisma.workspaceMembership.updateMany({ where: { ownerId: res.locals.userId, memberId: req.params.id }, data: body.data });
  res.sendStatus(result.count ? 204 : 404);
});

workspaceRoutes.delete('/members/:id', async (req, res) => {
  const result = await prisma.workspaceMembership.deleteMany({ where: { ownerId: res.locals.userId, memberId: req.params.id } });
  res.sendStatus(result.count ? 204 : 404);
});
