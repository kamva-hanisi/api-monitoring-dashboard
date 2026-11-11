import type { RequestHandler } from 'express';
export function rateLimit(limit: number, windowMs = 60000): RequestHandler {
  const entries = new Map<string, { count: number; reset: number }>();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    let entry = entries.get(key);
    if (!entry || entry.reset <= now) {
      if (entries.size >= 10000) {
        for (const [ip, value] of entries) if (value.reset <= now) entries.delete(ip);
        if (entries.size >= 10000) { res.status(429).json({ error: 'Rate limit capacity reached' }); return; }
      }
      entry = { count: 0, reset: now + windowMs }; entries.set(key, entry);
    }
    if (++entry.count > limit) {
      res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      res.status(429).json({ error: 'Too many requests' }); return;
    }
    next();
  };
}
export const originProtection: RequestHandler = (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin && req.headers.origin !== (process.env.WEB_ORIGIN ?? 'http://localhost:5173')) {
    res.status(403).json({ error: 'Origin not allowed' }); return;
  }
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && req.headers.cookie && !req.is('application/json')) {
    res.status(415).json({ error: 'Use application/json for authenticated changes' }); return;
  }
  next();
};
