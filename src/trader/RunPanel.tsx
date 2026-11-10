import { useRef, useState } from 'react';
import type { useBotEngine } from './botEngine';
import { showMoney, useDisplayCurrency } from '../lib/fx';

type Engine = ReturnType<typeof useBotEngine>;
type Tab = 'summary' | 'transactions' | 'journal';

/** Summary / Transactions / Journal: the same results panel on every page of the client site. */
export function RunPanel({ bot, currency, onCollapse }: { bot: Engine; currency: string; onCollapse: () => void }) {
  const [tab, setTab] = useState<Tab>('summary');
  // Amounts follow the USD / KSh switch in the account menu, like the balance does.
  const fx = useDisplayCurrency();
  const inKes = fx.cur === 'KES' && currency.toUpperCase() === 'USD' && !!fx.rate;
  const money = (n: number) => showMoney(n, currency, fx);
  const signed = (n: number, plusSign = true) => `${n > 0 && plusSign ? '+' : n < 0 ? '-' : ''}${money(Math.abs(n))}`;
  const num = (n: number) => (inKes ? (n * fx.rate!).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toFixed(2));
  // Journal lines carry amounts as text ("Won 0.95 USD. Total +1.20."): every 2-decimal amount is money.
  const journalText = (s: string) => (inKes ? s.replace(/([+-]?)(\d+\.\d{2})(?: USD)?/g, (_m, sign: string, v: string) => `${sign}KSh ${num(Number(v))}`) : s);
  const s = bot.summary;
  const running = bot.state !== 'idle';
  // Clears transactions, journal and the totals together (they are one record of this session).
  const clear = () => { if (confirm('Clear all transactions, the journal and the totals?')) bot.reset(); };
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
          <ClearBar count={bot.journal.length} what="entry" plural="entries" running={running} onClear={clear} />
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
      <button className="bw-reset" disabled={running || s.runs + bot.journal.length === 0} title={running ? 'Stop the bot to clear results' : undefined} onClick={clear}>
        {running ? 'Stop the bot to clear results' : '🗑 Clear transactions & results'}
      </button>
    </aside>
  );
}

/** "6 transactions · 🗑 Clear" above a list. Clearing waits until the bot has stopped (its open trade is still tracked). */
function ClearBar({ count, what, plural, running, onClear }: { count: number; what: string; plural?: string; running: boolean; onClear: () => void }) {
  return (
    <div className="bw-clearbar">
      <span>{count} {count === 1 ? what : plural ?? `${what}s`}</span>
      <button disabled={running} title={running ? 'Stop the bot to clear' : 'Clear transactions, journal and totals'} onClick={onClear}>🗑 Clear</button>
    </div>
  );
}

function Stat({ k, v, tone }: { k: string; v: string; tone?: 'ok' | 'bad' }) {
  return <div className="bw-stat"><small>{k}</small><b className="mono" style={{ color: tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : undefined }}>{v}</b></div>;
}
