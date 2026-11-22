import type { DerivSocket } from '../lib/derivWs';
import { decimalsOf, lastDigit } from './ticks';
import { buyAndFollow, finalProfit, isFinal } from './fastBuy';

/**
 * Runs a Deriv Bot (Blockly XML) file block by block, the way it was built:
 *   1. trade definition (market, contract, options) + INITIALIZATION, once
 *   2. before purchase: runs on each new tick until a Purchase block fires
 *   3. during purchase: runs on each update of the open contract (may sell early)
 *   4. after purchase: runs once the contract settles; "Trade again" loops to 2, otherwise the bot stops
 * Every trade goes to the client's own Deriv account through `socket`.
 */

export interface RunnerHooks {
  socket: DerivSocket;
  currency: string;
  log: (level: 'info' | 'win' | 'loss' | 'error', text: string) => void;
  onBuy: (t: { id: number; type: string; stake: number; payout: number; barrier?: string }) => void;
  onSettle: (t: { id: number; profit: number; won: boolean; entry?: number; exit?: number }) => void;
  shouldStop: () => boolean;
  subscribeTicks: (symbol: string, cb: (quote: number, epoch: number) => void) => () => void;
  tickHistory: (symbol: string, count: number) => Promise<{ prices: number[]; times: number[] }>;
  balance: () => Promise<number>;
  /** Answer for Deriv's "prompt for text / number" block. Defaults to the browser's own prompt box. */
  prompt?: (message: string, type: 'TEXT' | 'NUMBER') => Promise<string | null>;
}

class Halt extends Error {}
class Break extends Error {}
class Continue extends Error {}
/**
 * Contract type (one contract, not "Both") and a Purchase block that buys something else: the client must choose.
 * Returns the two choices, or null when they agree.
 */
export function contractClash(doc: Document): { type: string; purchase: string } | null {
  const blocks = Array.from(doc.getElementsByTagName('block'));
  const field = (b: Element, n: string) => (Array.from(b.children).find((c) => c.tagName === 'field' && c.getAttribute('name') === n)?.textContent ?? '').trim();
  const ct = blocks.find((b) => b.getAttribute('type') === 'trade_definition_contracttype');
  const type = ct ? field(ct, 'TYPE_LIST').toUpperCase() : '';
  if (!type || type === 'BOTH') return null;
  const other = blocks.filter((b) => b.getAttribute('type') === 'purchase').map((b) => field(b, 'PURCHASE_LIST').toUpperCase()).find((p) => p && p !== type);
  return other ? { type, purchase: other } : null;
}

class Return extends Error { constructor(public value: unknown) { super('return'); } }

type Val = unknown;
const kids = (el: Element) => Array.from(el.children);
const named = (el: Element, tag: string, name: string) => kids(el).find((c) => c.tagName === tag && c.getAttribute('name') === name);
const firstBlock = (el: Element | undefined) => (el ? kids(el).find((c) => c.tagName === 'block') ?? kids(el).find((c) => c.tagName === 'shadow') : undefined);
const fieldText = (b: Element, name: string) => named(b, 'field', name)?.textContent ?? '';
const num = (v: Val) => { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : 0; };
const str = (v: Val) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(',') : String(v));
const truthy = (v: Val) => (Array.isArray(v) ? v.length > 0 : Boolean(v));

const DIGIT_TYPES = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'];
/** Round money to cents the way people expect (0.735 → 0.74; plain toFixed gives 0.73 because 0.735 is stored as 0.73499…). */
export const cents = (x: number) => Math.round((x + Math.sign(x) * Number.EPSILON) * 100 + Math.sign(x) * 1e-7) / 100;
// EDIT HERE: how each contract is named in the Journal and Transactions.
const CONTRACT_NAMES: Record<string, string> = { DIGITOVER: 'Over', DIGITUNDER: 'Under', DIGITMATCH: 'Matches', DIGITDIFF: 'Differs', DIGITEVEN: 'Even', DIGITODD: 'Odd',
  CALL: 'Rise', PUT: 'Fall', MULTUP: 'Multiplier up', MULTDOWN: 'Multiplier down', ACCU: 'Accumulator' };
/** "Under 6", "Rise", "Accumulator"… */
export const contractLabel = (type: string, barrier?: string) => `${CONTRACT_NAMES[type] ?? type}${barrier !== undefined && DIGIT_TYPES.includes(type) ? ` ${barrier}` : ''}`;
// EDIT HERE: the digits Deriv accepts for each digit contract (Over 9 and Under 0 can never win, so Deriv refuses them).
const DIGIT_RANGE: Record<string, [number, number, string]> = { DIGITOVER: [0, 8, 'Over'], DIGITUNDER: [1, 9, 'Under'], DIGITMATCH: [0, 9, 'Matches'], DIGITDIFF: [0, 9, 'Differs'] };
/**
 * The prediction digit for a digit contract, checked BEFORE buying. A missing or wrong prediction must never quietly become 0
 * (that bought "Over 0" when the client meant another digit, and Deriv refused "Under 0"): it stops the bot with a clear message.
 * The messages contain "is missing" / "not a valid", which the run loop treats as fatal (stop, no retries).
 */
export function digitPrediction(type: string, v: Val): number {
  const [lo, hi, label] = DIGIT_RANGE[type] ?? [0, 9, type];
  if (v === undefined || v === null || String(v).trim() === '' || !Number.isFinite(Number(v))) {
    throw new Error(`The prediction is missing: put a digit (${lo} to ${hi}) in the Prediction box of the trade options block, then run again.`);
  }
  const d = Number(v);
  if (!Number.isInteger(d) || d < lo || d > hi) {
    throw new Error(`${label} ${String(v)} is not a valid prediction: ${label} needs a whole digit from ${lo} to ${hi}. Change the Prediction, then run again.`);
  }
  return d;
}

interface Candle { epoch: number; open: number; high: number; low: number; close: number }

/** The indicators Deriv Bot's blocks compute, on a plain list of numbers (oldest first). */
const ind = {
  sma(x: number[], p: number): number[] {
    const out: number[] = []; let sum = 0;
    for (let i = 0; i < x.length; i++) { sum += x[i]; if (i >= p) sum -= x[i - p]; if (i >= p - 1) out.push(sum / p); }
    return out;
  },
  ema(x: number[], p: number): number[] {
    if (x.length < p) return [];
    const k = 2 / (p + 1); let e = x.slice(0, p).reduce((a, c) => a + c, 0) / p;
    const out = [e];
    for (let i = p; i < x.length; i++) { e = x[i] * k + e * (1 - k); out.push(e); }
    return out;
  },
  rsi(x: number[], p: number): number[] {
    if (x.length <= p) return [];
    let g = 0, l = 0;
    for (let i = 1; i <= p; i++) { const d = x[i] - x[i - 1]; if (d > 0) g += d; else l -= d; }
    g /= p; l /= p;
    const val = () => (l === 0 ? 100 : 100 - 100 / (1 + g / l));
    const out = [val()];
    for (let i = p + 1; i < x.length; i++) {
      const d = x[i] - x[i - 1];
      g = (g * (p - 1) + Math.max(d, 0)) / p; l = (l * (p - 1) + Math.max(-d, 0)) / p;
      out.push(val());
    }
    return out;
  },
  /** [middle, upper, lower] per point. */
  bb(x: number[], p: number, up: number, down: number): number[][] {
    const out: number[][] = [];
    for (let i = p - 1; i < x.length; i++) {
      const w = x.slice(i - p + 1, i + 1); const m = w.reduce((a, c) => a + c, 0) / p;
      const sd = Math.sqrt(w.reduce((a, c) => a + (c - m) ** 2, 0) / p);
      out.push([m, m + up * sd, m - down * sd]);
    }
    return out;
  },
  /** [histogram, macd, signal] per point. */
  macd(x: number[], fast: number, slow: number, signal: number): number[][] {
    const f = ind.ema(x, fast), s = ind.ema(x, slow);
    const line = s.map((v, i) => f[i + (slow - fast)] - v);
    const sig = ind.ema(line, signal);
    return sig.map((v, i) => { const m = line[i + signal - 1]; return [m - v, m, v]; });
  },
};

