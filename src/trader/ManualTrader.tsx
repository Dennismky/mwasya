import { useEffect, useMemo, useRef, useState } from 'react';
import { InfoTip, TIPS } from '../components/InfoTip';
import { PREVIEW_ACCOUNT_ID, useAuth } from '../lib/auth';
import { accountSocket, publicSocket, type DerivSocket } from '../lib/derivWs';
import { useOffer } from './contracts';
import { useTrader } from './TraderApp';
import type { ChartLine } from './TickChart';
import { ChartView } from './Charts';
import { symbolName } from './ticks';
import { useMarket } from './market';
import { useMoney } from '../lib/fx';

type Kind = 'risefall' | 'higherlower' | 'touch' | 'overunder' | 'evenodd' | 'matchdiff' | 'accu' | 'multipliers';
const KINDS: { id: Kind; label: string; needs: string }[] = [
  { id: 'risefall', label: 'Rise/Fall', needs: 'CALL' },
  { id: 'higherlower', label: 'Higher/Lower', needs: 'HIGHER' },
  { id: 'touch', label: 'Touch', needs: 'ONETOUCH' },
  { id: 'overunder', label: 'Over/Under', needs: 'DIGITOVER' },
  { id: 'evenodd', label: 'Even/Odd', needs: 'DIGITEVEN' },
  { id: 'matchdiff', label: 'Matches', needs: 'DIGITMATCH' },
  { id: 'accu', label: 'Accumulators', needs: 'ACCU' },
  { id: 'multipliers', label: 'Multipliers', needs: 'MULTUP' },
];
const SIDES: Record<Kind, { type: string; label: string; tone: 'up' | 'down' }[]> = {
  risefall: [{ type: 'CALL', label: 'Rise', tone: 'up' }, { type: 'PUT', label: 'Fall', tone: 'down' }],
  higherlower: [{ type: 'HIGHER', label: 'Higher', tone: 'up' }, { type: 'LOWER', label: 'Lower', tone: 'down' }],
  touch: [{ type: 'ONETOUCH', label: 'Touch', tone: 'up' }, { type: 'NOTOUCH', label: 'No Touch', tone: 'down' }],
  overunder: [{ type: 'DIGITOVER', label: 'Over', tone: 'up' }, { type: 'DIGITUNDER', label: 'Under', tone: 'down' }],
  evenodd: [{ type: 'DIGITEVEN', label: 'Even', tone: 'up' }, { type: 'DIGITODD', label: 'Odd', tone: 'down' }],
  matchdiff: [{ type: 'DIGITMATCH', label: 'Matches', tone: 'up' }, { type: 'DIGITDIFF', label: 'Differs', tone: 'down' }],
  accu: [{ type: 'ACCU', label: 'Buy', tone: 'up' }],
  multipliers: [{ type: 'MULTUP', label: 'Up', tone: 'up' }, { type: 'MULTDOWN', label: 'Down', tone: 'down' }],
};
/** "Learn about this trade type" (panel top). */
const ABOUT: Record<Kind, string> = {
  risefall: 'Rise wins if the exit price is higher than the entry price; Fall wins if it is lower.',
  higherlower: 'Higher wins if the exit price is above the barrier; Lower wins if it is below it.',
  touch: 'Touch wins if the price touches the barrier before the trade ends; No Touch wins if it never does.',
  overunder: 'Over wins if the last digit of the exit price is above your digit; Under wins if it is below it.',
  evenodd: 'Even wins if the last digit of the exit price is even; Odd wins if it is odd.',
  matchdiff: 'Matches wins if the last digit of the exit price is your digit; Differs wins if it is any other digit.',
  accu: 'Your stake grows by the growth rate every tick the price stays inside the range. If the price leaves the range, you lose your stake. Sell any time to keep what it has grown to.',
  multipliers: 'Your profit or loss is the price move multiplied. Up gains when the price rises, Down when it falls. You can never lose more than your stake.',
};
const SELLABLE = new Set(['ACCU', 'MULTUP', 'MULTDOWN']);
const usesTicks = (k: Kind) => !['accu', 'multipliers'].includes(k);
const usesBarrier = (k: Kind) => k === 'higherlower' || k === 'touch';

interface Quote { id: string; ask: number; payout: number; error?: string; high?: number; low?: number; maxTicks?: number; maxPayout?: number; stopOut?: number; barrier?: number; stayed?: number[] }
interface OpenC {
  id: number; type: string; symbol: string; buy: number; status: string; profit: number; bid?: number; sold: boolean;
  validToSell: boolean; entry?: number; exit?: number; high?: number; low?: number; ticks?: number; longcode?: string;
}

