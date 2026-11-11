import { useEffect, useState } from 'react';
import { startLogin } from '../lib/derivAuth';
import { useAuth } from '../lib/auth';
import { useT } from '../lib/i18n';
import { TimelinePicker, type Timeline } from '../components/TimelinePicker';
import { rangeLabel } from '../shared/timeline';

interface Row { app_id?: string | number; app_name?: string; app_markup_usd?: number; volume_usd?: number; contract_count?: number; client_count?: number; [k: string]: unknown }
interface Stats { total_app_markup_usd: number; total_volume_usd: number; total_payout_usd: number; total_contract_count: number; total_client_count: number; breakdown: Row[] }
interface Day { day: string; markup: number; contracts: number }

// Small markups keep their cents' fractions (e.g. $0.0042), so tiny days never show as $0.00.
const usd = (n: number | undefined) => `$${(n ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n ?? 0) < 1 ? 4 : 2 })}`;
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * "Earnings sync": a saved, read-only Deriv login keeps this mentor's markup up to date on Mwasya while they are offline.
 * Deriv makes every login end after about 30 days, so it is renewed at sign-in when it is close to the end.
 */
function SyncCard() {
  const { me, reloadMe } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const until = me.readUntil ? new Date(me.readUntil) : null;
  const soon = until ? until.getTime() - Date.now() < 3 * 864e5 : false;
  const remove = async () => {
    if (!confirm('Stop syncing your earnings while you are offline? Your markup will then update only while you are signed in.')) return;
    setBusy(true);
    await fetch('/api/me/read-login', { method: 'DELETE', credentials: 'same-origin' }).catch(() => undefined);
    await reloadMe().catch(() => undefined);
    setBusy(false);
  };
  return (
    <section className={`card sync-card ${until && !soon ? 'on' : ''}`}>
      <span className="sync-dot" aria-hidden="true" />
      <div className="stack" style={{ gap: 2, flex: '1 1 260px', minWidth: 0 }}>
        <b>{until ? (soon ? 'Earnings sync ends soon' : 'Earnings sync is on') : 'Earnings sync is off'}</b>
        <small className="muted">
          {until
            ? `Your markup stays up to date on Mwasya even while you're offline, until ${until.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}. It renews when you sign in.`
            : "Connect once and your markup stays up to date on Mwasya while you're offline. Read-only: it can't trade, withdraw or change anything."}
        </small>
      </div>
      {until && !soon
        ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void remove()}>Turn off</button>
        : <button className="btn btn-primary btn-sm" onClick={() => void startLogin({ readOnly: true, returnTo: '/commissions' })}>{until ? 'Renew' : 'Connect (read-only)'}</button>}
    </section>
  );
}