export class XmlBot {
  private doc: Document;
  private vars = new Map<string, Val>();
  private procs = new Map<string, Element>();
  private symbol = 'R_100';
  private tradeOptions: Element | undefined;
  /** The Trade parameters block: its Trade options section is run again before every trade (as Deriv Bot does). */
  private def: Element | undefined;
  private ticks: number[] = [];
  private tickTimes: number[] = [];
  private decimals = 2;
  private totalProfit = 0;
  private totalRuns = 0;
  private lastContract: Record<string, unknown> | null = null;
  private openContract: Record<string, unknown> | null = null;
  private purchased: { id: number; price: number } | null = null;
  private tradeAgain = false;
  private sellRequested = false;
  /** The contract bought by the last Purchase block, streaming on its own buy request (fastBuy.ts). */
  private pending: { id: number; settled: Promise<Record<string, unknown> & { profit: number }> } | null = null;
  /** Runs the "during purchase" blocks on each contract update while one is open. */
  private onDuring: ((c: Record<string, unknown>) => void) | null = null;
  private steps = 0;
  /** Default candle size (seconds) for candle blocks set to "Default": the file's Candle interval, else 1 minute. */
  private candleInterval = 60;
  private candleCache = new Map<number, { at: number; ticks: number; list: Candle[] }>();
  private promptAnswers = new WeakMap<Element, Val>();
  private warned = new Set<string>();

  constructor(xml: string, private h: RunnerHooks) {
    this.doc = new DOMParser().parseFromString(xml, 'text/xml');
    if (this.doc.getElementsByTagName('parsererror').length) throw new Error('This is not a valid bot file.');
  }

  private top(type: string) { return Array.from(this.doc.documentElement.children).find((b) => b.tagName === 'block' && b.getAttribute('type') === type); }
  private all(type: string) { return Array.from(this.doc.getElementsByTagName('block')).filter((b) => b.getAttribute('type') === type); }
  // Variable names are matched without regard to case, as Deriv Bot (Blockly) does: "Stake" and "stake" are one variable.
  private varKey(b: Element, field = 'VAR') { const f = named(b, 'field', field); return (f?.textContent ?? '').trim().toLowerCase(); }

  async run() {
    const def = this.top('trade_definition') ?? this.all('trade_definition')[0];
    this.def = def;
    if (!def) throw new Error('This bot has no Trade parameters block.');
    // The bot trades exactly what the client chose. If Contract type and a Purchase block disagree (a copy saved before
    // they were kept in step), nothing is guessed: the client picks one in Bot Builder first.
    const clash = contractClash(this.doc);
    if (clash) throw new Error(`Contract type says ${clash.type} but Purchase says ${clash.purchase}. Open Bot Builder and pick which one to trade.`);
    for (const p of this.all('procedures_defnoreturn').concat(this.all('procedures_defreturn'))) this.procs.set(fieldText(p, 'NAME'), p);

    // 1. Trade parameters.
    this.symbol = this.all('trade_definition_market')[0] ? fieldText(this.all('trade_definition_market')[0], 'SYMBOL_LIST') || this.symbol : this.symbol;
    // Options (rise/fall, digits, touch…), Multipliers or Accumulators: whichever trade options block the file has.
    this.tradeOptions = this.all('trade_definition_tradeoptions')[0]
      ?? Array.from(this.doc.getElementsByTagName('block')).find((b) => /^trade_definition_(multiplier|accumulator)$/.test(b.getAttribute('type') ?? ''));
    if (!this.tradeOptions) throw new Error('This bot has no trade options block.');
    const ci = this.all('trade_definition_candleinterval')[0];
    if (ci) this.candleInterval = Number(fieldText(ci, 'CANDLEINTERVAL_LIST')) || 60;
    this.h.log('info', `Bot started on ${this.symbol}.`);
    const hist = await this.h.tickHistory(this.symbol, 1000);
    this.ticks = hist.prices; this.tickTimes = hist.times; this.decimals = decimalsOf(this.ticks);
    await this.execStatement(def, 'INITIALIZATION');

    // Live ticks feed the market blocks and pace "before purchase".
    let wake: (() => void) | null = null;
    const off = this.h.subscribeTicks(this.symbol, (q, t) => {
      this.ticks.push(q); this.tickTimes.push(t);
      if (this.ticks.length > 5000) { this.ticks.shift(); this.tickTimes.shift(); }
      const w = wake; wake = null; w?.();
    });
    const nextTick = () => new Promise<void>((r) => { wake = r; });
    const tickAnalysis = this.all('tick_analysis');
    // The file's "Restart trading on error" (on by default in Deriv Bot): a failed buy or contract error starts the next
    // round instead of stopping the bot. Problems with the file itself, and an ended session, still stop it.
    const restartBlock = this.all('trade_definition_restartonerror')[0];
    const restartOnError = restartBlock ? fieldText(restartBlock, 'RESTARTONERROR') !== 'FALSE' : true;
    const fatal = (e: unknown) => e instanceof Halt || !(e instanceof Error) || e.message === 'SESSION_EXPIRED'
      || /not supported|has no |looped too many|is missing|not a valid/i.test(e.message);
    let errorsInARow = 0;

    try {
      for (;;) {
        if (this.h.shouldStop()) break;
        try {
          if (!(await this.round(nextTick, tickAnalysis))) break;
          errorsInARow = 0;
        } catch (e) {
          if (!restartOnError || fatal(e)) throw e;
          // EDIT HERE: how many failed rounds in a row before the bot gives up, and the pause before retrying.
          if (++errorsInARow > 5) throw e;
          this.h.log('error', `${(e as Error).message} Restarting (the bot's "Restart trading on error" is on).`);
          this.purchased = null; this.pending = null; this.onDuring = null;
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    } catch (e) {
      if (!(e instanceof Halt)) throw e;
    } finally {
      off();
    }
  }

  /** One round: wait for the purchase conditions, buy, follow, run "after purchase". Returns false when the bot is done. */
  private async round(nextTick: () => Promise<void>, tickAnalysis: Element[]): Promise<boolean> {
        // 2. Before purchase: re-run on each tick until a purchase happens.
        this.purchased = null;
        const before = this.top('before_purchase') ?? this.all('before_purchase')[0];
        if (!before) throw new Error('This bot has no Purchase conditions block.');
        while (!this.purchased) {
          if (this.h.shouldStop()) throw new Halt();
          await nextTick();
          for (const ta of tickAnalysis) await this.execStatement(ta, 'TICKANALYSIS_STACK').catch((e) => { if (!(e instanceof Halt)) throw e; });
          await this.execStatement(before, 'BEFOREPURCHASE_STACK');
        }
        // 3. During purchase + 4. After purchase. (Set by the Purchase block inside the loop above.)
        const bought = this.purchased as unknown as { id: number; price: number };
        const settled = await this.follow(bought.id);
        this.lastContract = settled;
        this.totalRuns++;
        const profit = num(settled.profit);
        this.totalProfit += profit;
        const won = profit > 0;
        this.h.onSettle({ id: bought.id, profit, won, entry: num(settled.entry_spot) || undefined, exit: num(settled.exit_spot) || undefined });
        this.h.log(won ? 'win' : 'loss', `${won ? 'Won' : 'Lost'} ${Math.abs(profit).toFixed(2)} ${this.h.currency}. Total ${this.totalProfit >= 0 ? '+' : ''}${this.totalProfit.toFixed(2)}.`);
        this.tradeAgain = false;
        const after = this.top('after_purchase') ?? this.all('after_purchase')[0];
        if (after) await this.execStatement(after, 'AFTERPURCHASE_STACK');
        if (!this.tradeAgain) {
          this.h.log('info', `The bot stopped by its own rules: after this ${won ? 'win' : 'loss'} its "after purchase" blocks did not reach "Trade again" (total ${this.totalProfit >= 0 ? '+' : ''}${this.totalProfit.toFixed(2)} ${this.h.currency}).`);
          return false;
        }
        return true;
  }

  /** Watch the open contract; runs "during purchase" on each update. */
  private follow(id: number): Promise<Record<string, unknown>> {
    const during = this.top('during_purchase') ?? this.all('during_purchase')[0];
    // Fast path: the contract already streams back on the buy request itself (see fastBuy.ts).
    const pending = this.pending;
    if (pending && pending.id === id) {
      this.sellRequested = false;
      let busy = false;
      this.onDuring = during ? () => {
        if (busy) return;
        busy = true;
        this.execStatement(during, 'DURING_PURCHASE_STACK')
          .catch((e) => { if (!(e instanceof Halt)) this.h.log('error', (e as Error).message); })
          .finally(() => { busy = false; });
      } : null;
      return pending.settled.finally(() => { this.onDuring = null; this.pending = null; });
    }
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      let unsub: (() => void) | undefined;
      let done = false;
      let busy = false;
      this.sellRequested = false;
      this.h.socket.subscribe({ proposal_open_contract: 1, contract_id: id }, (m) => {
        const err = m.error as { message?: string } | undefined;
        if (err) { done = true; unsub?.(); reject(new Error(err.message ?? 'Contract error')); return; }
        const c = m.proposal_open_contract as Record<string, unknown> | undefined;
        if (!c || done) return;
        this.openContract = c;
        if (isFinal(c)) { done = true; unsub?.(); resolve({ ...c, profit: finalProfit(c) }); return; }
        if (during && !busy) {
          busy = true;
          this.execStatement(during, 'DURING_PURCHASE_STACK')
            .catch((e) => { if (!(e instanceof Halt)) this.h.log('error', (e as Error).message); })
            .finally(() => { busy = false; });
        }
      }).then((u) => { unsub = u; if (done) u(); }).catch(reject);
    });
  }

