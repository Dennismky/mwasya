import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { toast } from '../components/motion';
import { deleteSite } from '../lib/deleteSite';
import { confirm3d } from '../components/motion';
import { useAuth } from '../lib/auth';
import { RANGES, rangeLabel, type RangeId } from '../shared/timeline';
import { SearchBox } from '../components/SearchBox';
import { STEPS, STEP_LABEL, checkSteps } from '../shared/siteSteps';
import { useNavigate } from 'react-router-dom';
import { CopyButton } from '../components/CopyButton';
import { OwnerSetupRequests } from '../components/SetupRequests';
import { ReadyChecklist, type Readiness } from './sites/ReadyChecklist';
import DomainStep from './sites/DomainStep';

interface Person {
  id: string; parent_id: string | null; depth: number; role: string; status: 'active' | 'suspended';
  paid_until: string | null; created_at: string; last_login_at: string | null;
  site_id: string | null; site_name: string | null; subdomain: string | null; site_status: string | null;
  /** Own-domain-only client: no .mwasya.site address (owner switch in their details). */
  domain_only?: boolean;
  parent_site: string | null; parent_subdomain: string | null; accounts: string | null;
  bots_published: number; direct_children: number; clients: number;
  markup_30d: number | null; earnings_at: string | null; custom_domain: string | null;
  /** Markup in the chosen timeline, summed from the daily record; days_have = days of that range on record. */
  markup: number | null; days_have: number | null;
  /** Their whole Deriv markup in the same period (every app on their Deriv account): a record for deciding their charges. */
  all_markup?: number | null;
  /** The Deriv app this mentor's site uses, and what Deriv said the last time their markup was read. */
  deriv_app_id?: string | null;
  /** Until when their saved read-only Deriv login keeps the markup fresh while they are offline (null = none). */
  read_until?: string | null;
  /** For the owner's Setup lights. */
  site_features?: string[] | null; site_accent?: string | null; site_domain_status?: string | null;
  sync?: { at: string; ok: boolean; http_status: number | null; reason: string | null; app_ids: string | null; today_usd: number | null; ok_at: string | null } | null;
}

