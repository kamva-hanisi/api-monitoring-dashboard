import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword, digest, sessionCookie } from './auth.js';
import { isPublicIPv4 } from './monitor.js';
describe('credential security', () => {
  it('salts passwords and rejects incorrect passwords', async () => {
    const first = await hashPassword('correct horse battery staple');
    const second = await hashPassword('correct horse battery staple');
    expect(first).not.toBe(second);
    expect(await verifyPassword('correct horse battery staple', first)).toBe(true);
    expect(await verifyPassword('wrong', first)).toBe(false);
    expect(digest('token')).not.toContain('token');
    expect(sessionCookie('abc')).toContain('HttpOnly; SameSite=Strict');
  });
});
describe('monitor target security', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '169.254.169.254', '100.64.1.1', '0.0.0.0', '198.18.0.1', '192.0.2.1', '224.0.0.1', '::1', '::ffff:127.0.0.1', '2001:db8::1'])('blocks private/reserved address %s', address => expect(isPublicIPv4(address)).toBe(false));
  it('accepts public IPv4', () => expect(isPublicIPv4('8.8.8.8')).toBe(true));
});