  /** The contract the trade options describe, for `type` (CALL, DIGITOVER, MULTUP, ACCU…). */
  private async contractParams(type: string): Promise<Record<string, unknown>> {
    const o = this.tradeOptions!;
    const amount = cents(num(await this.value(o, 'AMOUNT')));
    // A stake of 0 (an empty or misspelled variable) is never sent: stop with a clear message instead.
    if (!(amount > 0)) throw new Error(`The stake is ${amount}: the Stake box of the trade options block has no value. Check the variable it uses, then run again.`);
    const req: Record<string, unknown> = { amount, basis: 'stake', contract_type: type, currency: this.h.currency, underlying_symbol: this.symbol };
    const kind = o.getAttribute('type') ?? '';
    if (kind === 'trade_definition_multiplier' || /^MULT/.test(type)) {
      // Multipliers: no duration; the contract stays open until sold, take profit / stop loss, or stop out.
      req.multiplier = num(await this.anyNumber(o, /MULTIPLIER/)) || 10;
      const limit = await this.limits(o);
      if (Object.keys(limit).length) req.limit_order = limit;
      return req;
    }
    if (kind === 'trade_definition_accumulator' || type === 'ACCU') {
      let g = num(await this.anyNumber(o, /GROWTH/)) || 0.01;
      if (g >= 1) g /= 100; // "1" (%) → 0.01
      req.growth_rate = g;
      const limit = await this.limits(o);
      if (limit.take_profit) req.limit_order = { take_profit: limit.take_profit };
      return req;
    }
    req.duration = Math.max(1, Math.round(num(await this.value(o, 'DURATION')) || 1));
    req.duration_unit = fieldText(o, 'DURATIONTYPE_LIST') || 't';
    if (DIGIT_TYPES.includes(type)) req.barrier = String(await this.prediction(type, o));
    else if (named(o, 'value', 'BARRIEROFFSET') || named(o, 'value', 'BARRIER')) {
      const b = await this.value(o, named(o, 'value', 'BARRIER') ? 'BARRIER' : 'BARRIEROFFSET');
      const off = fieldText(o, 'BARRIEROFFSETTYPE_LIST');
      req.barrier = off === '-' ? `-${Math.abs(num(b))}` : off === '+' ? `+${Math.abs(num(b))}` : String(b);
      if (named(o, 'value', 'SECONDBARRIEROFFSET')) {
        const b2 = await this.value(o, 'SECONDBARRIEROFFSET');
        const off2 = fieldText(o, 'SECONDBARRIEROFFSETTYPE_LIST');
        req.barrier2 = off2 === '-' ? `-${Math.abs(num(b2))}` : off2 === '+' ? `+${Math.abs(num(b2))}` : String(b2);
      }
    }
    return req;
  }

  /**
   * The prediction digit for a digit contract. The Prediction box first; if it is empty or not a number (an unset
   * variable, a missing block), the box's own default number, then a variable the bot keeps it in ("prediction",
   * "barrier"). A number that is out of range is never swapped for another: that still stops with a clear message.
   */
  private async prediction(type: string, o: Element): Promise<number> {
    const first = await this.value(o, 'PREDICTION');
    const usable = (v: Val) => v !== undefined && v !== null && String(v).trim() !== '' && Number.isFinite(Number(v));
    if (usable(first)) return digitPrediction(type, first);
    const box = named(o, 'value', 'PREDICTION');
    const shadow = box && kids(box).find((c) => c.tagName === 'shadow');
    const tries: Val[] = [];
    const hasBlock = !!box && kids(box).some((c) => c.tagName === 'block');
    // The box's default number stands in only for an empty box: never for a variable or formula the bot really uses
    // (that bought "Under 1" when the bot meant 6). Likewise a "prediction" variable is only tried for an empty box.
    if (!hasBlock) {
      if (shadow) tries.push(await this.eval(shadow));
      for (const [k, v] of this.vars) if (/predict|barrier/i.test(k)) tries.push(v);
    }
    for (const v of tries) { if (!usable(v)) continue; try { return digitPrediction(type, v); } catch { /* try the next */ } }
    // Nothing usable. If the box reads a variable that has no value yet, say which one and where to set it.
    const inBox = box && firstBlock(box);
    if (inBox?.getAttribute('type') === 'variables_get') {
      const name = this.varKey(inBox);
      const [lo, hi] = DIGIT_RANGE[type] ?? [0, 9];
      throw new Error(`The prediction is missing: the Prediction box uses the variable "${name}", which has no value when the first trade starts. Set "${name}" to a digit (${lo} to ${hi}) in "Run once at start", then run again.`);
    }
    return digitPrediction(type, first); // the clear "prediction is missing" message
  }

