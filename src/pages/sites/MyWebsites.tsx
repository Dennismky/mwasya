import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/ui';
import { ReadyChecklist, type Readiness } from './ReadyChecklist';
import { SearchBox } from '../../components/SearchBox';
import { CopyButton } from '../../components/CopyButton';
import { SetupRequestCard } from '../../components/SetupRequests';

export interface SiteSummary {
  id: string; name: string; subdomain: string; status: 'draft' | 'live' | 'paused'; accent: string;
  custom_domain: string | null; domain_status: string; url: string; logoUrl: string | null; needs: string[]; updated_at: string;
  ready: Readiness;
}

type Tab = 'all' | 'live' | 'setup';

/** `/sites` — every trading site this mentor has built. */
export default function MyWebsites() {
  const navigate = useNavigate();
  const [sites, setSites] = useState<SiteSummary[] | null>(null);
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [openReady, setOpenReady] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [toggling, setToggling] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch('/api/sites', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not load your sites.'))))
      .then((j) => setSites(j.sites ?? []))
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  // Domains still connecting are checked by themselves here (the check also asks for the https certificate), so the
  // mentor never has to press anything. Once per visit to this page.
  const [autoChecked, setAutoChecked] = useState(false);
  useEffect(() => {
    if (autoChecked || !sites) return;
    const waiting = sites.filter((s) => s.custom_domain && s.domain_status !== 'verified');
    if (!waiting.length) return;
    setAutoChecked(true);
    void Promise.all(waiting.map((s) => fetch(`/api/sites/${s.id}/domain`, { credentials: 'same-origin' }).catch(() => undefined))).then(load);
  }, [sites, autoChecked, load]);

  const act = async (s: SiteSummary, action: 'publish' | 'unpublish' | 'delete') => {
    setMenu(null);
    if (action === 'delete' && !confirm(`Delete ${s.name}? Its clients will no longer reach it.${s.custom_domain ? ` ${s.custom_domain} will be disconnected.` : ''}`)) return;
    const r = await fetch(action === 'delete' ? `/api/sites/${s.id}` : `/api/sites/${s.id}/${action}`, { method: action === 'delete' ? 'DELETE' : 'POST', credentials: 'same-origin' });
    const j = await r.json().catch(() => ({}));
    if (r.status === 402) return setError('Activate your account in Billing to publish.');
    if (!r.ok && r.status !== 204) return setError(j.error ?? 'That did not work.');
    load();
  };

  const status = (s: SiteSummary) =>
    s.status === 'draft' ? { dot: 'dot-demo', label: 'Needs setup' }
      : s.status === 'paused' ? { dot: 'dot-demo', label: 'Paused' }
      : s.needs.includes('dns') ? { dot: 'dot-demo', label: 'DNS pending' }
      : { dot: 'dot-real', label: 'Live' };

  const shown = (sites ?? []).filter((s) => {
    if (tab === 'live' && !(s.status === 'live' && !s.needs.length)) return false;
    if (tab === 'setup' && s.status === 'live' && !s.needs.length) return false;
    const t = q.trim().toLowerCase();
    return !t || s.name.toLowerCase().includes(t) || s.subdomain.includes(t) || (s.custom_domain ?? '').includes(t);
  });

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <h1 style={{ fontSize: 28, fontWeight: 700 }}>My websites</h1>
        <Link className="btn btn-primary" to="/sites/new">+ New site</Link>
      </div>

      <div className="tabs-line" role="tablist">
        {([['all', 'All'], ['live', 'Live'], ['setup', 'Needs setup']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      <SearchBox placeholder="Search by name or domain" value={q} onChange={setQ} label="Search sites" />
      {error && <p className="error" role="alert">{error}</p>}
      {/* EDIT HERE: "Set it up for me" (mentor sends their details; the owner sets the site up). */}
      {sites && (sites.length === 0 || sites.some((x) => !x.ready.done)) && <SetupRequestCard siteId={sites.find((x) => !x.ready.done)?.id} />}

      {sites === null ? <p className="muted"><span className="spinner" />Loading…</p>
        : sites.length === 0 ? (
          <section className="card stack" style={{ gap: 12, alignItems: 'flex-start' }}>
            <b style={{ fontSize: 18 }}>Build your first trading site</b>
            <p className="muted">Name it, pick a design and your bots, connect a domain, and your clients can start trading in minutes.</p>
            <Link className="btn btn-primary" to="/sites/new">Start building</Link>
          </section>
        ) : (
          <ul className="site-list">
            {shown.map((s) => {
              const st = status(s);
              return (
                <li key={s.id} className="site-row">
                  <button className="site-main" onClick={() => navigate(`/sites/${s.id}`)}>
                    {s.logoUrl ? <img className="site-logo" src={s.logoUrl} alt="" /> : <span className="site-logo" style={{ background: s.accent }}>{s.name.slice(0, 2).toUpperCase()}</span>}
                    <span className="stack" style={{ gap: 2, minWidth: 0, textAlign: 'left' }}>
                      <b>{s.name}</b>
                      <span className="site-domain">{s.custom_domain ?? `${s.subdomain}.mwasya.site`}</span>
                      <span className="row" style={{ gap: 6, alignItems: 'center', fontSize: 13 }}><span className={`dot ${st.dot}`} />{st.label}</span>
                    </span>
                  </button>
                  {/* EDIT HERE: the site's On / Off switch. Off: clients see nothing until it is switched back on. */}
                  {s.status !== 'draft' && (
                    <button role="switch" aria-checked={s.status === 'live'} className={`nw-switch ${s.status === 'live' ? 'on' : ''}`} disabled={toggling === s.id}
                      title={s.status === 'live' ? 'Site is on: click to take it offline' : 'Site is off: click to put it back online'}
                      aria-label={`${s.name} is ${s.status === 'live' ? 'on' : 'off'}`}
                      onClick={async () => {
                        if (s.status === 'live' && !confirm(`Take ${s.name} offline? Clients won't be able to open it until you switch it back on.`)) return;
                        setToggling(s.id); await act(s, s.status === 'live' ? 'unpublish' : 'publish'); setToggling(null);
                      }}>
                      <span className="nw-knob" aria-hidden="true" /><b>{toggling === s.id ? '…' : s.status === 'live' ? 'On' : 'Off'}</b>
                    </button>
                  )}
                  <button className={`ready-badge ${s.ready.done ? 'ok' : ''}`} aria-expanded={openReady === s.id} onClick={() => setOpenReady(openReady === s.id ? null : s.id)}>
                    {s.ready.done ? '✓ Ready' : `${s.ready.left} to fix`}
                  </button>
                  <div style={{ position: 'relative' }}>
                    <button className="btn btn-ghost" aria-label={`Actions for ${s.name}`} aria-expanded={menu === s.id} onClick={() => setMenu(menu === s.id ? null : s.id)}>⋮</button>
                    {menu === s.id && (
                      <div className="tp-menu" role="menu">
                        <button role="menuitem" onClick={() => navigate(`/sites/${s.id}`)}><Icon.Gear /> Edit</button>
                        <a role="menuitem" className="menu-link" href={`/preview/${s.id}`} target="_blank" rel="noreferrer"><Icon.Users /> Preview as client</a>
                        {s.status === 'live' && <a role="menuitem" className="menu-link" href={s.url} target="_blank" rel="noreferrer"><Icon.Globe /> Open site</a>}
                        {s.status !== 'live'
                          ? <button role="menuitem" onClick={() => act(s, 'publish')}><Icon.Arrow /> Publish</button>
                          : <button role="menuitem" onClick={() => act(s, 'unpublish')}><Icon.Lock /> Take offline</button>}
                        <button role="menuitem" style={{ color: 'var(--danger)' }} onClick={() => act(s, 'delete')}>Delete</button>
                      </div>
                    )}
                  </div>
                  {openReady === s.id && <div style={{ flexBasis: '100%' }}><ReadyChecklist siteId={s.id} ready={s.ready} compact /></div>}
                  {s.status === 'live' && !s.needs.length && <ShareLink name={s.name} url={s.url} />}
                </li>
              );
            })}
            {shown.length === 0 && <li className="muted" style={{ padding: 16 }}>No sites match.</li>}
          </ul>
        )}
    </div>
  );
}

/**
 * The site's client link, under a live and ready site: share it so clients sign up and trade there,
 * which is what earns the mentor markup commission.
 */
// EDIT HERE: message sent when a mentor shares their site link on WhatsApp / Telegram.
const shareText = (name: string, url: string) => `Trade with ready-made bots, signals and live digit analysis on ${name}. Open your free account here: ${url}`;
function ShareLink({ name, url }: { name: string; url: string }) {
  const text = encodeURIComponent(shareText(name, url));
  return (
    <div className="share-link">
      <span className="share-l">Your client link</span>
      <code className="mono" title={url}>{url.replace(/^https:\/\//, '')}</code>
      <CopyButton text={url} label="Copy link" />
      <a className="btn share-wa" href={`https://wa.me/?text=${text}`} target="_blank" rel="noreferrer">WhatsApp</a>
      <a className="btn share-tg" href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${text}`} target="_blank" rel="noreferrer">Telegram</a>
      <span className="hint share-h">Every client who trades through this link earns you markup.</span>
    </div>
  );
}
