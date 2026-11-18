/**
 * AI Market Scanner engine: finds the setup whose recent ticks lean furthest from pure chance, consistently, and the
 * exact entry trigger that has done best before it. Pure functions (no network), so it can be tested on its own.
 *
 * Honest by design: synthetic markets are random, so this measures the PAST. A lean must hold over the last 100, 300 and
 * all scanned ticks (not one lucky streak), its strength is a z-score against chance, and weak results say "no clear edge".
 */

export type SetupKind = 'even' | 'odd' | 'over' | 'under' | 'matches' | 'differs' | 'rise' | 'fall';
export interface Setup { kind: SetupKind; digit?: number }
// Enter right after last digit = digit, or right after an up / down tick. `z`: that rate against chance.
export type Trigger = { kind: 'digit'; digit: number; rate: number; samples: number; z: number }
  | { kind: 'move'; up: boolean; rate: number; samples: number; z: number };
export interface Entry {
  symbol: string; setup: Setup; label: string; contract: string;
  /** Hit rate over all scanned ticks, and what pure chance gives. */
  rate: number; chance: number;
  /** Hit rate over the last 100 / 300 / all ticks. */
  windows: { n: number; rate: number }[];
  /** Smallest z-score across the windows (how many standard errors above chance it stays). */
  zAll: number;
  /** Score used for ranking: the stronger of the steady lean (zAll) and the lean right after the trigger. */
  z: number;
  strength: 'strong' | 'moderate' | 'none';
  trigger: Trigger | null;
}

// EDIT HERE: how strong a lean must be (z-score, held in every window) to be called Strong / Moderate, the windows
// checked, and how many past cases a trigger needs before it is trusted.
// Calibrated on random ticks (13 markets × every setup): random data reaches Moderate about 1 scan in 20, Strong almost never.
export const STRONG_Z = 3.3, MODERATE_Z = 2.6;
export const WINDOWS = [100, 300];
const MIN_TRIGGER_SAMPLES = 30;
// A trigger picks the best of 10 (or 2) cases, so by luck alone it scores about 2 higher than a steady lean: it must clear this much more.
const TRIGGER_PENALTY = 2.1;

const CONTRACT: Record<SetupKind, string> = {
  even: 'DIGITEVEN', odd: 'DIGITODD', over: 'DIGITOVER', under: 'DIGITUNDER', matches: 'DIGITMATCH', differs: 'DIGITDIFF', rise: 'CALL', fall: 'PUT',
};

export function setupLabel(s: Setup): string {
  switch (s.kind) {
    case 'even': return 'Even'; case 'odd': return 'Odd'; case 'rise': return 'Rise'; case 'fall': return 'Fall';
    case 'over': return `Over ${s.digit}`; case 'under': return `Under ${s.digit}`;
    case 'matches': return `Matches ${s.digit}`; case 'differs': return `Differs ${s.digit}`;
  }
}

/** Every setup Deriv accepts (Over 0–8, Under 1–9, Matches / Differs 0–9, Even, Odd, Rise, Fall). */
function setups(): Setup[] {
  const out: Setup[] = [{ kind: 'even' }, { kind: 'odd' }, { kind: 'rise' }, { kind: 'fall' }];
  for (let d = 0; d <= 9; d++) {
    if (d <= 8) out.push({ kind: 'over', digit: d });
    if (d >= 1) out.push({ kind: 'under', digit: d });
    out.push({ kind: 'matches', digit: d }, { kind: 'differs', digit: d });
  }
  return out;
}

const chanceOf = (s: Setup) => s.kind === 'over' ? (9 - s.digit!) / 10 : s.kind === 'under' ? s.digit! / 10
  : s.kind === 'matches' ? 0.1 : s.kind === 'differs' ? 0.9 : 0.5;

const wins = (s: Setup, x: number) => s.kind === 'even' ? x % 2 === 0 : s.kind === 'odd' ? x % 2 === 1
  : s.kind === 'over' ? x > s.digit! : s.kind === 'under' ? x < s.digit! : s.kind === 'matches' ? x === s.digit! : x !== s.digit!;