  /** A number from a field or a value socket whose name matches (MULTIPLIER_LIST, GROWTHRATE_LIST, …). */
  private async anyNumber(b: Element, re: RegExp): Promise<Val> {
    const f = kids(b).find((c) => c.tagName === 'field' && re.test(c.getAttribute('name') ?? ''));
    if (f) return num(f.textContent);
    const v = kids(b).find((c) => c.tagName === 'value' && re.test(c.getAttribute('name') ?? ''));
    return v ? this.value(b, v.getAttribute('name')!) : undefined;
  }

  /** Take profit / stop loss blocks inside a Multiplier or Accumulator options block. */
  private async limits(o: Element): Promise<{ take_profit?: number; stop_loss?: number }> {
    const out: { take_profit?: number; stop_loss?: number } = {};
    for (const b of Array.from(o.getElementsByTagName('block'))) {
      if (b.getAttribute('disabled') === 'true') continue;
      const t = b.getAttribute('type') ?? '';
      const key = /take_?profit/i.test(t) ? 'take_profit' : /stop_?loss/i.test(t) ? 'stop_loss' : null;
      if (!key) continue;
      const slot = named(b, 'value', 'AMOUNT') ? 'AMOUNT' : kids(b).find((c) => c.tagName === 'value')?.getAttribute('name');
      const v = slot ? num(await this.value(b, slot)) : 0;
      if (v > 0) out[key] = Number(v.toFixed(2));
    }
    return out;
  }

  /** Deriv's "Ask price" / "Payout" blocks: a price quote for `type`, without buying. */
  private async quote(type: string, what: 'ask_price' | 'payout'): Promise<number> {
    const r = await this.h.socket.send<{ proposal?: { ask_price?: number; payout?: number } }>({ proposal: 1, ...(await this.contractParams(type)) });
    return num(r.proposal?.[what]);
  }

  private async purchase(type: string) {
    if (this.purchased) return;
    // Trade options can hold logic (e.g. "if lossCount = 0 set prediction to Prediction before loss, else …"): run it now,
    // like Deriv Bot does before each trade, so variables are set and the options block that logic reaches is used.
    if (this.def) await this.execStatement(this.def, 'SUBMARKET');
    const req = await this.contractParams(type);
    const amount = req.amount as number;
    // Speed: ONE request buys (contract details sent with the buy, no separate price request) and streams the
    // contract back, so the entry lands on this tick. `price` = the stake, so it never pays more.
    const order = buyAndFollow(this.h.socket, { price: amount, parameters: req }, (c) => { this.openContract = c; this.onDuring?.(c); });
    const b = await order.bought;
    this.pending = { id: b.contract_id, settled: order.settled };
    this.purchased = { id: b.contract_id, price: b.buy_price };
    const barrier = req.barrier !== undefined ? String(req.barrier) : undefined;
    this.h.onBuy({ id: b.contract_id, type, stake: b.buy_price, payout: b.payout, barrier });
    // Exactly what Deriv was asked to buy, digit included (e.g. "Under 6"), so the result can be checked against it.
    this.h.log('info', `Bought ${contractLabel(type, barrier)} #${b.contract_id} for ${b.buy_price.toFixed(2)} ${this.h.currency}.`);
  }

  /* ---------------- statements ---------------- */
  private async execStatement(block: Element, name: string) {
    const first = firstBlock(named(block, 'statement', name));
    if (first) await this.execChain(first);
  }
  private async execChain(start: Element | undefined) {
    for (let b = start; b; b = firstBlock(kids(b).find((c) => c.tagName === 'next'))) {
      if (b.getAttribute('disabled') === 'true') continue;
      await this.exec(b);
    }
  }
  private guard() { if (++this.steps % 2000 === 0 && this.h.shouldStop()) throw new Halt(); if (this.steps > 5_000_000) throw new Error('The bot looped too many times.'); }

