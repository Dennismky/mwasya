import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSession, noStore, sameOrigin } from '../_lib/session.js';
import { burst } from '../_lib/burst.js';
import { devLogin, devLoginConfigured } from '../_lib/devLogin.js';

/**
 * GET  /api/auth/session → { loggedIn, expiresAt, operator, dev } (never the token itself).
 * POST /api/auth/session { name, password } → developer sign-in on mwasya.site (see _lib/devLogin.ts).
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!burst(req, res, 'session', 120)) return;
  noStore(res);
  if (req.method === 'POST') {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'bad_origin' });
    try { return await devLogin(req, res); } catch { return res.status(500).json({ error: 'server_error' }); }
  }
  const s = getSession(req);
  return res.status(200).json(s
    ? { loggedIn: true, expiresAt: s.expiresAt, operator: Boolean(s.operatorId), dev: Boolean(s.dev) }
    : { loggedIn: false, devLogin: devLoginConfigured() });
}
