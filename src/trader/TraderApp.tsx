import { brandInk, brandNeon, onBrand } from '../lib/brandText';
import { SocialLinks } from '../components/Socials';
import type { Socials } from '../shared/socials';
import { Suspense, lazy, useEffect, useRef, useState, type CSSProperties, type ReactNode, useLayoutEffect } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate, useOutletContext, Outlet } from 'react-router-dom';
import { Icon } from '../components/ui';
import { ToTop } from '../components/motion';
import { AccountSwitcher } from './AccountSwitcher';
import { Cashier } from './Cashier';
import { Bell } from './Bell';
import { Floating } from '../components/Floating';
import { RunPanel } from './RunPanel';
import { checkMarkets } from './ticks';
import { RealCelebration } from './RealCelebration';
import { PageBoundary } from '../components/PageBoundary';
import { useBotEngine } from './botEngine';
import { AuthProvider, PreviewAuthProvider, markSeen, useAuth } from '../lib/auth';
import { reloadTenant, type Announcement, type PublishedBot, type SiteBranding, type SiteVideo } from '../lib/tenant';
import { useBotRunner } from '../lib/useBotRunner';
import { runPnL } from '../lib/autoTrade';
import Analysis from './Analysis';
import Signals from './Signals';
import Scanner from './Scanner';
import Tutorials from './Tutorials';
const Charts = lazy(() => import('./Charts'));
import FreeBots from './FreeBots';
import ManualTrader from './ManualTrader';
import QuickBot from './QuickBot';
import RiskCalculator from './RiskCalculator';
import TraderDashboard from './TraderDashboard';
import BotBuilder from './BotBuilder';
import { Ticker } from './Ticker';
import { AppLoader, Loader } from '../components/Loader';
import { preloadEditor, whenIdle } from './botFiles';

export interface XmlBotLite { id: string; name: string; description: string }
export interface TraderCtx {
  site: SiteBranding;
  bots: PublishedBot[];
  xmlBots: XmlBotLite[];
  /** The mentor's tutorial videos (YouTube). */
  videos: SiteVideo[];
  runner: ReturnType<typeof useBotRunner>;
  /** The bot engine lives here so a bot keeps running on every page, and every tool logs to one Journal. */
  bot: ReturnType<typeof useBotEngine>;
  /** Light or dark, as the client chose (starts from the mentor's theme). */
  dark: boolean;
  /** Stop the bot (after its open trade) when the client leaves Bot Builder or the browser tab. */
  autoStop: boolean;
  setAutoStop: (on: boolean) => void;
  /** Where the trading site is mounted: '/app' on a live site, '/preview/<id>' in the studio preview. */
  base: string;
  preview: boolean;
  /** Opens Summary / Transactions / Journal (a sheet on phones). */
  openResults?: () => void;
}
export const useTrader = () => useOutletContext<TraderCtx>();

/** `short` = label in the phone bottom bar; `primary` tabs sit in that bar, the rest go under "More". */
// EDIT HERE: client site tabs (order, names, icons). 'feature' must match an id in src/shared/templates.ts SITE_FEATURES.
const TABS: { to: string; label: string; short: string; icon: ReactNode; end?: boolean; feature?: string; primary?: boolean }[] = [
  { to: '', label: 'Dashboard', short: 'Home', icon: <Icon.Chart />, end: true, primary: true },
  { to: '/bot-builder', label: 'Bot Builder', short: 'Builder', icon: <Icon.Gear />, feature: 'bots' },
  { to: '/quick-bot', label: 'Quick Bot', short: 'Bots', icon: <Icon.Chip />, feature: 'bots', primary: true },
  { to: '/manual', label: 'Manual Trader', short: 'Trade', icon: <Icon.Window />, feature: 'manual', primary: true },
  { to: '/free-bots', label: 'Free Bots', short: 'Free Bots', icon: <Icon.Code />, feature: 'freebots' },
  { to: '/charts', label: 'Charts', short: 'Charts', icon: <Icon.Chart />, feature: 'charts' },
  { to: '/signals', label: 'Signals', short: 'Signals', icon: <Icon.Chip />, feature: 'analysis' },
  { to: '/scanner', label: 'AI Scanner', short: 'Scanner', icon: <Icon.Globe />, feature: 'analysis' },
  { to: '/analysis', label: 'D-Circles', short: 'D-Circles', icon: <Icon.Help />, feature: 'analysis' },
  { to: '/risk', label: 'Daily Plan', short: 'Plan', icon: <Icon.Gear />, feature: 'risk' },
  { to: '/tutorials', label: 'Tutorials', short: 'Learn', icon: <Icon.Help />, feature: 'learn' },
];

