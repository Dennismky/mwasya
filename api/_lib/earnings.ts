import { derivFetch } from './deriv.js';
import { query } from './db.js';

export interface MarkupStats {
  total_app_markup_usd?: number; total_volume_usd?: number; total_payout_usd?: number;
  total_contract_count?: number; total_client_count?: number; breakdown?: unknown[];
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Save a mentor's last-30-day markup so the owner/uplines can see it. */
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
      fetched_at timestamptz not null default now(), primary key (operator_id, day))`).catch((e) => { dailyReady = null; throw e; });
  return dailyReady;
}

// EDIT HERE: how far back daily markup is kept, how many days one visit may fetch from Deriv, and how many at once.
const KEEP_DAYS = 90, DAYS_PER_VISIT = 14, AT_ONCE = 4;
// A day's figures can still change a little after midnight UTC; it is fetched again if it was saved within this time.
const SETTLE_MS = 3 * 3600e3;

/**
 * Save markup day by day (newest first) with the mentor's own token: today and any day missing, or saved before it
 * had ended. Each visit fills up to DAYS_PER_VISIT days, so the 90-day history builds up over a few visits.
 * Returns how many days were saved. Never throws.
 */
export async function snapshotDays(operatorId: string, token: string, limit = DAYS_PER_VISIT): Promise<number> {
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
    for (let i = 0; i < need.length; i += AT_ONCE) {
      const batch = need.slice(i, i + AT_ONCE);
      const got = await Promise.all(batch.map(async (day) => {
        const r = await derivFetch(`/applications/v1/markup-statistics?date_from=${day}&date_to=${day}`, token).catch(() => null);
        if (!r?.ok) return null;
        const d = ((await r.json().catch(() => ({}))) as { data?: MarkupStats }).data;
        return d ? { day, d } : null;
      }));
      if (got.every((x) => x === null)) break; // no earnings access with this login: stop asking
      for (const g of got) {
        if (!g) continue;
        await query(
          `insert into operator_daily_earnings (operator_id, day, markup_usd, volume_usd, contracts, clients, fetched_at)
           values ($1, $2::date, $3, $4, $5, $6, now())
           on conflict (operator_id, day) do update set markup_usd = excluded.markup_usd, volume_usd = excluded.volume_usd,
             contracts = excluded.contracts, clients = excluded.clients, fetched_at = now()`,
          [operatorId, g.day, Number(g.d.total_app_markup_usd ?? 0), Number(g.d.total_volume_usd ?? 0),
            Math.round(Number(g.d.total_contract_count ?? 0)), Math.round(Number(g.d.total_client_count ?? 0))]);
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
