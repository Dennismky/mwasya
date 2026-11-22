import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { confirm3d, toast } from '../components/motion';
import { PREVIEW_ACCOUNT_ID, useAuth } from '../lib/auth';
import { MENU, configToXml } from './blocks';
import type { EditorApi } from './BlockEditor';
import { DEFAULT_CONFIG, type BotConfig } from './botEngine';
import { useTrader } from './TraderApp';
import { TRADE_PREDICTION, parseDerivXml, setXmlPrediction, setXmlSymbol, setXmlVariable, xmlSymbol, type LoadedBot } from './xmlBot';
import { BOT_MARKETS, isBotMarket, marketOfSymbol, useMarket } from './market';
import { fetchBotXml, preloadEditor } from './botFiles';
import { isRemovedMarket, symbolName } from './ticks';
import { CONTRACTS, Field, StrategyFields, strategyProblems } from './StrategyForm';
import { contractClash } from './xmlRunner';

/** Contract type and a Purchase block that disagree (a copy saved before they were kept in step), or null. */
const clashOf = (xml: string) => { try { return contractClash(new DOMParser().parseFromString(xml, 'text/xml')); } catch { return null; } };
const contractLabel = (id: string) => CONTRACTS.find((x) => x.id === id)?.label ?? id;

const BlockEditor = lazy(() => preloadEditor() as Promise<typeof import('./BlockEditor')>);
/** The bot always trades the site-wide market (the one the client analyses), when it is a Volatility index. */
const onMarket = (xml: string, market: string) => (isBotMarket(market) ? setXmlSymbol(xml, market, marketOfSymbol(market)) : xml);

/** `fixed`: a mentor's free bot. The client edits its values only (see BlockEditor). */
type Meta = Pick<LoadedBot, 'name' | 'params' | 'notes'> & { fixed?: boolean };

