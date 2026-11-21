import { useEffect, useState } from 'react';
import { publicSocket, type DerivSocket } from '../lib/derivWs';

/**
 * One public connection and ONE Deriv subscription per symbol for the whole trading site
 * (Deriv rejects duplicate subscriptions on a connection). Ticker, charts and analysis share it.
 */
let sock: DerivSocket | null = null;
const socket = () => (sock ??= publicSocket());

type Listener = (quote: number, epoch: number) => void;
const hubs = new Map<string, { listeners: Set<Listener>; stop?: () => void; starting?: Promise<void> }>();

// EDIT HERE: wait before a dropped price feed reconnects (ms).
const RECONNECT_MS = 2000;

export function subscribeTicks(symbol: string, cb: Listener): () => void {
  let hub = hubs.get(symbol);
  if (!hub) {
    hub = { listeners: new Set() };
    hubs.set(symbol, hub);
    const h = hub;
    // If the connection drops, the feed starts again by itself while anyone is still watching this market.
    const again = () => setTimeout(() => { if (hubs.get(symbol) === h && h.listeners.size) start(); }, RECONNECT_MS);
    const start = () => {
      h.starting = socket().subscribe({ ticks: symbol }, (m) => {
        if ((m.error as { code?: string } | undefined)?.code === 'Disconnected') { h.stop = undefined; again(); return; }
        const t = m.tick as { quote?: number; epoch?: number } | undefined;
        if (typeof t?.quote === 'number') for (const l of h.listeners) l(t.quote, t.epoch ?? Math.floor(Date.now() / 1000));
      }).then((u) => { h.stop = u; }).catch(() => { if (h.listeners.size) again(); else hubs.delete(symbol); });
    };
    start();
  }
  hub.listeners.add(cb);
  return () => {
    const h = hubs.get(symbol);
    if (!h) return;
    h.listeners.delete(cb);
    if (h.listeners.size === 0) {
      hubs.delete(symbol);
      void h.starting?.then(() => h.stop?.());
    }
  };
}

export async function tickHistory(symbol: string, count: number): Promise<{ prices: number[]; times: number[] }> {
  const r = await socket().send<{ history?: { prices: number[]; times: number[] } }>({ ticks_history: symbol, end: 'latest', count, style: 'ticks' });
  return { prices: r.history?.prices ?? [], times: r.history?.times ?? [] };
}

/** Decimal places used by a symbol's quotes (inferred from recent prices). */
export function decimalsOf(prices: number[]): number {
  let d = 0;
  for (const p of prices.slice(-50)) {
    const s = String(p);
    const i = s.indexOf('.');
    if (i >= 0) d = Math.max(d, s.length - i - 1);
  }
  return d;
}
export const lastDigit = (price: number, decimals: number) => Math.abs(Math.round(price * 10 ** decimals)) % 10;

/** Recent history + live ticks for one symbol, capped at `keep` points. */
export function useTicks(symbol: string, keep = 300) {
  const [prices, setPrices] = useState<number[]>([]);
  const [times, setTimes] = useState<number[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    setReady(false); setPrices([]); setTimes([]);
    const buffer: [number, number][] = [];
    let loaded = false;
    const push = (q: number, e: number) => {
      setPrices((p) => (p.length >= keep ? [...p.slice(p.length - keep + 1), q] : [...p, q]));
      setTimes((t) => (t.length >= keep ? [...t.slice(t.length - keep + 1), e] : [...t, e]));
    };
    const off = subscribeTicks(symbol, (q, e) => { if (!loaded) buffer.push([q, e]); else if (live) push(q, e); });
    tickHistory(symbol, keep).then((h) => {
      if (!live) return;
      const lastT = h.times[h.times.length - 1] ?? 0;
      const extra = buffer.filter(([, e]) => e > lastT);
      setPrices([...h.prices, ...extra.map(([q]) => q)].slice(-keep));
      setTimes([...h.times, ...extra.map(([, e]) => e)].slice(-keep));
      loaded = true;
      setReady(true);
    }).catch(() => { loaded = true; setReady(true); });
    return () => { live = false; off(); };
  }, [symbol, keep]);
  return { prices, times, ready };
}

