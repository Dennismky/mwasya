import { useCallback, useEffect, useRef, useState } from 'react';
import { accountSocket, type DerivSocket } from '../lib/derivWs';
import { decimalsOf, lastDigit, subscribeTicks, tickHistory } from './ticks';
import { XmlBot, contractLabel } from './xmlRunner';
import { buyAndFollow } from './fastBuy';

/** A Bot Builder strategy. Everything a client sets in the builder steps. */
export interface BotConfig {
  symbol: string;
  contract: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITMATCH' | 'DIGITDIFF' | 'DIGITEVEN' | 'DIGITODD' | 'CALL' | 'PUT';
  prediction: number;          // digit for Over/Under/Matches/Differs
  ticks: number;               // contract duration in ticks
  stake: number;               // initial stake
  recovery: boolean;           // raise the stake after a loss
  recoveryMode?: 'multiply' | 'add'; // multiply: stake × k · add: stake + loss × k
  multiplier: number;          // martingale factor
  maxStake: number;            // stake never goes above this (0 = no cap)
  takeProfit: number;          // stop when total profit ≥ this
  stopLoss: number;            // stop when total loss ≥ this
  maxRuns: number;             // 0 = unlimited
  entryDigit: number | null;   // only buy right after a tick whose last digit is this
}

export const DEFAULT_CONFIG: BotConfig = {
  symbol: '1HZ25V', contract: 'DIGITOVER', prediction: 1, ticks: 1, stake: 0.5, recovery: true, recoveryMode: 'multiply', multiplier: 2,
  maxStake: 16, takeProfit: 10, stopLoss: 50, maxRuns: 0, entryDigit: null,
};

export interface Trade { id: number; type: string; stake: number; payout: number; profit: number; entry?: number; exit?: number; status: 'open' | 'won' | 'lost'; time: number;
  /** Which run of a bot this trade belongs to (each Run press starts a new one), so the latest run can stand out. */
  run?: number;
  /** The digit of a digit contract (Over 6 → '6'), shown next to the contract. */
  barrier?: string }
export interface Journal { t: number; level: 'info' | 'win' | 'loss' | 'error'; text: string }
export type BotState = 'idle' | 'running' | 'stopping';

const needsDigit = (c: BotConfig['contract']) => ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(c);