export default function Commissions() {
  const t = useT();
  // EDIT HERE: the timeline a mentor sees first.
  const [range, setRange] = useState<Timeline>('today');
  const [from, setFrom] = useState(ymd(new Date(Date.now() - 6 * 864e5)));
  const [to, setTo] = useState(ymd(new Date()));
  const [stats, setStats] = useState<Stats | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [shown, setShown] = useState<{ from: string; to: string; at: string } | null>(null);
  const [needsScope, setNeedsScope] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setLoading(true); setError('');
    const q = range === 'custom' ? `from=${from}&to=${to}` : `range=${range}`;
    fetch(`/api/commissions?${q}`, { credentials: 'same-origin' })
      .then(async (r) => {
        if (!live) return;
        if (r.status === 429) throw new Error('Too many requests. Wait a minute.');
        if (r.status === 422) throw new Error('Pick a start date before the end date, up to a year apart.');
        if (!r.ok) throw new Error('Could not load earnings from Deriv.');
        const j = await r.json();
        if (j.needsScope) { setNeedsScope(true); setStats(null); return; }
        setNeedsScope(false); setStats(j.data); setDays(j.days ?? []); setShown({ from: j.from, to: j.to, at: j.at });
      })
      .catch((e: Error) => live && setError(e.message))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [range, from, to]);

  const period = shown ? (shown.from === shown.to ? dayName(shown.from) : `${dayName(shown.from)} – ${dayName(shown.to)}`) : '';
  const best = days.reduce((m, d) => Math.max(m, d.markup), 0);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: 28, fontWeight: 700 }}>{t('com.title')}</h1>
          <p className="muted">{t('com.sub')}</p>
        </div>
        <TimelinePicker value={range} onChange={setRange} custom from={from} to={to} onDates={(f, tt) => { setFrom(f); setTo(tt); }} />
      </div>

      <SyncCard />

      {needsScope ? (
        <section className="card stack" style={{ gap: 14, maxWidth: 640 }}>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Connect your earnings</h2>
          <p className="muted">To show your markup, Deriv needs your permission to read your app statistics. This is read-only: it can't trade, withdraw or change anything.</p>
          <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => startLogin({ returnTo: '/commissions', withEarnings: true })}>Connect earnings with Deriv</button>
          <p className="hint">Deriv pays your earnings directly to your Deriv account.</p>
        </section>
      ) : (
        <>
          {error && <p className="error" role="alert">{error}</p>}
          {shown && <p className="hint">{range === 'custom' ? 'Custom dates' : rangeLabel(range)} · {period} · live from Deriv, {new Date(shown.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}. Deriv's days start at 3:00 am Kenya time (midnight UTC).</p>}
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))', opacity: loading ? 0.6 : 1 }} aria-busy={loading}>
            <Tile label="MARKUP EARNED" value={usd(stats?.total_app_markup_usd)} strong />
            <Tile label="TRADING VOLUME" value={usd(stats?.total_volume_usd)} />
            <Tile label="CONTRACTS" value={(stats?.total_contract_count ?? 0).toLocaleString()} />
            <Tile label="TRADERS" value={(stats?.total_client_count ?? 0).toLocaleString()} />
          </div>

          {days.length > 1 && (
            <section className="card stack" style={{ gap: 12 }}>
              <h2 style={{ fontSize: 18, fontWeight: 600 }}>Day by day</h2>
              <div className="tl-days">
                {days.map((d) => (
                  <div key={d.day} className="tl-day">
                    <span>{dayName(d.day)}</span>
                    <span className="tl-bar"><i style={{ width: `${best ? Math.max(2, (d.markup / best) * 100) : 0}%` }} /></span>
                    <b className="mono">{usd(d.markup)}</b>
                    <small className="mono hint">{d.contracts} trades</small>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card stack" style={{ gap: 12 }}>
            <h2 style={{ fontSize: 18, fontWeight: 600 }}>By app</h2>
            {!stats?.breakdown?.length ? <p className="muted">{loading ? t('common.loading') : 'No trades in this period yet.'}</p> : (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead><tr><th>App</th><th>Markup</th><th>Volume</th><th>Contracts</th><th>Traders</th></tr></thead>
                  <tbody>
                    {stats.breakdown.map((r, i) => (
                      <tr key={String(r.app_id ?? i)}>
                        <td><b>{String(r.app_name ?? r.app_id ?? '—')}</b>{r.app_name && r.app_id ? <div className="hint mono">{String(r.app_id)}</div> : null}</td>
                        <td className="mono">{usd(Number(r.app_markup_usd ?? r.total_app_markup_usd ?? 0))}</td>
                        <td className="mono">{usd(Number(r.volume_usd ?? r.total_volume_usd ?? 0))}</td>
                        <td className="mono">{Number(r.contract_count ?? r.total_contract_count ?? 0).toLocaleString()}</td>
                        <td className="mono">{Number(r.client_count ?? r.total_client_count ?? 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <section className="card stack" style={{ gap: 6, padding: 20 }}>
      <span className="hint" style={{ fontWeight: 600 }}>{label}</span>
      <b className="mono" style={{ fontSize: 26, color: strong ? 'var(--success)' : undefined }}>{value}</b>
    </section>
  );
}
