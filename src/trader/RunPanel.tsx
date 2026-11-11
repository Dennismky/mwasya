import { useRef, useState } from 'react';
import type { useBotEngine } from './botEngine';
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
  // Amounts follow the USD / KSh switch in the account menu, like the balance does (journal lines included).
  const m$ = useMoney(currency);
  const inKes = m$.kes, money = m$.money, num = m$.num, journalText = m$.text;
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
        {tab === 'transactions' && (bot.trades.length === 0 ? <p className="bw-empty">There are no transactions to display yet.</p> : (<>
          <ClearBar count={bot.trades.length} what="transaction" running={running} onClear={clear} />
          <ul className="bb-list">
            {bot.trades.map((t) => (
              <li key={t.id} className={`bb-tx ${t.status}`}>
                <span className="bb-dot" />
                <span className="stack" style={{ minWidth: 0 }}><b>{t.type}</b><small className="mono hint">{t.entry ? `${t.entry} → ${t.exit ?? '…'}` : `#${t.id}`}</small></span>
                <span className="stack" style={{ alignItems: 'flex-end' }}><small className="mono">{inKes ? `KSh ${num(t.stake)}` : t.stake.toFixed(2)}</small>
                  <b className="mono">{t.status === 'open' ? '…' : `${t.profit >= 0 ? '+' : '-'}${inKes ? 'KSh ' : ''}${num(Math.abs(t.profit))}`}</b></span>
              </li>
            ))}
          </ul>
        </>))}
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
    </aside>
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
