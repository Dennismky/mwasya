import { useEffect, useState, useSyncExternalStore } from 'react';

/**
 * Display currency for money on the client site: the account always trades in its own currency (USD on Deriv);
 * picking KSh only changes how amounts are SHOWN, everywhere at once, using a live USD→KES rate from
 * /api/deriv/accounts?fx=KES. One shared rate for the whole page.
 */
export type DisplayCur = 'USD' | 'KES';
// EDIT HERE: how often the shilling rate is refreshed while KSh is selected (ms).
const REFRESH_MS = 60_000;
const KEY = 'mw_display_cur';
const listeners = new Set<() => void>();

const read = (): DisplayCur => { try { return localStorage.getItem(KEY) === 'KES' ? 'KES' : 'USD'; } catch { return 'USD'; } };
export function setDisplayCur(c: DisplayCur) {
  try { localStorage.setItem(KEY, c); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) l(); };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(l); window.removeEventListener('storage', onStorage); };
}

export interface Fx { cur: DisplayCur; rate: number | null; at: number | null; source: string; change: -1 | 0 | 1 }

// One rate for the whole page, refreshed while anything on screen shows KSh.
type Rate = Omit<Fx, 'cur'>;
let rate: Rate = { rate: null, at: null, source: '', change: 0 };
const rateSubs = new Set<(r: Rate) => void>();
let timer: ReturnType<typeof setInterval> | undefined;
async function loadRate() {
  try {
    const r = await fetch('/api/deriv/accounts?fx=KES', { credentials: 'same-origin' });
    if (!r.ok) return;
    const j = (await r.json()) as { rate?: number; at?: number; source?: string };
    if (typeof j.rate !== 'number') return;
    rate = { rate: j.rate, at: j.at ?? Date.now(), source: j.source ?? '', change: rate.rate == null || rate.rate === j.rate ? 0 : j.rate > rate.rate ? 1 : -1 };
    rateSubs.forEach((s) => s(rate));
  } catch { /* keep the last rate */ }
}
const onVisible = () => { if (document.visibilityState === 'visible') void loadRate(); };
function watchRate(cb: (r: Rate) => void) {
  rateSubs.add(cb);
  if (rateSubs.size === 1) {
    void loadRate();
    timer = setInterval(loadRate, REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
  } else if (rate.rate !== null) cb(rate);
  return () => {
    rateSubs.delete(cb);
    if (!rateSubs.size) { clearInterval(timer); timer = undefined; document.removeEventListener('visibilitychange', onVisible); }
  };
}

/** The chosen display currency plus the live rate (rate is null while USD is shown or before the first answer). */
export function useDisplayCurrency(): Fx {
  const cur = useSyncExternalStore(subscribe, read, () => 'USD' as DisplayCur);
  const [r, setR] = useState<Rate>(rate);
  useEffect(() => (cur === 'KES' ? watchRate(setR) : undefined), [cur]);
  return { cur, ...r };
}

/** Format an amount held in `accountCur` for display. Non-USD accounts are always shown as they are. */
export function showMoney(amount: number | undefined, accountCur: string | undefined, fx: Fx): string {
  if (amount === undefined || !Number.isFinite(amount)) return '—';
  const c = (accountCur ?? 'USD').toUpperCase();
  if (fx.cur === 'KES' && c === 'USD' && fx.rate) {
    return `KSh ${(amount * fx.rate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;
}

/**
 * Money on screen in the chosen currency (USD or KSh), for any amount held in the account's currency.
 * - money(n): "KSh 45.25" / "0.35 USD"     - num(n): the number only     - signed(n): "+KSh 7.76" / "-0.06 USD"
 * - text(s): converts every amount written inside a sentence (journal lines, messages)
 * - unit: "KSh" or "USD". Trades, stakes typed by the client and limits stay in the account's currency.
 */
export function useMoney(accountCur = 'USD') {
  const fx = useDisplayCurrency();
  const c = accountCur.toUpperCase();
  const kes = fx.cur === 'KES' && c === 'USD' && !!fx.rate;
  const conv = (n: number) => (kes ? n * fx.rate! : n);
  const num = (n: number) => conv(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (n: number) => (kes ? `KSh ${num(n)}` : `${num(n)} ${c}`);
  const signed = (n: number, unit = true) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${unit ? money(Math.abs(n)) : num(Math.abs(n))}`;
  const text = (s: string) => (kes ? moneyInText(s, (n) => `KSh ${num(n)}`) : s);
  return { kes, unit: kes ? 'KSh' : c, money, num, signed, text, fx };
}

// EDIT HERE: words that mark a sentence (and the number right after them) as money.
const MONEY_WORDS = 'profit|loss|stake|won|lost|total|balance|payout|amount|p/l|pnl';
const MONEY_SENTENCE = new RegExp(`usd|\\$|${MONEY_WORDS}`, 'i');
const AFTER_WORD = new RegExp(`(?:${MONEY_WORDS})\\s*[:=]?\\s*$`, 'i');

/**
 * Rewrite the amounts inside a sentence: journal lines and the bot's own notify messages ("Won 0.95 USD. Total +1.20.",
 * "Total profit: 1.2345", "Stake: 1"). Only in sentences about money; contract numbers (#123), market names (1HZ100V,
 * R_50) and counts ("10 runs", "1 tick") stay as they are.
 */
export function moneyInText(s: string, show: (n: number) => string): string {
  if (!MONEY_SENTENCE.test(s)) return s;
  return s.replace(/(\$\s?)?([+-]?)(\d+(?:\.\d+)?)(\s?USD\b)?/g, (m, dollar: string | undefined, sign: string, v: string, usd: string | undefined, at: number, all: string) => {
    const before = all.slice(0, at);
    if (/[#A-Za-z_]$/.test(before) || /^\d*[A-Za-z]/.test(all.slice(at + m.length))) return m;
    if (!(dollar || usd || v.includes('.') || AFTER_WORD.test(before))) return m;
    return `${sign}${show(Number(v))}`;
  });
}

/** "10000.00 USD" → 10000 (auth.balance is a display string). */
export const parseAmount = (s: string): number | undefined => {
  const n = Number(String(s).replace(/[^0-9.-]/g, ''));
  return String(s).trim() === '—' || !Number.isFinite(n) ? undefined : n;
};
