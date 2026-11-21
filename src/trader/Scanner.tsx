import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from '../components/motion';
import { DEFAULT_CONFIG, type BotConfig } from './botEngine';
import { useTrader } from './TraderApp';
import { decimalsOf, lastDigit, subscribeTicks, tickHistory } from './ticks';
import { BOT_MARKETS, setMarket } from './market';
import { rankEntries, type Entry } from './scanner';

/**
 * AI Market Scanner (clients' side): one tap reads every volatility market's latest ticks from Deriv, tests every setup
 * (Even/Odd, Over/Under, Matches/Differs, Rise/Fall) and shows the single best entry: market, contract, digit, the exact
 * trigger to wait for, and how far it stands above chance. Then it watches the live ticks and says ENTER NOW on the trigger.
 * The maths is in scanner.ts. It measures past ticks; it never promises a win.
 */

// EDIT HERE: ticks read per market, and how many runner-up entries are listed under the best one.
const TICKS = 1000, RUNNERS_UP = 4;
// Bot Builder's markets: Volatility indices Deriv still offers (removed ones drop out by themselves).
const MARKETS = BOT_MARKETS;
const nameOf = (id: string) => (MARKETS.find((m) => m.id === id)?.name ?? id).replace(' Index', '');
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

type Phase = 'idle' | 'scanning' | 'done';

