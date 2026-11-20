import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { deleteSite } from '../../lib/deleteSite';
import { DEFAULT_FEATURES, SITE_FEATURES, SITE_TEMPLATES, templateOf } from '../../shared/templates';
import DomainStep from './DomainStep';
import { SocialFields, useSocials } from '../../components/Socials';
import { CopyButton } from '../../components/CopyButton';
import { squareImage } from '../../lib/imageFile';
import { onBrand } from '../../lib/brandText';
import { ReadyChecklist, type Readiness } from './ReadyChecklist';
import { STEPS, MORE, PAGES, STEP_LABEL as LABEL, checkSteps, type Step, type Page } from '../../shared/siteSteps';
import { SearchBox } from '../../components/SearchBox';

interface Site {
  id: string; name: string; subdomain: string; tagline: string | null; accent: string; theme: 'light' | 'dark'; template: string; layout?: 'classic' | 'rail' | 'dock';
  features: string[]; free_bots: string[]; deriv_app_id: string | null; markup: number; status: string;
  custom_domain: string | null; domain_status: string; logoUrl: string | null; url: string; subdomainUrl: string;
  ready?: Readiness;
  /** Extra colours for the client site (missing = the design's own). */
  palette?: { bg?: string; bar?: string; cta?: string } | null;
}

// EDIT HERE: the extra colours a mentor can pick in the Colours step (keys must match PALETTE_KEYS in api/platform.ts).
const PALETTE = [
  { key: 'bg', label: 'Page background', fallback: '#0B1023' },
  { key: 'bar', label: 'Tab bar', fallback: '#11163A' },
  { key: 'cta', label: 'Deposit button', fallback: '#E5484D' },
] as const;
interface CatalogBot { id: string; name: string; description: string; catalog: boolean; mine: boolean }

const LAYOUTS = [
  { id: 'classic', name: 'Classic', text: 'Tabs across the top' },
  { id: 'rail', name: 'Side rail', text: 'Icons down the left, more room for charts' },
  { id: 'dock', name: 'Dock', text: 'Tools in a bottom bar on every screen' },
] as const;

// EDIT HERE: the two ways clients can move between pages on a phone (Design step).
const MOBILE_NAV = [
  { id: 'menu', name: 'Menu button', text: '☰ at the top opens a side menu' },
  { id: 'tabs', name: 'Scrolling top bar', text: 'Pages in a bar under the header; swipe it sideways' },
] as const;

// EDIT HERE: how far (px) a sideways drag on a card must travel to swipe to the next / previous step.
const SWIPE_AT = 70;
// EDIT HERE: the angle between two cards on the cylinder (bigger = cards further apart, faster-looking turn).
const CYL_ANGLE = 30;
// EDIT HERE: each step card's glow colour (the same palette as the Deriv app cards).
const GLOW: Record<Page, string> = { name: '#2563EB', look: '#E11D48', deriv: '#7C3AED', review: '#16A34A',
  features: '#F59E0B', bots: '#8B5CF6', domain: '#0EA5E9', socials: '#F59E0B' };
// EDIT HERE: the one-line description of each "More settings" page on the Go live card.
const MORE_TEXT: Record<(typeof MORE)[number], string> = {
  features: 'The tabs on your site (all on)', bots: 'Bots clients get free (all your published bots)',
  domain: 'Use your own domain, like toptrades.com', socials: 'Telegram, WhatsApp, YouTube links',
};
// Mwasya's palette first; mentors can still pick any custom colour for their own site.
const ACCENTS = ['#1F4FD1', '#0B1F3A', '#0E7C66', '#3B3FB6', '#0F6E9E', '#2D3748', '#E11D48', '#C9A227'];

