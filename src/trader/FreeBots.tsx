import { useEffect, type CSSProperties } from 'react';
import BotLogo, { botHue } from '../components/BotLogo';
import { Icon } from '../components/ui';
import { fetchBotXml, preloadEditor, whenIdle } from './botFiles';
import { Link } from 'react-router-dom';
import { useTrader } from './TraderApp';

/** Deriv Bot XML files the mentor published. Download, then Import in Deriv Bot. */
export default function FreeBots() {
  const { xmlBots, base, site } = useTrader();
  // Same rule as the rest of the site: no feature list means every feature is on.
  const builder = !site.features?.length || site.features.includes('bots');
  // Fetch every bot file (and the builder) quietly in the background, so "Load in Bot Builder" opens at once.
  const ids = xmlBots.map((x) => x.id).join(',');
  useEffect(() => { if (builder && ids) whenIdle(() => { void preloadEditor(); ids.split(',').forEach((id) => fetchBotXml(id).catch(() => undefined)); }); }, [ids, builder]);
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700 }}>Free Bots</h1>
        <p className="muted">Load a bot into Bot Builder, set its values, and run it on Demo first.</p>
      </div>
      {xmlBots.length === 0 ? <section className="card empty-state"><span className="empty-ico" aria-hidden="true">{"</>"}</span><b>No bot files yet</b><p className="muted">Ready-made bots will appear here. Meanwhile, build one in Bot Builder or try a Quick Bot.</p></section> : (
        <div className="fb-grid">
          {xmlBots.map((x, i) => (
            <article key={x.id} className="fb-card" style={{ '--h': botHue(x.id) } as CSSProperties}>
              <div className="fb-stage">
                <span className="fb-num">#{String(i + 1).padStart(2, '0')}</span>
                <span className="fb-tag">Free</span>
                <BotLogo seed={x.id} size={92} />
              </div>
              <h2>{x.name}</h2>
              {x.description && <p className="hint">{x.description}</p>}
              <div className="fb-actions">
                {builder && <Link className="btn btn-primary" to={`${base}/bot-builder?bot=${x.id}`}><Icon.Chip /> Load in Bot Builder</Link>}
                <a className="btn btn-secondary" href={`/api/xmlbots/download?id=${x.id}`}><Icon.Download /> Download .xml</a>
              </div>
            </article>
          ))}
        </div>
      )}
      <a className="btn btn-secondary" style={{ alignSelf: 'flex-start' }} href="https://app.deriv.com/bot" target="_blank" rel="noreferrer">Open Deriv Bot ↗</a>
    </div>
  );
}
