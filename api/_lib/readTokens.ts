import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { query } from './db.js';

/**
 * Saved READ-ONLY Deriv logins (scope `application_read` only: reads markup statistics, cannot trade, cannot move money).
 * They let Mwasya keep a mentor's markup up to date while the mentor is offline. Trading logins are never saved.
 *
 * - Encrypted with AES-256-GCM under a key derived from SESSION_SECRET (HKDF, its own label), never stored in plain text.
 * - Deriv issues no refresh tokens, so each one lasts as long as Deriv says (about 30 days); then the mentor reconnects.
 * - A login Deriv rejects (401/403) is deleted at once.
 */

function key(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET is not set');
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'base64'), Buffer.alloc(0), 'mwasya:read-only-deriv-login:v1', 32));
}

function seal(token: string, operatorId: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  c.setAAD(Buffer.from(operatorId)); // a sealed login only opens for the mentor it was saved for
  const body = Buffer.concat([c.update(token, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

function open(sealed: string, operatorId: string): string | null {
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    d.setAAD(Buffer.from(operatorId));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

let ready: Promise<unknown> | null = null;
export function ensureReadTokenTable(): Promise<unknown> {
  ready ??= query(`create table if not exists operator_read_tokens (
      operator_id uuid primary key references operators(id) on delete cascade,
      token_enc text not null, expires_at timestamptz not null, created_at timestamptz not null default now())`)
    .catch((e) => { ready = null; throw e; });
  return ready;
}

export async function saveReadToken(operatorId: string, token: string, expiresAt: number): Promise<void> {
  await ensureReadTokenTable();
  await query(
    `insert into operator_read_tokens (operator_id, token_enc, expires_at, created_at) values ($1, $2, to_timestamp($3 / 1000.0), now())
     on conflict (operator_id) do update set token_enc = excluded.token_enc, expires_at = excluded.expires_at, created_at = now()`,
    [operatorId, seal(token, operatorId), expiresAt]);
}

export async function dropReadToken(operatorId: string): Promise<void> {
  await ensureReadTokenTable().catch(() => undefined);
  await query(`delete from operator_read_tokens where operator_id = $1`, [operatorId]).catch(() => undefined);
}

/** Until when this mentor's saved read-only login works (null = none saved). */
export async function readTokenUntil(operatorId: string): Promise<string | null> {
  await ensureReadTokenTable().catch(() => undefined);
  const [r] = await query<{ expires_at: string }>(
    `select expires_at from operator_read_tokens where operator_id = $1 and expires_at > now()`, [operatorId]).catch(() => []);
  return r?.expires_at ?? null;
}

/** Saved, unexpired read-only logins for these mentors whose markup for today is older than `staleMs`, oldest first. */
export async function staleReadTokens(ids: string[], staleMs: number, limit: number): Promise<{ operatorId: string; token: string }[]> {
  if (!ids.length) return [];
  await ensureReadTokenTable().catch(() => undefined);
  const rows = await query<{ operator_id: string; token_enc: string }>(
    `select t.operator_id, t.token_enc from operator_read_tokens t
       left join operator_daily_earnings d on d.operator_id = t.operator_id and d.day = (now() at time zone 'utc')::date
      where t.operator_id = any($1::uuid[]) and t.expires_at > now()
        and (d.fetched_at is null or d.fetched_at < now() - ($2::int * interval '1 millisecond'))
      order by d.fetched_at asc nulls first limit $3`, [ids, staleMs, limit]).catch(() => []);
  const out: { operatorId: string; token: string }[] = [];
  for (const r of rows) {
    const token = open(r.token_enc, r.operator_id);
    if (token) out.push({ operatorId: r.operator_id, token });
    else await dropReadToken(r.operator_id); // SESSION_SECRET changed: the mentor reconnects once
  }
  return out;
}
