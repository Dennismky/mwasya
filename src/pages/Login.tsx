import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthCard } from '../components/AuthCard';
import { KEY_INVITE, devSignIn, getSession, safeReturnPath, startLogin } from '../lib/derivAuth';
import { toast } from '../components/motion';

export const KEY_PENDING_PROFILE = 'mw_pending_profile';

/** `/` on mwasya.site — mentor sign-in. The Deriv password is only ever typed on Deriv's own page (OAuth 2.0 + PKCE). */
export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state ?? {}) as { from?: string; error?: string };
  const returnTo = safeReturnPath(state.from);
  const [checking, setChecking] = useState(true);
  const [invited] = useState(() => /[?&]invite=/.test(location.search));
  const [devOpen, setDevOpen] = useState(false);

  useEffect(() => {
    getSession()
      .then(async (s) => {
        if (!s.loggedIn) return setChecking(false);
        // Already signed in and opened an invite link: try to join that mentor's network, and say what happened.
        const fromUrl = new URLSearchParams(window.location.search).get('invite');
        const code = (fromUrl && /^[A-Za-z0-9_-]{10,40}$/.test(fromUrl) ? fromUrl : null) ?? localStorage.getItem(KEY_INVITE);
        if (code && s.operator) {
          localStorage.removeItem(KEY_INVITE);
          const r = await fetch('/api/invites/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ code }) }).catch(() => null);
          const j = (r?.ok ? await r.json().catch(() => ({})) : {}) as { joined?: boolean; inviter?: string | null; alreadyUnder?: boolean };
          if (j.joined) toast(`You joined ${j.inviter ?? 'your mentor'}'s network.`);
          else if (r?.ok && !j.alreadyUnder) toast("This invite link can't move your account: it already has its place in the network. Ask Mwasya support if it's wrong.", 'error');
        }
        navigate(returnTo, { replace: true });
      })
      .catch(() => setChecking(false));
  }, [navigate, returnTo]);

  // Invite links: mwasya.site/?invite=CODE → remember it for the login (it places the new mentor under the inviter).
  // The card does not say who invited them; an invalid or used-up code is simply forgotten.
  useEffect(() => {
    const fromUrl = new URLSearchParams(location.search).get('invite');
    if (fromUrl && /^[A-Za-z0-9_-]{10,40}$/.test(fromUrl)) {
      localStorage.setItem(KEY_INVITE, fromUrl);
      window.history.replaceState(null, '', '/');
    }
    const code = localStorage.getItem(KEY_INVITE);
    if (!code) return;
    fetch(`/api/invites/info?code=${encodeURIComponent(code)}`)
      .then((r) => (r.ok ? r.json() : { valid: false }))
      .then((j: { valid: boolean }) => { if (!j.valid) localStorage.removeItem(KEY_INVITE); })
      .catch(() => undefined);
  }, [location.search]);

  return (
    <>
    <AuthCard
      brand={{
        name: 'Mwasya',
        kicker: 'YOUR TRADING BRAND STUDIO',
        blurb: 'Build branded Deriv trading sites, give clients ready-made bots, grow your mentor network and earn markup on every trade.',
        chips: <>
          <span><b>EUR/USD</b> 1.0842 <em className="up">▲ 0.12%</em></span>
          <span><b>Vol 100</b> 1,284.37 <em className="down">▼ 0.08%</em></span>
        </>,
      }}
      checking={checking}
      askName
      initialView={invited ? 'signup' : 'login'}
      error={state.error}
      onStart={async (signup, { name, email }) => {
        if (signup) localStorage.setItem(KEY_PENDING_PROFILE, JSON.stringify({ name: name.slice(0, 60), email: email.slice(0, 120) }));
        await startLogin({ signup, returnTo, fresh: !signup, email: email || undefined });
      }}
      legal={<><Link to="/about">About Mwasya</Link> · Built on the Deriv API · Trading carries risk. · <button type="button" className="auth-link" onClick={() => setDevOpen(true)}>Developer sign-in</button></>}
    />
    {devOpen && <DevSignIn onClose={() => setDevOpen(false)} onDone={() => navigate(returnTo, { replace: true })} />}
    </>
  );
}

/**
 * EDIT HERE: the developer's own sign-in (name + password, no Deriv). Mentors and clients never need it: they sign in
 * with Deriv. Set up on the server with DEV_LOGIN and DEV_LOGIN_PASSWORD_HASH (see api/_lib/devLogin.ts).
 */
function DevSignIn({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="devlogin-back" role="dialog" aria-modal="true" aria-label="Developer sign-in" onClick={onClose}>
      <form className="devlogin" onClick={(e) => e.stopPropagation()} onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        const err = await devSignIn(name, password);
        setBusy(false);
        if (err) setError(err); else onDone();
      }}>
        <b>Developer sign-in</b>
        <span className="hint">For the platform developer only. Mentors sign in with Deriv.</span>
        <input className="input" autoFocus autoComplete="username" placeholder="Name or email" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name or email" />
        <input className="input" type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !name || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </div>
      </form>
    </div>
  );
}
