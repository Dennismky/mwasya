import { useMemo, useRef, useState } from 'react';
import type { Trade, useBotEngine } from './botEngine';
import { decimalsOf, lastDigit, useTicks } from './ticks';
import { useMarket } from './market';
import { useMoney } from '../lib/fx';
import { confirm3d } from '../components/motion';

type Engine = ReturnType<typeof useBotEngine>;
type Tab = 'summary' | 'transactions' | 'journal';

/** Summary / Transactions / Journal: the same results panel on every page of the client site. */
export function RunPanel({ bot, currency, onCollapse, onRun, botName }: {
  bot: Engine; currency: string; onCollapse: () => void;
  /** Runs the saved Bot Builder bot from here (any page). Missing in the preview. */
  onRun?: () => void; botName?: string | null;
}) {
  const [tab, setTab] = useState<Tab>('summary');
  const [detail, setDetail] = useState(false);
  const [why, setWhy] = useState(false);
  // Amounts follow the USD / KSh switch in the account menu, like the balance does (journal lines included).
  const m$ = useMoney(currency);
  const inKes = m$.kes, money = m$.money, journalText = m$.text;
  const signed = (n: number, plusSign = true) => `${n > 0 && plusSign ? '+' : n < 0 ? '-' : ''}${money(Math.abs(n))}`;
  const s = bot.summary;
  const running = bot.state !== 'idle';
  // Clears transactions, journal and the totals together (they are one record of this session).
  const clear = async () => {
    if (await confirm3d('All transactions, the journal and the totals will be cleared. Your trades on Deriv are not affected.',
      { title: 'Clear your results?', ok: 'Clear all', cancel: 'Keep', danger: true })) bot.reset();
  };
  // Phones: drag the handle down (or tap it) to minimise the card into the floating Results button.
  // EDIT HERE: how far (px) the card must be dragged down before it minimises.
  const MINIMISE_AFTER = 70, TAP = 6;
  const sheet = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const place = (dy: number) => { if (sheet.current) sheet.current.style.transform = dy ? `translateY(${dy}px)` : ''; };
  const gripDown = (e: React.PointerEvent<HTMLButtonElement>) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, dy: 0 }; };
  const gripMove = (e: React.PointerEvent) => { const d = drag.current; if (!d) return; d.dy = Math.max(0, e.clientY - d.y); place(d.dy); };
  const gripUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    place(0);
    if (d.dy >= MINIMISE_AFTER || d.dy < TAP) onCollapse();
  };
  return (
    <aside className="rp" aria-label="Results" ref={sheet}>
      <button className="rp-grip" aria-label="Minimise results" title="Drag down or tap to minimise" onPointerDown={gripDown} onPointerMove={gripMove} onPointerUp={gripUp}
        onPointerCancel={() => { drag.current = null; place(0); }} onClick={(e) => { if (e.detail === 0) onCollapse(); }}><span aria-hidden="true" /></button>
      <button className="rp-collapse" aria-label="Hide results panel" title="Hide" onClick={onCollapse}>»</button>
      <button className="rp-close" aria-label="Close results" onClick={onCollapse}>✕</button>
      <div className="bw-tabs" role="tablist">
        {(['summary', 'transactions', 'journal'] as const).map((p) => (
          <button key={p} role="tab" aria-selected={tab === p} className={tab === p ? 'on' : ''} onClick={() => setTab(p)}>{p[0].toUpperCase() + p.slice(1)}</button>
        ))}
      </div>
      <div className="bw-body">
        {tab === 'summary' && (s.runs === 0
          ? <p className="bw-empty">When you're ready to trade, hit <b>Run</b> or buy a contract. You can follow every result here.</p>
          : (
            <div className="rp-sum">
              <div className={`rp-pnl ${s.pnl > 0 ? 'up' : s.pnl < 0 ? 'down' : ''}`}><small>Total profit/loss</small><b className="mono">{s.pnl >= 0 ? '+' : '-'}{money(Math.abs(s.pnl))}</b></div>
              <div className="rp-bar"><span className="w" style={{ flex: s.won || 0.0001 }} /><span className="l" style={{ flex: s.lost || 0.0001 }} /></div>
              <div className="rp-wl"><span>{s.won} won</span><span>{s.lost} lost</span></div>
              {running && <p className="hint" style={{ textAlign: 'center' }}><span className="bb-pulse" style={{ display: 'inline-block', background: '#12A07A' }} /> Bot running</p>}
            </div>
          ))}
        {tab === 'transactions' && <Transactions trades={bot.trades} money={money} currency={inKes ? 'KSh' : currency} onDetail={() => setDetail(true)} />}
        {tab === 'journal' && (bot.journal.length === 0 ? <p className="bw-empty">Every executed trade and every bot step is logged here.</p> : (<>
          {/* The Journal clears on its own, at once, even while a bot runs (trades and totals stay). */}
          <ClearBar count={bot.journal.length} what="entry" plural="entries" label="Clear" title="Clear the journal" onClear={bot.clearJournal} />
          <ul className="bb-list bb-journal">
            {bot.journal.map((j, i) => (
              <li key={i} className={`bb-j ${j.level}`}><small className="mono">{new Date(j.t).toLocaleTimeString()}</small><span>{journalText(j.text)}</span></li>
            ))}
          </ul>
        </>))}
      </div>
      {/* EDIT HERE: "What's this?" above the totals explains them. */}
      <div className="tx-why"><button onClick={() => setWhy((w) => !w)}>What's this?</button></div>
      {why && <p className="tx-why-text">These totals count every contract run from this site since you last pressed Reset: what you staked, what was paid out, how many won and lost, and your profit or loss.</p>}
      <div className="bw-stats">
        <Stat k="Total stake" v={money(s.stake)} />
        <Stat k="Total payout" v={money(s.payout)} />
        <Stat k="No. of runs" v={String(s.runs)} />
        <Stat k="Contracts lost" v={String(s.lost)} tone={s.lost ? 'bad' : undefined} />
        <Stat k="Contracts won" v={String(s.won)} tone={s.won ? 'ok' : undefined} />
        <Stat k="Total profit/loss" v={signed(s.pnl, false)} tone={s.pnl > 0 ? 'ok' : s.pnl < 0 ? 'bad' : undefined} />
      </div>
      {/* EDIT HERE: while a bot runs, a small Stop sits where the clear button is (any page: D-Circles, Charts…). */}
      {/* EDIT HERE: the bottom row. Run (the bot last set up in Bot Builder) / Stop while it runs, plus a small clear icon. */}
      <div className="bw-stopline">
        {/* EDIT HERE: the full-width Reset (clears transactions, journal and totals). While a bot runs, Stop takes its place. */}
        {!running && <button className="tx-reset" disabled={s.runs + bot.journal.length === 0} onClick={clear}>Reset</button>}
        {running ? (
          <button className="bw-stop" disabled={bot.state === 'stopping'} onClick={bot.stop} title="Stops after the open trade finishes">
            {bot.state === 'stopping' ? 'Stopping…' : '■ Stop'}
          </button>
        ) : onRun && (
          <button className="bw-go" onClick={onRun} title={botName ? `Run ${botName}` : 'Set up a bot in Bot Builder'}>
▶ Run
          </button>
        )}
        {/* On the Journal tab the trash clears the journal only, at once, even while a bot runs.
            On Summary / Transactions it clears everything (once the bot has stopped). */}
        <button className="bw-clear-ico"
          disabled={tab === 'journal' ? bot.journal.length === 0 : running || s.runs + bot.journal.length === 0}
          onClick={tab === 'journal' ? bot.clearJournal : clear}
          title={tab === 'journal' ? 'Clear the journal' : running ? 'Stop the bot to clear' : 'Clear transactions, journal and totals'}
          aria-label={tab === 'journal' ? 'Clear the journal' : 'Clear transactions and results'}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
          </svg>
        </button>
      </div>
      {detail && <DetailTable trades={bot.trades} money={money} onClose={() => setDetail(false)} />}
    </aside>
  );
}