export const SYMBOLS: { id: string; name: string; group: string }[] = [
  ...[10, 15, 25, 30, 50, 75, 90, 100].map((n) => ({ id: `1HZ${n}V`, name: `Volatility ${n} (1s) Index`, group: 'Continuous indices' })),
  ...[10, 25, 50, 75, 100].map((n) => ({ id: `R_${n}`, name: `Volatility ${n} Index`, group: 'Continuous indices' })),
  ...[50, 150, 300, 500, 600, 900, 1000].map((n) => ({ id: n === 150 || n === 300 ? `BOOM${n}N` : `BOOM${n}`, name: `Boom ${n} Index`, group: 'Crash/Boom' })),
  ...[50, 150, 300, 500, 600, 900, 1000].map((n) => ({ id: n === 150 || n === 300 ? `CRASH${n}N` : `CRASH${n}`, name: `Crash ${n} Index`, group: 'Crash/Boom' })),
  ...[10, 25, 50, 75, 100].map((n) => ({ id: `JD${n}`, name: `Jump ${n} Index`, group: 'Jump indices' })),
  { id: 'stpRNG', name: 'Step Index 100', group: 'Step indices' },
  { id: 'RDBULL', name: 'Bull Market Index', group: 'Daily reset' },
  { id: 'RDBEAR', name: 'Bear Market Index', group: 'Daily reset' },
];
/** Every market in the list above, including ones Deriv has since removed (names stay readable everywhere). */
const ALL_SYMBOLS = [...SYMBOLS];
export const symbolName = (id: string) => ALL_SYMBOLS.find((s) => s.id === id)?.name ?? id;

/* ---------- Markets Deriv no longer offers ----------
 * Deriv retires markets now and then (with a notice). Rather than editing the list by hand, the site asks Deriv once per
 * visit (remembered 6 hours) for each market's latest tick. A market Deriv calls invalid / closed, or whose last tick is
 * hours old (these markets tick around the clock), is treated as removed: it disappears from every menu, and a bot built
 * for it says so instead of failing. Network trouble never removes a market.
 */
// EDIT HERE: how long a check is remembered, how old a last tick may be before a market counts as removed, and
// markets to hide by hand (e.g. ahead of a Deriv notice date): add their ids, like '1HZ15V'.
const CHECK_TTL_MS = 6 * 3600_000, STALE_S = 3 * 3600;
export const RETIRED_BY_HAND: string[] = [];
const KEY_REMOVED = 'mw_removed_markets';
const removed = new Set<string>(RETIRED_BY_HAND);
const derived: { id: string }[][] = [];
/** Arrays built from SYMBOLS elsewhere (e.g. Bot Builder's markets) register here so they are pruned too. */
export function prunedList<T extends { id: string }>(list: T[]): T[] { derived.push(list); prune(); return list; }
export const isRemovedMarket = (id: string) => removed.has(id);
function prune() {
  for (const list of [SYMBOLS, ...derived]) for (let i = list.length - 1; i >= 0; i--) if (removed.has(list[i].id)) list.splice(i, 1);
}
try {
  const saved = JSON.parse(localStorage.getItem(KEY_REMOVED) ?? 'null') as { at: number; ids: string[] } | null;
  if (saved && Date.now() - saved.at < CHECK_TTL_MS) saved.ids.forEach((id) => removed.add(id));
} catch { /* private mode */ }
prune();

let checking: Promise<void> | null = null;
/** Ask Deriv which markets still run (once per visit, remembered 6 hours). Never throws. */
export function checkMarkets(): Promise<void> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY_REMOVED) ?? 'null') as { at: number } | null;
    if (saved && Date.now() - saved.at < CHECK_TTL_MS) return Promise.resolve();
  } catch { /* check anyway */ }
  return (checking ??= (async () => {
    const found = new Set<string>(RETIRED_BY_HAND);
    let answered = 0;
    await Promise.all(ALL_SYMBOLS.map(async (s) => {
      try {
        const r = await socket().send<{ history?: { times?: number[] } }>({ ticks_history: s.id, end: 'latest', count: 1, style: 'ticks' }, 10_000);
        answered++;
        const last = r.history?.times?.[r.history.times.length - 1];
        // A reply without ticks proves nothing (format change?); only a clearly old last tick counts.
        if (last && Date.now() / 1000 - last > STALE_S) found.add(s.id);
      } catch (e) {
        // Only Deriv's own "no such / closed market" answers count; timeouts and dropped connections never do.
        if (/invalid symbol|symbol.*invalid|closed|unavailable|not available|no longer|not ?found|suspend|not offered/i.test(String((e as Error)?.message ?? ''))) { answered++; found.add(s.id); }
      }
    }));
    if (answered < ALL_SYMBOLS.length / 2) return; // Deriv barely answered: try again next visit, change nothing
    // EDIT HERE: Deriv retires a few markets at a time. If most look removed, something else is wrong (an API change):
    // change nothing rather than empty the site.
    if (found.size - RETIRED_BY_HAND.length > ALL_SYMBOLS.length / 3) return;
    found.forEach((id) => removed.add(id));
    try { localStorage.setItem(KEY_REMOVED, JSON.stringify({ at: Date.now(), ids: [...found] })); } catch { /* private mode */ }
    prune();
  })().catch(() => undefined));
}
