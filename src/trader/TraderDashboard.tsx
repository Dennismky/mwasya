import { useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { parseDerivXml } from './xmlBot';
import { Icon } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useTrader } from './TraderApp';
import { greet, useDerivName } from '../lib/greeting';

const TILES = [
  { to: '/quick-bot', label: 'Quick Bot', icon: <Icon.Chip />, text: 'Ready-made bots', f: 'bots' },
  { to: '/free-bots', label: 'Free Bots', icon: <Icon.Code />, text: 'Deriv Bot XML files', f: 'freebots' },
  { to: '/manual', label: 'Manual Trader', icon: <Icon.Window />, text: 'Trade by hand', f: 'manual' },
  { to: '/charts', label: 'Charts', icon: <Icon.Chart />, text: 'Live prices', f: 'charts' },
  { to: '/analysis', label: 'D-Circles', icon: <Icon.Help />, text: 'Live digit circles and statistics', f: 'analysis' },
  { to: '/risk', label: 'Daily Plan', icon: <Icon.Card />, text: 'Target, stop loss and stake', f: 'risk' },
];

const TIPS_OF_DAY = [
  'Practise a new bot on Demo first. Switch accounts in the top bar.',
  'Set a stop loss you are comfortable losing before you press Run.',
  'A run stops at its take profit too. Taking profit is part of the plan.',
  'Doubling after losses can empty a balance fast. Set a Daily Plan first.',
  'Small, steady stakes last longer than big ones.',
  'Review every trade in Transactions, not just the wins.',
  'Digit stats describe the past only. Each tick is random.',
  'Take breaks. Bots keep their limits even when you step away.',
];

const FAQ = [
  ['Is my money safe here?', 'Your funds stay in your Deriv account. This site can place trades for you but can never withdraw.'],
  ['Demo or real?', 'Use the account switcher at the top. Practise on Demo first; it uses virtual money.'],
  ['How do Quick Bots stop?', 'Every bot has a take-profit and a stop-loss. Deriv stops it when either is reached, or when you press Stop.'],
  ['How do I use a Free Bot file?', 'Download the .xml file, open Deriv Bot, choose Import, and select the file.'],
];

// EDIT HERE: the Workspace design's home tiles (order, names, colours). 'f' = the site feature that must be on.
const WS_TILES: { key: string; label: string; icon: JSX.Element; hue: string; to?: string; f?: string }[] = [
  { key: 'import', label: 'Import bot', icon: <Icon.Code />, hue: '#2563EB' },
  { key: 'builder', label: 'Bot Builder', icon: <Icon.Gear />, hue: '#0EA5E9', to: '/bot-builder', f: 'bots' },
  { key: 'quick', label: 'Quick strategy', icon: <Icon.Chip />, hue: '#14B8A6', to: '/bot-builder?quick=1', f: 'bots' },
  { key: 'free', label: 'Free Bots', icon: <Icon.Code />, hue: '#F59E0B', to: '/free-bots', f: 'freebots' },
  { key: 'quickbot', label: 'Quick Bot', icon: <Icon.Chip />, hue: '#8B5CF6', to: '/quick-bot', f: 'bots' },
  { key: 'manual', label: 'Manual Trader', icon: <Icon.Window />, hue: '#E11D48', to: '/manual', f: 'manual' },
  { key: 'charts', label: 'Charts', icon: <Icon.Chart />, hue: '#16A34A', to: '/charts', f: 'charts' },
  { key: 'circles', label: 'D-Circles', icon: <Icon.Help />, hue: '#7C3AED', to: '/analysis', f: 'analysis' },
  { key: 'plan', label: 'Daily Plan', icon: <Icon.Card />, hue: '#EA580C', to: '/risk', f: 'risk' },
];

