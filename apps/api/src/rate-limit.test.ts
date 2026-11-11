import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { rateLimit } from './security.js';
describe('rate limiting', () => {
  it('bounds traffic and returns an actionable retry deadline', async () => {
    const app = express();
    app.get('/', rateLimit(2), (_req, res) => res.json({ ok: true }));
    expect((await request(app).get('/')).status).toBe(200);
    expect((await request(app).get('/')).status).toBe(200);
    const blocked = await request(app).get('/');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });
});