  private async exec(b: Element): Promise<void> {
    this.guard();
    const type = b.getAttribute('type') ?? '';
    switch (type) {
      case 'variables_set': this.vars.set(this.varKey(b), await this.value(b, 'VALUE')); return;
      case 'math_change': this.vars.set(this.varKey(b), num(this.vars.get(this.varKey(b))) + num(await this.value(b, 'DELTA'))); return;
      case 'controls_if': {
        const mut = kids(b).find((c) => c.tagName === 'mutation');
        // Files without a <mutation> still use IF1, IF2…: count the branches the file actually has.
        const used = kids(b).reduce((n, c) => { const m = (c.getAttribute('name') ?? '').match(/^IF(\d+)$/); return m ? Math.max(n, Number(m[1])) : n; }, 0);
        const elseifs = Math.max(Number(mut?.getAttribute('elseif') ?? 0), used);
        for (let i = 0; i <= elseifs; i++) {
          if (truthy(await this.value(b, `IF${i}`))) { await this.execStatement(b, `DO${i}`); return; }
        }
        if (named(b, 'statement', 'ELSE')) await this.execStatement(b, 'ELSE');
        return;
      }
      case 'controls_repeat_ext': case 'controls_repeat': {
        const n = type === 'controls_repeat' ? num(fieldText(b, 'TIMES')) : num(await this.value(b, 'TIMES'));
        for (let i = 0; i < n; i++) { try { await this.execStatement(b, 'DO'); } catch (e) { if (e instanceof Break) break; if (e instanceof Continue) continue; throw e; } }
        return;
      }
      case 'controls_whileUntil': {
        const until = fieldText(b, 'MODE') === 'UNTIL';
        for (;;) {
          const c = truthy(await this.value(b, 'BOOL'));
          if (until ? c : !c) break;
          try { await this.execStatement(b, 'DO'); } catch (e) { if (e instanceof Break) break; if (e instanceof Continue) continue; throw e; }
        }
        return;
      }
      case 'controls_for': {
        const key = this.varKey(b);
        const from = num(await this.value(b, 'FROM')), to = num(await this.value(b, 'TO')), by = Math.abs(num(await this.value(b, 'BY'))) || 1;
        for (let i = from; from <= to ? i <= to : i >= to; i += from <= to ? by : -by) {
          this.vars.set(key, i);
          try { await this.execStatement(b, 'DO'); } catch (e) { if (e instanceof Break) break; if (e instanceof Continue) continue; throw e; }
        }
        return;
      }
      case 'controls_flow_statements': throw fieldText(b, 'FLOW') === 'CONTINUE' ? new Continue() : new Break();
      case 'purchase': await this.purchase(fieldText(b, 'PURCHASE_LIST')); return;
      case 'trade_again': this.tradeAgain = true; return;
      case 'sell_at_market': if (!this.sellRequested && this.purchased && this.openContract?.is_valid_to_sell === 1) {
        this.sellRequested = true;
        await this.h.socket.send({ sell: this.purchased.id, price: 0 }).then(() => this.h.log('info', 'Sold early.')).catch(() => undefined);
      } return;
      case 'notify': this.h.log('info', str(await this.value(b, 'MESSAGE'))); return;
      case 'text_print': this.h.log('info', str(await this.value(b, 'TEXT'))); return;
      case 'text_join': {
        // Deriv's "set VARIABLE to text joined from these lines".
        const parts: string[] = [];
        for (let s = firstBlock(named(b, 'statement', 'STACK')); s; s = firstBlock(kids(s).find((c) => c.tagName === 'next'))) parts.push(str(await this.value(s, 'TEXT')));
        this.vars.set(this.varKey(b, 'VARIABLE'), parts.join(''));
        return;
      }
      case 'lists_create_with': {
        // Deriv's "set VARIABLE to create list with" these lines (a statement; Blockly's ADD0… form is a value, below).
        const items: Val[] = [];
        for (let s = firstBlock(named(b, 'statement', 'STACK')); s; s = firstBlock(kids(s).find((c) => c.tagName === 'next'))) items.push(await this.value(s, 'VALUE'));
        this.vars.set(this.varKey(b, 'VARIABLE'), items);
        return;
      }
      case 'text_append': this.vars.set(this.varKey(b), str(this.vars.get(this.varKey(b))) + str(await this.value(b, 'TEXT'))); return;
      case 'procedures_callnoreturn': await this.call(b); return;
      case 'procedures_ifreturn': if (truthy(await this.value(b, 'CONDITION'))) throw new Return(await this.value(b, 'VALUE')); return;
      // Deriv's "Wait N seconds": waits, THEN runs the blocks inside it (often "Trade again"). Skipping the inner blocks
      // made such bots stop after a win.
      case 'timeout': {
        const ms = Math.max(0, num(await this.value(b, 'SECONDS'))) * 1000;
        const until = Date.now() + ms;
        while (Date.now() < until) {
          if (this.h.shouldStop()) throw new Halt();
          await new Promise((r) => setTimeout(r, Math.min(200, until - Date.now())));
        }
        await this.execStatement(b, 'TIMEOUTSTACK');
        return;
      }
      case 'console': { const t = fieldText(b, 'CONSOLE_TYPE'); this.h.log(t === 'error' ? 'error' : 'info', str(await this.value(b, 'MESSAGE'))); return; }
      case 'notify_telegram': {
        const token = str(await this.value(b, 'TELEGRAM_ACCESS_TOKEN')), chat = str(await this.value(b, 'TELEGRAM_CHAT_ID')), text = str(await this.value(b, 'TELEGRAM_MESSAGE'));
        if (token && chat) void fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text }),
        }).catch(() => undefined);
        return;
      }
      case 'controls_forEach': {
        const key = this.varKey(b);
        const list = (await this.value(b, 'LIST')) as unknown[] | undefined;
        for (const item of Array.isArray(list) ? [...list] : []) {
          this.vars.set(key, item);
          try { await this.execStatement(b, 'DO'); } catch (e) { if (e instanceof Break) break; if (e instanceof Continue) continue; throw e; }
        }
        return;
      }
      case 'lists_setIndex': {
        const l = (await this.value(b, 'LIST')) as unknown[] | undefined;
        if (!Array.isArray(l)) return;
        const i = this.listIndex(l, fieldText(b, 'WHERE'), num(await this.value(b, 'AT')), fieldText(b, 'MODE') === 'INSERT');
        const v = await this.value(b, 'TO');
        if (fieldText(b, 'MODE') === 'INSERT') l.splice(i, 0, v); else l[i] = v;
        return;
      }
      case 'lists_getIndex': await this.eval(b); return; // "remove item" used as a statement
      case 'variables_set_dynamic': this.vars.set(this.varKey(b), await this.value(b, 'VALUE')); return;
      // Deriv's indicator statements: "set VARIABLE to Simple Moving Average (input list, period)".
      case 'sma_statement': case 'ema_statement': case 'rsi_statement': case 'bb_statement': case 'macd_statement':
      case 'smaa_statement': case 'emaa_statement': case 'rsia_statement': case 'bba_statement': case 'macda_statement':
        this.vars.set(this.varKey(b, 'VARIABLE'), await this.indicator(b, /^(smaa|emaa|rsia|bba|macda)_/.test(type)));
        return;
      // Bot Builder's holder for a value block a file placed between steps: evaluate it for its effect.
      case 'mw_value_holder': await this.value(b, 'VALUE'); return;
      case 'text_statement': case 'lists_statement': case 'input_list': case 'period': return;
      case 'loader': case 'tick_analysis': case 'block_holder': return;
      default:
        // The options block the Trade options logic reaches is the one the trade uses.
        if (/^trade_definition_(tradeoptions|multiplier|accumulator)$/.test(type)) { this.tradeOptions = b; return; }
        if (/^(trade_definition|before_purchase|during_purchase|after_purchase|procedures_def|multiplier_|accumulator_)/.test(type)) return;
        // A block this runner doesn't know: say so once and keep going, so a file from any bot maker still runs.
        this.warnOnce(type);
        // A wrapper this runner doesn't know may hold real steps (even the Purchase): run its inner steps in order.
        for (const st of kids(b).filter((c) => c.tagName === 'statement')) await this.execStatement(b, st.getAttribute('name')!);
        // A value block placed as a statement: evaluate it for its effect (prompts, sells…). Cancel on a prompt still stops.
        if (kids(b).some((c) => c.tagName === 'value')) await this.eval(b).catch((e) => { if (e instanceof Halt) throw e; });
    }
  }

  private warnOnce(type: string) {
    if (this.warned.has(type)) return;
    this.warned.add(type);
    this.h.log('error', `The "${type.replace(/_/g, ' ')}" block isn't known here: it was skipped (any steps inside it still run). The rest of the bot keeps running.`);
  }

  /** Index for list blocks (WHERE = FROM_START, FROM_END, FIRST, LAST, RANDOM; AT is 1-based). */
  private listIndex(l: unknown[], where: string, at: number, insert = false): number {
    const len = l.length + (insert ? 1 : 0);
    switch (where) {
      case 'FIRST': return 0;
      case 'LAST': return insert ? l.length : l.length - 1;
      case 'FROM_END': return len - at;
      case 'RANDOM': return Math.floor(Math.random() * Math.max(1, l.length));
      default: return at - 1;
    }
  }

  /* ---------------- candles + indicators ---------------- */
  private interval(b: Element): number {
    const v = fieldText(b, 'CANDLEINTERVAL_LIST');
    return v && v !== 'default' ? Number(v) || this.candleInterval : this.candleInterval;
  }

  /** Candles for the bot's market (refreshed at most once a second, so the newest candle follows the ticks). */
  private async candles(granularity: number): Promise<Candle[]> {
    const c = this.candleCache.get(granularity);
    if (c && (c.ticks === this.ticks.length || Date.now() - c.at < 1000)) return c.list;
    const r = await this.h.socket.send<{ candles?: Candle[] }>({ ticks_history: this.symbol, end: 'latest', count: 1000, style: 'candles', granularity });
    const list = (r.candles ?? []).map((x) => ({ epoch: num(x.epoch), open: num(x.open), high: num(x.high), low: num(x.low), close: num(x.close) }));
    this.candleCache.set(granularity, { at: Date.now(), ticks: this.ticks.length, list });
    return list;
  }

  /** Inputs of an indicator block: Input list, Period, multipliers, EMA periods (the small blocks in its STATEMENT). */
  private async indicatorArgs(b: Element) {
    const a: Record<string, Val> = {};
    for (let s = firstBlock(named(b, 'statement', 'STATEMENT')); s; s = firstBlock(kids(s).find((c) => c.tagName === 'next'))) {
      for (const v of kids(s).filter((c) => c.tagName === 'value')) a[v.getAttribute('name')!] = await this.value(s, v.getAttribute('name')!);
    }
    // Some files put the inputs directly on the block.
    for (const v of kids(b).filter((c) => c.tagName === 'value')) a[v.getAttribute('name')!] ??= await this.value(b, v.getAttribute('name')!);
    return a;
  }

  private async indicator(b: Element, array: boolean): Promise<Val> {
    const type = b.getAttribute('type') ?? '';
    const a = await this.indicatorArgs(b);
    const input = (Array.isArray(a.INPUT_LIST) ? a.INPUT_LIST : Array.isArray(a.INPUT) ? a.INPUT : []).map(num);
    const period = Math.max(1, Math.round(num(a.PERIOD) || 10));
    const pick = <T,>(xs: T[]) => (array ? xs : xs[xs.length - 1]);
    if (type.startsWith('sma')) return pick(ind.sma(input, period));
    if (type.startsWith('ema')) return pick(ind.ema(input, period));
    if (type.startsWith('rsi')) return pick(ind.rsi(input, period));
    if (type.startsWith('bb')) {
      const which = Number(fieldText(b, 'BBRESULT_LIST') || 0);
      const bands = ind.bb(input, period, num(a.UPMULTIPLIER) || 2, num(a.DOWNMULTIPLIER) || 2);
      return array ? bands.map((x) => x[which]) : bands[bands.length - 1]?.[which];
    }
    if (type.startsWith('macd')) {
      const which = Number(fieldText(b, 'MACDFIELDS_LIST') || 0);
      const m = ind.macd(input, Math.round(num(a.FAST_EMA_PERIOD)) || 12, Math.round(num(a.SLOW_EMA_PERIOD)) || 26, Math.round(num(a.SIGNAL_EMA_PERIOD)) || 9);
      return array ? m.map((x) => x[which]) : m[m.length - 1]?.[which];
    }
    return undefined;
  }

  private async call(b: Element): Promise<Val> {
    const name = kids(b).find((c) => c.tagName === 'mutation')?.getAttribute('name') ?? '';
    const def = this.procs.get(name);
    if (!def) throw new Error(`Function "${name}" is missing.`);
    const args = Array.from(kids(def).find((c) => c.tagName === 'mutation')?.children ?? []).map((a) => (a.getAttribute('name') ?? '').trim().toLowerCase());
    for (let i = 0; i < args.length; i++) this.vars.set(args[i], await this.value(b, `ARG${i}`));
    try { await this.execStatement(def, 'STACK'); } catch (e) { if (e instanceof Return) return e.value; throw e; }
    return def.getAttribute('type') === 'procedures_defreturn' ? this.value(def, 'RETURN') : undefined;
  }

  /* ---------------- values ---------------- */
  /** How many ADD0, ADD1… slots a join / list block has: its <mutation items>, or the slots the file uses when that is missing. */
  private slots(b: Element): number {
    const said = Number(kids(b).find((c) => c.tagName ===  'mutation')?.getAttribute('items') ?? 0);
    const used = kids(b).reduce((n, c) => { const m = (c.getAttribute('name') ?? '').match(/^ADD(\d+)$/); return m ? Math.max(n, Number(m[1]) + 1) : n; }, 0);
    return Math.max(said, used);
  }

  private async value(parent: Element, name: string): Promise<Val> {
    const b = firstBlock(named(parent, 'value', name));
    return b ? this.eval(b) : undefined;
  }

  private lastDigits() { return this.ticks.map((p) => lastDigit(p, this.decimals)); }

  private detail(i: number): Val {
    const c = this.lastContract ?? {};
    const profit = num(c.profit);
    switch (i) {
      case 1: return (c.transaction_ids as { buy?: number } | undefined)?.buy ?? c.contract_id;
      case 2: return num(c.buy_price);
      case 3: return num(c.payout);
      case 4: return profit;
      case 5: return c.contract_type;
      case 6: return c.entry_tick_time;
      case 7: return num(c.entry_spot);
      case 8: return c.exit_tick_time;
      case 9: return num(c.exit_spot);
      case 10: return c.barrier;
      case 11: return profit > 0 ? 'win' : 'loss';
      default: return undefined;
    }
  }

  private async eval(b: Element): Promise<Val> {
    this.guard();
    const type = b.getAttribute('type') ?? '';
    switch (type) {
      case 'math_number': case 'math_number_positive': return num(fieldText(b, 'NUM'));
      case 'text': return fieldText(b, 'TEXT');
      case 'logic_boolean': return fieldText(b, 'BOOL') === 'TRUE';
      case 'logic_null': return null;
      case 'variables_get': return this.vars.get(this.varKey(b));
      case 'math_arithmetic': {
        const a = num(await this.value(b, 'A')), c = num(await this.value(b, 'B'));
        switch (fieldText(b, 'OP')) { case 'ADD': return a + c; case 'MINUS': return a - c; case 'MULTIPLY': return a * c; case 'DIVIDE': return c === 0 ? 0 : a / c; case 'POWER': return a ** c; default: return 0; }
      }
      case 'math_single': case 'math_trig': case 'math_round': {
        const x = num(await this.value(b, 'NUM'));
        const rad = (x * Math.PI) / 180, deg = (r: number) => (r * 180) / Math.PI;
        switch (fieldText(b, 'OP')) {
          case 'SIN': return Math.sin(rad); case 'COS': return Math.cos(rad); case 'TAN': return Math.tan(rad);
          case 'ASIN': return deg(Math.asin(x)); case 'ACOS': return deg(Math.acos(x)); case 'ATAN': return deg(Math.atan(x));
          case 'ABS': return Math.abs(x); case 'NEG': return -x; case 'ROOT': return Math.sqrt(x); case 'LN': return Math.log(x); case 'LOG10': return Math.log10(x);
          case 'EXP': return Math.exp(x); case 'POW10': return 10 ** x; case 'ROUND': return Math.round(x); case 'ROUNDUP': return Math.ceil(x); case 'ROUNDDOWN': return Math.floor(x);
          default: return x;
        }
      }
      case 'math_constant': {
        const c: Record<string, number> = { PI: Math.PI, E: Math.E, GOLDEN_RATIO: (1 + Math.sqrt(5)) / 2, SQRT2: Math.SQRT2, SQRT1_2: Math.SQRT1_2, INFINITY: Infinity };
        return c[fieldText(b, 'CONSTANT')] ?? 0;
      }
      case 'math_atan2': return (Math.atan2(num(await this.value(b, 'Y')), num(await this.value(b, 'X'))) * 180) / Math.PI;
      case 'math_modulo': { const d = num(await this.value(b, 'DIVISOR')); return d ? num(await this.value(b, 'DIVIDEND')) % d : 0; }
      case 'math_constrain': return Math.min(Math.max(num(await this.value(b, 'VALUE')), num(await this.value(b, 'LOW'))), num(await this.value(b, 'HIGH')));
      case 'math_random_int': { const lo = num(await this.value(b, 'FROM')), hi = num(await this.value(b, 'TO')); return Math.floor(Math.random() * (hi - lo + 1)) + lo; }
      case 'math_random_float': return Math.random();
      case 'math_number_property': {
        const x = num(await this.value(b, 'NUMBER_TO_CHECK'));
        switch (fieldText(b, 'PROPERTY')) {
          case 'EVEN': return x % 2 === 0; case 'ODD': return Math.abs(x % 2) === 1; case 'WHOLE': return Number.isInteger(x);
          case 'POSITIVE': return x > 0; case 'NEGATIVE': return x < 0; case 'DIVISIBLE_BY': { const d = num(await this.value(b, 'DIVISOR')); return d ? x % d === 0 : false; }
          case 'PRIME': { if (x < 2 || !Number.isInteger(x)) return false; for (let i = 2; i * i <= x; i++) if (x % i === 0) return false; return true; }
          default: return false;
        }
      }
      case 'math_on_list': {
        const l = ((await this.value(b, 'LIST')) as number[] | undefined)?.map(num) ?? [];
        const sum = l.reduce((a, c) => a + c, 0);
        switch (fieldText(b, 'OP')) {
          case 'SUM': return sum; case 'MIN': return Math.min(...l); case 'MAX': return Math.max(...l); case 'AVERAGE': return l.length ? sum / l.length : 0;
          case 'MEDIAN': { const s = [...l].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; }
          case 'STD_DEV': { if (!l.length) return 0; const m = sum / l.length; return Math.sqrt(l.reduce((a, c) => a + (c - m) ** 2, 0) / l.length); }
          case 'RANDOM': return l.length ? l[Math.floor(Math.random() * l.length)] : undefined;
          case 'MODE': {
            const n = new Map<number, number>(); for (const v of l) n.set(v, (n.get(v) ?? 0) + 1);
            const top = Math.max(0, ...n.values()); return [...n].filter(([, c]) => c === top).map(([v]) => v);
          }
          default: return 0;
        }
      }
      case 'logic_compare': {
        const a = await this.value(b, 'A'), c = await this.value(b, 'B');
        const [x, y] = typeof a === 'number' || typeof c === 'number' ? [num(a), num(c)] : [a, c];
        switch (fieldText(b, 'OP')) {
          case 'EQ': return x == y; case 'NEQ': return x != y; // eslint-disable-line eqeqeq
          case 'LT': return (x as number) < (y as number); case 'LTE': return (x as number) <= (y as number);
          case 'GT': return (x as number) > (y as number); case 'GTE': return (x as number) >= (y as number);
          default: return false;
        }
      }
      case 'logic_operation': {
        const and = fieldText(b, 'OP') === 'AND';
        const a = truthy(await this.value(b, 'A'));
        if (and && !a) return false; if (!and && a) return true;
        return truthy(await this.value(b, 'B'));
      }
      case 'logic_negate': return !truthy(await this.value(b, 'BOOL'));
      case 'logic_ternary': return truthy(await this.value(b, 'IF')) ? this.value(b, 'THEN') : this.value(b, 'ELSE');
      case 'text_join': {
        const items = this.slots(b);
        let s = ''; for (let i = 0; i < items; i++) s += str(await this.value(b, `ADD${i}`)); return s;
      }
      case 'text_prompt_ext': case 'text_prompt': {
        // Ask once and keep the answer, so a prompt inside "before purchase" doesn't pop up on every tick.
        if (this.promptAnswers.has(b)) return this.promptAnswers.get(b);
        const asNumber = fieldText(b, 'TYPE') === 'NUMBER';
        const msg = type === 'text_prompt' ? fieldText(b, 'TEXT') : str(await this.value(b, 'TEXT'));
        const raw = this.h.prompt ? await this.h.prompt(msg, asNumber ? 'NUMBER' : 'TEXT') : typeof window !== 'undefined' ? window.prompt(msg) : null;
        if (raw === null) throw new Halt(); // the client pressed Cancel
        const v: Val = asNumber ? num(raw) : raw;
        this.promptAnswers.set(b, v);
        this.h.log('info', `${msg || 'Input'}: ${v}`);
        return v;
      }
      case 'text_indexOf': {
        const t = str(await this.value(b, 'VALUE')), f = str(await this.value(b, 'FIND'));
        return (fieldText(b, 'END') === 'LAST' ? t.lastIndexOf(f) : t.indexOf(f)) + 1;
      }
      case 'text_charAt': {
        const t = str(await this.value(b, 'VALUE'));
        return t.charAt(this.listIndex(t.split(''), fieldText(b, 'WHERE') || 'FROM_START', num(await this.value(b, 'AT'))));
      }
      case 'text_getSubstring': {
        const t = str(await this.value(b, 'STRING')), chars = t.split('');
        const a = this.listIndex(chars, fieldText(b, 'WHERE1'), num(await this.value(b, 'AT1')));
        const z = this.listIndex(chars, fieldText(b, 'WHERE2'), num(await this.value(b, 'AT2')));
        return t.slice(a, z + 1);
      }
      case 'text_changeCase': {
        const t = str(await this.value(b, 'TEXT'));
        switch (fieldText(b, 'CASE')) { case 'UPPERCASE': return t.toUpperCase(); case 'LOWERCASE': return t.toLowerCase(); default: return t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()); }
      }
      case 'text_trim': {
        const t = str(await this.value(b, 'TEXT'));
        switch (fieldText(b, 'MODE')) { case 'LEFT': return t.trimStart(); case 'RIGHT': return t.trimEnd(); default: return t.trim(); }
      }
      case 'text_count': { const sub = str(await this.value(b, 'SUB')); return sub ? str(await this.value(b, 'TEXT')).split(sub).length - 1 : 0; }
      case 'text_replace': return str(await this.value(b, 'TEXT')).split(str(await this.value(b, 'FROM'))).join(str(await this.value(b, 'TO')));
      case 'text_reverse': return [...str(await this.value(b, 'TEXT'))].reverse().join('');
      case 'text_length': return str(await this.value(b, 'VALUE')).length;
      case 'text_isEmpty': return str(await this.value(b, 'VALUE')).length === 0;
      case 'lists_create_with': {
        const items = this.slots(b);
        const out: Val[] = []; for (let i = 0; i < items; i++) out.push(await this.value(b, `ADD${i}`)); return out;
      }
      case 'lists_repeat': { const item = await this.value(b, 'ITEM'); return Array.from({ length: Math.max(0, num(await this.value(b, 'NUM'))) }, () => item); }
      case 'lists_isEmpty': { const l = await this.value(b, 'VALUE'); return !Array.isArray(l) || l.length === 0; }
      case 'lists_indexOf': {
        const l = ((await this.value(b, 'VALUE')) as unknown[] | undefined) ?? [], f = await this.value(b, 'FIND');
        const eq = (x: unknown) => x === f || (typeof x !== 'object' && String(x) === String(f));
        if (fieldText(b, 'END') !== 'LAST') return l.findIndex(eq) + 1;
        for (let i = l.length - 1; i >= 0; i--) if (eq(l[i])) return i + 1;
        return 0;
      }
      case 'lists_split': {
        const d = str(await this.value(b, 'DELIM'));
        if (fieldText(b, 'MODE') === 'JOIN') return (((await this.value(b, 'INPUT')) as unknown[] | undefined) ?? []).map(str).join(d);
        return str(await this.value(b, 'INPUT')).split(d);
      }
      case 'lists_sort': {
        const l = [...(((await this.value(b, 'LIST')) as unknown[] | undefined) ?? [])];
        const dir = Number(fieldText(b, 'DIRECTION') || 1) < 0 ? -1 : 1, how = fieldText(b, 'TYPE');
        const cmp = how === 'NUMERIC' ? (x: unknown, y: unknown) => num(x) - num(y)
          : how === 'IGNORE_CASE' ? (x: unknown, y: unknown) => str(x).toLowerCase().localeCompare(str(y).toLowerCase())
          : (x: unknown, y: unknown) => str(x).localeCompare(str(y));
        return l.sort((x, y) => dir * cmp(x, y));
      }
      case 'lists_reverse': return [...(((await this.value(b, 'LIST')) as unknown[] | undefined) ?? [])].reverse();
      case 'lists_length': return ((await this.value(b, 'VALUE')) as unknown[] | undefined)?.length ?? 0;
      case 'lists_getIndex': {
        const l = ((await this.value(b, 'VALUE')) as unknown[] | undefined) ?? [];
        const i = this.listIndex(l, fieldText(b, 'WHERE'), num(await this.value(b, 'AT')));
        const mode = fieldText(b, 'MODE');
        if ((mode === 'REMOVE' || mode === 'GET_REMOVE') && Array.isArray(l)) return l.splice(i, 1)[0];
        return l[i];
      }
      case 'lists_getSublist': {
        const l = ((await this.value(b, 'LIST')) as unknown[] | undefined) ?? [];
        const idx = async (w: string, v: string) => { const n = num(await this.value(b, v)); return w === 'FIRST' ? 0 : w === 'LAST' ? l.length - 1 : w === 'FROM_END' ? l.length - n : n - 1; };
        return l.slice(await idx(fieldText(b, 'WHERE1'), 'AT1'), (await idx(fieldText(b, 'WHERE2'), 'AT2')) + 1);
      }
      // Market and account data.
      case 'tick': return this.ticks[this.ticks.length - 1];
      case 'tick_string': return this.ticks[this.ticks.length - 1]?.toFixed(this.decimals);
      case 'ticks': return [...this.ticks];
      case 'ticks_string': return this.ticks.map((t) => t.toFixed(this.decimals));
      case 'last_digit': return lastDigit(this.ticks[this.ticks.length - 1] ?? 0, this.decimals);
      case 'lastDigitList': return this.lastDigits();
      case 'check_direction': {
        const [a, c] = this.ticks.slice(-2); const dir = fieldText(b, 'CHECK_DIRECTION');
        return dir === 'rise' ? c > a : dir === 'fall' ? c < a : dir === 'still' ? c === a : false;
      }
      // Candles (Deriv's "Candles list", "In candles list read …", "Is candle black?" …).
      case 'ohlc': return this.candles(this.interval(b));
      case 'get_ohlc': { const l = await this.candles(this.interval(b)); return l[l.length - Math.max(1, num(await this.value(b, 'CANDLEINDEX')))]; }
      case 'read_ohlc': {
        const l = await this.candles(this.interval(b));
        const c = l[l.length - Math.max(1, num(await this.value(b, 'CANDLEINDEX')))];
        return num(c?.[(fieldText(b, 'OHLCFIELD_LIST') || 'close') as keyof Candle]);
      }
      case 'ohlc_values': { const f = (fieldText(b, 'OHLCFIELD_LIST') || 'close') as keyof Candle; return (await this.candles(this.interval(b))).map((c) => c[f]); }
      case 'ohlc_values_in_list': {
        const f = (fieldText(b, 'OHLCFIELD_LIST') || 'close') as keyof Candle;
        return (((await this.value(b, 'OHLCLIST')) as Candle[] | undefined) ?? []).map((c) => num(c?.[f]));
      }
      case 'read_ohlc_obj': { const c = (await this.value(b, 'OHLCOBJ')) as Candle | undefined; return num(c?.[(fieldText(b, 'OHLCFIELD_LIST') || 'close') as keyof Candle]); }
      case 'is_candle_black': { const c = (await this.value(b, 'OHLCOBJ')) as Candle | undefined; return c ? c.close < c.open : false; }
      // Indicators as values.
      case 'sma_array': case 'ema_array': case 'rsi_array': case 'bb_array': case 'macd_array': return this.indicator(b, true);
      case 'sma': case 'ema': case 'rsi': case 'bb': case 'macd': return this.indicator(b, false);
      // Prices without buying.
      case 'ask_price': return this.quote(fieldText(b, 'PURCHASE_LIST'), 'ask_price');
      case 'payout': return this.quote(fieldText(b, 'PURCHASE_LIST'), 'payout');
      case 'todatetime': {
        const d = new Date(num(await this.value(b, 'TIMESTAMP')) * 1000);
        return Number.isNaN(d.getTime()) ? '' : d.toISOString().replace('T', ' ').slice(0, 19);
      }
      case 'totimestamp': { const t = Date.parse(str(await this.value(b, 'DATETIME')).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(str(await this.value(b, 'DATETIME'))) ? '' : 'Z')); return Number.isNaN(t) ? 0 : Math.floor(t / 1000); }
      case 'variables_get_dynamic': return this.vars.get(this.varKey(b));
      case 'colour_picker': return fieldText(b, 'COLOUR');
      case 'balance': { const v = await this.h.balance(); return fieldText(b, 'BALANCE_TYPE') === 'STR' ? `${v.toFixed(2)} ${this.h.currency}` : v; }
      case 'total_profit': return Number(this.totalProfit.toFixed(2));
      case 'total_runs': return this.totalRuns;
      case 'read_details': return this.detail(num(fieldText(b, 'DETAIL_INDEX')));
      case 'contract_check_result': return (num(this.lastContract?.profit) > 0 ? 'win' : 'loss') === fieldText(b, 'CHECK_RESULT');
      case 'check_sell': return this.openContract?.is_valid_to_sell === 1;
      case 'sell_price': return num(this.openContract?.bid_price) - num(this.openContract?.buy_price);
      case 'procedures_callreturn': return this.call(b);
      case 'epoch': return Math.floor(Date.now() / 1000);
      default: {
        // Unknown value block: warn once; use its first input (many wrappers just pass a value through), else nothing.
        // An unknown value counts as "nothing" (false / 0 / empty): guessing could make a condition true and buy.
        this.warnOnce(type);
        return undefined;
      }
    }
  }
}
