import { useEffect, useState, type CSSProperties } from 'react';
import BotLogo, { botHue } from '../components/BotLogo';
import { Icon } from '../components/ui';
import { fetchBotXml, preloadEditor, whenIdle } from './botFiles';
import { Link } from 'react-router-dom';
import { useTrader } from './TraderApp';

/** Bots the mentor published. Clients load them into Bot Builder (no file downloads on client sites). */
export default function FreeBots() {
  const { xmlBots, base, site } = useTrader();
  // Same rule as the rest of the site: no feature list means every feature is on.
  const builder = !site.features?.length || site.features.includes('bots');
  // Fetch every bot file (and the builder) quietly in the background, so "Load in Bot Builder" opens at once.
  const ids = xmlBots.map((x) => x.id).join(',');
  const [q, setQ] = useState('');
  const shown = xmlBots.filter((x) => !q.trim() || x.name.toLowerCase().includes(q.trim().toLowerCase()));
  useEffect(() => { if (builder && ids) whenIdle(() => { void preloadEditor(); ids.split(',').forEach((id) => fetchBotXml(id).catch(() => undefined)); }); }, [ids, builder]);
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700 }}>Free Bots</h1>
        <p className="muted">Load a bot into Bot Builder, set its values, and run it on Demo first.</p>
        {xmlBots.length > 0 && (
          <div className="fb-find">
            <label className="fb-search"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><input type="search" placeholder="Search free bots…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search free bots" /></label>
            <span className="fb-chip on">All bots <b>{xmlBots.length}</b></span>
          </div>
        )}
      </div>
      {xmlBots.length === 0 ? <section className="card empty-state"><span className="empty-ico" aria-hidden="true">{"</>"}</span><b>No bot files yet</b><p className="muted">Ready-made bots will appear here. Meanwhile, build one in Bot Builder or try a Quick Bot.</p></section> : (
        <div className="fb-grid">
          {shown.length === 0 && <p className="muted">No bot matches "{q}".</p>}
          {shown.map((x, i) => (
            <article key={x.id} className="fb-card" style={{ '--h': botHue(x.id) } as CSSProperties}>
              <div className="fb-stage">
                <span className="fb-num">#{String(i + 1).padStart(2, '0')}</span>
                <span className="fb-tag">Free</span>
                <BotLogo seed={x.id} size={92} />
              </div>
              <h2>{x.name}</h2>
              {x.description && <p className="hint">{x.description}</p>}
              <div className="fb-actions">
                {builder && <Link className="btn btn-primary" to={`${base}/bot-builder?bot=${x.id}`}><Icon.Chip /> {site.template === 'workspace' ? 'Load bot' : 'Load in Bot Builder'}</Link>}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
