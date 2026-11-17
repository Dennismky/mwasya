import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

/** One site as /api/network/sites returns it. `url` is set only once the site is finished and open to visitors. */
export interface LinkSite { id: string; name: string; accent: string; own: boolean; mentor: string | null; logoUrl: string | null; address: string | null; url: string | null; why: string }

// EDIT HERE: how many rows each list shows before "Show all".
const FIRST_ROWS = 6;

/**
 * Under the dashboard greeting: links to my sites and to the sites of the mentors under me (owner: every site).
 * Finished sites open their real address (own domain when it is live); unfinished ones say what is missing instead,
 * so nobody is sent to a draft or a dead page.
 */
export function SiteLinks() {
  const [data, setData] = useState<{ own: LinkSite[]; network: LinkSite[] } | null>(null);
  useEffect(() => {
    let alive = true;
    void fetch('/api/network/sites', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive && j) setData({ own: j.own ?? [], network: j.network ?? [] }); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!data || (!data.own.length && !data.network.length)) return null;
  return (
    <section className="card sl2" aria-label="Site links">
      {data.own.length > 0 && <LinkList title="Your sites" sites={data.own} />}
      {data.network.length > 0 && <LinkList title="Sites of mentors under you" sites={data.network} />}
    </section>
  );
}

function LinkList({ title, sites }: { title: string; sites: LinkSite[] }) {
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState('');
  const live = sites.filter((s) => s.url).length;
  const shown = all ? sites : sites.slice(0, FIRST_ROWS);
  const copy = (s: LinkSite) => { if (!s.url) return; void navigator.clipboard?.writeText(s.url).then(() => { setCopied(s.id); setTimeout(() => setCopied(''), 1500); }); };
  return (
    <div className="sl2-group">
      <div className="sl2-head"><h2>{title}</h2><span className="hint">{live} of {sites.length} live</span></div>
      <ul className="sl2-list">
        {shown.map((s) => (
          <li key={s.id} className={`sl2-row ${s.url ? '' : 'wait'}`}>
            {s.logoUrl ? <img className="sl2-logo" src={s.logoUrl} alt="" /> : <span className="sl2-logo" style={{ background: s.accent }} aria-hidden="true">{s.name.slice(0, 2).toUpperCase()}</span>}
            <div className="sl2-text">
              <b>{s.name}{!s.own && s.mentor ? <span className="hint"> · {s.mentor}</span> : null}</b>
              {s.url
                ? <a className="mono sl2-addr" href={s.url} target="_blank" rel="noreferrer">{s.address}</a>
                : <span className="sl2-why">{s.why}</span>}
            </div>
            <div className="sl2-actions">
              {s.url ? (
                <>
                  <a className="btn btn-primary" href={s.url} target="_blank" rel="noreferrer">Open ↗</a>
                  <button className="btn btn-ghost" onClick={() => copy(s)}>{copied === s.id ? 'Copied' : 'Copy link'}</button>
                </>
              ) : s.own ? (
                <Link className="btn btn-secondary" to={`/sites/${s.id}`}>Finish setup</Link>
              ) : (
                <span className="badge badge-blue">Setting up</span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {sites.length > FIRST_ROWS && <button className="btn btn-ghost sl2-more" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${sites.length}`}</button>}
    </div>
  );
}