/** `/app/*` on <brand>.mwasya.site — the client trading platform. */
export default function TraderApp({ site, bots, xmlBots, base = '/app', preview = false }: { site: SiteBranding; bots: PublishedBot[]; xmlBots: XmlBotLite[]; base?: string; preview?: boolean }) {
  const Provider = preview ? PreviewAuthProvider : AuthProvider;
  return (
    <Provider>
      <Routes>
        <Route element={<Shell site={site} initialBots={bots} initialXml={xmlBots} base={base} preview={preview} />}>
          <Route index element={<TraderDashboard />} />
          <Route path="bot-builder" element={<BotBuilder />} />
          <Route path="free-bots" element={<FreeBots />} />
          <Route path="quick-bot" element={<QuickBot />} />
          <Route path="manual" element={<ManualTrader />} />
          <Route path="charts" element={<Suspense fallback={<Loader full={false} label="Loading chart" mark={site.name.slice(0, 2).toUpperCase()} logoUrl={site.logoUrl} />}><Charts /></Suspense>} />
          <Route path="analysis" element={<Analysis />} />
          <Route path="signals" element={<Signals />} />
          <Route path="scanner" element={<Scanner />} />
          <Route path="tutorials" element={<Tutorials />} />
          <Route path="risk" element={<RiskCalculator />} />
          {/* Reports was removed: old links land on the dashboard. */}
          <Route path="reports" element={<Navigate to={base} replace />} />
          <Route path="*" element={<Navigate to={base} replace />} />
        </Route>
      </Routes>
    </Provider>
  );
}