export default function Scanner() {
  const { site, base, bot, preview } = useTrader();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState({ done: 0, current: '' });
  const [ranked, setRanked] = useState<Entry[]>([]);
  const [pick, setPick] = useState(0);
  const [at, setAt] = useState<Date | null>(null);
  const [error, setError] = useState('');
  const [decs, setDecs] = useState<Record<string, number>>({});

  const scan = async () => {
    setPhase('scanning'); setError(''); setPick(0); setProgress({ done: 0, current: nameOf(MARKETS[0].id) });
    let done = 0;
    const got = await Promise.allSettled(MARKETS.map(async (m) => {
      const { prices } = await tickHistory(m.id, TICKS);
      done++; setProgress({ done, current: nameOf(m.id) });
      const d = decimalsOf(prices);
      return { symbol: m.id, prices, decimals: d, digits: prices.map((p) => lastDigit(p, d)) };
    }));
    const ok = got.flatMap((r) => (r.status === 'fulfilled' && r.value.prices.length > 100 ? [r.value] : []));
    if (!ok.length) { setError('Could not reach Deriv. Check your connection and scan again.'); setPhase('idle'); return; }
    setDecs(Object.fromEntries(ok.map((m) => [m.symbol, m.decimals])));
    setRanked(rankEntries(ok)); setAt(new Date()); setPhase('done');
  };

  const best = ranked[pick];
  const others = ranked.filter((_, i) => i !== pick).slice(0, RUNNERS_UP);

  const key = `mw_bot_${site.subdomain}`;
  /** The client's own stake, take profit, stop loss and martingale (Bot Builder settings), set to this entry. */
  const configFor = (e: Entry, waitForTrigger: boolean, edits: Partial<BotConfig> = {}): BotConfig => {
    let saved: Partial<BotConfig> = {};
    try { saved = JSON.parse(localStorage.getItem(key) ?? '{}'); } catch { /* fresh */ }
    const prediction = e.setup.digit ?? saved.prediction ?? 1;
    const entryDigit = waitForTrigger && e.trigger?.kind === 'digit' ? e.trigger.digit : null;
    return { ...DEFAULT_CONFIG, ...saved, ...edits, symbol: e.symbol, contract: e.contract as BotConfig['contract'], prediction, ticks: 1, entryDigit };
  };
  /** Trade now: the bot takes this entry and starts at once, right here (Stop is on the card). */
  const tradeNow = (e: Entry, waitForTrigger: boolean, edits: Partial<BotConfig>) => {
    const c = configFor(e, waitForTrigger, edits);
    localStorage.setItem(key, JSON.stringify(c));
    localStorage.removeItem(`${key}_xml`); localStorage.removeItem(`${key}_name`);
    setMarket(e.symbol);
    toast(`Bot started · ${nameOf(e.symbol)} · ${e.label}`);
    void bot.run(c);
  };
  /** Send this entry to Bot Builder (same saved settings Signals uses), waiting for the trigger digit when there is one. */
  const useInBot = (e: Entry) => {
    localStorage.setItem(key, JSON.stringify(configFor(e, true)));
    localStorage.removeItem(`${key}_xml`); localStorage.removeItem(`${key}_name`);
    setMarket(e.symbol);
    toast(`${nameOf(e.symbol)} · ${e.label} set in Bot Builder`);
    navigate(`${base}/bot-builder`);
  };
  const useInManual = (e: Entry) => { setMarket(e.symbol); toast(`${nameOf(e.symbol)} opened in Manual Trader`); navigate(`${base}/manual`); };

  return (
    <div className="stack ais" style={{ gap: 14 }}>
      <header className="sg2-head">
        <div className="stack" style={{ gap: 2, minWidth: 0 }}>
          <h1>AI Market Scanner</h1>
          <span className="hint">Tests every setup on {MARKETS.length} volatility markets ({TICKS} ticks each) and picks the best entry.{at ? ` Last scan ${at.toLocaleTimeString()}.` : ''}</span>
        </div>
      </header>

      <section className={`ais-radar ${phase}`}>
        <div className="ais-scope" aria-hidden="true"><i className="ais-sweep" /><i className="ais-ring r1" /><i className="ais-ring r2" /><i className="ais-ring r3" /></div>
        <div className="stack ais-cta" style={{ gap: 8 }}>
          {phase === 'scanning' ? (
            <>
              <b>Scanning {progress.current}…</b>
              <div className="ais-bar" aria-label={`${progress.done} of ${MARKETS.length} markets`}><i style={{ width: `${(progress.done / MARKETS.length) * 100}%` }} /></div>
              <span className="hint">{progress.done} / {MARKETS.length} markets · {MARKETS.length * 40} setups</span>
            </>
          ) : (
            <>
              <b>{phase === 'done' ? 'Scan again for a fresh entry' : 'Find the best entry right now'}</b>
              <button className="ais-go" onClick={() => void scan()}>{phase === 'done' ? '↻ Scan again' : '◎ Scan markets'}</button>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      </section>

      {phase === 'done' && best && <EntryCard e={best} decimals={decs[best.symbol] ?? 2} onBot={() => useInBot(best)} onManual={() => useInManual(best)}
        cfg={configFor(best, true)} state={bot.state} canTrade={!preview} onTrade={(wait, edits) => tradeNow(best, wait, edits)} onStop={bot.stop} />}

      {phase === 'done' && others.length > 0 && (
        <section className="ais-others">
          <b>Other entries</b>
          {others.map((e) => (
            <button key={e.symbol + e.label} className={`ais-row lv-${e.strength}`} onClick={() => setPick(ranked.indexOf(e))}>
              <span>{nameOf(e.symbol)}</span><b>{e.label}</b>
              <span className="mono">{pct(e.trigger?.rate ?? e.rate)}</span>
              <span className={`sd-lvl lv-${e.strength}`}>{e.strength === 'none' ? 'weak' : e.strength}</span>
            </button>
          ))}
        </section>
      )}

      <p className="hint">The scanner measures how the last ticks behaved. Synthetic markets are random: every new tick is independent, so no entry is guaranteed. Trade an amount you can afford to lose.</p>
    </div>
  );
}

function EntryCard({ e, decimals, onBot, onManual, cfg, state, canTrade, onTrade, onStop }: {
  e: Entry; decimals: number; onBot: () => void; onManual: () => void;
  cfg: BotConfig; state: 'idle' | 'running' | 'stopping'; canTrade: boolean; onTrade: (waitForTrigger: boolean, edits: Partial<BotConfig>) => void; onStop: () => void;
}) {
  const t = e.trigger;
  // Wait for the entry digit only when that is where the edge is (the trigger scores higher than trading every tick).
  const triggerMatters = t?.kind === 'digit' && e.z > e.zAll;
  const [wait, setWait] = useState(triggerMatters);
  useEffect(() => { setWait(triggerMatters); }, [e.symbol, e.label, triggerMatters]);
  // EDIT HERE: the client's own stake and money management, editable right here (saved with Trade now).
  const [stake, setStake] = useState(String(cfg.stake));
  const [mult, setMult] = useState(String(cfg.recovery ? cfg.multiplier : 1));
  const [tp, setTp] = useState(String(cfg.takeProfit || ''));
  const [sl, setSl] = useState(String(cfg.stopLoss || ''));
  const n = (v: string) => Number(v.replace(',', '.'));
  const problem = !(n(stake) >= 0.35) ? 'Stake must be at least 0.35.'
    : !(n(mult) >= 1 && n(mult) <= 10) ? 'Martingale must be from 1 (off) to 10.'
    : (tp && !(n(tp) > 0)) || (sl && !(n(sl) > 0)) ? 'Take profit and stop loss must be above 0 (or empty for none).' : '';
  const edits = (): Partial<BotConfig> => ({
    stake: Number(n(stake).toFixed(2)), recovery: n(mult) > 1, multiplier: n(mult) > 1 ? n(mult) : cfg.multiplier,
    takeProfit: tp ? n(tp) : 0, stopLoss: sl ? n(sl) : 0,
  });
  const triggerText = !t ? 'Enter on any tick' : t.kind === 'digit' ? `Enter right after the last digit is ${t.digit}` : `Enter right after ${t.up ? 'an up' : 'a down'} tick`;
  return (
    <article className={`ais-card lv-${e.strength}`}>
      <div className="ais-top">
        <span className={`sd-lvl lv-${e.strength}`}>{e.strength === 'strong' ? 'Strong edge' : e.strength === 'moderate' ? 'Moderate edge' : 'No clear edge'}</span>
        <span className="hint">{nameOf(e.symbol)}</span>
      </div>
      {e.strength === 'none' && <p className="ais-warn">No setup stands out from chance right now. Best seen is below; waiting and scanning again is the safer choice.</p>}
      <div className="ais-main">
        <div className="stack" style={{ gap: 2 }}><span className="ais-k">Market</span><b className="ais-v">{nameOf(e.symbol)}</b></div>
        <div className="stack" style={{ gap: 2 }}><span className="ais-k">Contract</span><b className="ais-v">{e.label}</b></div>
        <div className="stack" style={{ gap: 2 }}><span className="ais-k">Duration</span><b className="ais-v">1 tick</b></div>
      </div>
      <div className="ais-trigger"><span className="ais-k">Entry</span><b>{triggerText}</b></div>
      <LiveWatch e={e} decimals={decimals} />
      <div className="ais-stats">
        {t && <div><span className="ais-k">After the trigger</span><b className="mono">{pct(t.rate)}</b><small>{t.samples} times</small></div>}
        <div><span className="ais-k">All {e.windows[e.windows.length - 1].n} ticks</span><b className="mono">{pct(e.rate)}</b><small>chance {pct(e.chance)}</small></div>
        {e.windows.slice(0, -1).map((w) => <div key={w.n}><span className="ais-k">Last {w.n}</span><b className="mono">{pct(w.rate)}</b></div>)}
      </div>
      {/* EDIT HERE: Trade now starts the bot on this entry at once, with the client's own stake and limits. */}
      <div className="ais-trade">
        <div className="ais-fields">
          <label><span>Stake</span><input className="input mono" inputMode="decimal" placeholder="0.35" value={stake} disabled={state !== 'idle'} onChange={(x) => setStake(x.target.value)} /></label>
          <label><span>Martingale ×</span><input className="input mono" inputMode="decimal" placeholder="1 = off" value={mult} disabled={state !== 'idle'} onChange={(x) => setMult(x.target.value)} /></label>
          <label><span>Take profit</span><input className="input mono" inputMode="decimal" placeholder="none" value={tp} disabled={state !== 'idle'} onChange={(x) => setTp(x.target.value)} /></label>
          <label><span>Stop loss</span><input className="input mono" inputMode="decimal" placeholder="none" value={sl} disabled={state !== 'idle'} onChange={(x) => setSl(x.target.value)} /></label>
        </div>
        {problem && <p className="ais-problem" role="alert">{problem}</p>}
        {t?.kind === 'digit' && (
          <label className="ais-wait"><input type="checkbox" checked={wait} disabled={state !== 'idle'} onChange={(x) => setWait(x.target.checked)} />
            Wait for last digit {t.digit} before each trade</label>
        )}
        {state === 'idle'
          ? <button className="ais-now" disabled={!canTrade || !!problem} onClick={() => onTrade(wait, edits())} title={canTrade ? '' : 'Log in to trade'}>⚡ Trade now</button>
          : <button className="ais-now stop" disabled={state === 'stopping'} onClick={onStop}>{state === 'stopping' ? 'Stopping…' : '■ Stop bot'}</button>}
        {state !== 'idle' && <span className="hint">Bot running · results are in the Summary / Transactions / Journal panel.</span>}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="ais-alt" style={{ flex: '1 1 160px' }} onClick={onBot}>Open in Bot Builder</button>
        <button className="ais-alt" style={{ flex: '1 1 140px' }} onClick={onManual}>Trade manually</button>
      </div>
    </article>
  );
}

/** Watches the market live and flashes ENTER NOW the moment the trigger happens. */
function LiveWatch({ e, decimals }: { e: Entry; decimals: number }) {
  const [last, setLast] = useState<number[]>([]);
  const [now, setNow] = useState(false);
  const prev = useRef<number | null>(null);
  useEffect(() => {
    setLast([]); setNow(false); prev.current = null;
    let flash: ReturnType<typeof setTimeout> | undefined;
    const off = subscribeTicks(e.symbol, (q) => {
      const d = lastDigit(q, decimals);
      const t = e.trigger;
      const hit = !t ? true : t.kind === 'digit' ? d === t.digit : prev.current !== null && q !== prev.current && (q > prev.current) === t.up;
      prev.current = q;
      setLast((l) => [...l.slice(-9), d]);
      if (hit) { setNow(true); clearTimeout(flash); flash = setTimeout(() => setNow(false), 1500); }
    });
    return () => { off(); clearTimeout(flash); };
  }, [e.symbol, e.trigger, decimals]);
  return (
    <div className={`ais-live ${now ? 'now' : ''}`} aria-live="polite">
      <span className="ais-dot" aria-hidden="true" />
      <b>{now ? 'ENTER NOW' : 'Watching live…'}</b>
      <span className="sg2-dots">{last.map((x, i) => <i key={i} className={x % 2 ? 'o' : 'e'}>{x}</i>)}</span>
    </div>
  );
}