/** Client-side bot (like Deriv Bot): proposal → buy → follow the contract → next, until a limit or Stop. */
export function useBotEngine(accountId: string | undefined, currency: string, onTrade?: () => void) {
  const [state, setState] = useState<BotState>('idle');
  const [trades, setTrades] = useState<Trade[]>([]);
  const [journal, setJournal] = useState<Journal[]>([]);
  const ws = useRef<DerivSocket | null>(null);
  const stopFlag = useRef(false);
  /** Counts Run presses: every trade is tagged with the run it belongs to. */
  const runSeq = useRef(0);
  const tradeRef = useRef(onTrade);
  tradeRef.current = onTrade;

  useEffect(() => {
    if (!accountId || accountId === 'PREVIEW') return;
    const s = accountSocket(accountId);
    ws.current = s;
    // Open the trading connection now, so pressing Run buys straight away (no connection wait on the first trade).
    void s.connect().catch(() => undefined);
    return () => { stopFlag.current = true; s.close(); ws.current = null; };
  }, [accountId]);

  const log = useCallback((level: Journal['level'], text: string) => setJournal((j) => [{ t: Date.now(), level, text }, ...j].slice(0, 300)), []);

  /**
   * Entry digit: ONE live watch for the whole run, with the market's real decimal places read once from its history.
   * (A fresh watch per trade re-subscribed after every trade and guessed the decimals from 1–2 ticks; Deriv drops
   * trailing zeros, so 1234.50 read as 1234.5 gave the wrong digit and the bot missed its entry, waiting much longer.)
   */
  const watchDigit = async (symbol: string, digit: number) => {
    const h = await tickHistory(symbol, 100).catch(() => null);
    const decimals = h?.prices.length ? decimalsOf(h.prices) : null;
    const seen: number[] = [];
    let waiter: (() => void) | null = null;
    const off = subscribeTicks(symbol, (q) => {
      seen.push(q); if (seen.length > 50) seen.shift();
      const w = waiter;
      if (!w) return;
      if (stopFlag.current || lastDigit(q, decimals ?? decimalsOf(seen)) === digit) { waiter = null; w(); }
    });
    // Stop is honoured within 0.3 s even if no tick arrives (feed down, market retired).
    return { off, next: () => new Promise<void>((r) => {
      const done = () => { clearInterval(t); waiter = null; r(); };
      const t = setInterval(() => { if (stopFlag.current) done(); }, 300);
      waiter = done;
    }) };
  };

  const run = useCallback(async (cfg: BotConfig) => {
    const s = ws.current;
    if (!s || state !== 'idle') return;
    stopFlag.current = false;
    setState('running');
    runSeq.current += 1;
    log('info', `Bot started on ${cfg.symbol}: ${cfg.contract}${needsDigit(cfg.contract) ? ` ${cfg.prediction}` : ''}, ${cfg.ticks} tick(s), stake ${cfg.stake.toFixed(2)} ${currency}.`);
    let stake = cfg.stake, pnl = 0, runs = 0;
    let watch: Awaited<ReturnType<typeof watchDigit>> | null = null;
    try {
      if (cfg.entryDigit !== null) watch = await watchDigit(cfg.symbol, cfg.entryDigit);
      while (!stopFlag.current) {
        if (cfg.maxRuns && runs >= cfg.maxRuns) { log('info', `Reached ${cfg.maxRuns} runs.`); break; }
        if (cfg.entryDigit !== null) {
          log('info', `Waiting for last digit ${cfg.entryDigit}…`);
          await watch!.next();
          if (stopFlag.current) break;
        }
        // Speed: buy in ONE request (contract details sent with the buy) instead of asking for a price first. The digit
        // the client is waiting for is caught on the very next tick. `price` = the stake, so it never pays more.
        const amount = Number(stake.toFixed(2));
        const parameters: Record<string, unknown> = { amount, basis: 'stake', contract_type: cfg.contract, currency, underlying_symbol: cfg.symbol, duration: cfg.ticks, duration_unit: 't' };
        if (needsDigit(cfg.contract)) parameters.barrier = String(cfg.prediction);
        // One request buys and streams the contract back; the result counts the moment it is won or lost.
        const order = buyAndFollow(s, { price: amount, parameters });
        const bb = await order.bought;
        runs++;
        const id = bb.contract_id;
        setTrades((t) => [{ id, type: cfg.contract, stake: bb.buy_price, payout: bb.payout, barrier: needsDigit(cfg.contract) ? String(cfg.prediction) : undefined, profit: 0, status: 'open' as const, time: Date.now(), run: runSeq.current }, ...t].slice(0, 500));
        log('info', `Bought ${contractLabel(cfg.contract, needsDigit(cfg.contract) ? String(cfg.prediction) : undefined)} #${id} for ${bb.buy_price.toFixed(2)} ${currency}.`);
        const c = await order.settled;
        const profit = c.profit;
        const won = profit > 0;
        pnl += profit;
        setTrades((t) => t.map((x) => (x.id === id ? { ...x, profit, status: won ? 'won' : 'lost', entry: Number(c.entry_spot ?? 0) || undefined, exit: Number(c.exit_spot ?? 0) || undefined } : x)));
        log(won ? 'win' : 'loss', `${won ? 'Won' : 'Lost'} ${Math.abs(profit).toFixed(2)} ${currency}. Total ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}.`);
        tradeRef.current?.();
        if (cfg.takeProfit > 0 && pnl >= cfg.takeProfit) { log('win', `Take profit reached (+${pnl.toFixed(2)}).`); break; }
        if (cfg.stopLoss > 0 && -pnl >= cfg.stopLoss) { log('loss', `Stop loss reached (${pnl.toFixed(2)}).`); break; }
        // Recovery: multiply after a loss (capped), back to the initial stake after a win.
        if (!won && cfg.recovery) {
          const next = cfg.recoveryMode === 'add' ? stake + Math.abs(profit) * cfg.multiplier : stake * cfg.multiplier;
          stake = cfg.maxStake > 0 ? Math.min(next, cfg.maxStake) : next;
          // Never risk more than what is left before the stop loss.
          if (cfg.stopLoss > 0) stake = Math.min(stake, Math.max(0.35, cfg.stopLoss + pnl));
        } else stake = cfg.stake;
      }
    } catch (e) {
      log('error', (e as Error).message === 'SESSION_EXPIRED' ? 'Your session ended. Log in again.' : (e as Error).message);
    } finally {
      watch?.off();
      log('info', 'Bot stopped.');
      setState('idle');
      stopFlag.current = false;
    }
  }, [state, currency, log]);

  /** Run a Deriv Bot XML file block by block, exactly as it was built. */
  const runXml = useCallback(async (xml: string) => {
    const s = ws.current;
    if (!s || state !== 'idle') return;
    stopFlag.current = false;
    setState('running');
    runSeq.current += 1;
    try {
      const bot = new XmlBot(xml, {
        socket: s, currency, log,
        shouldStop: () => stopFlag.current,
        subscribeTicks: (sym, cb) => subscribeTicks(sym, cb),
        tickHistory,
        balance: async () => {
          const r = await s.send<{ balance: { balance: number | string } }>({ balance: 1 });
          return Number(r.balance.balance);
        },
        onBuy: ({ id, type, stake, payout, barrier }) => setTrades((t) => [{ id, type, stake, payout, barrier, profit: 0, status: 'open' as const, time: Date.now(), run: runSeq.current }, ...t].slice(0, 500)),
        onSettle: ({ id, profit, won, entry, exit }) => {
          setTrades((t) => t.map((x) => (x.id === id ? { ...x, profit, status: won ? 'won' : 'lost', entry, exit } : x)));
          tradeRef.current?.();
        },
      });
      await bot.run();
    } catch (e) {
      log('error', (e as Error).message === 'SESSION_EXPIRED' ? 'Your session ended. Log in again.' : (e as Error).message);
    } finally {
      log('info', 'Bot stopped.');
      setState('idle');
      stopFlag.current = false;
    }
  }, [state, currency, log]);

  const stop = useCallback(() => {
    if (state !== 'running') return;
    stopFlag.current = true;
    setState('stopping');
    log('info', 'Stopping after the current trade…');
  }, [state, log]);

  const reset = useCallback(() => { if (state === 'idle') { setTrades([]); setJournal([]); } }, [state]);
  /** Empty the Journal only (any time, even while a bot runs). Trades and totals stay. */
  const clearJournal = useCallback(() => setJournal([]), []);

  // Other tools (Manual Trader, …) log their trades here too, so every page shows one Journal.
  const recordBuy = useCallback((t: { id: number; type: string; stake: number; payout: number; source: string }) => {
    setTrades((x) => [{ id: t.id, type: t.type, stake: t.stake, payout: t.payout, profit: 0, status: 'open' as const, time: Date.now(), run: runSeq.current }, ...x.filter((y) => y.id !== t.id)].slice(0, 500));
    log('info', `${t.source}: bought ${t.type} #${t.id} for ${t.stake.toFixed(2)} ${currency}.`);
  }, [log, currency]);
  const recordSettle = useCallback((t: { id: number; profit: number; source: string; entry?: number; exit?: number }) => {
    const won = t.profit > 0;
    setTrades((x) => x.map((y) => (y.id === t.id ? { ...y, profit: t.profit, status: won ? 'won' as const : 'lost' as const, entry: t.entry, exit: t.exit } : y)));
    log(won ? 'win' : 'loss', `${t.source}: ${won ? 'won' : 'lost'} ${Math.abs(t.profit).toFixed(2)} ${currency} on #${t.id}.`);
  }, [log, currency]);

  const settled = trades.filter((t) => t.status !== 'open');
  const summary = {
    stake: settled.reduce((s, t) => s + t.stake, 0),
    payout: settled.reduce((s, t) => s + (t.status === 'won' ? t.stake + t.profit : 0), 0),
    runs: trades.length,
    won: settled.filter((t) => t.status === 'won').length,
    lost: settled.filter((t) => t.status === 'lost').length,
    pnl: settled.reduce((s, t) => s + t.profit, 0),
  };
  return { state, trades, journal, summary, run, runXml, stop, reset, clearJournal, recordBuy, recordSettle, log, ready: !!ws.current };
}