/** Bot Builder: blocks menu (left) · toolbar + workspace (centre) · Summary / Transactions / Journal (right) · Run bar. */
export default function BotBuilder() {
  const { site, xmlBots, bot, base, openResults } = useTrader();
  // Left column (desktop): the Blocks menu can fold away; the search finds blocks by name.
  const [blocksOpen, setBlocksOpen] = useState(true);
  const [blockQuery, setBlockQuery] = useState('');
  const has = (f: string) => !site.features?.length || site.features.includes(f);
  const findBlocks = (q: string) => {
    setBlockQuery(q);
    const t = q.trim().toLowerCase().replace(/\s+/g, '_');
    if (!t) { editor.current?.openMenu(-1); return; }
    const types = MENU.flatMap((m) => m.blocks).filter((b) => b.toLowerCase().includes(t) || b.replace(/_/g, ' ').toLowerCase().includes(q.trim().toLowerCase()));
    if (types.length) editor.current?.showBlocks(types);
  };
  const auth = useAuth();
  const account = auth.account;
  const currency = account?.currency ?? 'USD';
  const preview = account?.id === PREVIEW_ACCOUNT_ID;
  const key = `mw_bot_${site.subdomain}`;

  const [market, setMarket] = useMarket();
  const savedCfg = (): BotConfig => { try { return { ...DEFAULT_CONFIG, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return DEFAULT_CONFIG; } };
  // The bot is always blocks. Signals / Daily Plan write settings and clear the saved XML, so it is regenerated here.
  // The bot keeps its own market (the one built into it, or the one the client set in Bot Builder).
  const [botXml, setBotXml] = useState<string>(() => localStorage.getItem(`${key}_xml`) || configToXml(savedCfg()));
  const [savedAt, setSavedAt] = useState(0);
  // Opening a free bot from the Free Bots page: show "Opening…" instead of the previous bot until it arrives.
  const [loadingName, setLoadingName] = useState(() => (new URLSearchParams(window.location.search).get('bot') ? 'free bot' : ''));
  const [meta, setMeta] = useState<Meta>(() => {
    try { return JSON.parse(localStorage.getItem(`${key}_name`) ?? 'null') ?? { name: 'My bot', params: [], notes: [] }; } catch { return { name: 'My bot', params: [], notes: [] }; }
  });
  const latestXml = useRef(botXml);
  // The bot trades what the client chose: when its two contract settings disagree, the client picks one (nothing is guessed).
  const [clash, setClash] = useState(() => clashOf(botXml));
  useEffect(() => { setClash(clashOf(botXml)); }, [botXml]);
  const editor = useRef<EditorApi | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [quick, setQuick] = useState(false);
  const [menu, setMenu] = useState(false);
  const [loadOpen, setLoadOpen] = useState(false);
  const [params, setParams] = useSearchParams();

  const remember = (xml: string, m: Meta) => {
    latestXml.current = xml;
    try { localStorage.setItem(`${key}_xml`, xml); localStorage.setItem(`${key}_name`, JSON.stringify(m)); setSavedAt(Date.now()); } catch { /* storage full */ }
  };
  const openBot = (raw: string, name: string, fixed = false) => {
    const b = parseDerivXml(raw, name);
    // The bot trades the market it was built for; the site's market follows it (not the other way round).
    const own = xmlSymbol(raw);
    const xml = raw;
    if (own && isBotMarket(own) && own !== market) setMarket(own);
    // A mentor's bot keeps the title the mentor gave it.
    const m = { name: fixed ? name : b.name, params: b.params, notes: b.notes, fixed };
    setMeta(m); setBotXml(xml); remember(xml, m);
    toast(own ? `${m.name} loaded · ${BOT_MARKETS.find((x) => x.id === own)?.name ?? own}` : `${m.name} loaded`);
  };
  const onBlocksChange = (xml: string) => {
    setClash(clashOf(xml));
    // Changing the market inside the blocks changes it for the whole site (D-Circles, Charts, Quick Bot follow).
    const sym = xmlSymbol(xml);
    if (sym && sym !== market && isBotMarket(sym)) setMarket(sym);
    try { const b = parseDerivXml(xml, meta.name); const m = { name: meta.name, params: b.params, notes: b.notes, fixed: meta.fixed }; setMeta(m); remember(xml, m); }
    catch { latestXml.current = xml; try { localStorage.setItem(`${key}_xml`, xml); setSavedAt(Date.now()); } catch { /* storage full */ } }
  };
  // Opening Bot Builder: the site's market follows the bot's own market. Browsing another market on Charts, D-Circles…
  // never moves the bot; only the client changing it here (in the blocks or the Market picker) does.
  useEffect(() => {
    const own = xmlSymbol(latestXml.current);
    if (own && isBotMarket(own) && own !== market) setMarket(own);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** The client picked a market in Bot Builder's Market picker: the bot trades there. */
  const chooseMarket = (sym: string) => {
    setMarket(sym);
    if (editor.current) editor.current.setMarket(sym);
    else { const next = onMarket(latestXml.current, sym); setBotXml(next); remember(next, meta); }
  };

  const importFile = async (f: File) => {
    setLoadError('');
    if (f.size > 2_000_000) return setLoadError('That file is too large for a bot file.');
    setBusy(true);
    try { openBot(await f.text(), f.name); } catch (e) { setLoadError((e as Error).message); } finally { setBusy(false); }
  };
  const loadFree = async (id: string) => {
    const name = xmlBots.find((x) => x.id === id)?.name ?? 'Free bot';
    setLoadError(''); setBusy(true); setLoadingName(name);
    try { openBot(await fetchBotXml(id), name, true); } catch (e) { setLoadError((e as Error).message); } finally { setBusy(false); setLoadingName(''); }
  };
  useEffect(() => {
    // ?quick=1 (Daily Plan's "Use this plan in Bot Builder"): open Quick strategy filled with the saved plan.
    if (params.get('quick')) { setParams({}, { replace: true }); setQuick(true); return; }
    const id = params.get('bot');
    if (!id) return;
    setParams({}, { replace: true });
    void loadFree(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    if (meta.fixed) return; // a mentor's free bot is never handed out as a file
    const xml = editor.current?.xml() ?? latestXml.current;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([xml], { type: 'text/xml' }));
    a.download = `${meta.name.replace(/[^\w -]+/g, '').trim() || 'bot'}.xml`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    remember(xml, meta);
    toast(`Saved · ${a.download} is in your Downloads`);
  };
  const resetBot = async () => {
    if (!(await confirm3d('Unsaved changes to this bot will be lost.', { title: 'Start a new bot?', ok: 'New bot', icon: '🤖' }))) return;
    // The stake the client set stays (from this bot's values, else the saved settings); everything else starts fresh.
    const stake = meta.params.find((p) => /^(initial )?stake$/i.test(p.name))?.value ?? savedCfg().stake;
    const xml = onMarket(configToXml({ ...DEFAULT_CONFIG, stake: stake > 0 ? stake : DEFAULT_CONFIG.stake }), market);
    const m = { name: 'My bot', params: [], notes: [] };
    setMeta(m); setBotXml(xml); remember(xml, m);
  };
  const applyQuick = (c: BotConfig) => {
    localStorage.setItem(key, JSON.stringify(c));
    setMarket(c.symbol);
    const xml = configToXml(c);
    const name = `${CONTRACTS.find((x) => x.id === c.contract)?.label ?? 'Quick'} bot`;
    const b = parseDerivXml(xml, name);
    const m = { name, params: b.params, notes: [] };
    setMeta(m); setBotXml(xml); remember(xml, m);
    setQuick(false); toast('Quick strategy built');
  };
  const setVar = (name: string, value: number) => {
    // "Prediction (trade)" is the digit the trade really uses (the Prediction box), not a start-up variable.
    const next = name === TRADE_PREDICTION ? setXmlPrediction(latestXml.current, value) : setXmlVariable(latestXml.current, name, value);
    const b = parseDerivXml(next, meta.name);
    const m = { ...meta, params: b.params };
    setMeta(m); setBotXml(next); remember(next, m);
  };

  const fit = () => { const w = editor.current?.ws; if (w) { w.zoomToFit(); if (w.getScale() > 0.95) w.setScale(0.95); w.scrollCenter(); } };
  const running = bot.state !== 'idle';
  const run = () => {
    // Exactly what is on screen now, including a change made a moment ago (saving waits 0.3 s after the last edit).
    const xml = editor.current?.xml() ?? latestXml.current;
    // The market in the blocks is the client's latest choice (picking one elsewhere already moved the blocks to it).
    const sym = xmlSymbol(xml);
    // A market Deriv no longer offers: say so plainly instead of failing at the first trade.
    if (sym && isRemovedMarket(sym)) { toast(`Deriv no longer offers ${symbolName(sym)}. Pick another market in ⋮ → Market, then Run.`); return; }
    if (sym && isBotMarket(sym) && sym !== market) setMarket(sym);
    const c = clashOf(xml);
    if (c) { setClash(c); toast(`Choose ${contractLabel(c.type)} or ${contractLabel(c.purchase)} first`); return; }
    void bot.runXml(xml);
  };
  const pickContract = (id: string) => {
    if (editor.current) editor.current.setContract(id);
    setClash(null);
    toast(`The bot trades ${contractLabel(id)}`);
  };


  return (
    <div className="bw bw-full bb-ws">
      {/* EDIT HERE: the left column (desktop): Quick strategy and the Blocks menu with search and its groups. */}
      <aside className="bb-side" aria-label="Blocks">
        <button className="bb-quick" onClick={() => setQuick(true)} disabled={running}>Quick strategy</button>
        <section className="bb-blocks">
          <button className="bb-blocks-h" aria-expanded={blocksOpen} onClick={() => setBlocksOpen((o) => !o)}>Blocks menu <span aria-hidden="true">{blocksOpen ? '⌃' : '⌄'}</span></button>
          {blocksOpen && (meta.fixed
            ? <p className="hint bb-blocks-note">This is the mentor's bot: you can change its values, not its blocks.</p>
            : <>
                <label className="bb-search"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                  <input type="search" placeholder="Search" value={blockQuery} onChange={(e) => findBlocks(e.target.value)} aria-label="Search blocks" disabled={running} /></label>
                <ul className="bb-cats">
                  {MENU.map((m, i) => (
                    <li key={m.id}><button disabled={running} onClick={() => { setBlockQuery(''); editor.current?.openMenu(i); }}>
                      <span className={`bb-cat-ico bb-cat-${m.id}`} aria-hidden="true" /><span>{m.name}</span></button></li>
                  ))}
                </ul>
              </>)}
        </section>
      </aside>
      <section className="bw-main">
        {/* EDIT HERE: the icon toolbar over the blocks (reset, open, arrange, charts, analysis, undo, redo, zoom). */}
        <div className="bb-tools" role="toolbar" aria-label="Workspace tools">
          {!meta.fixed && <button className="bb-t red" title="New bot (reset)" aria-label="New bot" disabled={running} onClick={() => void resetBot()}><svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4" /></svg></button>}
          <button className="bb-t blue" title="Open a bot file" aria-label="Open a bot file" disabled={running || busy} onClick={() => fileInput.current?.click()}><svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg></button>
          {!meta.fixed && <button className="bb-t violet" title="Arrange blocks" aria-label="Arrange blocks" disabled={running} onClick={() => editor.current?.tidy()}><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h6" /></svg></button>}
          <span className="bb-sep" />
          {has('charts') && <Link className="bb-t green" title="Charts" aria-label="Charts" to={`${base}/charts`}><svg viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8M15 7h6v6" /></svg></Link>}
          {has('analysis') && <Link className="bb-t blue" title="D-Circles (digit analysis)" aria-label="D-Circles" to={`${base}/analysis`}><svg viewBox="0 0 24 24"><path d="M12 3v9h9A9 9 0 1 1 12 3z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" /></svg></Link>}
          <span className="bb-sep" />
          <button className="bb-t" title="Undo" aria-label="Undo" disabled={running} onClick={() => editor.current?.ws.undo(false)}><svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" /></svg></button>
          <button className="bb-t" title="Redo" aria-label="Redo" disabled={running} onClick={() => editor.current?.ws.undo(true)}><svg viewBox="0 0 24 24"><path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" /></svg></button>
          <span className="bb-sep" />
          <button className="bb-t amber" title="Zoom in" aria-label="Zoom in" onClick={() => editor.current?.ws.zoomCenter(1)}><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5M11 8v6M8 11h6" /></svg></button>
          <button className="bb-t amber" title="Zoom out" aria-label="Zoom out" onClick={() => editor.current?.ws.zoomCenter(-1)}><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5M8 11h6" /></svg></button>
        </div>
        {/* EDIT HERE: the Bot Builder bar. Everything (bot, settings, market, blocks, view, save) is in ONE dropdown,
            "Bot ▾", with open/close sections; only the essentials stay on the bar. */}
        <div className="bw-toolbar bm-bar" role="toolbar" aria-label="Bot tools">
          <span className="bm-name" title={meta.name}><span className="bm-dot" aria-hidden="true" />{meta.name}</span>
          <button className="bw-quick" onClick={() => setQuick(true)} disabled={running}>⚡ Quick</button>
          {/* EDIT HERE: the plain "Load bot" button: mentor's bots, upload a file, or a new bot, in one sheet. */}
          <button className="bw-load" onClick={() => setLoadOpen(true)} disabled={running || busy}>📂 Load bot</button>
          <span className={`bw-saved ${savedAt ? 'on' : ''}`} aria-live="polite">{savedAt ? '✓ Saved' : ''}</span>
          <span style={{ flex: 1 }} />
          <button className="bw-tool" title="Fit bot to screen" onClick={fit}>⤢</button>
          <button className="bw-tool" title="Back to the start (Trade parameters)" onClick={() => editor.current?.home()}>⌂</button>
          {/* EDIT HERE: ⋮ opens the glass card with every setting (bot values, market, bots, blocks, view, save). */}
          <button className={`bm-kebab ${menu ? 'on' : ''}`} aria-label="Bot settings and tools" aria-expanded={menu} aria-controls="bm-panel" title="Settings" onClick={() => setMenu((v) => !v)}>
            <i /><i /><i />
          </button>
          <input ref={fileInput} type="file" accept=".xml,text/xml,application/xml" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />

          {menu && (
            <>
              <div className="bm-scrim" onClick={() => setMenu(false)} aria-hidden="true" />
              <div className="bm-panel" id="bm-panel" role="dialog" aria-label="Bot settings and tools">
                <header className="bm-top"><b>{meta.name}</b><button className="bm-close" aria-label="Close" onClick={() => setMenu(false)}>✕</button></header>
                <section className="bm-sec">
                  <h3 className="bm-h"><span className="bm-sico">⚙</span>Bot settings<small>{meta.params.length ? `${meta.params.length} values` : 'none'}</small></h3>
                  <div className="bm-body">
                    {meta.params.length === 0
                      ? <p className="hint">This bot has no start-up values. {meta.fixed ? 'It runs exactly as the mentor built it.' : 'Add them with blocks.'}</p>
                      : <div className="bm-fields">{meta.params.map((p) => (
                          <Field key={p.name} id={`bs-${p.name}`} label={p.name} value={p.value}
                            onChange={(v) => { if (!running && v !== '' && Number.isFinite(Number(v))) setVar(p.name, Number(v)); }} />
                        ))}</div>}
                    {meta.notes.map((n) => <p key={n} className="hint">• {n}</p>)}
                    <p className="hint">The values the bot starts with. Everything else runs exactly as built.</p>
                  </div>
                </section>

                <section className="bm-sec">
                  <h3 className="bm-h"><span className="bm-sico">📈</span>Market<small>{BOT_MARKETS.find((m) => m.id === (isBotMarket(market) ? market : xmlSymbol(botXml)))?.name.replace(' Index', '') ?? ''}</small></h3>
                  <div className="bm-body">
                    {/* EDIT HERE: the market this bot trades. It is the same market as D-Circles, Charts and Quick Bot. */}
                    <select className="input" aria-label="Market" disabled={running} value={xmlSymbol(latestXml.current) || market} onChange={(e) => chooseMarket(e.target.value)}>
                      {BOT_MARKETS.map((m) => <option key={m.id} value={m.id}>{m.name.replace(' Index', '')}</option>)}
                    </select>
                  </div>
                </section>

                <section className="bm-sec">
                  <h3 className="bm-h"><span className="bm-sico">🤖</span>Bots<small>{xmlBots.length ? `${xmlBots.length} free` : 'new · import'}</small></h3>
                  <div className="bm-body">
                    {xmlBots.length > 0 && (
                      <div className="bm-list">
                        {xmlBots.map((x) => (
                          <button key={x.id} className="bm-item" disabled={running || busy} onClick={() => { setMenu(false); void loadFree(x.id); }}>
                            <span>{x.name}</span><small>Load</small>
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="bm-actions">
                      <button className="btn btn-secondary" disabled={running} onClick={() => { setMenu(false); resetBot(); }}>⟲ New bot</button>
                      <button className="btn btn-secondary" disabled={running || busy} onClick={() => { setMenu(false); fileInput.current?.click(); }}>📂 Import file</button>
                      {/* A mentor's free bot is never handed out as a file. */}
                      {!meta.fixed && <button className="btn btn-secondary" onClick={() => { setMenu(false); save(); }}>💾 Save copy</button>}
                    </div>
                  </div>
                </section>

                {!meta.fixed && (
                  <section className="bm-sec">
                    <h3 className="bm-h"><span className="bm-sico">🧩</span>Add blocks<small>{MENU.length} groups</small></h3>
                    <div className="bm-body">
                      {/* EDIT HERE: the block groups (Trade parameters, Purchase conditions, Restart trading…). */}
                      <div className="bm-chips">
                        {MENU.map((m, i) => <button key={m.id} className="bm-chip" disabled={running} onClick={() => { setMenu(false); editor.current?.openMenu(i); }}>{m.name}</button>)}
                      </div>
                    </div>
                  </section>
                )}

                <section className="bm-sec">
                  <h3 className="bm-h"><span className="bm-sico">🔍</span>View<small>zoom · undo</small></h3>
                  <div className="bm-body bm-chips">
                    <button className="bm-chip" disabled={running} onClick={() => editor.current?.ws.undo(false)}>↶ Undo</button>
                    <button className="bm-chip" disabled={running} onClick={() => editor.current?.ws.undo(true)}>↷ Redo</button>
                    <button className="bm-chip" onClick={() => editor.current?.ws.zoomCenter(1)}>＋ Zoom in</button>
                    <button className="bm-chip" onClick={() => editor.current?.ws.zoomCenter(-1)}>－ Zoom out</button>
                    <button className="bm-chip" onClick={() => { setMenu(false); fit(); }}>⤢ Fit</button>
                    <button className="bm-chip" onClick={() => editor.current?.ws.scrollCenter()}>◎ Centre</button>
                    {!meta.fixed && <button className="bm-chip" disabled={running} onClick={() => editor.current?.tidy()}>☷ Tidy</button>}
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
        {/* EDIT HERE (phones): the bot's start values as chips; a tap opens Bot settings (⋮). Hidden on desktop. */}
        {meta.params.length > 0 && (
          <div className="bm-params" role="group" aria-label="Bot values">
            {meta.params.map((p) => (
              <button key={p.name} className="bm-pchip" disabled={running} onClick={() => setMenu(true)}>
                <span>{p.name}</span><b className="mono">{p.value}</b>
              </button>
            ))}
            <button className="bm-pchip edit" disabled={running} onClick={() => setMenu(true)}>✎ Edit</button>
          </div>
        )}
        {loadError && <p className="error bw-err">{loadError}</p>}
        {/* EDIT HERE: shown when the bot's Contract type and Purchase block disagree. The client's pick is applied to both. */}
        {clash && !running && (
          <div className="bw-clash" role="alert">
            <span><b>Which contract should this bot trade?</b> Contract type says {contractLabel(clash.type)}, the Purchase block says {contractLabel(clash.purchase)}.</span>
            <span className="bw-clash-btns">
              <button className="btn btn-primary" onClick={() => pickContract(clash.type)}>Trade {contractLabel(clash.type)}</button>
              <button className="btn btn-secondary" onClick={() => pickContract(clash.purchase)}>Trade {contractLabel(clash.purchase)}</button>
            </span>
          </div>
        )}
        <div className="bw-canvas">
          <Suspense fallback={<div className="bb-blocks-wait"><span className="spinner" /> Opening the workspace…</div>}>
            {!loadingName && <BlockEditor xml={botXml} locked={running} fixed={!!meta.fixed} onChange={onBlocksChange} onReady={(api) => { editor.current = api; }} />}
          </Suspense>
          {loadingName && <div className="bb-blocks-wait"><span className="spinner" /> Opening {loadingName}…</div>}
        </div>
      </section>

      <div className="bw-runbar">
        <span className={`bb-status ${running ? 'on' : ''}`}><span className="bb-pulse" />{bot.state === 'running' ? 'Bot running' : bot.state === 'stopping' ? 'Stopping…' : 'Bot is not running'}</span>
        {preview && <span className="hint">Clients run bots here after logging in.</span>}
        {/* EDIT HERE (phones): Summary / Transactions / Journal, with the live profit once there are trades. */}
        {openResults && (
          <button className={`bw-results ${bot.summary.pnl > 0 ? 'up' : bot.summary.pnl < 0 ? 'down' : ''}`} onClick={openResults} aria-label="Open Summary, Transactions and Journal">
            {bot.summary.runs ? <b className="mono">{bot.summary.pnl >= 0 ? '+' : ''}{bot.summary.pnl.toFixed(2)}</b> : 'Results'} ▴
          </button>
        )}
        {running
          ? <button className="bw-run stop" disabled={bot.state === 'stopping'} onClick={bot.stop}>■ Stop</button>
          : <button className="bw-run" disabled={preview} onClick={run}>▶ Run</button>}
      </div>

      {loadOpen && (
        <div className="cx-wrap" role="dialog" aria-modal="true" aria-label="Load a bot" onClick={() => setLoadOpen(false)}>
          <div className="cx lb" onClick={(e) => e.stopPropagation()}>
            <header className="cx-head"><h2>📂 Load a bot</h2><button className="cx-x" aria-label="Close" onClick={() => setLoadOpen(false)}>✕</button></header>
            <div className="cx-body lb-body">
              {xmlBots.length > 0 && (
                <section className="lb-sec">
                  <b>Your mentor's bots</b>
                  <div className="lb-list">
                    {xmlBots.map((x) => (
                      <button key={x.id} className="lb-item" disabled={busy} onClick={() => { setLoadOpen(false); void loadFree(x.id); }}>
                        <span className="lb-ico" aria-hidden="true">🤖</span>
                        <span className="lb-txt"><b>{x.name}</b>{x.description && <small>{x.description}</small>}</span>
                        <span className="lb-go">Load</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              <section className="lb-sec">
                <b>A bot file on this phone or computer</b>
                <button className="lb-big" disabled={busy} onClick={() => { setLoadOpen(false); fileInput.current?.click(); }}>⬆ Upload a bot file (.xml)</button>
                <small className="hint">Any Deriv Bot file (.xml) works, from Deriv Bot or any other bot maker.</small>
              </section>
              <section className="lb-sec">
                <button className="lb-new" onClick={() => { setLoadOpen(false); void resetBot(); }}>＋ Start a new bot</button>
              </section>
            </div>
          </div>
        </div>
      )}
      {quick && <QuickStrategy initial={{ ...savedCfg(), ...(isBotMarket(market) ? { symbol: market } : {}) }} currency={currency} onClose={() => setQuick(false)} onApply={applyQuick} />}
    </div>
  );
}

/** Quick strategy: four short steps that build a complete block bot. */
function QuickStrategy({ initial, currency, onClose, onApply }: { initial: BotConfig; currency: string; onClose: () => void; onApply: (c: BotConfig) => void }) {
  const [cfg, setCfg] = useState<BotConfig>(initial);
  const problems = strategyProblems(cfg);
  return (
    <div className="cx-wrap" role="dialog" aria-modal="true" aria-label="Quick strategy" onClick={onClose}>
      <div className="cx qs" onClick={(e) => e.stopPropagation()}>
        <header className="cx-head"><h2>⚡ Quick strategy</h2><span className="cx-acct">Builds the blocks for you</span><button className="cx-x" aria-label="Close" onClick={onClose}>✕</button></header>
        <div className="cx-body">
          <StrategyFields cfg={cfg} setCfg={setCfg} currency={currency} />
          {problems[0] && <p className="error">{problems[0]}</p>}
        </div>
        <footer className="cx-foot"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="cx-primary" style={{ flex: 1, maxWidth: 260 }} disabled={problems.length > 0} onClick={() => onApply(cfg)}>Build my bot</button></footer>
      </div>
    </div>
  );
}