// EDIT HERE: how many recent ticks the digit line counts.
const DIGIT_TICKS = 60;
/** "Most Appearing 🟢 >>> 9 👍 18.33% || 2nd Most … || Least … || 2nd Least … Based on last 60 ticks" for the client's market. */
function DigitLine() {
  const [symbol] = useMarket();
  const { prices } = useTicks(symbol, DIGIT_TICKS);
  const line = useMemo(() => {
    if (prices.length < 10) return null;
    const dec = decimalsOf(prices);
    const counts = Array<number>(10).fill(0);
    for (const p of prices) counts[lastDigit(p, dec)]++;
    const order = counts.map((n, d) => ({ d, n })).sort((x, y) => y.n - x.n || x.d - y.d);
    return { most: order[0], second: order[1], least: order[9], secondLeast: order[8], total: prices.length };
  }, [prices]);
  if (!line) return <p className="tx-digits tx-wait">Reading the last {DIGIT_TICKS} ticks…</p>;
  const pct = (n: number) => `${+((n / line.total) * 100).toFixed(2)}%`;
  return (
    <p className="tx-digits">
      Most Appearing 🟢 &gt;&gt;&gt; {line.most.d} 👍 {pct(line.most.n)} || 2nd Most Appearing 🔵 &gt;&gt;&gt; {line.second.d} 👍 {pct(line.second.n)} || Least Appearing 🔴 &gt;&gt;&gt; {line.least.d} 👍 {pct(line.least.n)} || 2nd Least Appearing 🟠 &gt;&gt;&gt; {line.secondLeast.d} 👍 {pct(line.secondLeast.n)} Based on last {line.total} ticks
    </p>
  );
}