/** Lower edge of the 95% Wilson interval: a rate that is high on few cases does not beat one that is high on many. */
function wilsonLow(hits: number, n: number): number {
  if (!n) return 0;
  const z = 1.96, p = hits / n, d = 1 + (z * z) / n;
  return (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
}

/**
 * Score one market. `digits` = last digit of each tick, `prices` = the ticks themselves (oldest first).
 * Returns every setup, best first.
 */
export function scoreMarket(symbol: string, digits: number[], prices: number[]): Entry[] {
  // Rise / Fall outcomes: +1 / -1 per move (unchanged ticks are skipped, as a flat tick neither rises nor falls).
  const moves: number[] = [];
  for (let i = 1; i < prices.length; i++) if (prices[i] !== prices[i - 1]) moves.push(prices[i] > prices[i - 1] ? 1 : -1);
  const out: Entry[] = [];
  for (const s of setups()) {
    const move = s.kind === 'rise' || s.kind === 'fall';
    const hits = move ? moves.map((m) => (s.kind === 'rise' ? m > 0 : m < 0)) : digits.map((x) => wins(s, x));
    if (hits.length < 50) continue;
    const p0 = chanceOf(s);
    const sizes = [...WINDOWS.filter((w) => w < hits.length), hits.length];
    const windows = sizes.map((n) => { const part = hits.slice(-n); return { n, rate: part.filter(Boolean).length / n }; });
    const zAll = Math.min(...windows.map((w) => (w.rate - p0) / Math.sqrt((p0 * (1 - p0)) / w.n)));
    const rate = windows[windows.length - 1].rate;
    const trigger = move ? moveTrigger(moves, hits, rate, p0) : digitTrigger(digits, hits, rate, p0);
    // A trigger is one of 10 (or 2) choices, so it must clear a higher bar than the steady lean to count.
    const z = Math.max(zAll, trigger ? trigger.z - TRIGGER_PENALTY : -Infinity);
    out.push({
      symbol, setup: s, label: setupLabel(s), contract: CONTRACT[s.kind], rate, chance: p0, windows, zAll, z,
      strength: z >= STRONG_Z ? 'strong' : z >= MODERATE_Z ? 'moderate' : 'none', trigger,
    });
  }
  return out.sort((a, b) => b.z - a.z);
}

/** The previous last digit after which this setup has won most often (only if it clearly beats entering on any tick). */
const zOf = (rate: number, p0: number, n: number) => (rate - p0) / Math.sqrt((p0 * (1 - p0)) / n);

function digitTrigger(digits: number[], hits: boolean[], overall: number, p0: number): Trigger | null {
  let best: Trigger | null = null, bestLow = -1;
  for (let k = 0; k <= 9; k++) {
    let n = 0, h = 0;
    for (let i = 1; i < digits.length; i++) if (digits[i - 1] === k) { n++; if (hits[i]) h++; }
    if (n < MIN_TRIGGER_SAMPLES) continue;
    const low = wilsonLow(h, n);
    if (low > bestLow) { bestLow = low; best = { kind: 'digit', digit: k, rate: h / n, samples: n, z: zOf(h / n, p0, n) }; }
  }
  return best && best.rate > overall ? best : null;
}

/** Enter after an up tick or after a down tick, whichever has done better for this setup. */
function moveTrigger(moves: number[], hits: boolean[], overall: number, p0: number): Trigger | null {
  let best: Trigger | null = null, bestLow = -1;
  for (const up of [true, false]) {
    let n = 0, h = 0;
    for (let i = 1; i < moves.length; i++) if ((moves[i - 1] > 0) === up) { n++; if (hits[i]) h++; }
    if (n < MIN_TRIGGER_SAMPLES) continue;
    const low = wilsonLow(h, n);
    if (low > bestLow) { bestLow = low; best = { kind: 'move', up, rate: h / n, samples: n, z: zOf(h / n, p0, n) }; }
  }
  return best && best.rate > overall ? best : null;
}

/** Best entries across all markets (one per market), strongest first. */
export function rankEntries(markets: { symbol: string; digits: number[]; prices: number[] }[]): Entry[] {
  return markets.map((m) => scoreMarket(m.symbol, m.digits, m.prices)[0]).filter((e): e is Entry => !!e).sort((a, b) => b.z - a.z);
}