/** `/sites/new` and `/sites/:id` — full-screen, one question per screen; every step saves. */
export default function SiteWizard() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const auth = useAuth();
  const [site, setSite] = useState<Site | null>(null);
  const [draft, setDraft] = useState<Partial<Site> & { derivAppId?: string; logo?: string | null }>({});
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [ownDomain, setOwnDomain] = useState(false);
  // ?step= is a card number (0-3) or a page name (e.g. domain). An existing site opens on Go live.
  const raw = params.get('step');
  const step: Page = !id ? 'name'
    : raw && (PAGES as readonly string[]).includes(raw) ? raw as Page
    : raw !== null && /^\d+$/.test(raw) ? STEPS[Math.min(STEPS.length - 1, Number(raw))]
    : 'review';
  const stepIdx = STEPS.indexOf(step as Step); // -1 on a "More settings" page
  const extra = stepIdx < 0;
  const REVIEW = STEPS.indexOf('review');
  const socials = useSocials(step === 'socials' ? site?.id : undefined);

  useEffect(() => {
    if (!id) return;
    fetch(`/api/sites/${id}`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Site not found'))))
      .then((j) => { setSite(j.site); setName(j.site.name); setDraft({}); })
      .catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => { if (!id && !params.get('step')) setParams({ step: '0' }, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const view: Site | null = site ? { ...site, ...draft, logoUrl: draft.logo !== undefined ? draft.logo : site.logoUrl } as Site : null;
  // Swipe direction of the next card animation: from the right when moving forward, from the left when going back.
  const [, setDir] = useState<'r' | 'l'>('r');
  const [fromIdx, setFromIdx] = useState(Math.max(0, stepIdx));
  // Owner overview (?as=owner, from Network): the mentor's own cards and lights, exactly as they see them. Read-only:
  // nothing is ever saved, published or changed on their site.
  const asOwner = params.get('as') === 'owner' && auth.me?.operator.role === 'owner';
  const go = (i: number | Page) => { setFromIdx(Math.max(0, stepIdx)); setDir(typeof i !== 'number' || i >= stepIdx ? 'r' : 'l'); setErrors({}); setError(''); setParams(asOwner ? { step: String(i), as: 'owner' } : { step: String(i) }); };

  const save = async (patch: Record<string, unknown>): Promise<boolean> => {
    if (!site) return false;
    if (asOwner) return true; // overview: never saves
    if (!Object.keys(patch).length) return true;
    setBusy(true); setErrors({}); setError('');
    const r = await fetch(`/api/sites/${site.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(patch) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErrors(j.errors ?? {}); setError(j.errors ? '' : 'Could not save. Try again.'); return false; }
    setSite(j.site); setDraft({});
    return true;
  };

  /**
   * Save this step, then move. `to` = where to go (default: the next step, which is what Continue does).
   * Arrows, swipes, lights and the side cards call this too, so nothing typed on a card is lost when moving.
   * When moving that way, the step saves only if something on it changed.
   */
  const next = async (to?: number | Page) => {
    const dest = to ?? (extra ? REVIEW : stepIdx + 1);
    if (asOwner) { if (typeof dest !== 'number' || (dest < STEPS.length && dest >= 0)) go(dest); else navigate('/network'); return; }
    const dirty = to === undefined || Object.keys(draft).length > 0 || (step === 'name' && name.trim() !== (site?.name ?? '')) || step === 'socials';
    if (!dirty && id) { go(dest); return; }
    if (step === 'name') {
      if (!id) {
        setBusy(true); setError('');
        const r = await fetch('/api/sites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ name }) });
        const j = await r.json().catch(() => ({}));
        setBusy(false);
        if (!r.ok) return setError(j.error ?? 'Could not create the site.');
        // Apply the default template's look and the default tabs straight away.
        const t = templateOf('bothub');
        await fetch(`/api/sites/${j.site.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ accent: t.accent, theme: t.theme, features: DEFAULT_FEATURES }) });
        // Stay on card 1 so the mentor sees (and can change) the free address made from the name.
        return navigate(`/sites/${j.site.id}?step=0`, { replace: true });
      }
      if (!(await save({ name, ...(draft.subdomain && draft.subdomain !== site?.subdomain ? { subdomain: draft.subdomain } : {}) }))) return;
    }
    if (step === 'features' && !(await save({ features: draft.features ?? site?.features }))) return;
    // Look = logo, tagline, design (+ layout / phone menu) and colours, saved together.
    if (step === 'look' && !(await save({
      ...(draft.logo !== undefined ? { logo: draft.logo } : {}),
      ...(draft.tagline !== undefined ? { tagline: draft.tagline ?? '' } : {}),
      ...(draft.template ? { template: draft.template } : {}),
      ...(draft.layout ? { layout: draft.layout } : {}),
      ...(draft.features ? { features: draft.features } : {}),
      ...(draft.accent ? { accent: draft.accent } : {}),
      ...(draft.theme ? { theme: draft.theme } : {}),
      ...(draft.palette !== undefined ? { palette: draft.palette ?? {} } : {}),
    }))) return;
    if (step === 'bots' && draft.free_bots && !(await save({ free_bots: draft.free_bots }))) return;
    if (step === 'deriv' && !(await save({ derivAppId: draft.derivAppId ?? site?.deriv_app_id ?? '', markup: draft.markup ?? site?.markup ?? 0 }))) return;
    if (step === 'socials' && !(await socials.save())) return;
    if (step === 'review' && to === undefined) return publish();
    go(dest);
  };

  const publish = async () => {
    if (!site || asOwner) return;
    setBusy(true); setError('');
    const r = await fetch(`/api/sites/${site.id}/publish`, { method: 'POST', credentials: 'same-origin' });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.status === 402) return setError('Activate your account in Billing to go live.');
    if (!r.ok) { setError(j.error ?? 'Could not go live.'); if (j.step === 'deriv') go(STEPS.indexOf('deriv')); return; }
    setSite(j.site);
  };

  const canNext = step === 'name' ? name.trim().length >= 2 : true;

  // One light per step: green when that step is complete and correct, red (glowing neon) when something is missing or
  // wrong, even for steps not on screen. Tapping a light swipes the cards to that step.
  const checks = checkSteps(view ? { ...view, name, subdomain: draft.subdomain ?? view.subdomain, features: draft.features ?? view.features, accent: draft.accent ?? view.accent, deriv_app_id: draft.derivAppId ?? view.deriv_app_id } : { name },
    { name: step === 'name' ? (errors.name ?? errors.subdomain) : undefined, look: step === 'look' ? errors.logo : undefined, deriv: step === 'deriv' ? errors.derivAppId : undefined });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"], .fc3') || busy || extra) return;
      if (e.key === 'ArrowLeft' && stepIdx > 0) void next(stepIdx - 1);
      if (e.key === 'ArrowRight' && stepIdx < STEPS.length - 1 && id) void next(stepIdx + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Swipe the step card sideways (not on boxes, buttons, sliders or the inner card carousel).
  const swipe = useRef<{ id: number; x: number; y: number; dx: number; on: boolean; t: number; px: number; pt: number; vx: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const tilt = (_dx: number) => undefined; // cards stay still while you swipe
  const swDown = (e: ReactPointerEvent) => {
    if ((e.target as Element).closest('input, select, textarea, button, a, label, .fc3, .dg, .wiz-panel, .wiz-designs, .wiz-layouts')) return;
    swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, on: false, t: performance.now(), px: e.clientX, pt: performance.now(), vx: 0 };
  };
  const swMove = (e: ReactPointerEvent) => {
    const w = swipe.current; if (!w || w.id !== e.pointerId) return;
    const dx = e.clientX - w.x, dy = e.clientY - w.y;
    if (!w.on) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { swipe.current = null; return; } // scrolling, not swiping
      if (Math.abs(dx) < 10) return;
      w.on = true; (e.currentTarget as Element).setPointerCapture(e.pointerId);
    }
    // Speed of the finger right now (smoothed), so a flick at the end of a drag still counts as fast.
    const now = performance.now(), dt = now - w.pt;
    if (dt > 0) { w.vx = 0.7 * ((e.clientX - w.px) / dt) + 0.3 * w.vx; w.px = e.clientX; w.pt = now; }
    w.dx = dx; tilt(dx);
  };
  const swUp = (e: ReactPointerEvent) => {
    const w = swipe.current; swipe.current = null; tilt(0);
    if (!w || w.id !== e.pointerId || !w.on || busy || extra) return;
    // EDIT HERE: how fast (px per ms) a flick must be to spin all the way to the last (or first) card.
    const FLICK = 0.9;
    const fast = Math.abs(w.vx) > FLICK || Math.abs(w.dx) / Math.max(1, performance.now() - w.t) > FLICK;
    if (w.dx <= -SWIPE_AT && stepIdx < STEPS.length - 1) {
      if (!id) { if (canNext) void next(); else setError('Start with your site name (2 letters or more).'); }
      else void next(fast ? STEPS.length - 1 : stepIdx + 1);
    } else if (w.dx >= SWIPE_AT && stepIdx > 0) void next(fast ? 0 : stepIdx - 1);
  };

  /** The content of one step card (also drawn, inert, on the cards either side, so the steps read as one deck). */
  const stepBody = (st: Page) => (
    <>
            {st === 'name' && (
              <section className="wiz-q">
                <h1>What should we call your site?</h1>
                <input className="wiz-big" autoFocus maxLength={40} placeholder="e.g. Top Trades" value={name} onChange={(e) => { setName(e.target.value); setError(''); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && canNext) void next(); }} aria-label="Site name" />
                {errors.name && <p className="error">{errors.name}</p>}
                {!id && <Help>
                  <li>Type your site name, for example <b>Top Trades</b>.</li>
                  <li>Click <b>Create my site ›</b>.</li>
                  <li>Adding another site later? Go to <b>Sites</b>, click <b>+ New site</b> and start here again.</li>
                </Help>}
                {!id && <button className="btn wiz-next wiz-deploy" disabled={!canNext || busy} onClick={() => void next()}>{busy ? 'Creating…' : 'Create my site ›'}</button>}
              </section>
            )}

            {st === 'name' && view && (
              <section className="wiz-q">
                <h2 className="wiz-sub">Your free address</h2>
                <div className="wiz-addr">
                  <span>https://</span>
                  <input value={draft.subdomain ?? view.subdomain} onChange={(e) => setDraft({ ...draft, subdomain: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40) })} aria-label="Subdomain" />
                  <span>.mwasya.site</span>
                </div>
                {errors.subdomain && <p className="error">{errors.subdomain}</p>}
                <Help>
                  <li>Type one word in small letters, no spaces, for example <b>toptrades</b>.</li>
                  <li>Your link becomes <span className="mono">https://{draft.subdomain ?? view.subdomain}.mwasya.site</span>.</li>
                  <li>Click <b>›</b>.</li>
                </Help>
                <button className="wiz-own" onClick={async () => { if (draft.subdomain && draft.subdomain !== site?.subdomain && !(await save({ subdomain: draft.subdomain }))) return; setOwnDomain(true); go('domain'); }}>
                  Already own a domain (Namecheap, GoDaddy, Truehost…)? <b>Connect it</b>
                </button>
              </section>
            )}

            {st === 'features' && view && (
              <section className="wiz-q">
                <h1>What should visitors be able to do?</h1>
                <p>Choose as many as you like. Login and the dashboard are always on. Click each one you want, then click ›.</p>
                <div className="wiz-options">
                  {SITE_FEATURES.map((f) => {
                    const on = (draft.features ?? view.features).includes(f.id);
                    return (
                      <button key={f.id} className={`wiz-opt ${on ? 'on' : ''}`} aria-pressed={on}
                        onClick={() => { const cur = draft.features ?? view.features; setDraft({ ...draft, features: on ? cur.filter((x) => x !== f.id) : [...cur, f.id] }); }}>
                        <span className="stack" style={{ textAlign: 'left' }}><b>{f.label}</b><span>{f.text}</span></span>
                        <span className="wiz-check">{on ? '✓' : ''}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {st === 'look' && view && (
              <section className="wiz-q">
                <h1>How your site looks</h1>
                <h2 className="wiz-sub">Logo</h2>
                <p>Upload a square PNG, JPG or WebP. We'll use your initials if you skip this.</p>
                <LogoPicker value={view.logoUrl} name={view.name} accent={view.accent} onChange={(logo) => setDraft({ ...draft, logo })} error={errors.logo} />
                <input className="input" maxLength={120} placeholder="Tagline (optional), e.g. Bots that trade while you sleep" value={draft.tagline ?? view.tagline ?? ''} onChange={(e) => setDraft({ ...draft, tagline: e.target.value })} aria-label="Tagline" />
              </section>
            )}

            {st === 'look' && view && (
              <section className="wiz-q">
                <h2 className="wiz-sub">Design</h2>
                <div className="wiz-designs">
                  {SITE_TEMPLATES.map((t, i) => {
                    const on = (draft.template ?? view.template) === t.id;
                    return (
                      <button key={t.id} className={`wiz-design ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setDraft({ ...draft, template: t.id, accent: t.accent, theme: t.theme })}
                        style={{ '--d-accent': t.accent, background: t.theme === 'dark' ? '#0B1530' : '#F6F8FC', color: t.theme === 'dark' ? '#fff' : '#0B1F3A' } as CSSProperties}>
                        {i === 0 && <span className="wiz-badge">Best match</span>}
                        <span className="wiz-design-mock"><b>{view.name}</b><i /><i /></span>
                        <span className="stack" style={{ textAlign: 'left' }}><b>{t.name}</b><span style={{ opacity: .7, fontSize: 13 }}>{t.blurb}</span></span>
                      </button>
                    );
                  })}
                </div>
                <details className="wiz-more"><summary>More options: menu layout</summary>
                <h2 className="wiz-sub">Layout</h2>
                <div className="wiz-layouts">
                  {LAYOUTS.map((l) => {
                    const on = (draft.layout ?? view.layout ?? 'classic') === l.id;
                    return (
                      <button key={l.id} className={`wiz-layout ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setDraft({ ...draft, layout: l.id })}>
                        <span className={`wl-mock wl-${l.id}`}><i className="wl-nav" /><i className="wl-body" /></span>
                        <b>{l.name}</b><small>{l.text}</small>
                      </button>
                    );
                  })}
                </div>
                {/* EDIT HERE: how clients move between pages on phones. Stored as 'navtabs' in the site's features. */}
                <h2 className="wiz-sub">On phones</h2>
                <div className="wiz-layouts wiz-mnav">
                  {MOBILE_NAV.map((m) => {
                    const cur = draft.features ?? view.features;
                    const on = cur.includes('navtabs') === (m.id === 'tabs');
                    return (
                      <button key={m.id} className={`wiz-layout ${on ? 'on' : ''}`} aria-pressed={on}
                        onClick={() => setDraft({ ...draft, features: m.id === 'tabs' ? [...cur.filter((x) => x !== 'navtabs'), 'navtabs'] : cur.filter((x) => x !== 'navtabs') })}>
                        {/* A picture of the phone's top, not a working menu. */}
                        <span className={`mn-mock mn-is-${m.id}`} aria-hidden="true" style={{ '--d-accent': view.accent } as CSSProperties}>
                          <span className="mn-head">{m.id === 'menu' && <i className="mn-burger">☰</i>}<i className="mn-logo" /><b>{view.name}</b></span>
                          {m.id === 'tabs' && <span className="mn-tabs"><i className="on">Dashboard</i><i>Bot Builder</i><i>Quick Bot</i><i>Free Bots</i><i>Charts</i></span>}
                          <span className="mn-body"><i /><i /><i /></span>
                        </span>
                        <b>{m.name}</b><small>{m.text}</small>
                      </button>
                    );
                  })}
                </div>
                </details>
              </section>
            )}

            {st === 'look' && view && (
              <section className="wiz-q">
                <h2 className="wiz-sub">Colour</h2>
                <div className="wiz-swatches">
                  {ACCENTS.map((c) => <button key={c} aria-label={c} aria-pressed={view.accent === c} className={view.accent === c ? 'on' : ''} style={{ background: c }} onClick={() => setDraft({ ...draft, accent: c })} />)}
                  <label className="wiz-custom">Custom <input type="color" value={view.accent} onChange={(e) => setDraft({ ...draft, accent: e.target.value.toUpperCase() })} /></label>
                </div>
                <div className="seg" style={{ maxWidth: 320, margin: '0 auto' }}>
                  {(['dark', 'light'] as const).map((t) => <button key={t} className={view.theme === t ? 'on' : ''} aria-pressed={view.theme === t} onClick={() => setDraft({ ...draft, theme: t })}>{t === 'dark' ? 'Dark' : 'Light'}</button>)}
                </div>
                {/* EDIT HERE: the extra colour pickers (background, tab bar, Deposit button). Empty = the design's own colour. */}
                <details className="wiz-more"><summary>More colours</summary>
                <div className="wiz-palette">
                  {PALETTE.map((p) => {
                    const cur = (draft.palette ?? view.palette ?? {})[p.key];
                    const setColour = (v: string | undefined) => { const next = { ...(draft.palette ?? view.palette ?? {}) }; if (v) next[p.key] = v; else delete next[p.key]; setDraft({ ...draft, palette: next }); };
                    return (
                      <label key={p.key} className={`wiz-pal ${cur ? 'on' : ''}`}>
                        <input type="color" value={cur ?? p.fallback} onChange={(e) => setColour(e.target.value.toUpperCase())} aria-label={p.label} />
                        <span className="stack"><b>{p.label}</b><small>{cur ?? 'Design default'}</small></span>
                        {cur && <button type="button" className="wiz-pal-x" aria-label={`Reset ${p.label}`} onClick={(e) => { e.preventDefault(); setColour(undefined); }}>↺</button>}
                      </label>
                    );
                  })}
                </div>
                </details>
                <Preview site={view} />
              </section>
            )}

            {st === 'bots' && view && <BotsStep site={view} selected={draft.free_bots ?? view.free_bots} onChange={(ids) => setDraft({ ...draft, free_bots: ids })} />}

            {st === 'deriv' && view && (
              <section className="wiz-q">
                <h1>Connect your Deriv app</h1>
                <p>Do the 3 parts in order. Keep this Mwasya tab open.</p>
                {/* EDIT HERE: the Deriv app steps (plain, in order: go to Deriv, copy/paste each box, come back with the App ID). */}
                <ol className="dg">
                  <li className="dg-part">
                    <h2><b className="dg-n">1</b>Go to Deriv</h2>
                    <a className="btn btn-primary dg-go" href="https://developers.deriv.com" target="_blank" rel="noreferrer">Open developers.deriv.com ↗</a>
                    <ul className="dg-do">
                      <li>Log in with your <b>Deriv</b> email and password.</li>
                      <li>Open <b>Registered apps</b> (it may say <b>Manage applications</b>).</li>
                      <li>Click <b>Register a new application</b>. A form opens.</li>
                    </ul>
                  </li>
                  <li className="dg-part">
                    <h2><b className="dg-n">2</b>Fill in Deriv's form: copy from here, paste there</h2>
                    <div className="dg-rows">
                      <CopyRow label="App name" value={view.name} />
                      <CopyRow label="Website URL" value={view.subdomainUrl} />
                      <CopyRow label="Redirect URI" value={`${view.subdomainUrl}/callback`} note="Paste it, don't type it. It always ends in /callback." />
                      {view.custom_domain && <CopyRow label="Redirect URI (add a 2nd one)" value={`https://${view.custom_domain}/callback`} note="Add this one too and keep the first one." />}
                      <div className="dg-row"><span className="dg-label">Scopes</span><span className="dg-plain">Tick <b>trade</b> only. Leave the rest unticked.</span></div>
                      <div className="dg-row"><span className="dg-label">Logo</span><span className="dg-plain">Upload your logo (optional). Clients see it when they log in.</span></div>
                      <label className="dg-row">
                        <span className="dg-label">Markup (your earnings)</span>
                        <span className="dg-plain dg-markup">
                          <input type="range" min={0} max={3} step={0.5} value={draft.markup ?? view.markup} onChange={(e) => setDraft({ ...draft, markup: Number(e.target.value) })} aria-label="Markup" />
                          <b className="mono">{(draft.markup ?? view.markup).toFixed(1)}%</b>
                          <small>If Deriv's form has a markup box, type the same number there.</small>
                        </span>
                      </label>
                    </div>
                    <p className="dg-then">Then click <b>Register</b> on Deriv. Deriv shows your <b>App ID</b>: a mix of letters and numbers like <span className="mono">1AbC2dEf3GhI4jKl5MnO</span>. Copy it.</p>
                  </li>
                  <li className="dg-part">
                    <h2><b className="dg-n">3</b>Come back here and paste your App ID</h2>
                    <input className="input mono dg-id" inputMode="text" placeholder="Paste your App ID here (e.g. 1AbC2dEf3GhI4jKl5MnO)" value={draft.derivAppId ?? view.deriv_app_id ?? ''} onChange={(e) => setDraft({ ...draft, derivAppId: e.target.value.replace(/[^A-Za-z0-9_-]/g, '') })} aria-label="Deriv App ID" />
                    <p className="dg-then">Then click <b>›</b> to save. The <b>Deriv app</b> light at the top turns green.</p>
                  </li>
                </ol>
                {errors.derivAppId && <p className="error">{errors.derivAppId}</p>}
                {/* EDIT HERE: what to do when Deriv shows an error page instead of its login (the usual causes, in order). */}
                <Help title="Clients can't log in? (Deriv shows an error page)">
                  <li><b>"We couldn't find that page"</b> or <b>"Oops! Something went wrong"</b> on Deriv means Deriv doesn't accept this site's login. It is not a problem with your site.</li>
                  <li><b>Check the App ID:</b> on developers.deriv.com, log in with <b>your own</b> Deriv account, open <b>Registered apps</b>, copy your app's App ID with its copy button and paste it in part 3 above. It looks like <span className="mono">1AbC2dEf3GhI4jKl5MnO</span>. Old number-only IDs (e.g. <span className="mono">12345</span>) and IDs from someone else's app don't work.</li>
                  <li><b>Check the Redirect URIs</b> on that same app: <span className="cpy-cell"><span className="mono">{view.subdomainUrl}/callback</span><CopyButton text={`${view.subdomainUrl}/callback`} label="Copy link" className="cpy-sm" /></span>{view.custom_domain && <> and <span className="cpy-cell"><span className="mono">https://{view.custom_domain}/callback</span><CopyButton text={`https://${view.custom_domain}/callback`} label="Copy link" className="cpy-sm" /></span></>} must both be there, exactly. Click <b>Save</b>.</li>
                  <li><b>Quick test:</b> log in on <span className="cpy-cell"><span className="mono">{view.subdomainUrl.replace('https://', '')}</span><CopyButton text={view.subdomainUrl} label="Copy link" className="cpy-sm" /></span>. Works there but not on your own domain? Its <span className="mono">/callback</span> link is missing on the app. Fails on both? The App ID is wrong or not yours.</li>
                </Help>
              </section>
            )}

            {st === 'domain' && view && (
              <section className="wiz-q">
                <h1>Your address</h1>
                <p>Optional. Your free address <span className="mono">{view.subdomain}.mwasya.site</span> keeps working either way. Buy a domain or connect one you own.</p>
                <Help>
                  <li>No domain of your own? Click <b>›</b> and skip this card.</li>
                  <li>Click <b>I already own one</b>, type your domain without https or www (e.g. <span className="mono">yoursite.com</span>) and click <b>Connect</b>.</li>
                  <li><b>Copy the DNS records:</b> a table appears below. Each row has a copy button for the Host and the Value.</li>
                  <li>In a new tab, log in where you bought the domain (Namecheap, GoDaddy, Truehost, Cloudflare…) and open its <b>DNS settings</b>.</li>
                  <li>Add each row there with the same Type, Host and Value (e.g. <span className="mono">A · @ · 76.76.21.21</span> and <span className="mono">CNAME · www · cname.vercel-dns.com</span>). Click <b>Save</b>.</li>
                  <li><b>On developers.deriv.com</b>, open your app and paste your domain's callback under <b>Redirect URIs</b> (e.g. <span className="mono">https://yoursite.com/callback</span>). The steps are under the table.</li>
                  <li>Come back to Mwasya and click <b>Check again</b> until it says <b>Live</b>.</li>
                </Help>
                <div className="wiz-panel"><DomainStep siteId={view.id} initialMode={ownDomain ? 'own' : 'buy'} onChange={() => fetch(`/api/sites/${view.id}`, { credentials: 'same-origin' }).then((r) => r.json()).then((j) => setSite(j.site))} /></div>
              </section>
            )}

            {st === 'socials' && view && (
              <section className="wiz-q">
                <h1>Your socials</h1>
                <p>Clients open these from your site's menu. Leave any blank.</p>
                <div className="wiz-panel"><SocialFields s={socials} /></div>
              </section>
            )}

            {st === 'review' && view && (
              <section className="wiz-q">
                <h1>{view.status === 'live' ? `${view.name} is live` : 'Ready to go live'}</h1>
                <Preview site={view} />
                <ul className="wiz-review">
                  <li><span>Address</span><b className="mono">{view.custom_domain ?? `${view.subdomain}.mwasya.site`}</b></li>
                  <li><span>Design</span><b>{templateOf(view.template).name}</b></li>
                  <li><span>Tabs</span><b>{view.features.length}</b></li>
                  <li><span>Free bots</span><b>{view.free_bots.length || 'All your published files'}</b></li>
                  <li><span>Deriv app</span><b className="mono">{view.deriv_app_id ?? <span className="error">Missing</span>}</b></li>
                </ul>
                <Help title="Before you go live">
                  <li>Click <b>Preview as a client</b> and check your site.</li>
                  <li>See a row with <b>!</b>? Open <b>How to do it</b> under it and follow the numbered steps. For a callback row: click <b>Copy link</b>, go to <b>developers.deriv.com</b> → <b>Registered apps</b> → your app → <b>Redirect URIs</b>, paste (e.g. <span className="mono">https://yoursite.com/callback</span>) and click <b>Save</b>.</li>
                  <li>Click <b>Go live</b>.</li>
                  <li>Click <b>Open</b> to see your live site.</li>
                </Help>
                <a className="btn btn-secondary" style={{ alignSelf: 'center' }} href={`/preview/${view.id}`} target="_blank" rel="noreferrer">Preview as a client ↗</a>
                {view.ready && <div className="wiz-panel"><ReadyChecklist siteId={view.id} ready={view.ready} /></div>}
                {/* EDIT HERE: the Go live button (this card is the last stop). */}
                {asOwner
                  ? <button className="btn wiz-next wiz-deploy" onClick={() => navigate('/network')}>Back to Network</button>
                  : <button className="btn wiz-next wiz-deploy" disabled={busy} onClick={() => void publish()}>{busy ? 'Saving…' : view.status === 'live' ? 'Save changes' : 'Go live'}</button>}
                {view.status === 'live' && <a className="btn btn-secondary" href={view.url} target="_blank" rel="noreferrer">Open {view.url.replace('https://', '')} ↗</a>}
                {!auth.operator && <p className="error">Log in again to go live.</p>}
                {/* EDIT HERE: the optional pages, reached only from here (they all have good defaults). */}
                <div className="wiz-morelist">
                  <h2 className="wiz-sub">More settings (optional)</h2>
                  {MORE.map((m) => (
                    <button key={m} className="wiz-moreitem" onClick={() => void next(m)}>
                      <span className="stack" style={{ gap: 2, textAlign: 'left' }}><b>{LABEL[m]}</b><small>{MORE_TEXT[m]}</small></span>
                      <span aria-hidden="true">›</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
    </>
  );

  return (
    <div className="wiz">
      <header className="wiz-top">
        <button className="btn btn-ghost wiz-exit" onClick={() => navigate(asOwner ? '/network' : '/sites')}>{asOwner ? '‹ Network' : 'Exit'}</button>
        {/* EDIT HERE: the step lights (styles: .wl3-*). Green = done and correct, red neon = missing or wrong. */}
        <div className="wl3" role="tablist" aria-label={extra ? 'More settings' : `Step ${stepIdx + 1} of ${STEPS.length}`}>
          {STEPS.map((s, i) => {
            // A new site (no saved site yet): later steps are not done, so they glow red too. Tapping one saves the name
            // and moves on (or says the name comes first).
            const fresh = !id && i > 0;
            const c = fresh ? { ok: false, why: 'Not started: name your site first' } : checks[s];
            const state = c.ok ? 'ok' : 'bad';
            return (
              <button key={s} role="tab" aria-selected={i === stepIdx} disabled={busy}
                onClick={() => { if (!fresh) void next(i); else if (canNext) void next(); else setError('Start with your site name (2 letters or more).'); }}
                className={`wl3-bulb ${state} ${i === stepIdx ? 'cur' : ''}`}
                title={`${i + 1}. ${LABEL[s]}${c.ok ? ' ✓' : ` · ${c.why}`}`}
                aria-label={`Step ${i + 1}, ${LABEL[s]}: ${c.ok ? 'complete' : c.why}`}>
                <i aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </header>

      <main className="wiz-body" onPointerDown={swDown} onPointerMove={swMove} onPointerUp={swUp} onPointerCancel={() => { swipe.current = null; tilt(0); }}>
        {id && !view ? <p className="muted"><span className="spinner" />Loading…</p> : (
          <div className="wiz-stage cyl-stage" style={{ '--cyl-dur': `${(0.8 + 0.12 * Math.min(10, Math.abs(stepIdx - fromIdx))).toFixed(2)}s` } as CSSProperties}>
            {/* EDIT HERE: one plain card at a time (no 3D side cards, no turning or floating). */}
            <button className="wiz-arrow prev" aria-label={extra ? 'Back to Go live' : 'Previous step'} disabled={stepIdx === 0 || busy} onClick={() => void next(extra ? REVIEW : stepIdx - 1)}>‹</button>
            <button className="wiz-arrow next" aria-label="Next step" disabled={extra || stepIdx === STEPS.length - 1 || busy} onClick={() => { if (id) void next(stepIdx + 1); else if (canNext) void next(); else setError('Start with your site name (2 letters or more).'); }}>›</button>
            <div key={step} ref={cardRef} className={`wiz-card glow cyl`} style={{ '--glow': GLOW[step], '--from': `${(Math.max(0, stepIdx) - fromIdx) * CYL_ANGLE}deg` } as CSSProperties}>
            {asOwner && view && <div className="wiz-ov" role="note"><span className="wiz-ov-eye" aria-hidden="true">👁</span><span><b>Overview</b> · {view.name}, exactly as the mentor sees it. Nothing you do here is saved.</span>
              {/* EDIT HERE: owner: delete this mentor's site from here (its domain stops loading). */}
              <button className="wiz-ov-del" onClick={() => void deleteSite({ id: view.id, name: view.name, custom_domain: view.custom_domain, subdomain: view.subdomain }).then((ok) => { if (ok) navigate('/network'); })}>Delete site</button></div>}
            {extra
              ? <span className="wiz-card-tag ok">More settings · {LABEL[step]}</span>
              : <span className={`wiz-card-tag ${checks[step as Step].ok ? 'ok' : 'bad'}`}><b className="wiz-num" aria-hidden="true">{stepIdx + 1}</b>{LABEL[step]} · {stepIdx + 1} of {STEPS.length}<i aria-hidden="true" /></span>}
            {stepBody(step)}
            {extra && <button className="btn wiz-next wiz-deploy" disabled={busy} onClick={() => void next(REVIEW)}>{busy ? 'Saving…' : asOwner ? '‹ Back' : 'Save and go back'}</button>}
            {error && <p className="error wiz-err" role="alert">{error}</p>}
            </div>
          </div>
        )}
      </main>

    </div>
  );
}

/** A short "How this works" box on a card. */
function Help({ title = 'Steps', children }: { title?: string; children: ReactNode }) {
  return <div className="wiz-help"><b>{title}</b><ol>{children}</ol></div>;
}

/** One box of Deriv's app form: what to paste, with a Copy button (falls back to selecting the text). */
function CopyRow({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="dg-row">
      <span className="dg-label">{label}</span>
      <span className="dg-copy">
        <input className="input mono" readOnly value={value} onFocus={(e) => e.currentTarget.select()} aria-label={label} />
        <CopyButton text={value} label={`Copy ${label}`} className="cpy-in" />
      </span>
      {note && <small className="dg-note">{note}</small>}
    </div>
  );
}

function LogoPicker({ value, name, accent, onChange, error }: { value: string | null; name: string; accent: string; onChange: (v: string | null) => void; error?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const pick = (f: File | undefined) => {
    setMsg('');
    if (!f) return;
    // Any picture is resized to 384×384 in the browser (sharp on phone screens) and always fits the size limit.
    squareImage(f, 384).then(onChange).catch((e: Error) => setMsg(e.message));
  };
  return (
    <div className="row" style={{ gap: 16, alignItems: 'center', justifyContent: 'center' }}>
      {value ? <img className="wiz-logo" src={value} alt="Logo" /> : <span className="wiz-logo" style={{ background: accent, color: onBrand(accent) }}>{name.slice(0, 2).toUpperCase()}</span>}
      <div className="stack" style={{ gap: 8 }}>
        <button className="btn btn-secondary" onClick={() => input.current?.click()}>Upload logo</button>
        {value && <button className="btn btn-ghost" onClick={() => onChange(null)}>Remove</button>}
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
      </div>
      {(msg || error) && <p className="error" style={{ width: '100%', textAlign: 'center' }}>{msg || error}</p>}
    </div>
  );
}

function Preview({ site }: { site: Site }) {
  const t = templateOf(site.template);
  const dark = site.theme === 'dark';
  const tabs = SITE_FEATURES.filter((f) => site.features.includes(f.id) && f.id !== 'learn' && f.id !== 'deposit').slice(0, 4);
  return (
    <div className="wiz-preview" style={{ '--p-accent': site.accent, background: dark ? '#0B1530' : '#fff', color: dark ? '#E6ECF5' : '#0B1F3A' } as CSSProperties} aria-label="Live preview">
      <div className="wp-bar"><span /><span /><span /><em>{site.custom_domain ?? `${site.subdomain}.mwasya.site`}</em></div>
      <div className="wp-head">
        {site.logoUrl ? <img src={site.logoUrl} alt="" /> : <i style={{ background: site.accent, color: onBrand(site.accent) }}>{site.name.slice(0, 2).toUpperCase()}</i>}
        <b>{site.name}</b>
        {site.features.includes('deposit') && <u>Deposit</u>}
      </div>
      <div className="wp-tabs">{['Dashboard', ...tabs.map((x) => x.label)].map((l, i) => <span key={l} className={i === 0 ? 'on' : ''}>{l}</span>)}</div>
      <div className="wp-hero">
        <small>● LIVE MARKETS</small>
        <strong>{t.name} · {site.name}</strong>
        <p>{site.tagline || t.hero}</p>
        <span className="row" style={{ gap: 8 }}><u>Start trading</u><s>Explore bots</s></span>
      </div>
    </div>
  );
}

function BotsStep({ site, selected, onChange }: { site: Site; selected: string[]; onChange: (ids: string[]) => void }) {
  const [bots, setBots] = useState<CatalogBot[] | null>(null);
  const [q, setQ] = useState('');
  const [upName, setUpName] = useState('');
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const load = () => fetch('/api/sites/catalog', { credentials: 'same-origin' }).then((r) => r.json()).then((j) => setBots(j.bots ?? [])).catch(() => setBots([]));
  useEffect(() => { void load(); }, []);
  // First visit with nothing chosen: pre-select everything.
  const sel = useMemo(() => new Set(selected.length || !bots ? selected : bots.map((b) => b.id)), [selected, bots]);
  useEffect(() => { if (bots && !selected.length && bots.length) onChange(bots.map((b) => b.id)); }, [bots]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (f: File | undefined) => {
    setMsg('');
    if (!f) return;
    if (!/\.xml$/i.test(f.name) || f.size > 400_000) return setMsg('Choose a Deriv Bot .xml file under 400 KB.');
    const r = await fetch('/api/xmlbots', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ name: upName || f.name.replace(/\.xml$/i, ''), xml: await f.text() }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setMsg(j.error && j.error !== 'server_error' ? j.error : 'Upload failed.');
    setUpName('');
    await load();
    onChange([...sel, j.bot.id]);
  };

  const shown = (bots ?? []).filter((b) => !q || b.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="wiz-q">
      <h1>Which free bots should appear?</h1>
      <p>These show on the Free Bots page of {site.name}.</p>
      <div className="wiz-panel stack" style={{ gap: 12 }}>
        <b style={{ color: 'var(--success)' }}>{sel.size} selected</b>
        <div className="row" style={{ gap: 8 }}>
          <input className="input" style={{ flex: '1 1 200px' }} placeholder="Name for your bot, e.g. Over 2 Recovery" value={upName} onChange={(e) => setUpName(e.target.value)} />
          <button className="btn btn-primary" onClick={() => fileRef.current?.click()}>Upload .xml</button>
          <input ref={fileRef} type="file" accept=".xml" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        {msg && <p className="error">{msg}</p>}
        <div className="row" style={{ gap: 8 }}>
          <SearchBox style={{ flex: 1 }} placeholder="Search bots…" value={q} onChange={setQ} slash={false} />
          <button className="btn btn-secondary" onClick={() => onChange((bots ?? []).map((b) => b.id))}>Select all</button>
          <button className="btn btn-secondary" onClick={() => onChange([])}>Clear</button>
        </div>
        {bots === null ? <p className="muted"><span className="spinner" />Loading…</p> : bots.length === 0 ? <p className="muted">No bots yet. Upload a Deriv Bot .xml file above.</p> : (
          <ul className="wiz-bots">
            {shown.map((b) => (
              <li key={b.id}>
                <label>
                  <input type="checkbox" checked={sel.has(b.id)} onChange={(e) => onChange(e.target.checked ? [...sel, b.id] : [...sel].filter((x) => x !== b.id))} />
                  <span className="stack"><b>{b.name}</b><span className="hint">{b.mine ? 'Your bot' : 'Catalog'}{b.description ? ` · ${b.description}` : ''}</span></span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
