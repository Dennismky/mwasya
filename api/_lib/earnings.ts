import { derivFetch } from './deriv.js';
import { query } from './db.js';
import { dropReadToken } from './readTokens.js';

export interface MarkupStats {
  total_app_markup_usd?: number; total_volume_usd?: number; total_payout_usd?: number;
  total_contract_count?: number; total_client_count?: number; breakdown?: unknown[];
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** The Deriv app IDs of this mentor's Mwasya sites. */
async function siteAppIds(operatorId: string): Promise<string[]> {
  const rows = await query<{ id: string }>(`select distinct deriv_app_id as id from sites where operator_id = $1 and deriv_app_id is not null`, [operatorId]).catch(() => []);
  return rows.map((x) => String(x.id).trim()).filter(Boolean);
}

/**
 * Deriv's markup figures cover EVERY app on the mentor's Deriv account, including apps that have nothing to do with
 * Mwasya (their own older bot sites). Count only the rows of the apps their Mwasya sites trade through.
 * No site app yet, or none of Deriv's rows is one of their site apps: 0 (only markup earned through Mwasya counts).
 */
export function onlySiteApps(d: MarkupStats, appIds: string[]): MarkupStats {
  const rows = (Array.isArray(d.breakdown) ? d.breakdown : []) as { app_id?: unknown; app_markup_usd?: unknown; volume_usd?: unknown; payout_usd?: unknown; contract_count?: unknown; client_count?: unknown }[];
  const mine = rows.filter((b) => appIds.includes(String(b.app_id ?? '').trim()));
  // No Mwasya site with a Deriv app yet: nothing this mentor earns comes through Mwasya, so it counts as 0
  // (their other Deriv apps are none of our business).
  const none = { ...d, total_app_markup_usd: 0, total_volume_usd: 0, total_payout_usd: 0, total_contract_count: 0, total_client_count: 0, breakdown: [] };
  // Their site's app isn't among this Deriv account's apps (signed in with another account: Network warns): still 0.
  if (!appIds.length || !mine.length) return none;
  const sum = (k: keyof (typeof rows)[number]) => mine.reduce((t, b) => t + (Number(b[k]) || 0), 0);
  return { ...d, total_app_markup_usd: sum('app_markup_usd'), total_volume_usd: sum('volume_usd'), total_payout_usd: sum('payout_usd'),
    total_contract_count: sum('contract_count'), total_client_count: sum('client_count'), breakdown: mine };
}

/** Save a mentor's last-30-day markup so the owner/uplines can see it. */
/** The mentor's whole Deriv markup over 30 days (every app): their record, used to decide how to charge them. */
export async function saveEarnings(operatorId: string, d: MarkupStats): Promise<void> {
  await query(
    `insert into operator_earnings (operator_id, markup_30d, volume_30d, contracts_30d, clients_30d, breakdown, fetched_at)
     values ($1, $2, $3, $4, $5, $6, now())
     on conflict (operator_id) do update set markup_30d = excluded.markup_30d, volume_30d = excluded.volume_30d,
       contracts_30d = excluded.contracts_30d, clients_30d = excluded.clients_30d, breakdown = excluded.breakdown, fetched_at = now()`,
    [operatorId, Number(d.total_app_markup_usd ?? 0), Number(d.total_volume_usd ?? 0), Math.round(Number(d.total_contract_count ?? 0)),
      Math.round(Number(d.total_client_count ?? 0)), JSON.stringify(Array.isArray(d.breakdown) ? d.breakdown.slice(0, 20) : [])],
  );
}

/** Fetch the last 30 days with the mentor's own token and store it. Returns null if the token can't read markup. */
export async function snapshotEarnings(operatorId: string, token: string): Promise<MarkupStats | null> {
  const to = ymd(new Date()), from = ymd(new Date(Date.now() - 29 * 864e5));
  const r = await derivFetch(`/applications/v1/markup-statistics?date_from=${from}&date_to=${to}`, token);
  if (!r.ok) return null;
  const j = (await r.json()) as { data?: MarkupStats };
  if (!j.data) return null;
  await saveEarnings(operatorId, j.data);
  return j.data;
}

/** The daily markup table (same as db/schema.sql), created once per server start so a missed migration can't break pages. */
let dailyReady: Promise<unknown> | null = null;
export function ensureDailyTable(): Promise<unknown> {
  dailyReady ??= query(`create table if not exists operator_daily_earnings (
      operator_id uuid not null references operators(id) on delete cascade, day date not null,
      markup_usd numeric not null default 0, volume_usd numeric not null default 0,
      contracts integer not null default 0, clients integer not null default 0,
      fetched_at timestamptz not null default now(), primary key (operator_id, day))`)
    // all_markup_usd: the mentor's markup across EVERY app on their Deriv account (their record, to set charges);
    // markup_usd stays the part earned through their Mwasya sites' apps only.
    .then(() => query(`alter table operator_daily_earnings add column if not exists all_markup_usd numeric`))
    .catch((e) => { dailyReady = null; throw e; });
  return dailyReady;
}

/**
 * What Deriv answered the last time we read a mentor's markup (one row per mentor), so the owner can see WHY a figure
 * is missing or off: no permission, a different Deriv login than the one owning the app, or Deriv down.
 */
let syncReady: Promise<unknown> | null = null;
function ensureSyncTable(): Promise<unknown> {
  syncReady ??= query(`create table if not exists operator_markup_sync (
      operator_id uuid primary key references operators(id) on delete cascade,
      at timestamptz not null default now(), ok boolean not null, http_status integer,
      reason text, app_ids text, today_usd numeric, ok_at timestamptz)`).catch((e) => { syncReady = null; throw e; });
  return syncReady;
}

async function recordSync(operatorId: string, r: { ok: boolean; status: number | null; reason?: string; appIds?: string; todayUsd?: number }): Promise<void> {
  await ensureSyncTable();
  await query(
    `insert into operator_markup_sync (operator_id, at, ok, http_status, reason, app_ids, today_usd, ok_at)
     values ($1, now(), $2, $3, $4, $5, $6, case when $2 then now() end)
     on conflict (operator_id) do update set at = now(), ok = excluded.ok, http_status = excluded.http_status, reason = excluded.reason,
       app_ids = coalesce(excluded.app_ids, operator_markup_sync.app_ids), today_usd = coalesce(excluded.today_usd, operator_markup_sync.today_usd),
       ok_at = coalesce(excluded.ok_at, operator_markup_sync.ok_at)`,
    [operatorId, r.ok, r.status, r.reason ?? null, r.appIds ?? null, r.todayUsd ?? null]);
}

/** The last Deriv answer for these mentors (empty when the table isn't there yet). */
export async function syncStatus(ids: string[]): Promise<Map<string, { at: string; ok: boolean; http_status: number | null; reason: string | null; app_ids: string | null; today_usd: number | null; ok_at: string | null }>> {
  if (!ids.length) return new Map();
  await ensureSyncTable().catch(() => undefined);
  const rows = await query<{ operator_id: string; at: string; ok: boolean; http_status: number | null; reason: string | null; app_ids: string | null; today_usd: number | null; ok_at: string | null }>(
    `select operator_id, at, ok, http_status, reason, app_ids, today_usd::float as today_usd, ok_at from operator_markup_sync where operator_id = any($1::uuid[])`, [ids]).catch(() => []);
  return new Map(rows.map((r) => [r.operator_id, r]));
}

const appIdsOf = (d: MarkupStats): string => (Array.isArray(d.breakdown) ? d.breakdown : [])
  .map((b) => String((b as { app_id?: unknown }).app_id ?? '')).filter(Boolean).join(', ');

// EDIT HERE: how far back daily markup is kept, how many days one visit may fetch from Deriv, and how many at once.
const KEEP_DAYS = 90, DAYS_PER_VISIT = 14, AT_ONCE = 4;
// A day's figures can still change a little after midnight UTC; it is fetched again if it was saved within this time.
const SETTLE_MS = 3 * 3600e3;

/**
 * Save markup day by day (newest first) with the mentor's own token: today and any day missing, or saved before it
 * had ended. Each visit fills up to DAYS_PER_VISIT days, so the 90-day history builds up over a few visits.
 * Returns how many days were saved. Never throws.
 */
export async function snapshotDays(operatorId: string, token: string, limit = DAYS_PER_VISIT, opts: { saved?: boolean } = {}): Promise<number> {
  try {
    await ensureDailyTable();
    const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
    const days = Array.from({ length: KEEP_DAYS }, (_, i) => ymd(new Date(today - i * 864e5)));
    const have = await query<{ day: string; fetched_at: string }>(
      `select to_char(day, 'YYYY-MM-DD') as day, fetched_at from operator_daily_earnings where operator_id = $1 and day >= $2::date`,
      [operatorId, days[days.length - 1]]);
    const saved = new Map(have.map((r) => [r.day, new Date(r.fetched_at).getTime()]));
    const need = days.filter((d) => {
      const at = saved.get(d);
      return at === undefined || at < Date.parse(`${d}T00:00:00Z`) + 864e5 + SETTLE_MS;
    }).slice(0, limit);
    let done = 0;
    const apps = await siteAppIds(operatorId);
    for (let i = 0; i < need.length; i += AT_ONCE) {
      const batch = need.slice(i, i + AT_ONCE);
      const got = await Promise.all(batch.map(async (day) => {
        const r = await derivFetch(`/applications/v1/markup-statistics?date_from=${day}&date_to=${day}`, token).catch(() => null);
        const isToday = day === days[0];
        if (!r?.ok) {
          // Keep Deriv's own words (error code/message only, never the token) so the owner can see the reason.
          let reason = r ? `HTTP ${r.status}` : 'Deriv did not answer';
          if (r) {
            const body = (await r.json().catch(() => null)) as { errors?: { code?: string; message?: string }[]; error?: { code?: string; message?: string } } | null;
            const e = body?.errors?.[0] ?? body?.error;
            if (e) reason = [e.code, e.message].filter(Boolean).join(': ').slice(0, 200);
          }
          if (opts.saved) reason = `Saved read-only login: ${reason}`;
          if (isToday) await recordSync(operatorId, { ok: false, status: r?.status ?? null, reason }).catch(() => undefined);
          // A saved login Deriv no longer accepts (expired or revoked) is deleted; the mentor reconnects once.
          if (opts.saved && isToday && r && (r.status === 401 || r.status === 403)) await dropReadToken(operatorId);
          return null;
        }
        const raw = ((await r.json().catch(() => ({}))) as { data?: MarkupStats }).data;
        // appIds: every app Deriv listed (shows the owner which apps the account has); the money: Mwasya sites' apps only.
        const d = raw ? onlySiteApps(raw, apps) : raw;
        if (isToday) await recordSync(operatorId, d && raw
          ? { ok: true, status: r.status, appIds: appIdsOf(raw), todayUsd: Number(d.total_app_markup_usd ?? 0) }
          : { ok: false, status: r.status, reason: 'Deriv answered without data' }).catch(() => undefined);
        return d && raw ? { day, d, all: Number(raw.total_app_markup_usd ?? 0) } : null;
      }));
      if (got.every((x) => x === null)) break; // no earnings access with this login: stop asking
      for (const g of got) {
        if (!g) continue;
        await query(
          `insert into operator_daily_earnings (operator_id, day, markup_usd, volume_usd, contracts, clients, all_markup_usd, fetched_at)
           values ($1, $2::date, $3, $4, $5, $6, $7, now())
           on conflict (operator_id, day) do update set markup_usd = excluded.markup_usd, volume_usd = excluded.volume_usd,
             contracts = excluded.contracts, clients = excluded.clients, all_markup_usd = excluded.all_markup_usd, fetched_at = now()`,
          [operatorId, g.day, Number(g.d.total_app_markup_usd ?? 0), Number(g.d.total_volume_usd ?? 0),
            Math.round(Number(g.d.total_contract_count ?? 0)), Math.round(Number(g.d.total_client_count ?? 0)), g.all]);
        done++;
      }
    }
    return done;
  } catch (e) {
    console.error('snapshotDays', (e as Error).message);
    return 0;
  }
}

/** First day (UTC date string) of the month `offset` months from now, plus its last day (capped at today). */
function monthRange(offset: number): { month: string; from: string; to: string } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  const cap = end > now ? now : end;
  return { month: ymd(start), from: ymd(start), to: ymd(cap) };
}

/** Store this and last calendar month's markup (used for % fees and for the owner to verify payments). */
export async function snapshotMonths(operatorId: string, token: string): Promise<void> {
  // Whole Deriv markup (every app): the record used for % fees and to decide how to charge a mentor.
  for (const off of [0, -1]) {
    const { month, from, to } = monthRange(off);
    const r = await derivFetch(`/applications/v1/markup-statistics?date_from=${from}&date_to=${to}`, token);
    if (!r.ok) return;
    const d = ((await r.json()) as { data?: MarkupStats }).data;
    if (!d) return;
    await query(
      `insert into operator_monthly_earnings (operator_id, month, markup_usd, volume_usd, contracts, clients, fetched_at)
       values ($1, $2, $3, $4, $5, $6, now())
       on conflict (operator_id, month) do update set markup_usd = excluded.markup_usd, volume_usd = excluded.volume_usd,
         contracts = excluded.contracts, clients = excluded.clients, fetched_at = now()`,
      [operatorId, month, Number(d.total_app_markup_usd ?? 0), Number(d.total_volume_usd ?? 0),
        Math.round(Number(d.total_contract_count ?? 0)), Math.round(Number(d.total_client_count ?? 0))],
    );
  }
}