export default function ManualTrader() {
  const auth = useAuth();
  const { bot: journal } = useTrader();
  const account = auth.account;
  const currency = account?.currency ?? 'USD';
  const m = useMoney(currency); // prices and results follow the USD / KSh switch (the stake is typed in the account's currency)
  const isPreview = account?.id === PREVIEW_ACCOUNT_ID;
  const [symbol, setSymbol] = useMarket(); // shared with D-Circles, Charts, Signals and the bots
  const [kind, setKind] = useState<Kind>('risefall');
  const [stake, setStake] = useState('10');
  const [ticks, setTicks] = useState(5);
  const [digit, setDigit] = useState(5);
  const [barrier, setBarrier] = useState('+0.30');
  const [growth, setGrowth] = useState(0.03);
  const [mult, setMult] = useState(100);
  const [tp, setTp] = useState('');
  const [sl, setSl] = useState('');
  const [useTp, setUseTp] = useState(false);
  const [picker, setPicker] = useState(false);
  const [learn, setLearn] = useState(false);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [buying, setBuying] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [contracts, setContracts] = useState<OpenC[]>([]);
  const [nonce, setNonce] = useState(0);
  const ws = useRef<DerivSocket | null>(null);
  const watchers = useRef(new Map<number, () => void>());

  const offer = useOffer(symbol);

  // Only trade types Deriv offers on this market; fall back to the first available one.
  const kinds = useMemo(() => (offer ? KINDS.filter((k) => offer.types.has(k.needs)) : KINDS), [offer]);
  useEffect(() => { if (offer && !kinds.some((k) => k.id === kind)) setKind(kinds[0]?.id ?? 'risefall'); }, [offer, kinds, kind]);
  // Tick range allowed for the chosen type on this market.
  const range = offer?.ticks[SIDES[kind][0].type] ?? { min: 1, max: 10 };
  useEffect(() => { if (usesTicks(kind)) setTicks((t) => Math.min(range.max, Math.max(range.min, t))); }, [kind, range.min, range.max]);
  const mults = offer?.multipliers.length ? offer.multipliers : [40, 100, 200, 300, 400];
  useEffect(() => { if (!mults.includes(mult)) setMult(mults[Math.min(1, mults.length - 1)]); }, [mults, mult]);

  // Private trading socket for the selected account (preview: public quotes only).
  useEffect(() => {
    if (!account?.id) return;
    const s = account.id === PREVIEW_ACCOUNT_ID ? publicSocket() : accountSocket(account.id);
    ws.current = s;
    const w = watchers.current;
    return () => { w.forEach((u) => u()); w.clear(); s.close(); ws.current = null; };
  }, [account?.id]);

  // Live price quotes (re-quoted when anything changes, and after each buy).
  useEffect(() => {
    const s = ws.current;
    if (!s || !account) return;
    const amount = Number(stake);
    setQuotes({});
    if (!(amount > 0)) return;
    if (usesBarrier(kind) && !/^[+-]\d+(\.\d+)?$/.test(barrier)) return;
    let alive = true;
    const offs: (() => void)[] = [];
    const t = setTimeout(() => {
      for (const side of SIDES[kind]) {
        const req: Record<string, unknown> = { proposal: 1, amount, basis: 'stake', contract_type: side.type, currency, underlying_symbol: symbol };
        if (kind === 'accu') {
          req.growth_rate = growth;
          if (useTp && Number(tp) > 0) req.limit_order = { take_profit: Number(tp) };
        } else if (kind === 'multipliers') {
          req.multiplier = mult;
          const lo: Record<string, number> = {};
          if (useTp && Number(tp) > 0) lo.take_profit = Number(tp);
          if (Number(sl) > 0) lo.stop_loss = Number(sl);
          if (Object.keys(lo).length) req.limit_order = lo;
        } else { req.duration = ticks; req.duration_unit = 't'; }
        if (kind === 'overunder' || kind === 'matchdiff') req.barrier = String(side.type === 'DIGITUNDER' ? Math.max(1, digit) : side.type === 'DIGITOVER' ? Math.min(8, digit) : digit);
        if (usesBarrier(kind)) req.barrier = barrier;
        s.subscribe(req, (m) => {
          if (!alive) return;
          const err = m.error as { message?: string; code?: string } | undefined;
          // Dropped connection (e.g. while switching Demo ↔ Real): quietly ask for fresh prices again.
          if (err?.code === 'Disconnected') { alive = false; setTimeout(() => setNonce((n) => n + 1), 1500); return; }
          if (err) return setQuotes((q) => ({ ...q, [side.type]: { id: '', ask: 0, payout: 0, error: err.message } }));
          const p = m.proposal as {
            id: string; ask_price: number; payout: number;
            contract_details?: { high_barrier?: string; low_barrier?: string; maximum_ticks?: number; maximum_payout?: number; barrier?: string; ticks_stayed_in?: number[] };
            limit_order?: { stop_out?: { value?: string } };
          } | undefined;
          if (p) setQuotes((q) => ({ ...q, [side.type]: {
            id: p.id, ask: p.ask_price, payout: p.payout,
            high: p.contract_details?.high_barrier ? Number(p.contract_details.high_barrier) : undefined,
            low: p.contract_details?.low_barrier ? Number(p.contract_details.low_barrier) : undefined,
            maxTicks: p.contract_details?.maximum_ticks, maxPayout: p.contract_details?.maximum_payout,
            barrier: p.contract_details?.barrier ? Number(p.contract_details.barrier) : undefined,
            stopOut: p.limit_order?.stop_out?.value ? Number(p.limit_order.stop_out.value) : undefined,
            stayed: p.contract_details?.ticks_stayed_in,
          } }));
        }).then((u) => (alive ? offs.push(u) : u())).catch((e: Error) => { if (e.message === 'SESSION_EXPIRED') auth.expire(); });
      }
    }, 350);
    return () => { alive = false; clearTimeout(t); offs.forEach((u) => u()); };
  }, [symbol, kind, stake, ticks, digit, barrier, growth, mult, tp, sl, useTp, currency, account?.id, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const watch = (id: number) => {
    const s = ws.current;
    if (!s || watchers.current.has(id)) return;
    s.subscribe({ proposal_open_contract: 1, contract_id: id }, (m) => {
      const c = m.proposal_open_contract as Record<string, unknown> | undefined;
      if (!c || typeof c.contract_id !== 'number') return;
      const n = (v: unknown) => (v === null || v === undefined || v === '' ? undefined : Number(v));
      const sold = c.is_sold === 1;
      setContracts((list) => list.map((x) => (x.id !== c.contract_id ? x : {
        ...x, status: String(c.status ?? 'open'), profit: n(c.profit) ?? x.profit, bid: n(c.bid_price), sold,
        validToSell: c.is_valid_to_sell === 1 && !sold, entry: n(c.entry_spot) ?? x.entry, exit: n(c.exit_spot),
        high: n(c.high_barrier) ?? x.high, low: n(c.low_barrier) ?? x.low, ticks: n(c.tick_passed) ?? n(c.tick_count), longcode: String(c.longcode ?? x.longcode ?? ''),
      })));
      if (sold) { watchers.current.get(id)?.(); watchers.current.delete(id); auth.refreshBalance(); journal.recordSettle({ id, profit: n(c.profit) ?? 0, source: 'Manual', entry: n(c.entry_spot), exit: n(c.exit_spot) }); }
    }).then((u) => watchers.current.set(id, u)).catch(() => undefined);
  };

  const buy = async (type: string) => {
    const s = ws.current, q = quotes[type];
    if (!s || !q?.id || !account) return;
    setBuying(type); setError('');
    try {
      const r = await s.send<{ buy: { contract_id: number; buy_price: number; longcode?: string } }>({ buy: q.id, price: q.ask });
      setContracts((l) => [{ id: r.buy.contract_id, type, symbol, buy: r.buy.buy_price, status: 'open', profit: 0, sold: false, validToSell: false, longcode: r.buy.longcode }, ...l].slice(0, 20));
      watch(r.buy.contract_id);
      journal.recordBuy({ id: r.buy.contract_id, type, stake: r.buy.buy_price, payout: q.payout, source: 'Manual' });
      auth.refreshBalance();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBuying(null);
      setNonce((n) => n + 1);
    }
  };

  const sell = async (id: number) => {
    try { await ws.current?.send({ sell: id, price: 0 }); } catch (e) { setError((e as Error).message); }
  };

  const open = contracts.find((c) => !c.sold && c.symbol === symbol);
  const lines: ChartLine[] = [];
  if (open?.entry) lines.push({ value: open.entry, label: 'Entry', color: 'var(--primary)', dashed: true });
  const accuQuote = kind === 'accu' ? quotes.ACCU : undefined;
  const hi = open?.high ?? accuQuote?.high, lo = open?.low ?? accuQuote?.low;
  if ((open?.type === 'ACCU' || kind === 'accu') && hi && lo) lines.push({ value: hi, label: 'High', color: '#3D8BFD', dashed: true }, { value: lo, label: 'Low', color: '#3D8BFD', dashed: true });
  const firstQuote = quotes[SIDES[kind][0].type];
  if (usesBarrier(kind) && firstQuote?.barrier) lines.push({ value: firstQuote.barrier, label: 'Barrier', color: '#C9A227', dashed: true });
  if (kind === 'multipliers' && firstQuote?.stopOut) lines.push({ value: firstQuote.stopOut, label: 'Stop out (Up)', color: 'var(--danger)', dashed: true });
  const oneSideBusy = (kind === 'accu' && open?.type === 'ACCU');

  const kindInfo = KINDS.find((k) => k.id === kind);
  const stayed = (kind === 'accu' ? accuQuote?.stayed : undefined) ?? [];
  const bump = (d: number) => setStake((s) => String(Math.max(0.35, Number(s || 0) + d).toFixed(2)));

  return (
    <div className="mt2">
      <section className="mt2-chart card">
        {/* Same chart as the Charts tab: ticks/candles, time frames, indicators, zoom — plus this trade's lines. */}
        <ChartView symbol={symbol} onSymbol={setSymbol} lines={lines} defaultMode="ticks" />
        {stayed.length > 0 && (
          <div className="mt2-stats" title="How many ticks each recent run stayed inside the range">
            <b>Stats</b>
            {stayed.slice(-10).reverse().map((n, i) => <span key={i} className={i === 0 ? 'now' : ''}>{n}</span>)}
          </div>
        )}
      </section>

      {/* EDIT HERE: the trade panel. On phones it sits under the chart as a sheet (handle, learn link, fields, Buy at the bottom). */}
      <aside className="mt2-panel mt3">
        <span className="mt3-handle" aria-hidden="true" />
        <button type="button" className="mt3-learn" aria-expanded={learn} onClick={() => setLearn((v) => !v)}>Learn about this trade type</button>
        {learn && <p className="mt3-about">{ABOUT[kind]}</p>}

        <div className="mt3-row">
          <div className="mt2-type">
            <button className="mt2-type-btn mt3-field" aria-expanded={picker} onClick={() => setPicker((p) => !p)}>
              <span className="mt3-type-ic" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2.5" y="3.5" width="19" height="17" rx="2.5" stroke="#E5484D" /><path d="M6 15l3.5-4 3 3L18 8" stroke="#E5484D" /><path d="M2.5 8h19" stroke="#E5484D" opacity=".35" /></svg>
              </span>
              <b>{kindInfo?.label}</b>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </button>
            {picker && (
              <div className="mt2-type-list" role="listbox">
                {kinds.map((k) => (
                  <button key={k.id} role="option" aria-selected={kind === k.id} className={kind === k.id ? 'on' : ''} onClick={() => { setKind(k.id); setPicker(false); }}>{k.label}</button>
                ))}
              </div>
            )}
          </div>
          {kind === 'accu' && (
            <label className="mt3-field mt3-mini">
              <select value={growth} onChange={(e) => setGrowth(Number(e.target.value))} aria-label="Growth rate">
                {[0.01, 0.02, 0.03, 0.04, 0.05].map((g) => <option key={g} value={g}>{Math.round(g * 100)}%</option>)}
              </select>
              <InfoTip label="Growth rate">{TIPS.growth}</InfoTip>
            </label>
          )}
          {kind === 'multipliers' && (
            <label className="mt3-field mt3-mini">
              <select value={mult} onChange={(e) => setMult(Number(e.target.value))} aria-label="Multiplier">
                {mults.map((x) => <option key={x} value={x}>×{x}</option>)}
              </select>
              <InfoTip label="Multiplier">{TIPS.multiplier}</InfoTip>
            </label>
          )}
        </div>

        {usesTicks(kind) && (
          <div className="mt3-field mt3-col">
            <span className="mt3-lbl">Duration · {ticks} tick{ticks === 1 ? '' : 's'} <InfoTip>{TIPS.duration}</InfoTip></span>
            <input type="range" min={range.min} max={range.max} value={ticks} onChange={(e) => setTicks(Number(e.target.value))} aria-label="Ticks" />
          </div>
        )}
        {usesBarrier(kind) && (
          <div className="mt3-field mt3-col">
            <span className="mt3-lbl">Barrier <InfoTip>{TIPS.barrier}</InfoTip></span>
            <input className="input mono" value={barrier} onChange={(e) => setBarrier(e.target.value.replace(/[^\d.+-]/g, ''))} placeholder="+0.30" aria-label="Barrier" />
          </div>
        )}
        {(kind === 'overunder' || kind === 'matchdiff') && (
          <div className="mt3-field mt3-col">
            <span className="mt3-lbl">Last digit prediction <InfoTip>{TIPS.digit}</InfoTip></span>
            <div className="digits">{Array.from({ length: 10 }, (_, d) => <button key={d} className={digit === d ? 'on' : ''} aria-pressed={digit === d} onClick={() => setDigit(d)}>{d}</button>)}</div>
          </div>
        )}

        <div className="mt3-field mt2-stake mt3-stake">
          <button aria-label="Decrease stake" onClick={() => bump(-1)}>−</button>
          <input className="mono" inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value.replace(/[^\d.]/g, ''))} aria-label="Stake" />
          <span>{currency}</span>
          <button aria-label="Increase stake" onClick={() => bump(1)}>+</button>
          <em>Stake</em>
        </div>

        {(kind === 'accu' || kind === 'multipliers') && (
          <div className="mt3-field mt3-col">
            <div className="mt3-tp">
              <label className="mt2-check"><input type="checkbox" checked={useTp} onChange={(e) => setUseTp(e.target.checked)} /> Take profit</label>
              <InfoTip label="Take profit">{TIPS.takeProfit}</InfoTip>
            </div>
            {useTp && <input className="input mono" inputMode="decimal" placeholder="e.g. 5.00" value={tp} onChange={(e) => setTp(e.target.value.replace(/[^\d.]/g, ''))} aria-label="Take profit" />}
            {kind === 'multipliers' && (
              <>
                <span className="mt3-lbl">Stop loss (optional) <InfoTip>{TIPS.stopLoss}</InfoTip></span>
                <input className="input mono" inputMode="decimal" placeholder="e.g. 5.00" value={sl} onChange={(e) => setSl(e.target.value.replace(/[^\d.]/g, ''))} aria-label="Stop loss" />
              </>
            )}
          </div>
        )}

        {kind === 'accu' && accuQuote?.maxPayout !== undefined && (
          <div className="mt3-facts">
            <span>Max. payout</span><b className="mono">{m.money(accuQuote.maxPayout)}</b>
            <span>Max. ticks</span><b className="mono">{accuQuote.maxTicks} ticks</b>
          </div>
        )}

        <div className="mt2-buys mt3-buys">
          {SIDES[kind].map((side) => {
            const q = quotes[side.type];
            const showPayout = !['accu', 'multipliers'].includes(kind);
            const pred = (kind === 'overunder' || kind === 'matchdiff') ? ` ${side.type === 'DIGITUNDER' ? Math.max(1, digit) : side.type === 'DIGITOVER' ? Math.min(8, digit) : digit}` : '';
            return (
              <button key={side.type} className={`mt3-buy ${side.tone}`} disabled={isPreview || !q?.id || buying !== null || oneSideBusy} onClick={() => buy(side.type)}>
                <span className="mt3-buy-main">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h10M4 17h7" /><path d="M17 14l3 3-3 3" /></svg>
                  {buying === side.type ? 'Buying…' : `${side.label}${pred}`}
                </span>
                {kind !== 'accu' && <span className="mt3-buy-sub mono">{q?.error ? '—' : q ? (showPayout ? `Payout ${m.money(q.payout)}` : m.money(q.ask)) : '…'}</span>}
              </button>
            );
          })}
          {[...new Set(SIDES[kind].map((s) => quotes[s.type]?.error).filter(Boolean))].map((x) => <p key={x} className="error">{x}</p>)}
          {error && <p className="error" role="alert">{error}</p>}
          {isPreview && <p className="hint">Prices are live. Buying works once a client logs in.</p>}
          {!account?.isVirtual && account && <p className="hint" style={{ color: 'var(--danger)' }}>Real account</p>}
        </div>

        {contracts.length > 0 && (
          <div className="mt2-box mt2-pos">
            <span className="mt2-lbl">Positions</span>
            {contracts.map((c) => (
              <div key={c.id} className="pos-row">
                <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <span style={{ fontWeight: 600 }}>{c.type} · {symbolName(c.symbol).replace(' Index', '')}</span>
                  <span className="hint">{c.sold ? (c.status === 'won' || c.profit > 0 ? 'Won' : c.status === 'lost' || c.profit < 0 ? 'Lost' : 'Closed') : `Open${c.ticks ? ` · ${c.ticks} ticks` : ''}`} · stake {m.money(c.buy)}</span>
                </div>
                <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                  <b className="mono" style={{ color: c.profit > 0 ? 'var(--success)' : c.profit < 0 ? 'var(--danger)' : undefined }}>{m.signed(c.profit)}</b>
                  {c.validToSell && SELLABLE.has(c.type) && <button className="btn btn-secondary" style={{ padding: '4px 10px' }} onClick={() => sell(c.id)}>Sell</button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