/** One plain line explaining the last markup read: fine, refused (and why), or the wrong Deriv account. */
function syncNote(p: Person): { tone: 'ok' | 'warn' | 'bad'; text: string; tip: string } | null {
  const s = p.sync;
  if (!s) return null;
  if (!s.ok) {
    const perm = s.http_status === 401 || s.http_status === 403;
    return {
      tone: 'bad',
      text: perm ? `No earnings permission · ${ago(s.at)}` : `Deriv error · ${ago(s.at)}`,
      tip: perm
        ? `Deriv refused to share this mentor's markup with their Mwasya login (${s.reason ?? s.http_status}). They should sign out of mwasya.site, sign in again and allow everything Deriv asks for.`
        : `Last attempt: ${s.reason ?? 'no answer'}${s.ok_at ? ` · last good read ${ago(s.ok_at)}` : ''}`,
    };
  }
  const apps = (s.app_ids ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (p.deriv_app_id && apps.length && !apps.includes(String(p.deriv_app_id))) {
    return {
      tone: 'warn', text: `Wrong Deriv account · app ${p.deriv_app_id} not theirs`,
      tip: `Their site trades through Deriv app ${p.deriv_app_id}, but the Deriv account they sign in to Mwasya with owns app(s) ${apps.join(', ')}. They must sign in to mwasya.site with the Deriv account that created app ${p.deriv_app_id}.`,
    };
  }
  return { tone: 'ok', text: `Deriv today ${usd(Number(s.today_usd ?? 0))} · checked ${ago(s.at)}`, tip: `Read from Deriv with the mentor's own login${apps.length ? ` (apps ${apps.join(', ')})` : ''}.` };
}
/**
 * "NEW" on people who registered since you last looked: a glowing border and a NEW tag until you click their row.
 * Remembered in this browser. The first time, anyone who joined in the last NEW_FIRST_DAYS days counts as new.
 */
// EDIT HERE: how many days back count as new the very first time.
const NEW_FIRST_DAYS = 3;
// EDIT HERE: someone counts as NEW for this many hours after they register (until you click them).
const NEW_HOURS = 24;
const NEW_KEY = 'mw_nw_new';
function useNewPeople() {
  const [state, setState] = useState<{ since: number; seen: string[] }>(() => {
    try { const v = JSON.parse(localStorage.getItem(NEW_KEY) ?? 'null'); if (v && typeof v.since === 'number' && Array.isArray(v.seen)) return v; } catch { /* first time */ }
    const first = { since: Date.now() - NEW_FIRST_DAYS * 864e5, seen: [] as string[] };
    try { localStorage.setItem(NEW_KEY, JSON.stringify(first)); } catch { /* private mode */ }
    return first;
  });
  // NEW = joined less than NEW_HOURS ago and not clicked yet.
  const isNew = (p: { id: string; created_at: string }) => Date.now() - Date.parse(p.created_at) < NEW_HOURS * 3600e3 && !state.seen.includes(p.id);
  const markSeen = (id: string) => setState((s) => {
    if (s.seen.includes(id)) return s;
    const next = { since: s.since, seen: [...s.seen, id].slice(-500) };
    try { localStorage.setItem(NEW_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  return { isNew, markSeen };
}

interface Summary { people: number; sites: number; suspended: number; paying: number; markup_30d: number; markup: number }
const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) < 1 ? 4 : 2 })}`;
const ago = (s: string) => {
  const m = Math.round((Date.now() - new Date(s).getTime()) / 6e4);
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
interface Invite { code: string; max_uses: number; uses: number; revoked: boolean; expires_at: string; created_at: string }
interface Detail {
  setupOpen?: boolean;
  person: Person & { phone: string | null; deriv_app_id: string | null; markup: string | null };
  accounts: { account_id: string; account_type: string; currency: string | null }[];
  bots: { id: string; name: string; risk: string; status: string; updated_at: string }[];
  sites: { id: string; name: string; subdomain: string; custom_domain: string | null; status: string; client_logins: number; last_login: string | null; clients: number; active_7d: number; new_30d: number; domain_only?: boolean; domain_status?: string; ready?: Readiness | null; features?: string[] | null; accent?: string | null; deriv_app_id?: string | null }[];
  payments: { id: string; amount: number; status: string; mpesa_receipt: string | null; phone: string; created_at: string }[];
  history: { action: string; meta: Record<string, unknown>; created_at: string }[];
  earnings: { markup_30d: number; volume_30d: number; contracts_30d: number; clients_30d: number; fetched_at: string } | null;
  daily?: { day: string; markup: number; contracts: number; fetched_at: string }[];
}

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const json = (r: Response) => r.json().catch(() => ({}));

export default function Network() {
  const auth = useAuth();
  const isOwner = auth.me?.operator.role === 'owner';
  const billing = auth.me?.billing;

  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'all' | 'direct'>('all');
  const [status, setStatus] = useState<'' | 'active' | 'suspended'>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ people: Person[]; total: number; pageSize: number; summary: Summary; range?: { id: RangeId; from: string; to: string; days: number } } | null>(null);
  // EDIT HERE: the markup timeline shown first.
  const [range, setRange] = useState<RangeId>('today');
  const [overview, setOverview] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const fresh = useNewPeople();

  // Debounced search: one request per pause in typing, not per keystroke.
  useEffect(() => {
    const t = setTimeout(() => { setQuery(q.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const reqId = useRef(0);
  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true); setError('');
    try {
      const p = new URLSearchParams({ page: String(page), scope, range });
      if (query) p.set('q', query);
      if (status) p.set('status', status);
      const r = await fetch(`/api/network?${p}`, { credentials: 'same-origin' });
      if (id !== reqId.current) return; // a newer request superseded this one
      if (r.status === 401) return auth.expire();
      if (!r.ok) throw new Error('Could not load your network.');
      setData(await r.json());
    } catch (e) {
      if (id === reqId.current) setError((e as Error).message);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [page, scope, query, status, range, auth]);

  useEffect(() => { if (auth.operator) void load(); }, [load, auth.operator]);

  // Owner: terminate (delete) an account. Asks first; it can't be undone.
  const terminate = async (p: Person) => {
    const name = p.site_name ?? p.subdomain ?? (p.accounts ? p.accounts.split(',')[0] : 'this person');
    const ok = await confirm3d(`${name}'s account is deleted${p.site_id ? ' with their site (its domain stops loading)' : ''}, plus their bots, invite links and records. People they invited move up under you. If they sign in again they start as a new mentor. This can't be undone.`,
      { title: `Terminate ${name}?`, ok: 'Terminate', cancel: 'Keep', danger: true, icon: '⛔' });
    if (!ok) return;
    setSwitching(p.id); setError('');
    try {
      const r = await fetch(`/api/network/${p.id}`, { method: 'DELETE', credentials: 'same-origin' });
      if (r.status === 401) return auth.expire();
      if (!r.ok) throw new Error(`Could not terminate ${name}.`);
      toast(`${name} terminated`);
      if (selected === p.id) setSelected(null);
      void load();
    } catch (e) { setError((e as Error).message); } finally { setSwitching(null); }
  };

  // Owner's Active / Suspended switch on each row. Suspended: that mentor's client site only shows its loading screen.
  const [switching, setSwitching] = useState<string | null>(null);
  const setActive = async (p: Person, active: boolean) => {
    const name = p.site_name ?? p.subdomain ?? 'this mentor';
    if (!active && !confirm(`Suspend ${name}?

Their client site will only show a loading screen and they can't make changes until you switch them back on.`)) return;
    setSwitching(p.id); setError('');
    try {
      const r = await fetch(`/api/network/${p.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ action: active ? 'activate' : 'suspend' }) });
      if (r.status === 401) return auth.expire();
      if (!r.ok) throw new Error(`Could not ${active ? 'reactivate' : 'suspend'} ${name}.`);
      setData((d) => d && { ...d, people: d.people.map((x) => (x.id === p.id ? { ...x, status: active ? 'active' : 'suspended' } : x)) });
      void load();
    } catch (e) { setError((e as Error).message); } finally { setSwitching(null); }
  };

  if (!auth.operator) return <p className="muted">Log in again to see your network.</p>;

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="row" style={{ gap: 16, alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: 28, fontWeight: 700 }}>Network</h1>
          <p className="muted">{isOwner ? 'Everyone in your network. You are at the top of it.' : 'People who joined through your invite links, and everyone they brought in.'}</p>
        </div>
        {/* EDIT HERE: owner's Overview: open any mentor's setup cards exactly as the mentor sees them (read-only). */}
        {isOwner && (
          <button className="ov3" onClick={() => setOverview(true)} title="See each mentor's setup cards exactly as they see them">
            <span className="ov3-cube" aria-hidden="true"><i /><i /><i /></span>
            <span className="ov3-text"><b>Overview</b><small>Mentors' setup cards</small></span>
          </button>
        )}
      </div>
      {overview && data && <OverviewPicker people={data.people} onClose={() => setOverview(false)} onDeleted={() => void load()} />}

      {/* EDIT HERE: each stat card's glow colour (same floating glow cards as the setup steps). */}
      <div className="grid glow-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))' }}>
        <Stat i={0} glow="#2563EB" label="PEOPLE" value={data?.summary.people} />
        <Stat i={1} glow="#7C3AED" label="SITES" value={data?.summary.sites} />
        <Stat i={2} glow="#16A34A" label={`NETWORK MARKUP · ${rangeLabel(range).toUpperCase()}`} text={data ? usd(data.summary.markup ?? 0) : undefined} />
        {(billing?.priceKes ?? 0) > 0 && <Stat i={3} glow="#F59E0B" label="PAID ACCESS" value={data?.summary.paying} />}
        <Stat i={4} glow="#E11D48" label="SUSPENDED" value={data?.summary.suspended} />
      </div>

      {/* EDIT HERE: owner: mentors' "Set it up for me" requests. */}
      {isOwner && <OwnerSetupRequests />}

      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', alignItems: 'start' }}>
        <InviteLinks canInvite={!auth.suspended && (billing?.active ?? true)} />

      </div>

      <section className="card stack glowcard" style={{ gap: 16, '--glow': '#0EA5E9' } as CSSProperties}>
        <div className="row" style={{ gap: 12, alignItems: 'center' }}>
          <SearchBox style={{ flex: '1 1 260px' }} placeholder="Search by site name, address or Deriv account…" value={q} onChange={setQ} label="Search people" />
          <select className="input" style={{ width: 'auto' }} value={scope} onChange={(e) => { setScope(e.target.value as 'all'); setPage(1); }} aria-label="Who to show">
            <option value="all">Entire network</option>
            <option value="direct">Direct referrals</option>
          </select>
          <select className="input" style={{ width: 'auto' }} value={status} onChange={(e) => { setStatus(e.target.value as ''); setPage(1); }} aria-label="Status">
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>

        {error && <p className="error" role="alert">{error}</p>}

        <div style={{ overflowX: 'auto', opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }} aria-busy={loading}>
          <table className="table nw-table">
            <thead>
              <tr><th>Site</th>{isOwner && <th>Setup</th>}<th>Deriv accounts</th><th>Invited by</th><th>
                {/* EDIT HERE: the markup period, chosen right on the column header. */}
                <label className="th-pick" title="Choose which markup to show">
                  <span>Earnings</span>
                  <select value={range} onChange={(e) => { setRange(e.target.value as RangeId); setPage(1); }} aria-label="Earnings period">
                    {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                  </select>
                </label>
              </th><th>Clients</th><th>Under them</th><th>Bots</th>{(billing?.priceKes ?? 0) > 0 && <th>Access until</th>}<th>Joined</th><th>Status</th></tr>
            </thead>
            <tbody>
              {data?.people.map((p) => (
                <tr key={p.id} className={fresh.isNew(p) ? 'nw-new' : undefined} onClick={() => { fresh.markSeen(p.id); setSelected(p.id); }} style={{ cursor: 'pointer', background: selected === p.id ? 'var(--primary-tint)' : undefined }}>
                  <td>
                    {fresh.isNew(p) && <span className="nw-new-tag">NEW</span>}
                    <b>{p.site_name ?? <span className="muted">No site yet</span>}</b>
                    {p.domain_only && <span className="nw-own" title="Own-domain-only client: no .mwasya.site address">Own domain</span>}
                    {p.subdomain && <div className="hint mono">{p.custom_domain ?? (p.domain_only ? 'Own domain not connected yet' : `${p.subdomain}.mwasya.site`)}</div>}
                  </td>
                  {isOwner && <td onClick={(e) => e.stopPropagation()}><SetupLights p={p} /></td>}
                  <td className="mono hint">{p.accounts ?? '—'}</td>
                  <td className="hint">{p.depth === 1 ? (isOwner ? 'You' : 'You') : (p.parent_site ?? '—')}</td>
                  <td className="mono" title={p.earnings_at ? `Updated ${ago(p.earnings_at)}` : 'Not connected yet'}>
                    {p.markup === null ? <span className="hint" title="Deriv only shares a mentor's markup with their own login: it fills in (and stays up to date every few minutes) while they have mwasya.site open">{p.markup_30d === null ? '—' : 'Waiting for mentor'}</span> : <b style={{ color: 'var(--success)' }}>{usd(p.markup)}</b>}
                    {p.markup !== null && data?.range && (p.days_have ?? 0) < data.range.days && <div className="hint" style={{ fontSize: 11 }} title="Days fill in each time this mentor opens mwasya">{p.days_have} of {data.range.days} days</div>}
                    {(() => {
                      const n = syncNote(p);
                      if (!n) return p.earnings_at && <div className="hint" style={{ fontSize: 11 }}>synced {ago(p.earnings_at)}</div>;
                      return <div className={`nw-sync ${n.tone}`} title={n.tip}>{n.text}</div>;
                    })()}
                    {p.read_until
                      ? <div className="nw-sync ok" title={`Saved read-only Deriv login: refreshes when you open Network, even while they're offline, until ${fmtDate(p.read_until)}`}>Auto-sync on · until {new Date(p.read_until).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</div>
                      : <div className="nw-sync" style={{ color: 'var(--muted, #64748b)' }} title="Only updates while they have mwasya.site open. It turns on the next time they sign in to mwasya.site.">Auto-sync off</div>}
                  </td>
                  <td className="mono"><b>{p.clients}</b></td>
                  <td className="mono">{p.direct_children}</td>
                  <td className="mono">{p.bots_published}</td>
                  {(billing?.priceKes ?? 0) > 0 && <td className="hint">{p.paid_until && new Date(p.paid_until) > new Date() ? fmtDate(p.paid_until) : <span className="error">Expired</span>}</td>}
                  <td className="hint">{fmtDate(p.created_at)}</td>
                  <td onClick={(e) => isOwner && p.role !== 'owner' && e.stopPropagation()}>
                    {isOwner && p.role !== 'owner' ? (
                      <button role="switch" aria-checked={p.status === 'active'} className={`nw-switch ${p.status === 'active' ? 'on' : ''}`} disabled={switching === p.id}
                        title={p.status === 'active' ? 'Active: click to suspend' : 'Suspended: click to reactivate'} onClick={() => void setActive(p, p.status !== 'active')}>
                        <span className="nw-knob" aria-hidden="true" /><b>{switching === p.id ? '…' : p.status === 'active' ? 'Active' : 'Suspended'}</b>
                      </button>
                    ) : null}
                    {/* EDIT HERE: owner: terminate (delete) this mentor's account, e.g. someone who signed in and did nothing. */}
                    {isOwner && p.role !== 'owner'
                      ? <button className="nw-term" disabled={switching === p.id} title="Terminate: delete this account" onClick={() => void terminate(p)}>Terminate</button>
                      : <span className={`badge ${p.status === 'active' ? 'badge-green' : ''}`} style={p.status === 'suspended' ? { background: 'var(--danger-tint)', color: 'var(--danger)' } : undefined}>{p.status}</span>}
                  </td>
                </tr>
              ))}
              {data && data.people.length === 0 && (
                <tr><td colSpan={9} className="muted" style={{ textAlign: 'center', padding: 28 }}>{query || status ? 'Nobody matches.' : 'Nobody yet. Share an invite link to grow your network.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span className="hint">{data ? `${data.total} ${data.total === 1 ? 'person' : 'people'}` : ''}</span>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <button className="btn btn-secondary" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <span className="hint">Page {page} of {totalPages}</span>
            <button className="btn btn-secondary" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </div>
      </section>

      {selected && <PersonPanel id={selected} isOwner={isOwner} onClose={() => setSelected(null)} onChanged={() => void load()} />}
    </div>
  );
}

function Stat({ label, value, text, glow = '#2563EB', i = 0 }: { label: string; value?: number; text?: string; glow?: string; i?: number }) {
  return (
    <section className="card stack glowcard float" style={{ gap: 6, padding: 20, '--glow': glow, '--i': i } as CSSProperties}>
      <span className="gc-dot" aria-hidden="true" />
      <span className="hint" style={{ fontWeight: 600 }}>{label}</span>
      <b className="mono" style={{ fontSize: 28, color: text ? 'var(--success)' : undefined }}>{text ?? value ?? '—'}</b>
    </section>
  );
}

function InviteLinks({ canInvite }: { canInvite: boolean }) {
  const [list, setList] = useState<Invite[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () => fetch('/api/invites', { credentials: 'same-origin' }).then(json).then((j) => setList(j.invites ?? [])).catch(() => undefined);
  useEffect(() => { void load(); }, []);

  const create = async () => {
    setBusy(true); setError('');
    const r = await fetch('/api/invites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: '{}' });
    const j = await json(r);
    setBusy(false);
    if (r.status === 402) return setError('Activate your account in Billing to invite people.');
    if (r.status === 409) return setError('You have 20 active links. Revoke one first.');
    if (r.status === 429) return setError('Too many links created. Try again later.');
    if (!r.ok) return setError('Could not create a link.');
    setList((l) => [j.invite, ...l]);
  };
  const revoke = async (code: string) => {
    if (!confirm('Revoke this link? People who already joined stay in your network.')) return;
    const r = await fetch(`/api/invites?code=${encodeURIComponent(code)}`, { method: 'DELETE', credentials: 'same-origin' });
    if (r.ok) setList((l) => l.map((i) => (i.code === code ? { ...i, revoked: true } : i)));
  };
  const url = (code: string) => `${window.location.origin}/?invite=${code}`;
  const live = list.filter((i) => !i.revoked && new Date(i.expires_at) > new Date() && i.uses < i.max_uses);

  return (
    <section className="card stack glowcard float" style={{ gap: 14, '--glow': '#7C3AED', '--i': 2 } as CSSProperties}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h2 style={{ fontSize: 18, fontWeight: 600 }}>Invite links</h2>
        <button className="btn btn-primary" disabled={busy || !canInvite} onClick={create}>{busy ? 'Creating…' : '+ New link'}</button>
      </div>
      <p className="hint">Links work for 90 days or 100 sign-ups.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {live.length === 0 ? <p className="muted">No active links.</p> : (
        <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
          {live.map((i) => (
            <li key={i.code} className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap' }}>
              <code className="mono" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}>{url(i.code)}</code>
              <span className="hint" title="Sign-ups">{i.uses}/{i.max_uses}</span>
              <CopyButton text={url(i.code)} label="Copy link" />
              <button className="btn btn-secondary" style={{ padding: '6px 12px' }} onClick={() => revoke(i.code)}>Revoke</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PricingSettings({ onSaved }: { onSaved: () => void }) {
  const auth = useAuth();
  const [price, setPrice] = useState(String(auth.me?.billing.priceKes ?? 0));
  const [days, setDays] = useState(String(auth.me?.billing.periodDays ?? 30));
  const [msg, setMsg] = useState('');
  const save = async () => {
    setMsg('');
    const r = await fetch('/api/me/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ price_kes: Number(price), period_days: Number(days) }),
    });
    if (!r.ok) return setMsg('Enter a whole price (KES) and 1–366 days.');
    toast('Saved');
    onSaved();
  };
  return (
    <section className="card stack" style={{ gap: 14 }}>
      <h2 style={{ fontSize: 18, fontWeight: 600 }}>Pricing <span className="badge badge-blue">Owner</span></h2>
      <p className="hint">What operators pay with M-Pesa for access (publishing their site and inviting people). Set 0 to keep access free.</p>
      <div className="row" style={{ gap: 12 }}>
        <div className="field" style={{ flex: 1 }}>
          <label className="label" htmlFor="price">Price (KES)</label>
          <input id="price" className="input mono" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))} />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label className="label" htmlFor="days">Access (days)</label>
          <input id="days" className="input mono" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} />
        </div>
      </div>
      {!auth.me?.billing.mpesa && Number(price) > 0 && <p className="error">M-Pesa isn't configured yet, so operators can't pay. Add the MPESA_* settings in Vercel first.</p>}
      <div className="row" style={{ gap: 12, alignItems: 'center' }}>
        <button className="btn btn-primary" onClick={save}>Save pricing</button>
        {msg && <span className="hint" aria-live="polite">{msg}</span>}
      </div>
    </section>
  );
}

function PersonPanel({ id, isOwner, onClose, onChanged }: { id: string; isOwner: boolean; onClose: () => void; onChanged: () => void }) {
  const navigate = useNavigate();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    fetch(`/api/network/${id}`, { credentials: 'same-origin' })
      .then(async (r) => { if (!r.ok) throw new Error('Could not load this person.'); setD(await r.json()); })
      .catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => { setD(null); load(); }, [load]);

  const act = async (action: 'suspend' | 'activate' | 'grant_days', days?: number) => {
    if (action === 'suspend' && !confirm('Suspend this operator? Their client site will only show a loading screen and they can no longer make changes.')) return;
    setBusy(true);
    const r = await fetch(`/api/network/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ action, days }),
    });
    setBusy(false);
    if (!r.ok) return setError('That action failed.');
    load(); onChanged();
  };

  const p = d?.person;
  // Owner: before changing a mentor's domain, open a setup request for them (that is what allows it; it is logged).
  const openHelp = async (): Promise<boolean> => {
    if (d?.setupOpen) return true;
    if (!confirm("Change this mentor's domain for them? It opens a setup request in their name (shown in Setup requests) and every change is logged.")) return false;
    const r = await fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ operatorId: id }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setError(j.error ?? 'Could not start setting up for them.'); return false; }
    setD((x) => (x ? { ...x, setupOpen: true } : x));
    return true;
  };
  // Owner: open a setup request for this mentor (unless one is open), then edit their site in their own cards.
  const setUpFor = async (siteId: string, step: number) => {
    if (!d?.setupOpen) {
      if (!confirm('Set this site up for the mentor? Your changes save to their site for real (each one is logged). Mark it done in Setup requests when you finish.')) return;
      setBusy(true);
      const r = await fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ operatorId: id }) });
      const j = await r.json().catch(() => ({}));
      setBusy(false);
      if (!r.ok) return setError(j.error ?? 'Could not start setting up for them.');
    }
    navigate(`/sites/${siteId}?step=${Math.max(0, step)}&as=setup`);
  };
  const terminateFromPanel = async () => {
    if (!p) return;
    const name = p.site_name ?? p.subdomain ?? (p.accounts ? p.accounts.split(',')[0] : 'this person');
    const ok = await confirm3d(`${name}'s account is deleted${p.site_id ? ' with their site (its domain stops loading)' : ''}, plus their bots, invite links and records. People they invited move up under you. If they sign in again they start as a new mentor. This can't be undone.`,
      { title: `Terminate ${name}?`, ok: 'Terminate', cancel: 'Keep', danger: true, icon: '⛔' });
    if (!ok) return;
    setBusy(true);
    const r = await fetch(`/api/network/${id}`, { method: 'DELETE', credentials: 'same-origin' });
    setBusy(false);
    if (!r.ok) return setError('Could not terminate this account.');
    toast(`${name} terminated`);
    onChanged(); onClose();
  };
  // The panel opens under the long table: bring it into view so the click visibly does something.
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [id]);
  return (
    <section ref={box} className="card stack" style={{ gap: 16, scrollMarginTop: 16 }} aria-label="Person details">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700 }}>{p?.site_name ?? 'Operator'}{p?.subdomain && <span className="hint mono" style={{ marginLeft: 10, fontWeight: 400 }}>{p.subdomain}.mwasya.site</span>}</h2>
        <button className="btn btn-secondary" onClick={onClose}>Close</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!d ? <p className="muted"><span className="spinner" />Loading…</p> : (
        <>
          {/* EDIT HERE: the mentor's setup steps, first thing in their panel: the 4 setup cards (green/red) and what still
              stops clients, per site, with a button to open their cards exactly as they see them. */}
          <div className="stack pp-setup" style={{ gap: 10 }}>
            <b style={{ fontSize: 16 }}>Setup steps</b>
            {d.sites.length === 0 && <span className="hint">Not started: no site yet.</span>}
            {d.sites.slice(0, 5).map((x) => {
              const c = checkSteps({ name: x.name, subdomain: x.subdomain, features: x.features ?? [], accent: x.accent, deriv_app_id: x.deriv_app_id,
                custom_domain: x.custom_domain, domain_status: x.domain_status, status: x.status });
              return (
                <div key={x.id} className="pp-site">
                  <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <b>{x.name}</b><span className="hint mono">{x.custom_domain ?? `${x.subdomain}.mwasya.site`}</span>
                    <span className={`badge ${x.status === 'live' ? 'badge-green' : 'badge-blue'}`}>{x.status}</span>
                    {isOwner && <span className="row" style={{ marginLeft: 'auto', gap: 8 }}>
                      <button className="btn btn-secondary" style={{ padding: '6px 12px' }} onClick={() => navigate(`/sites/${x.id}?step=${Math.max(0, STEPS.findIndex((st) => !c[st].ok))}&as=owner`)}>View their cards</button>
                      {/* EDIT HERE: owner: set this mentor's site up for them (opens a setup request, so saving is allowed and logged). */}
                      <button className="btn btn-primary" style={{ padding: '6px 12px' }} disabled={busy} onClick={() => void setUpFor(x.id, STEPS.findIndex((st) => !c[st].ok))}>{d.setupOpen ? 'Edit their site ›' : 'Set up for them ›'}</button>
                    </span>}
                  </div>
                  <ol className="pp-steps">
                    {STEPS.map((st, n) => (
                      <li key={st} className={c[st].ok ? 'ok' : 'bad'}>
                        <span aria-hidden="true">{c[st].ok ? '✓' : n + 1}</span>
                        <span className="stack" style={{ gap: 1 }}><b>{STEP_LABEL[st]}</b>{!c[st].ok && c[st].why && <small>{c[st].why}</small>}</span>
                      </li>
                    ))}
                  </ol>
                  {x.ready && <ReadyChecklist siteId={x.id} ready={x.ready} compact as={isOwner ? 'owner' : undefined} noFix={!isOwner} />}
                  {/* EDIT HERE: owner: the site's domain and DNS records (live check), and connect / change the domain by pasting it. */}
                  {isOwner && (
                    <details className="pp-dns" open={!!x.custom_domain && x.domain_status !== 'verified'}>
                      <summary><b>Domain &amp; DNS</b> <span className="hint">{x.custom_domain ? `${x.custom_domain} · ${x.domain_status === 'verified' ? 'connected' : 'not connected yet'}` : 'no own domain · paste one to connect it'}</span></summary>
                      <DomainStep siteId={x.id} ownOnly initialMode="own" prepare={openHelp} onChange={load} />
                    </details>
                  )}
                </div>
              );
            })}
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 12 }}>
            <Fact k="Earnings today" v={d.daily?.length ? usd(d.daily.find((x) => x.day === new Date().toISOString().slice(0, 10))?.markup ?? 0) : 'Not synced yet'} />
            <Fact k="Earnings · 30 days" v={d.earnings ? `${usd(Number(d.earnings.markup_30d))} · ${d.earnings.contracts_30d} trades · ${d.earnings.clients_30d} clients` : "Not connected yet"} />
            {d.earnings && <Fact k="Earnings updated" v={ago(d.earnings.fetched_at)} />}
            <Fact k="Status" v={p!.status} />
            <Fact k="Invited by" v={p!.parent_site ?? 'You'} />
            <Fact k="Clients (all sites)" v={String(d.sites.reduce((s, x) => s + x.clients, 0))} />
            <Fact k="Joined" v={fmtDate(p!.created_at)} />
            <Fact k="Last login" v={fmtDate(p!.last_login_at)} />
            <Fact k="Access until" v={p!.paid_until ? fmtDate(p!.paid_until) : '—'} />
            {p!.phone && <Fact k="M-Pesa phone" v={p!.phone} />}
            {p!.deriv_app_id && <Fact k="Deriv app ID" v={p!.deriv_app_id} />}
            {p!.markup !== null && <Fact k="Earnings %" v={`${p!.markup}%`} />}
          </div>
          {!!d.daily?.length && (
            <div className="stack" style={{ gap: 6 }}>
              <b>Earnings by day (last 30 days)</b>
              <div className="tl-days">
                {d.daily.map((x) => {
                  const best = Math.max(...d.daily!.map((y) => y.markup), 0);
                  return (
                    <div key={x.day} className="tl-day">
                      <span>{new Date(`${x.day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                      <span className="tl-bar"><i style={{ width: `${best ? Math.max(2, (x.markup / best) * 100) : 0}%` }} /></span>
                      <b className="mono">{usd(x.markup)}</b>
                      <small className="mono hint">{x.contracts} trades</small>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <SitesClients sites={d.sites} isOwner={isOwner} onDeleted={() => { load(); onChanged(); }} />
          <div className="stack" style={{ gap: 6 }}>
            <b>Deriv accounts</b>
            <span className="mono hint">{d.accounts.map((a) => `${a.account_id} (${a.account_type}${a.currency ? ' ' + a.currency : ''})`).join(' · ') || '—'}</span>
          </div>
          <div className="stack" style={{ gap: 6 }}>
            <b>Bots ({d.bots.length})</b>
            <span className="hint">{d.bots.map((b) => `${b.name} · ${b.status}`).join('  |  ') || 'None'}</span>
          </div>
          {isOwner && (
            <>
              <div className="stack" style={{ gap: 6 }}>
                <b>Payments</b>
                <span className="hint">{d.payments.map((x) => `${fmtDate(x.created_at)} · KES ${x.amount} · ${x.status}${x.mpesa_receipt ? ' · ' + x.mpesa_receipt : ''}`).join('  |  ') || 'None'}</span>
              </div>
              <div className="stack" style={{ gap: 6 }}>
                <b>History</b>
                <span className="hint">{d.history.map((h) => `${fmtDate(h.created_at)} · ${h.action}`).join('  |  ') || 'None'}</span>
              </div>
              <div className="row" style={{ gap: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                {p!.status === 'active'
                  ? <button className="btn btn-secondary" style={{ color: 'var(--danger)' }} disabled={busy} onClick={() => act('suspend')}>Suspend</button>
                  : <button className="btn btn-primary" disabled={busy} onClick={() => act('activate')}>Reactivate</button>}
                <button className="btn btn-secondary" disabled={busy} onClick={() => act('grant_days', 30)}>Grant 30 days access</button>
                {/* EDIT HERE: owner: terminate (delete) this account; it disconnects them from Mwasya. */}
                {isOwner && p!.role !== 'owner' && <button className="btn btn-secondary nw-term-btn" disabled={busy} onClick={() => void terminateFromPanel()}>Terminate account</button>}
                {p!.subdomain && <a className="btn btn-secondary" href={`https://${p!.subdomain}.mwasya.site`} target="_blank" rel="noreferrer">Open site ↗</a>}
                {isOwner && p!.site_id && <a className="btn btn-primary" href={`/preview/${p!.site_id}`} target="_blank" rel="noreferrer">View as client ↗</a>}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="stack" style={{ gap: 2 }}>
      <span className="hint" style={{ fontSize: 12, fontWeight: 600 }}>{k.toUpperCase()}</span>
      <span className="mono" style={{ fontSize: 14 }}>{v}</span>
    </div>
  );
}

/** A mentor's sites with their client numbers. "Show more" opens the full list. */
/** Owner: switch a site to own-domain-only (or back). Returns true when it changed. */
async function setDomainOnly(s: { id: string; name: string; custom_domain: string | null }, on: boolean): Promise<boolean> {
  if (on && !(await confirm3d(`${s.name} will no longer open on its .mwasya.site address. Visitors there are sent to ${s.custom_domain ?? 'its own domain (once it is connected)'}; until a domain is connected and live, the site is not reachable at all.`,
    { title: `Own domain only for ${s.name}?`, ok: 'Turn on', cancel: 'Cancel', icon: '🌐' }))) return false;
  const r = await fetch(`/api/sites/${s.id}/domain-only`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ on }) });
  if (!r.ok) { toast('Could not change that site.'); return false; }
  toast(on ? `${s.name}: own domain only` : `${s.name}: .mwasya.site address back on`);
  return true;
}

function SitesClients({ sites, isOwner, onDeleted }: { sites: Detail['sites']; isOwner?: boolean; onDeleted?: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? sites : sites.slice(0, 3);
  const total = sites.reduce((s, x) => s + x.clients, 0);
  return (
    <div className="stack sc" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <b>Sites & clients</b>
        <span className="hint">{sites.length} site{sites.length === 1 ? '' : 's'} · {total} client{total === 1 ? '' : 's'}</span>
      </div>
      {sites.length === 0 ? <span className="hint">No sites yet.</span> : (
        <div className="sc-list">
          {shown.map((s) => (
            <div key={s.id} className="sc-row">
              <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                <b className="sc-name">{s.name} <span className={`badge ${s.status === 'live' ? 'badge-green' : 'badge-blue'}`}>{s.status}</span></b>
                <span className="hint mono sc-url">{s.custom_domain ?? `${s.subdomain}.mwasya.site`}</span>
              </div>
              <div className="sc-nums">
                <span><b className="mono">{s.clients}</b><small>clients</small></span>
                <span><b className="mono">{s.active_7d}</b><small>active 7d</small></span>
                <span><b className="mono">{s.new_30d}</b><small>new 30d</small></span>
                <span><b className="mono">{s.client_logins}</b><small>logins</small></span>
              </div>
              <span className="hint sc-last">{s.last_login ? `Last client login ${fmtDate(s.last_login)}` : 'No client logins yet'}</span>
              {/* EDIT HERE: owner only: delete this site. */}
              {/* EDIT HERE: owner: own-domain-only switch (a separate client whose site lives only on their own domain). */}
              {isOwner && (
                <label className="sc-own" title="On: the site is served only on its own domain, never on .mwasya.site">
                  <input type="checkbox" checked={!!s.domain_only} onChange={(e) => void setDomainOnly(s, e.target.checked).then((ok) => { if (ok) onDeleted?.(); })} />
                  <span className="bw-switch" aria-hidden="true" /> Own domain only{s.domain_only && !(s.custom_domain && s.domain_status === 'verified') ? ' · domain not live yet' : ''}
                </label>
              )}
              {isOwner && <button className="btn btn-secondary sc-del" onClick={() => void deleteSite(s).then((ok) => { if (ok) onDeleted?.(); })}>Delete site</button>}
            </div>
          ))}
        </div>
      )}
      {sites.length > 3 && <button className="btn btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setAll((a) => !a)}>{all ? 'Show less' : `Show more (${sites.length - 3})`}</button>}
    </div>
  );
}

/**
 * Owner only: the 11 setup steps of this mentor's site as small lights, the same as the mentor sees in their wizard.
 * Green = done and correct, red neon = not done yet or wrong (hover a light for the reason).
 */
function SetupLights({ p }: { p: Person }) {
  const navigate = useNavigate();
  const site = p.site_id ? { name: p.site_name, subdomain: p.subdomain, features: p.site_features ?? [], accent: p.site_accent, deriv_app_id: p.deriv_app_id,
    custom_domain: p.custom_domain, domain_status: p.site_domain_status, status: p.site_status } : null;
  const c = checkSteps(site);
  const done = site ? STEPS.filter((s) => c[s].ok).length : 0;
  const open = (i?: number) => { if (p.site_id) navigate(`/sites/${p.site_id}?step=${i ?? Math.max(0, STEPS.findIndex((s) => !c[s].ok))}&as=owner`); };
  return (
    <div className={`nw-steps ${site ? 'go' : ''}`} title={site ? `${done} of ${STEPS.length} steps done · click to see the mentor's cards` : 'No site started yet'}
      role={site ? 'button' : undefined} tabIndex={site ? 0 : undefined} onClick={() => open()} onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
      <span className="wl3 wl3-mini">
        {STEPS.map((s, i) => {
          const ok = !!site && c[s].ok;
          return <span key={s} onClick={(e) => { if (site) { e.stopPropagation(); open(i); } }} className={`wl3-bulb ${ok ? 'ok' : 'bad'}`} title={`${i + 1}. ${STEP_LABEL[s]}${!site ? ': not started' : ok ? ' ✓' : ` · ${c[s].why}`}`}><i aria-hidden="true" /></span>;
        })}
      </span>
      <small className="hint">{site ? `${done}/${STEPS.length}${p.site_status === 'live' ? ' · live' : ''}` : 'not started'}</small>
    </div>
  );
}

/** Owner's Overview: pick a mentor and open their setup cards (first step that needs work), exactly as they see them. */
function OverviewPicker({ people, onClose, onDeleted }: { people: Person[]; onClose: () => void; onDeleted?: () => void }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const withSite = people.filter((p) => p.site_id && (!q || `${p.site_name} ${p.subdomain} ${p.custom_domain ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="ovp-wrap" role="dialog" aria-modal="true" aria-label="Overview" onClick={onClose}>
      <div className="ovp" onClick={(e) => e.stopPropagation()}>
        <header className="ovp-head">
          <span className="ov3-cube" aria-hidden="true"><i /><i /><i /></span>
          <div className="stack" style={{ gap: 2 }}><b>Overview</b><small className="hint">Open a mentor's setup cards exactly as they see them. Nothing you do there is saved.</small></div>
          <button className="ovp-x" aria-label="Close" onClick={onClose}>✕</button>
        </header>
        <SearchBox value={q} onChange={setQ} placeholder="Find a mentor's site" slash={false} />
        <ul className="ovp-list">
          {withSite.length === 0 && <li className="hint" style={{ padding: 16 }}>No mentor sites on this page{q ? ' match' : ''}.</li>}
          {withSite.map((p, n) => {
            const c = checkSteps({ name: p.site_name, subdomain: p.subdomain, features: p.site_features ?? [], accent: p.site_accent, deriv_app_id: p.deriv_app_id,
              custom_domain: p.custom_domain, domain_status: p.site_domain_status, status: p.site_status });
            const first = STEPS.findIndex((s) => !c[s].ok);
            const done = STEPS.filter((s) => c[s].ok).length;
            return (
              <li key={p.id} style={{ animationDelay: `${Math.min(n, 10) * 40}ms` }}>
                <button className="ovp-item" onClick={() => navigate(`/sites/${p.site_id}?step=${Math.max(0, first)}&as=owner`)}>
                  <span className="stack" style={{ gap: 3, minWidth: 0 }}>
                    <b>{p.site_name}</b><small className="hint mono">{p.custom_domain ?? `${p.subdomain}.mwasya.site`}</small>
                  </span>
                  <span className="wl3 wl3-mini">{STEPS.map((s) => <span key={s} className={`wl3-bulb ${c[s].ok ? 'ok' : 'bad'}`} title={`${STEP_LABEL[s]}${c[s].ok ? ' ✓' : ` · ${c[s].why}`}`}><i aria-hidden="true" /></span>)}</span>
                  <span className="ovp-go">{first < 0 ? 'All done' : `${done}/${STEPS.length} · ${STEP_LABEL[STEPS[first]]}`} ›</span>
                </button>
                {/* EDIT HERE: owner: delete this mentor's site (its domain stops loading; the mentor's account stays). */}
                <button className="ovp-del" aria-label={`Delete ${p.site_name ?? 'site'}`} title="Delete this site"
                  onClick={() => void deleteSite({ id: p.site_id!, name: p.site_name ?? 'this site', custom_domain: p.custom_domain, subdomain: p.subdomain }).then((ok) => { if (ok) onDeleted?.(); })}>🗑</button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
