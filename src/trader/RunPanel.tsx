import { contractLabel } from './xmlRunner';
import { useRef, useState } from 'react';
import type { Trade, useBotEngine } from './botEngine';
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
  // EDIT HERE: the tab the card opens on (clients switch from there).
  const [tab, setTab] = useState<Tab>('transactions');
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
        <button className="tx-reset" disabled={running || s.runs + bot.journal.length === 0} title={running ? 'Stop the bot to reset' : undefined} onClick={clear}>Reset</button>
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

/** A market mark plus the contract's direction (up for Over/Rise, down for Under/Fall, = / ≠ for Matches / Differs). */
function TypeIcon({ type }: { type: string }) {
  const t = type.toUpperCase();
  const down = /UNDER|PUT|FALL|EVEN/.test(t);
  return (
    <span className="tx-type" title={type}>
      <svg className="tx-mkt" viewBox="0 0 22 22" width="20" height="20" aria-hidden="true">
        <rect x="2" y="11" width="3" height="8" rx="1" fill="#4D7CFE" /><rect x="7" y="7" width="3" height="12" rx="1" fill="#6EA8FE" />
        <rect x="12" y="9" width="3" height="10" rx="1" fill="#4D7CFE" /><rect x="17" y="5" width="3" height="14" rx="1" fill="#6EA8FE" />
        <circle cx="18.5" cy="3" r="2.2" fill="#E5484D" /><circle cx="3.5" cy="7.5" r="1.6" fill="#16A34A" />
      </svg>
      {/MATCH/.test(t) ? <b className="tx-sym">=</b> : /DIFF/.test(t) ? <b className="tx-sym">≠</b>
        : <svg className={`tx-dir ${down ? 'down' : 'up'}`} viewBox="0 0 22 22" width="22" height="22" aria-hidden="true"><path d={down ? 'M5 4l9 9M14 7v6H8' : 'M5 13l9-9M8 4h6v6'} fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /><path d="M3 19h16" strokeWidth="2.2" strokeLinecap="round" /></svg>}
    </span>
  );
}

/** Transactions: Download / View Detail, the digit line, and Type | Entry/Exit spot | Buy price and P/L (a grey placeholder row while empty). */
export function Transactions({ trades, money, currency, onDetail }: { trades: Trade[]; money: (n: number) => string; currency: string; onDetail: () => void }) {
  // money() already ends with the currency ("1.00 USD", "KSh 130"); add it only if it does not.
  const unit = money(0).includes(currency) || currency === 'KSh' ? '' : ` ${currency}`;
  const latestRun = trades.reduce((m, t) => Math.max(m, t.run ?? 0), 0);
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
      {/* No trades yet: nothing but the buttons and one short line. */}
      {trades.length === 0 ? <p className="tx-none">No transactions yet.</p> : <>
      <div className="tx-head"><span>Type</span><span>Entry/Exit spot</span><span>Buy price and P/L</span></div>
      {/* EDIT HERE: trades from earlier runs get a soft grey background (.tx-row.older); the latest run stays as is. */}
      {trades.map((t) => (
        <div key={t.id} className={`tx-row ${t.status} ${(t.run ?? 0) < latestRun ? 'older' : ''}`} title={(t.run ?? 0) < latestRun ? 'From an earlier run' : undefined}>
          <span className="tx-type"><TypeIcon type={t.type} /><small>{contractLabel(t.type, t.barrier)}</small></span>
          <span className="tx-spots"><i className="tx-in" /><b>{t.entry ?? '—'}</b><i className="tx-out" /><b>{t.exit ?? (t.status === 'open' ? '…' : '—')}</b></span>
          <span className="tx-money"><b>{money(t.stake)}{unit}</b>
            <b className={t.status === 'open' ? '' : t.profit >= 0 ? 'up' : 'down'}>{t.status === 'open' ? '…' : `${t.profit < 0 ? '-' : t.profit > 0 ? '+' : ''}${money(Math.abs(t.profit))}${unit}`}</b></span>
        </div>
      ))}
      </>}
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
