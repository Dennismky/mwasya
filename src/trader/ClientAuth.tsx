import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import BotLogo from '../components/BotLogo';
import { brandNeon, brandOnDark, onBrand } from '../lib/brandText';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface ClientBrand { name: string; logoUrl?: string | null; accent: string; blurb: string; seed: string }

/**
 * Sign-in for a mentor's own trading site. Its own look (not the mwasya.site card): a deep 3D scene of floating cards
 * in the site's colour beside a glass sign-in panel. The Deriv password is only ever typed on Deriv's own page.
 */
export default function ClientAuth({ brand, live, checking, error: outerError, onStart, legal }: {
  brand: ClientBrand;
  /** Live price chips for the markets card. */
  live?: ReactNode;
  checking: boolean;
  error?: string;
  onStart: (signup: boolean, email: string) => Promise<void>;
  legal?: ReactNode;
}) {
  const [view, setView] = useState<'login' | 'signup' | 'forgot'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const scene = useRef<HTMLDivElement>(null);
  const shownError = error || outerError;

  // The cards lean towards the pointer. EDIT HERE: how far they tilt (degrees).
  useEffect(() => {
    const el = scene.current;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches || matchMedia('(hover: none)').matches) return;
    const TILT = 10;
    let raf = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.setProperty('--ry', `${((e.clientX / innerWidth) - 0.5) * TILT * 2}deg`);
        el.style.setProperty('--rx', `${(0.5 - (e.clientY / innerHeight)) * TILT}deg`);
      });
    };
    addEventListener('pointermove', move);
    return () => { removeEventListener('pointermove', move); cancelAnimationFrame(raf); };
  }, []);

  const start = (signup: boolean) => {
    setBusy(true);
    onStart(signup, email.trim()).catch((e: Error) => { setError(e.message); setBusy(false); });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (email.trim() && !EMAIL_RE.test(email.trim())) return setError('Enter a valid email address.');
    start(view === 'signup');
  };
  const go = (v: typeof view) => { setView(v); setError(''); };

  const a = brand.accent || '#1F4FD1';
  const fill = brandOnDark(a);
  const style = { '--ca-a': fill, '--ca-on': onBrand(fill), '--ca-neon': brandNeon(a) } as CSSProperties;
  const initial = brand.name.trim().charAt(0).toUpperCase() || 'T';

  return (
    <div className="ca" style={style}>
      <div className="ca-sky" aria-hidden="true"><i className="ca-orb o1" /><i className="ca-orb o2" /><i className="ca-orb o3" /></div>
      <div className="ca-floor" aria-hidden="true" />

      <div className="ca-wrap">
        {/* 3D scene: three floating cards */}
        <div className="ca-scene" ref={scene} aria-hidden="true">
          <div className="ca-stack">
            <div className="ca-c ca-c1">
              <small>Live markets</small>
              <div className="ca-live">{live}</div>
            </div>
            <div className="ca-c ca-c2">
              <BotLogo seed={brand.seed} size={84} />
              <div><b>Smart bots</b><small>Run on your own Deriv account</small></div>
            </div>
            <div className="ca-c ca-c3">
              <small>Today</small>
              <svg viewBox="0 0 160 54" className="ca-spark"><path d="M0 44 L16 40 L28 46 L44 30 L58 34 L72 22 L86 28 L100 16 L114 22 L128 10 L144 16 L160 6" /></svg>
              <div className="ca-pills"><span>Bots</span><span>Charts</span><span>Signals</span></div>
            </div>
          </div>
        </div>

        {/* Sign-in panel */}
        <main className="ca-panel" aria-busy={checking}>
          <div className="ca-brand">
            {brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : <span>{initial}</span>}
            <b>{brand.name}</b>
          </div>
          <h1 key={view}>{view === 'login' ? 'Welcome back' : view === 'signup' ? 'Join ' + brand.name : 'Reset password'}</h1>
          <p className="ca-sub">{view === 'forgot' ? 'Reset it on Deriv, then come back here.' : brand.blurb}</p>

          {checking ? (
            <p className="ca-check" aria-live="polite"><span className="lg-spin" /> Checking your session…</p>
          ) : view === 'forgot' ? (
            <div className="ca-form">
              <ol className="ca-steps">
                <li>Continue to Deriv's sign-in page.</li>
                <li>Choose <b>Forgot password?</b> and enter your email.</li>
                <li>Open Deriv's email and set a new password.</li>
                <li>Sign in here with it.</li>
              </ol>
              <button className="ca-btn" disabled={busy} onClick={() => start(false)}>{busy ? <span className="lg-spin" /> : 'Continue to Deriv'}</button>
              {shownError && <p className="ca-err" role="alert">{shownError}</p>}
              <button type="button" className="ca-link" onClick={() => go('login')}>← Back to sign in</button>
            </div>
          ) : (
            <form className="ca-form" onSubmit={submit} noValidate>
              {view === 'login' && (
                <label className="ca-in">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>
                  <input type="email" autoComplete="email" inputMode="email" placeholder="Your Deriv email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Deriv email" maxLength={120} />
                </label>
              )}
              <button className="ca-btn" type="submit" disabled={busy} aria-busy={busy}>
                {busy ? <span className="lg-spin" /> : view === 'login' ? 'Sign in with Deriv' : 'Create a Deriv account'}
              </button>
              {shownError && <p className="ca-err" role="alert">{shownError}</p>}
              <div className="ca-row">
                {view === 'login'
                  ? <><button type="button" className="ca-link" onClick={() => go('signup')}>New here? Sign up</button><button type="button" className="ca-link" onClick={() => go('forgot')}>Forgot password?</button></>
                  : <button type="button" className="ca-link" onClick={() => go('login')}>Already have an account? Sign in</button>}
              </div>
            </form>
          )}
          <p className="ca-safe">🔒 Your password is typed on Deriv only. This site can trade for you but never withdraw.</p>
        </main>
      </div>
      {legal && <p className="ca-legal">{legal}</p>}
    </div>
  );
}
