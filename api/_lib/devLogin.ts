import { scryptSync, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { query } from './db.js';
import { setSession } from './session.js';
import { resolveTenant } from './tenant.js';
import { clientIp, rateLimit } from './guard.js';

/**
 * Developer sign-in on mwasya.site: the platform's developer signs in with a name + password and lands in the owner
 * account, without going through Deriv. Mentors still sign in with Deriv on mwasya.site, and clients with Deriv on the
 * mentors' sites; this works on mwasya.site only, never on a trader site.
 *
 * Turned on by two server-only environment variables (Vercel → Settings → Environment Variables):
 *   DEV_LOGIN                — the sign-in name(s), comma separated, e.g. "yourname,yourname@gmail.com"
 *   DEV_LOGIN_PASSWORD_HASH  — made with: npm run dev-password -- 'your password'
 * Without them the developer form says it is not set up and nothing else changes.
 */

// EDIT HERE: how long a developer sign-in lasts, and attempts allowed per IP per 15 minutes.
const DEV_SESSION_MS = 12 * 3600_000, DEV_ATTEMPTS = 8;

export function devLoginConfigured(): boolean {
  return Boolean(process.env.DEV_LOGIN && process.env.DEV_LOGIN_PASSWORD_HASH);
}

/** Checks a password against "scrypt$<salt hex>$<hash hex>" (scripts/dev-password.mjs). Constant time. */
function passwordOk(password: string, stored: string): boolean {
  const [alg, saltHex, hashHex] = stored.trim().split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, 'hex');
  if (!want.length) return false;
  const got = scryptSync(password, Buffer.from(saltHex, 'hex'), want.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(want, got);
}

/** "yourname" matches "yourname" or "yourname@gmail.com" in DEV_LOGIN, and the full email matches itself. */
function nameOk(name: string): boolean {
  const allowed = (process.env.DEV_LOGIN ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const n = name.trim().toLowerCase();
  return allowed.some((a) => a === n || (!n.includes('@') && a.split('@')[0] === n));
}

/** The owner account (created the first time if the platform has none yet). */
async function ownerId(): Promise<string> {
  const [o] = await query<{ id: string }>(`select id from operators where role = 'owner' order by created_at limit 1`);
  if (o) return o.id;
  const [n] = await query<{ id: string }>(`insert into operators (role, status) values ('owner', 'active') returning id`);
  await query(`update operators set parent_id = $1 where parent_id is null and id <> $1`, [n.id]);
  return n.id;
}

/** POST /api/auth/session { name, password } */
export async function devLogin(req: VercelRequest, res: VercelResponse) {
  const tenant = await resolveTenant(req);
  if (tenant.kind !== 'platform') return res.status(404).json({ error: 'not_here' });
  if (!devLoginConfigured()) return res.status(503).json({ error: 'Developer sign-in is not set up yet. Add DEV_LOGIN and DEV_LOGIN_PASSWORD_HASH on Vercel.' });
  if (!(await rateLimit(`devlogin:${clientIp(req)}`, DEV_ATTEMPTS, 900))) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
  const { name, password } = (req.body ?? {}) as { name?: unknown; password?: unknown };
  if (typeof name !== 'string' || typeof password !== 'string' || name.length > 120 || password.length > 200) {
    return res.status(401).json({ error: 'Wrong name or password.' });
  }
  // The hash always runs, so a wrong name takes as long as a wrong password.
  const pwGood = passwordOk(password, process.env.DEV_LOGIN_PASSWORD_HASH!);
  if (!pwGood || !nameOk(name)) return res.status(401).json({ error: 'Wrong name or password.' });
  const operatorId = await ownerId();
  await query(`insert into audit_log (actor_id, action, target_id, meta) values ($1, 'auth.dev_login', $1, $2)`,
    [operatorId, JSON.stringify({ ip: clientIp(req) })]).catch(() => undefined);
  const expiresAt = Date.now() + DEV_SESSION_MS;
  setSession(res, { accessToken: '', expiresAt, operatorId, dev: true });
  return res.status(200).json({ ok: true, expiresAt });
}