function Shell({ site, initialBots, initialXml, base, preview }: { site: SiteBranding; initialBots: PublishedBot[]; initialXml: XmlBotLite[]; base: string; preview: boolean }) {
  const auth = useAuth();
  const [bots, setBots] = useState(initialBots);
  const [xmlBots, setXmlBots] = useState(initialXml);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [videos, setVideos] = useState<SiteVideo[]>([]);
  const [socials, setSocials] = useState<Socials>({});
  const [menu, setMenu] = useState(false);
  const [more, setMore] = useState(false);
  // Phones with the top bar: keep the open page's tab in view (centred) after every page change.
  const navRef = useRef<HTMLElement>(null);
  const [disclaimer, setDisclaimer] = useState(false);
  const [cashier, setCashier] = useState(() => new URLSearchParams(window.location.search).get('cashier') === '1');
  useEffect(() => { if (cashier && window.location.search.includes('cashier=1')) window.history.replaceState(null, '', window.location.pathname); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [notice, setNotice] = useState('');
  const location = useLocation();
  useEffect(() => {
    const nav = navRef.current, on = nav?.querySelector<HTMLElement>('.tp-tab.active');
    if (nav && on && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2, behavior: 'smooth' });
  }, [location.pathname, auth.status]);
  useEffect(() => { setMore(false); setMenu(false); }, [location.pathname]);

  const resetDemo = async () => {
    setMenu(false);
    if (!auth.account?.isVirtual || preview) return;
    const r = await fetch('/api/deriv/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ action: 'reset_demo', accountId: auth.account.id }) });
    setNotice(r.ok ? 'Demo balance reset.' : r.status === 429 ? 'Too many resets. Try again later.' : 'Could not reset the demo balance.');
    if (r.ok) auth.refreshBalance();
    setTimeout(() => setNotice(''), 4000);
  };
  // Speed: once the site has opened, fetch Bot Builder and the chart in the background so those pages open at once.
  useEffect(() => { whenIdle(() => { void preloadEditor(); void import('./Charts'); }); }, []);
  // Markets Deriv has removed drop out of every menu (checked once per visit, see ticks.ts).
  useEffect(() => { void checkMarkets(); }, []);
  const runner = useBotRunner(auth.account?.id, auth.expire, auth.refreshBalance);
  const bot = useBotEngine(auth.account?.id, auth.account?.currency ?? 'USD', auth.refreshBalance);
  // A running bot counts as activity: the 1-hour refresh / Demo switch (lib/auth.tsx) never interrupts it.
  useEffect(() => {
    if (bot.state === 'idle') return;
    markSeen();
    const t = setInterval(markSeen, 30_000);
    return () => { clearInterval(t); markSeen(); };
  }, [bot.state]);
  // Phones and small screens start with the results card minimised; a client's own choice is remembered.
  const [panelOpen, setPanelOpen] = useState(() => { const saved = localStorage.getItem('mw_panel'); return saved === null ? window.innerWidth > 1000 : saved !== '0'; });
  // EDIT HERE: below this width the results card is a sheet over the page (same width as in styles.css).
  const PHONE = 1000;
  const togglePanel = (o: boolean) => {
    setPanelOpen(o); localStorage.setItem('mw_panel', o ? '1' : '0');
    if (window.innerWidth > PHONE) return;
    // Phones: opening adds a step to the browser history, so the phone's Back button closes the sheet (not the page).
    const marked = (history.state as { rp?: boolean } | null)?.rp;
    if (o && !marked) history.pushState({ ...(history.state ?? {}), rp: true }, '');
    else if (!o && marked) history.back();
  };
  useEffect(() => {
    const onBack = () => { if (!(history.state as { rp?: boolean } | null)?.rp) { setPanelOpen(false); localStorage.setItem('mw_panel', '0'); } };
    addEventListener('popstate', onBack);
    // Opened at load (remembered from last time): Back should still close it first.
    if (panelOpen && window.innerWidth <= PHONE && !(history.state as { rp?: boolean } | null)?.rp) history.pushState({ ...(history.state ?? {}), rp: true }, '');
    return () => removeEventListener('popstate', onBack);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Phones: when a bot starts, the results sheet folds down to the slim bar, so the page stays in view
  // (the bar shows the live profit; a tap opens Summary / Transactions / Journal again).
  const wasState = useRef(bot.state);
  useEffect(() => {
    if (wasState.current === 'idle' && bot.state === 'running' && panelOpen && window.innerWidth <= 700) togglePanel(false);
    wasState.current = bot.state;
  }, [bot.state]); // eslint-disable-line react-hooks/exhaustive-deps
  // Daily Plan does not trade, and Manual Trader has its own trade panel on the right (like a trading terminal), so the results panel stays out of the way there.
  const noPanel = /\/(manual|risk)$/.test(location.pathname);
  const showPanel = panelOpen && !noPanel;
  // Bot Builder and Quick Bot have their own Run button: the shared Run (bottom bar, status bar) steps aside there.
  const ownRun = /\/(bot-builder|quick-bot)$/.test(location.pathname);
  // The "Stop when I leave" switch was removed: a bot keeps running when the client changes page or tab (like Deriv Bot).
  // EDIT HERE: set to true to stop bots again when the client leaves the page / tab.
  const autoStop = false;
  const setAutoStop = (_on: boolean) => undefined;
  const botRef = useRef(bot);
  botRef.current = bot;
  // Security: stop when the browser tab is hidden (another tab, minimised, phone locked)…
  useEffect(() => {
    if (!autoStop) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden' && botRef.current.state === 'running') {
        botRef.current.log('info', 'You left this page, so the bot is stopping after its open trade.');
        botRef.current.stop();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [autoStop]);
  // …and when the client leaves the page the bot was started on (moving between Bot Builder and Quick Bot is fine).
  // A bot started from the results panel on D-Circles keeps running while the client stays on D-Circles.
  const BOT_PAGES = /\/(bot-builder|quick-bot)$/;
  const startedOn = useRef<string | null>(null);
  useEffect(() => {
    if (bot.state === 'running' && startedOn.current === null) startedOn.current = location.pathname;
    if (bot.state === 'idle') startedOn.current = null;
  }, [bot.state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const from = startedOn.current;
    if (!autoStop || botRef.current.state !== 'running' || !from || from === location.pathname) return;
    if (BOT_PAGES.test(from) && BOT_PAGES.test(location.pathname)) return;
    botRef.current.log('info', 'You left the page the bot was started on, so it is stopping after its open trade.');
    botRef.current.stop();
  }, [location.pathname, autoStop]); // eslint-disable-line react-hooks/exhaustive-deps

  // Run from the results panel (any page): the bot last set up in Bot Builder, saved on this device.
  const navigate = useNavigate();
  const runSaved = () => {
    const xml = localStorage.getItem(`mw_bot_${site.subdomain}_xml`);
    if (!xml) { navigate(`${base}/bot-builder`); return; }
    startedOn.current = location.pathname;
    void bot.runXml(xml);
  };
  const savedBotName = (() => { try { return (JSON.parse(localStorage.getItem(`mw_bot_${site.subdomain}_name`) ?? 'null') as { name?: string } | null)?.name ?? null; } catch { return null; } })();
  const modeKey = `mw_mode_${site.subdomain}`;
  const [mode, setMode] = useState<'dark' | 'light'>(() => (localStorage.getItem(modeKey) === 'dark' || localStorage.getItem(modeKey) === 'light' ? localStorage.getItem(modeKey) as 'dark' | 'light' : site.theme === 'dark' ? 'dark' : 'light'));
  const toggleMode = () => setMode((m) => { const n = m === 'dark' ? 'light' : 'dark'; localStorage.setItem(modeKey, n); return n; });
  const dark = mode === 'dark';
  // The client site's own switch decides the page's mode, even inside the studio preview when the studio is set to dark.
  // The studio's own mode comes back when the preview closes.
  useLayoutEffect(() => {
    const html = document.documentElement;
    const before = html.getAttribute('data-theme');
    html.setAttribute('data-theme', dark ? 'dark' : 'light');
    return () => { if (before === null) html.removeAttribute('data-theme'); else html.setAttribute('data-theme', before); };
  }, [dark]);
  // Older sites have no feature list yet: show everything.
  const has = (f?: string) => !f || !site.features?.length || site.features.includes(f);
  const tabs = TABS.filter((t) => has(t.feature));
  // Phones: the mentor's choice (Design step on Mwasya) of a scrolling top bar of pages instead of the ☰ menu.
  // The Workspace design always uses the top bar of pages.
  const workspace = site.template === 'workspace';
  const tabsBar = workspace || Boolean(site.features?.includes('navtabs'));

  // Preview: the mentor sees their own announcements under the bell.
  useEffect(() => {
    if (!preview) return;
    const id = base.split('/').pop();
    fetch(`/api/sites/${id}/announcements`, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { announcements: [] })).then((j) => setAnnouncements(j.announcements ?? [])).catch(() => undefined);
    fetch(`/api/sites/${id}/videos`, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { videos: [] })).then((j) => setVideos(j.videos ?? [])).catch(() => undefined);
    fetch(`/api/sites/${id}/socials`, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { socials: {} })).then((j) => setSocials(j.socials ?? {})).catch(() => undefined);
  }, [preview, base]);
  useEffect(() => {
    if (preview) return; // the studio already passed this site's bots
    const load = () => reloadTenant().then((t) => {
      if (t.kind === 'site') { setBots(t.bots); setXmlBots(t.xmlBots ?? []); setAnnouncements(t.announcements ?? []); setVideos(t.videos ?? []); setSocials(t.socials ?? {}); }
      // The owner was suspended while clients had the site open: reload, and the site only shows its loading screen.
      if (t.kind === 'held') window.location.reload();
    }).catch(() => undefined);
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [preview]);

  if (auth.status === 'signed-out') return <Navigate to="/" replace state={{ from: '/app', error: auth.error }} />;
  if (auth.status === 'checking') return <Loader label={`Opening ${site.name}`} mark={site.name.slice(0, 2).toUpperCase()} logoUrl={site.logoUrl} accent={site.accent} dark={dark} />;

  const account = auth.account;
  const live = Object.values(runner.runs).filter((r) => r.status !== 'stopped');
  const livePnl = live.reduce((s, r) => s + runPnL(r), 0);
  // Text stays visible whatever colour the mentor picks: see lib/brandText.ts.
  const style = { '--primary': site.accent, '--primary-hover': site.accent, '--accent': site.accent, '--on-accent': onBrand(site.accent), '--accent-ink': brandInk(site.accent, dark), '--accent-neon': brandNeon(site.accent),
    // The mentor's extra colours (Colours step); each falls back to the design's own when not picked.
    ...(site.palette?.bg ? { '--ws-bg': site.palette.bg } : {}), ...(site.palette?.bar ? { '--ws-bar': site.palette.bar } : {}),
    ...(site.palette?.cta ? { '--ws-cta': site.palette.cta, '--on-cta': onBrand(site.palette.cta) } : {}) } as CSSProperties;

  return (
    <div className={`tp tpl-${site.template ?? 'bothub'} tp-l-${site.layout ?? 'classic'} ${tabsBar ? 'tp-m-tabs' : ''} ${dark ? 'tp-dark' : ''}`} style={style} data-theme={dark ? 'dark' : undefined}>
      <header className="tp-head">
        <button className="tp-burger" aria-label="Menu" aria-expanded={more} onClick={() => setMore((m) => !m)}>☰</button>
        {site.logoUrl ? <img className="brand-mark" src={site.logoUrl} alt="" style={{ objectFit: "cover" }} /> : <span className="brand-mark" style={{ background: site.accent }}>{site.name.charAt(0).toUpperCase()}</span>}
        <div className="stack" style={{ lineHeight: 1.1 }}>
          <b style={{ fontSize: 16 }}>{site.name}</b>
          <span className="hint" style={{ fontSize: 10, letterSpacing: '.08em' }}>{site.subdomain.toUpperCase()}</span>
        </div>
        <span style={{ flex: 1 }} />
        {has("deposit") && <button className="btn tp-deposit tp-cashier" onClick={() => setCashier(true)}>{workspace ? 'Deposit' : 'Cashier'}</button>}
        <button className={`tp-switch ${dark ? 'on' : ''}`} role="switch" aria-checked={dark} onClick={toggleMode} aria-label="Dark mode" title={dark ? 'Switch to light mode' : 'Switch to dark mode'}>
          <span className="tp-switch-sky" aria-hidden="true"><i /><i /><i /></span>
          <span className="tp-switch-knob" aria-hidden="true"><i /><i /></span>
        </button>
        <AccountSwitcher preview={preview} onResetDemo={resetDemo} />
        <div style={{ position: 'relative' }}>
          <button className="btn btn-ghost tp-user" aria-label="Account menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <Icon.Users />
          </button>
          {menu && (
            <div className="tp-menu" role="menu">
              <span className="hint mono" style={{ padding: '6px 10px' }}>{account?.id}</span>
              {/* EDIT HERE: where the mentor's socials sit in the top-right menu. */}
              <SocialLinks socials={socials} />
              {account?.isVirtual && !preview && <button role="menuitem" onClick={resetDemo}><Icon.Coin /> Reset demo balance</button>}
              <button role="menuitem" onClick={() => { setMenu(false); setDisclaimer(true); }}><Icon.Shield /> Risk disclaimer</button>
              <button role="menuitem" onClick={auth.signOut}><Icon.Logout /> Log out</button>
            </div>
          )}
        </div>
      </header>

      {/* Laptop/tablet: every tab fits the width, no sideways scrolling. Phones use the bottom bar instead. */}
      <nav className="tp-nav" aria-label="Trading tools" ref={navRef}>
        {tabs.map((t) => (
          <NavLink key={t.to} to={base + t.to} end={t.end} className={({ isActive }) => `tp-tab ${isActive ? 'active' : ''}`} title={t.label}>
            {t.icon}<span>{t.label}</span>
          </NavLink>
        ))}
      </nav>
      {has("charts") && <Ticker />}

      <main className={`tp-main tp-fit ${showPanel ? 'with-panel' : ''}`}>
        <div className="tp-page">
        {notice && <div className="tp-preview" role="status">{notice}</div>}
        {preview && <div className="tp-preview"><b>Client preview.</b> This is exactly what your clients see. Prices and charts are live; trading is off until a client logs in on your deployed site.</div>}
        {/* Real account: no standing banner; switching to Real shows a short celebration instead (RealCelebration). */}
          <RealCelebration accountId={auth.account?.id} isReal={!!auth.account && !auth.account.isVirtual} />
          <PageBoundary resetKey={location.pathname}><Outlet context={{ site, bots, xmlBots, videos, runner, bot, dark, autoStop, setAutoStop, base, preview, openResults: () => togglePanel(true) } satisfies TraderCtx} /></PageBoundary>
        </div>
        {noPanel ? null : panelOpen
          ? <>
              {/* Phones: tapping the dimmed page above the sheet closes it. */}
              <button className="rp-scrim" aria-label="Close results" tabIndex={-1} onClick={() => togglePanel(false)} />
              <RunPanel bot={bot} currency={auth.account?.currency ?? 'USD'} onCollapse={() => togglePanel(false)}
                onRun={preview || !auth.account ? undefined : runSaved} botName={savedBotName} />
            </>
          : <>
              <button className="rp-open" aria-label="Show results panel" title="Results" onClick={() => togglePanel(true)}>«<span>Results</span></button>
              {/* EDIT HERE: phones and small screens: the minimised results card, a slim bar in the page (green Stopped, red Bot running). */}
              <div className="rp-mini">
                {/* Phones: Run (green) / Stop (glowing red) is a shortcut on every page; the ▴ button beside it is separate
                    and only opens Summary / Transactions / Journal. Bot Builder has its own Run bar, so only ▴ shows there. */}
                {!ownRun && (bot.state === 'idle'
                  ? <button className="rp-go" disabled={preview || !auth.account} onClick={runSaved} title={savedBotName ? `Run ${savedBotName}` : 'Set up a bot in Bot Builder'}>
                      <span className="rp-play" aria-hidden="true" />Run
                    </button>
                  : <button className="rp-go running" disabled={bot.state === 'stopping'} onClick={bot.stop} title="Stops after the open trade finishes">
                      <span className="rp-go-dot" aria-hidden="true" />{bot.state === 'stopping' ? 'Stopping…' : '■ Stop'}
                    </button>)}
                {/* Workspace design: the bot's state beside Run, in the bottom bar. */}
                <span className={`rp-status ${bot.state !== 'idle' ? 'on' : ''}`} aria-live="polite">{bot.state === 'idle' ? 'Bot is not running' : bot.state === 'stopping' ? 'Bot is stopping…' : 'Bot is running'}</span>
                <button className={`rp-up ${bot.summary.runs ? 'pnl' : ''} ${bot.summary.pnl > 0 ? 'up' : bot.summary.pnl < 0 ? 'down' : ''}`} aria-label="Open Summary, Transactions and Journal" title="Results" onClick={() => togglePanel(true)}>
                  {/* EDIT HERE: once there are trades, the button shows the live profit / loss. */}
                  {bot.summary.runs ? <span className="mono">{bot.summary.pnl >= 0 ? '+' : ''}{bot.summary.pnl.toFixed(2)}</span> : null}▴
                </button>
                {/* Desktop: while a bot runs, a small Stop sits next to the Results tab (any page, e.g. D-Circles). */}
                {bot.state !== 'idle' && !ownRun && (
                  <button className="rp-bar-stop" disabled={bot.state === 'stopping'} onClick={bot.stop} title="Stops after the open trade finishes">
                    {bot.state === 'stopping' ? 'Stopping…' : '■ Stop'}
                  </button>
                )}
              </div>
            </>}
      </main>
      <ToTop target=".tp-page" />
      {/* Page switches (1.3 s) and no internet: the ripple loader with this site's own logo. */}
      <AppLoader brand={{ mark: site.name.slice(0, 2).toUpperCase(), logoUrl: site.logoUrl }} />

      <footer className="tp-foot">
        <span className="tp-status">
          {/* EDIT HERE: Run / Stop beside "Connected" whenever the results card is closed (Bot Builder has its own Run bar). */}
          {!showPanel && !ownRun && (bot.state === 'idle'
            ? <button className="tp-foot-run" disabled={preview || !auth.account} onClick={runSaved} title={savedBotName ? `Run ${savedBotName}` : 'Set up a bot in Bot Builder'}><span className="rp-play" aria-hidden="true" />Run</button>
            : <button className="tp-foot-run stop" disabled={bot.state === 'stopping'} onClick={bot.stop} title="Stops after the open trade finishes">{bot.state === 'stopping' ? 'Stopping…' : '■ Stop'}</button>)}

          {live.length > 0
            ? <><span className="dot dot-real pulse" /> {live.length} bot{live.length > 1 ? 's' : ''} running · <b className="mono" style={{ color: livePnl >= 0 ? 'var(--success)' : 'var(--danger)' }}>{livePnl >= 0 ? '+' : ''}{livePnl.toFixed(2)}</b></>
            : preview ? <><span className="dot dot-demo" /> Preview</> : <><span className={`dot ${runner.conn === 'ready' ? 'dot-real' : 'dot-demo'}`} /> {runner.conn === 'ready' ? 'Connected' : 'Connecting…'}</>}
        </span>
        <Clock />
      </footer>

      {/* Phones: ☰ opens this drawer from the left with every tool and account action. */}
      {more && <button className="tp-scrim" aria-label="Close menu" onClick={() => setMore(false)} />}
      <aside className={`tp-drawer ${more ? 'open' : ''}`} aria-label="Menu" aria-hidden={!more}>
        <div className="tp-drawer-head">
          {site.logoUrl ? <img className="brand-mark" src={site.logoUrl} alt="" style={{ objectFit: 'cover' }} /> : <span className="brand-mark" style={{ background: site.accent }}>{site.name.charAt(0).toUpperCase()}</span>}
          <b>{site.name}</b>
          <button className="tp-drawer-x" aria-label="Close menu" onClick={() => setMore(false)}>✕</button>
        </div>
        <nav className="tp-drawer-nav">
          {tabs.map((t) => (
            <NavLink key={t.to} to={base + t.to} end={t.end} tabIndex={more ? 0 : -1} className={({ isActive }) => `tp-drawer-link ${isActive ? 'on' : ''}`} onClick={() => setMore(false)}>{t.icon}<span>{t.label}</span></NavLink>
          ))}
        </nav>
        <div className="tp-drawer-foot">
          {has('deposit') && (
            <div className="row" style={{ gap: 8 }}>
              <button className="btn tp-deposit" style={{ flex: 1 }} tabIndex={more ? 0 : -1} onClick={() => { setMore(false); setCashier(true); }}>Deposit</button>
              <button className="btn tp-withdraw" style={{ flex: 1 }} tabIndex={more ? 0 : -1} onClick={() => { setMore(false); setCashier(true); }}>Withdraw</button>
            </div>
          )}
          <span className="tp-status" style={{ justifyContent: 'flex-start' }}>
            {live.length > 0
              ? <><span className="dot dot-real pulse" /> {live.length} bot{live.length > 1 ? 's' : ''} running · <b className="mono" style={{ color: livePnl >= 0 ? 'var(--success)' : 'var(--danger)' }}>{livePnl >= 0 ? '+' : ''}{livePnl.toFixed(2)}</b></>
              : <><span className={`dot ${runner.conn === 'ready' || preview ? 'dot-real' : 'dot-demo'}`} /> {preview ? 'Preview' : runner.conn === 'ready' ? 'Connected' : 'Connecting…'}</>}
          </span>
          <SocialLinks socials={socials} className="tp-drawer-link" tabIndex={more ? 0 : -1} />
          <button className="tp-drawer-link" tabIndex={more ? 0 : -1} onClick={() => { setMore(false); setDisclaimer(true); }}><Icon.Shield /><span>Risk disclaimer</span></button>
          {!preview && <button className="tp-drawer-link" tabIndex={more ? 0 : -1} onClick={auth.signOut}><Icon.Logout /><span>Log out</span></button>}
        </div>
      </aside>

      <Bell items={announcements} siteKey={site.subdomain} siteName={site.name} />
      <Floating id="risk" start={{ left: 18, bottom: 52 }} onTap={() => setDisclaimer(true)} label="Risk disclaimer" className="fl-risk"><span aria-hidden="true" className="fl-risk-i">!</span><span className="fl-risk-t">Risk disclaimer</span></Floating>
      {cashier && <Cashier preview={preview} onClose={() => setCashier(false)} />}
      {disclaimer && (
        <div className="tp-modal" role="dialog" aria-modal="true" aria-labelledby="rd-title" onClick={() => setDisclaimer(false)}>
          <div className="card stack" style={{ gap: 12, maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <h2 id="rd-title" style={{ fontSize: 20, fontWeight: 700 }}>Risk Disclaimer</h2>
            {/* EDIT HERE: risk disclaimer wording shown on every client site (popup). */}
            <p>Trading derivatives involves risk. Options, multipliers and other Deriv products are complex instruments and may not suit every trader.</p>
            <p>Bots and signals follow the rules you set; they do not guarantee outcomes, and past performance does not indicate future results. We recommend practising on a demo account and setting clear limits before trading live.</p>
            <p className="hint">{site.name} is built on the Deriv API. Your funds stay in your Deriv account; this site can trade but can never withdraw.</p>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => setDisclaimer(false)}>I understand</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return <span className="mono tp-clock">{now.toISOString().slice(0, 19).replace('T', ' ')} GMT</span>;
}