/** Workspace design: "Hello …!" and big tool tiles, like a bot workspace. Importing a file opens it in Bot Builder. */
function WorkspaceHome() {
  const { site, base } = useTrader();
  const auth = useAuth();
  const name = useDerivName(auth.accounts[0]?.id);
  const navigate = useNavigate();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const has = (f?: string) => !f || !site.features?.length || site.features.includes(f);
  const importFile = async (f: File) => {
    setError('');
    if (f.size > 2_000_000) return setError('That file is too large for a bot file.');
    try {
      const xml = await f.text();
      const b = parseDerivXml(xml, f.name);
      // Bot Builder opens the bot saved on this device: save it there, then go.
      const key = `mw_bot_${site.subdomain}`;
      localStorage.setItem(`${key}_xml`, xml);
      localStorage.setItem(`${key}_name`, JSON.stringify({ name: b.name, params: b.params, notes: b.notes }));
      navigate(`${base}/bot-builder`);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="ws-home">
      <h1 className="ws-hello">Hello {name || auth.account?.id || 'trader'}!</h1>
      <p className="ws-sub">{site.tagline || 'Import a bot from your device, build one from scratch, or start with a quick strategy.'}</p>
      <div className="ws-tiles">
        {WS_TILES.filter((t) => has(t.f)).map((t) => {
          const inner = <><span className="ws-ico" aria-hidden="true">{t.icon}</span><b>{t.label}</b></>;
          const style = { '--h': t.hue } as CSSProperties;
          return t.to
            ? <Link key={t.key} className="ws-tile" style={style} to={base + t.to}>{inner}</Link>
            : <button key={t.key} className="ws-tile" style={style} onClick={() => file.current?.click()}>{inner}</button>;
        })}
      </div>
      {error && <p className="error">{error}</p>}
      <input ref={file} type="file" accept=".xml,text/xml,application/xml" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
    </div>
  );
}

export default function TraderDashboard() {
  const { site } = useTrader();
  if (site.template === 'workspace') return <WorkspaceHome />;
  return <ClassicHome />;
}

function ClassicHome() {
  const { site, bots, xmlBots, base } = useTrader();
  const auth = useAuth();
  const name = useDerivName(auth.accounts[0]?.id);
  const has = (f: string) => !site.features?.length || site.features.includes(f);
  return (
    <div className="tp-dash">
      <section className="tp-hero">
        <h1>{greet(name)}</h1>
        <p>{site.tagline || 'Pick a ready-made bot, trade by hand, or study the market first. Everything runs on your own Deriv account.'}</p>
        <div className="tp-tiles">
          {TILES.filter((t) => has(t.f)).map((t) => (
            <Link key={t.to} to={base + t.to} className="tp-tile">
              <span className="tp-tile-icon">{t.icon}</span>
              <b>{t.label}</b>
              <span className="hint">{t.text}</span>
            </Link>
          ))}
        </div>
      </section>
      <aside className="stack" style={{ gap: 14 }}>
        <section className="card stack" style={{ gap: 8 }}>
          <b style={{ fontSize: 18 }}>Welcome to {site.name}</b>
          <span className="muted">Automated trading without coding. {bots.length} bot{bots.length === 1 ? '' : 's'} and {xmlBots.length} bot file{xmlBots.length === 1 ? '' : 's'} ready for you.</span>
        </section>
        <section className="card stack tip-card" style={{ gap: 6 }}>
          <span className="hint" style={{ fontWeight: 700, letterSpacing: '.06em' }}>TIP OF THE DAY</span>
          <span>{TIPS_OF_DAY[Math.floor(Date.now() / 864e5) % TIPS_OF_DAY.length]}</span>
        </section>
        <section className="card stack" style={{ gap: 8 }}>
          <b>Get started</b>
          <ol className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
            <li>Switch to your <b>Demo</b> account.</li>
            <li>Open <Link to={`${base}/quick-bot`}>Quick Bot</Link> and run a bot.</li>
            <li>Review the results, then decide when to trade live.</li>
          </ol>
        </section>
        {has('learn') && <section className="card stack" style={{ gap: 4 }}>
          <b>Quick answers</b>
          {FAQ.map(([q, a]) => (
            <details key={q} className="tp-faq"><summary>{q}</summary><p className="hint">{a}</p></details>
          ))}
        </section>}
      </aside>
    </div>
  );
}
