import { CountUp, Reveal } from '../components/motion';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/ui';
import { useAuth } from '../lib/auth';
import { startLogin } from '../lib/derivAuth';
import { greet, useDerivName } from '../lib/greeting';

interface MySite { id: string; name: string; subdomain: string; url: string; status: string; accent: string; logoUrl: string | null; custom_domain: string | null; domain_status: string }
interface Summary { people: number; sites: number }

// EDIT HERE: how the dashboard addresses the platform owner.
const OWNER_NAME = 'Mr Dennis';

const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** `/app` on mwasya.site — the mentor's business overview. No trading and no balances here: that happens on their trading site. */
export default function Dashboard() {
  const auth = useAuth();
  const [site, setSite] = useState<MySite | null | undefined>(undefined);
  const [siteCount, setSiteCount] = useState(0);
  const [sites, setSites] = useState<MySite[]>([]);
  const [copied, setCopied] = useState('');
  const [bots, setBots] = useState<number | null>(null);
  const [xml, setXml] = useState<number | null>(null);
  const [network, setNetwork] = useState<Summary | null>(null);
  const [earned, setEarned] = useState<number | 'connect' | null>(null);
  const [profileName, setProfileName] = useState('');

  useEffect(() => {
    if (!auth.operator) return;
    const get = (u: string) => fetch(u, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    void get('/api/settings/profile').then((j) => setProfileName(j?.profile?.display_name ?? ''));
    void get('/api/sites').then((j) => { const list = (j?.sites ?? []) as MySite[]; setSites(list); setSite(list.find((s) => s.status === 'live') ?? list[0] ?? null); setSiteCount(list.length); });
    void get('/api/bots').then((j) => setBots(j ? (j.bots as { status: string }[]).filter((b) => b.status === 'published').length : 0));
    void get('/api/xmlbots').then((j) => setXml(j ? (j.bots as { status: string }[]).filter((b) => b.status === 'published').length : 0));
    void get('/api/network').then((j) => setNetwork(j?.summary ?? null));
    // Today's markup, live from Deriv (this also records today in the daily history the owner sees).
    void get('/api/commissions?range=today').then((j) => setEarned(j?.needsScope ? 'connect' : j?.data ? Number(j.data.total_app_markup_usd ?? 0) : null));
  }, [auth.operator]);

  const steps = [
    { done: auth.accounts.length > 0, title: 'Connect your Deriv account', text: 'You log in with Deriv. We only get trade access and never see your password.' },
    { done: !!site, title: 'Create your trading site', text: 'Your brand, your colours and your own Deriv app, so the markup is paid to you.', to: '/sites/new', cta: 'Build a site' },
    { done: (bots ?? 0) + (xml ?? 0) > 0, title: 'Give your clients bots', text: 'Publish a Bot Forge bot or upload Deriv Bot XML files.', to: '/forge', cta: 'Open Bot Forge' },
    { done: (network?.people ?? 0) > 0, title: 'Bring in other mentors', text: 'Share an invite link. They get their own site, under you.', to: '/network', cta: 'Invite' },
  ];
  const done = steps.filter((s) => s.done).length;

  // The role comes from the server, so only the real owner is ever addressed as the owner.
  const derivName = useDerivName(auth.accounts[0]?.id);
  const who = auth.me?.operator.role === 'owner' ? OWNER_NAME : profileName || derivName;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="card row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: 28, fontWeight: 700 }}>{greet(who)}</h1>
          <p className="muted">Welcome back.</p>
        </div>
        {site && <a className="btn btn-primary" href={site.url} target="_blank" rel="noreferrer"><Icon.Globe /> Open {site.subdomain}.mwasya.site</a>}
      </div>

      {!auth.operator && (
        <div className="notice">
          <div className="stack" style={{ gap: 4 }}>
            <b>Finish linking your workspace</b>
            <span className="hint">Log in once more so we can save your site and bots.</span>
          </div>
          <button className="btn btn-primary" onClick={() => startLogin({ returnTo: '/app' })}>Log in again</button>
        </div>
      )}

      <Reveal className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))' }}>
        <Tile label="MARKUP · TODAY" value={earned === 'connect' ? undefined : earned === null ? '—' : usd(earned)} action={earned === 'connect' ? <Link to="/commissions" className="hint">Connect earnings →</Link> : <Link to="/commissions" className="hint">View commissions →</Link>} strong />
        <Tile label="MENTORS UNDER YOU" value={network ? String(network.people) : '—'} action={<Link to="/network" className="hint">Open network →</Link>} />
        <Tile label="YOUR SITES" value={String(siteCount)} action={<Link to="/sites" className="hint">My websites →</Link>} />
        <Tile label="SITES IN YOUR NETWORK" value={network ? String(network.sites) : '—'} />
        <Tile label="BOTS ON YOUR SITE" value={bots === null || xml === null ? '—' : String(bots + xml)} action={<Link to="/xml-bots" className="hint">XML bots →</Link>} />
      </Reveal>

      {sites.length > 0 && (
        <section className="stack" style={{ gap: 10 }}>
          <div className="row" style={{ alignItems: 'baseline', justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: 18, fontWeight: 700 }}>Your sites</h2>
            <Link to="/sites" className="hint">Manage all →</Link>
          </div>
          <Reveal className="ys">
            {sites.slice(0, 6).map((s) => (
              <article key={s.id} className="ys-card card spot" style={{ '--accent': s.accent } as React.CSSProperties}>
                <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                  {s.logoUrl ? <img className="ys-logo" src={s.logoUrl} alt="" /> : <span className="ys-logo" style={{ background: s.accent }}>{s.name.slice(0, 2).toUpperCase()}</span>}
                  <div className="stack" style={{ minWidth: 0, flex: 1 }}>
                    <b className="ys-name">{s.name}</b>
                    <a className="hint mono ys-url" href={s.url} target="_blank" rel="noreferrer">{s.url.replace('https://', '')}</a>
                  </div>
                  <span className={`badge ${s.status === 'live' ? 'badge-green' : 'badge-blue'}`}>{s.status === 'live' ? 'Live' : s.status === 'paused' ? 'Paused' : 'Draft'}</span>
                </div>
                <div className="ys-actions">
                  <a className="btn btn-primary" href={s.url} target="_blank" rel="noreferrer">Open site ↗</a>
                  <a className="btn btn-secondary" href={`/preview/${s.id}`} target="_blank" rel="noreferrer">Preview</a>
                  <button className="btn btn-ghost" onClick={() => { void navigator.clipboard?.writeText(s.url).then(() => { setCopied(s.id); setTimeout(() => setCopied(''), 1500); }); }}>{copied === s.id ? 'Copied' : 'Copy link'}</button>
                </div>
              </article>
            ))}
          </Reveal>
        </section>
      )}

      <section className="card stack" style={{ gap: 18, maxWidth: 820 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Let's get you live</h2>
          <p className="muted">{done} of {steps.length} complete</p>
        </div>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
          <span style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
        <ol className="steps">
          {steps.map((s, i) => (
            <li key={s.title} className={`step ${s.done ? 'step-done' : ''}`}>
              <span className="step-num" aria-hidden="true">{s.done ? '✓' : i + 1}</span>
              <div className="stack" style={{ gap: 4, flex: 1 }}>
                <b>{s.title}</b>
                <span className="hint">{s.text}</span>
              </div>
              {!s.done && s.to && <Link className="btn btn-secondary" to={s.to}>{s.cta} <Icon.Arrow /></Link>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function Tile({ label, value, action, strong }: { label: string; value?: string; action?: React.ReactNode; strong?: boolean }) {
  return (
    <section className="card stack spot" style={{ gap: 6, padding: 20 }}>
      <span className="hint" style={{ fontWeight: 600 }}>{label}</span>
      {value !== undefined && <b className="mono" style={{ fontSize: 28, color: strong ? 'var(--success)' : undefined }}><CountUp value={value} /></b>}
      {action}
    </section>
  );
}