/** A market mark plus the contract's direction (up for Over/Rise, down for Under/Fall, = / ≠ for Matches / Differs). */
function TypeIcon({ type }: { type: string }) {
  const t = type.toUpperCase();
  const down = /UNDER|PUT|FALL|EVEN/.test(t);
  return (
    <span className="tx-type" title={type}>
      <svg className="tx-mkt" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><rect x="2" y="9" width="3" height="7" rx="1" /><rect x="8.5" y="4" width="3" height="12" rx="1" /><rect x="15" y="7" width="3" height="9" rx="1" /></svg>
      {/MATCH/.test(t) ? <b className="tx-sym">=</b> : /DIFF/.test(t) ? <b className="tx-sym">≠</b>
        : <svg className={`tx-dir ${down ? 'down' : 'up'}`} viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d={down ? 'M3 5l6 6 3-3 5 5M17 9v4h-4' : 'M3 15l6-6 3 3 5-5M17 11V7h-4'} fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </span>
  );
}

/** Transactions: Download / View Detail, the digit line, and Type | Entry/Exit spot | Buy price and P/L (a grey placeholder row while empty). */
function Transactions({ trades, money, currency, onDetail }: { trades: Trade[]; money: (n: number) => string; currency: string; onDetail: () => void }) {
  // money() already ends with the currency ("1.00 USD", "KSh 130"); add it only if it does not.
  const unit = money(0).includes(currency) || currency === 'KSh' ? '' : ` ${currency}`;
  const download = () => {
    const rows = [['Time', 'Contract', 'Reference', 'Entry spot', 'Exit spot', 'Buy price', 'Payout', 'Profit/loss', 'Status'],
      ...trades.map((t) => [new Date(t.time).toISOString(), t.type, String(t.id), String(t.entry ?? ''), String(t.exit ?? ''), t.stake.toFixed(2), t.payout.toFixed(2), t.profit.toFixed(2), t.status])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = `transactions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="tx">
      <div className="tx-btns">
        <button disabled={!trades.length} onClick={download}>Download</button>
        <button disabled={!trades.length} onClick={onDetail}>View Detail</button>
      </div>
      <DigitLine />
      <div className="tx-head"><span>Type</span><span>Entry/Exit spot</span><span>Buy price and P/L</span></div>
      {trades.length === 0 ? (
        <div className="tx-row tx-skel" aria-label="No transactions yet">
          <span />
          <span className="tx-spots"><i className="tx-in" /><em /><i className="tx-out" /><em /></span>
          <span className="tx-money"><em /><em /></span>
        </div>
      ) : trades.map((t) => (
        <div key={t.id} className={`tx-row ${t.status}`}>
          <TypeIcon type={t.type} />
          <span className="tx-spots"><i className="tx-in" /><b className="mono">{t.entry ?? '—'}</b><i className="tx-out" /><b className="mono">{t.exit ?? (t.status === 'open' ? '…' : '—')}</b></span>
          <span className="tx-money mono"><b>{money(t.stake)}{unit}</b>
            <b className={t.status === 'open' ? '' : t.profit >= 0 ? 'up' : 'down'}>{t.status === 'open' ? '…' : `${t.profit < 0 ? '-' : ''}${money(Math.abs(t.profit))}${unit}`}</b></span>
        </div>
      ))}
    </div>
  );
}

/** View Detail: every transaction with all its details, in a table. */
function DetailTable({ trades, money, onClose }: { trades: Trade[]; money: (n: number) => string; onClose: () => void }) {
  return (
    <div className="tx-modal" role="dialog" aria-modal="true" aria-label="Transaction details" onClick={onClose}>
      <div className="tx-modal-card" onClick={(e) => e.stopPropagation()}>
        <header><b>Transactions</b><button aria-label="Close" onClick={onClose}>✕</button></header>
        <div className="tx-table-wrap">
          <table className="tx-table">
            <thead><tr><th>Time</th><th>Contract</th><th>Reference</th><th>Entry</th><th>Exit</th><th>Buy price</th><th>Payout</th><th>Profit/loss</th></tr></thead>
            <tbody>{trades.map((t) => (
              <tr key={t.id}><td>{new Date(t.time).toLocaleTimeString()}</td><td>{t.type}</td><td className="mono">{t.id}</td><td className="mono">{t.entry ?? '—'}</td><td className="mono">{t.exit ?? '—'}</td>
                <td className="mono">{money(t.stake)}</td><td className="mono">{money(t.payout)}</td>
                <td className={`mono ${t.status === 'open' ? '' : t.profit >= 0 ? 'up' : 'down'}`}>{t.status === 'open' ? 'open' : `${t.profit < 0 ? '-' : ''}${money(Math.abs(t.profit))}`}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}


/** "6 transactions · 🗑 Clear" above a list. Clearing waits until the bot has stopped (its open trade is still tracked). */
function ClearBar({ count, what, plural, running = false, label = '🗑 Clear', title = 'Clear transactions, journal and totals', onClear }: {
  count: number; what: string; plural?: string; running?: boolean; label?: string; title?: string; onClear: () => void;
}) {
  return (
    <div className="bw-clearbar">
      <span>{count} {count === 1 ? what : plural ?? `${what}s`}</span>
      <button disabled={running} title={running ? 'Stop the bot to clear' : title} onClick={onClear}>{label}</button>
    </div>
  );
}

function Stat({ k, v, tone }: { k: string; v: string; tone?: 'ok' | 'bad' }) {
  return <div className="bw-stat"><small>{k}</small><b className="mono" style={{ color: tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : undefined }}>{v}</b></div>;
}
