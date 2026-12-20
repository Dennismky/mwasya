import { useCallback, useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { CopyButton } from './CopyButton';
import { toast } from './motion';
import { squareImage } from '../lib/imageFile';
import { cleanAppId } from '../pages/sites/DerivHelper';

/**
 * "Set it up for me": the mentor sends their details in one short form; the owner sees every request in Network and
 * sets the site up for them (allowed only while the request is open, see ownerHelp in api/platform.ts).
 * The one thing only the mentor can do is on Deriv (their own Deriv app and its Redirect URIs), so the form asks for the
 * App ID if they have it, and the owner sends them the callback links to add.
 */
interface Details { name: string; subdomain?: string; accent?: string; domain?: string; derivAppId?: string; whatsapp: string; note?: string }
interface MyRequest { id: string; site_id: string | null; status: 'open' | 'done' | 'cancelled'; details: Details; has_logo: boolean; owner_note: string | null; created_at: string; updated_at: string }
interface OwnerRequest extends Omit<MyRequest, 'has_logo'> {
  operator_id: string; details: Details;
  site_name: string | null; subdomain: string | null; custom_domain: string | null; domain_status: string | null; deriv_app_id: string | null; site_status: string | null;
  sub_login_at: string | null; domain_login_at: string | null; accounts: string | null;
}

const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });
const ROOT = 'mwasya.site';

/** wa.me wants the number with its country code and no +. EDIT HERE: the country code added to numbers starting with 0. */
export const waLink = (n: string, text = '') => {
  const d = n.replace(/\D/g, '');
  return `https://wa.me/${d.startsWith('0') ? `254${d.slice(1)}` : d}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
};

/* ------------------------------------------------------------------ mentor side (My websites) */

export function SetupRequestCard({ siteId }: { siteId?: string }) {
  const [req, setReq] = useState<MyRequest | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => { fetch('/api/setup', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { request: null })).then((j) => setReq(j.request ?? null)).catch(() => setReq(null)); }, []);
  useEffect(load, [load]);
  if (req === undefined) return null;

  const cancel = async () => {
    if (!req || !confirm('Cancel your request? You can send a new one any time.')) return;
    const r = await post(`/api/setup/${req.id}`, { action: 'cancel' });
    if (r.ok) { toast('Request cancelled'); load(); }
  };

  return (
    <section className="card stack glowcard sr" style={{ gap: 12, '--glow': '#16A34A' } as CSSProperties}>
      {req?.status === 'open' && !open ? (
        <>
          <div className="row" style={{ gap: 10, alignItems: 'center' }}><span className="sr-dot" aria-hidden="true" /><h2 style={{ fontSize: 18, fontWeight: 600 }}>We're setting up your site</h2></div>
          <p className="hint">Sent {new Date(req.updated_at).toLocaleString()}. Mwasya will message you on WhatsApp ({req.details.whatsapp}) when it's ready, or if we need something from you.</p>
          <p className="hint"><b>The one step only you can do:</b> add your site's login links to your own Deriv app. We'll send you the exact links.</p>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setOpen(true)}>Change what I sent</button>
            <button className="btn btn-secondary" onClick={() => void cancel()}>Cancel request</button>
          </div>
        </>
      ) : open ? (
        <SetupForm siteId={siteId ?? req?.site_id ?? undefined} prev={req?.status === 'open' ? req.details : undefined} onDone={() => { setOpen(false); load(); }} onCancel={() => setOpen(false)} />
      ) : (
        <>
          {req?.status === 'done' && <p className="sr-done">✓ Your setup request is done.{req.owner_note ? ` ${req.owner_note}` : ''}</p>}
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div className="stack" style={{ gap: 4 }}>
              <h2 style={{ fontSize: 18, fontWeight: 600 }}>Stuck? Let Mwasya set it up for you</h2>
              <p className="hint">Send your site name, colour, logo and domain in one short form. We do the rest and message you on WhatsApp.</p>
            </div>
            <button className="btn btn-primary" onClick={() => setOpen(true)}>Set it up for me</button>
          </div>
        </>
      )}
    </section>
  );
}

function SetupForm({ siteId, prev, onDone, onCancel }: { siteId?: string; prev?: Details; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState<Details>(prev ?? { name: '', whatsapp: '', accent: '#2563EB' });
  const [logo, setLogo] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const v = (k: keyof Details) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const send = async () => {
    setBusy(true); setErrors({});
    const r = await post('/api/setup', { ...f, siteId, ...(logo ? { logo } : {}) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.status === 422) return setErrors(j.errors ?? {});
    if (!r.ok) return setErrors({ form: j.error ?? 'Could not send. Try again.' });
    toast('Sent. We will message you on WhatsApp.');
    onDone();
  };
  const err = (k: string) => errors[k] && <small className="error">{errors[k]}</small>;
  const appWarn = f.derivAppId ? cleanAppId(f.derivAppId).warn : undefined;

  // EDIT HERE: the boxes on the "Set it up for me" form.
  return (
    <div className="stack" style={{ gap: 12 }}>
      <h2 style={{ fontSize: 18, fontWeight: 600 }}>Set it up for me</h2>
      <p className="hint">Only the site name and your WhatsApp are needed. Leave the rest blank if you're not sure.</p>
      <div className="sr-grid">
        <label className="field"><span className="label">Site name *</span><input className="input" maxLength={40} value={f.name} onChange={v('name')} placeholder="e.g. Kilimani Traders" />{err('name')}</label>
        <label className="field"><span className="label">Your WhatsApp *</span><input className="input mono" inputMode="tel" value={f.whatsapp} onChange={v('whatsapp')} placeholder="0712345678" />{err('whatsapp')}</label>
        <label className="field"><span className="label">Free address you'd like</span>
          <span className="sr-addr"><input className="input mono" value={f.subdomain ?? ''} onChange={(e) => setF({ ...f, subdomain: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} placeholder="kilimani" /><small className="mono">.{ROOT}</small></span>{err('subdomain')}</label>
        <label className="field"><span className="label">Your own domain (if you have one)</span><input className="input mono" value={f.domain ?? ''} onChange={v('domain')} placeholder="yoursite.com" />{err('domain')}</label>
        <label className="field"><span className="label">Main colour</span><span className="row" style={{ gap: 8, alignItems: 'center' }}><input type="color" value={f.accent ?? '#2563EB'} onChange={v('accent')} aria-label="Main colour" /><span className="mono hint">{f.accent}</span></span>{err('accent')}</label>
        <div className="field"><span className="label">Logo</span>
          <span className="row" style={{ gap: 8, alignItems: 'center' }}>
            {logo && <img src={logo} alt="" width={40} height={40} style={{ borderRadius: 8, border: '1px solid var(--border)' }} />}
            <button type="button" className="btn btn-secondary" onClick={() => file.current?.click()}>{logo ? 'Change logo' : 'Choose logo'}</button>
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const x = e.target.files?.[0]; if (x) void squareImage(x, 384).then(setLogo).catch(() => setErrors({ logo: 'Could not open this picture. Try another.' })); }} />
          </span>{err('logo')}</div>
        <label className="field sr-wide"><span className="label">Deriv App ID (if you already made one)</span>
          <input className="input mono" value={f.derivAppId ?? ''} onChange={(e) => setF({ ...f, derivAppId: e.target.value.replace(/[^A-Za-z0-9_-]/g, '') })} onPaste={(e) => { e.preventDefault(); setF({ ...f, derivAppId: cleanAppId(e.clipboardData.getData('text')).id }); }} placeholder="1AbC2dEf3GhI4jKl5MnO" />
          {appWarn && <small className="dh-warn">{appWarn}</small>}{err('derivAppId')}</label>
        <label className="field sr-wide"><span className="label">Anything else?</span><textarea className="input" rows={3} maxLength={600} value={f.note ?? ''} onChange={v('note')} placeholder="e.g. I bought my domain on Truehost and I'm stuck on the DNS page." />{err('note')}</label>
      </div>
      {errors.form && <p className="error" role="alert">{errors.form}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary" disabled={busy || f.name.trim().length < 2 || !f.whatsapp.trim()} onClick={() => void send()}>{busy ? 'Sending…' : prev ? 'Update request' : 'Send to Mwasya'}</button>
        <button className="btn btn-secondary" onClick={onCancel}>Back</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ owner side (Network) */

export function OwnerSetupRequests() {
  const navigate = useNavigate();
  const [list, setList] = useState<OwnerRequest[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => { fetch('/api/setup', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { requests: [] })).then((j) => setList(j.requests ?? [])).catch(() => setList([])); }, []);
  useEffect(load, [load]);
  if (!list || list.length === 0) return null;
  const openCount = list.filter((r) => r.status === 'open').length;

  const act = async (r: OwnerRequest, action: 'apply' | 'done' | 'reopen') => {
    const note = action === 'done' ? window.prompt('Note for the mentor (optional), e.g. "Your site is live. Add the 2 links I sent you on WhatsApp."', '') : null;
    if (action === 'done' && note === null) return;
    setBusy(r.id);
    const res = await post(`/api/setup/${r.id}`, { action, note: note ?? undefined });
    const j = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return toast(j.error ?? 'That did not work.', 'error');
    if (action === 'apply') toast(j.skipped?.length ? `Applied, except: ${j.skipped.join('; ')}` : 'Their details are on the site now', j.skipped?.length ? 'info' : 'success');
    else toast(action === 'done' ? 'Marked done' : 'Reopened');
    load();
  };

  return (
    <section className="card stack glowcard" style={{ gap: 14, '--glow': '#16A34A' } as CSSProperties}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <h2 style={{ fontSize: 18, fontWeight: 600 }}>Setup requests {openCount > 0 && <span className="badge badge-green">{openCount} open</span>}</h2>
        <span className="hint">While a request is open you can edit and publish that mentor's site.</span>
      </div>
      <ul className="sr-list">
        {list.map((r) => {
          const d = r.details;
          const sub = r.subdomain ? `https://${r.subdomain}.${ROOT}` : null;
          const dom = r.custom_domain ? `https://${r.custom_domain}` : d.domain ? `https://${d.domain}` : null;
          const links = [sub && `${sub}/callback`, dom && `${dom}/callback`].filter(Boolean) as string[];
          // EDIT HERE: the WhatsApp message sent to a mentor with the links only they can add (on their own Deriv app).
          const msg = `Hi, it's Mwasya. Your site ${r.site_name ?? d.name} is set up. One last step only you can do: on developers.deriv.com open Registered apps → your app → Redirect URIs, add ${links.length > 1 ? 'these links' : 'this link'} and click Save:\n${links.join('\n')}\nThen log in once on your site to check.`;
          return (
            <li key={r.id} className={`sr-item ${r.status}`}>
              <div className="sr-head">
                <b>{r.site_name ?? d.name}</b>
                <span className={`badge ${r.status === 'open' ? 'badge-green' : 'badge-blue'}`}>{r.status}</span>
                <span className="hint">{new Date(r.created_at).toLocaleString()}</span>
                {r.accounts && <span className="hint mono">{r.accounts}</span>}
              </div>
              <div className="sr-facts">
                <Fact k="Name" v={d.name} />
                {d.subdomain && <Fact k="Address" v={`${d.subdomain}.${ROOT}`} />}
                {d.domain && <Fact k="Domain" v={d.domain} />}
                {d.accent && <Fact k="Colour" v={d.accent} swatch={d.accent} />}
                {d.derivAppId && <Fact k="App ID" v={d.derivAppId} />}
                {d.whatsapp ? <Fact k="WhatsApp" v={d.whatsapp} /> : <span className="hint">Opened by you</span>}
              </div>
              {d.note && <p className="sr-note">“{d.note}”</p>}
              <div className="sr-lights">
                <Light ok={!!r.deriv_app_id} text={r.deriv_app_id ? `App ID ${r.deriv_app_id}` : 'No App ID on the site'} />
                <Light ok={r.site_status === 'live'} text={r.site_status === 'live' ? 'Live' : 'Not live'} />
                {r.custom_domain && <Light ok={r.domain_status === 'verified'} text={`DNS ${r.domain_status === 'verified' ? 'connected' : 'not connected yet'}`} />}
                <Light ok={!!r.sub_login_at} text={r.sub_login_at ? 'Login works on free address' : 'No login yet on free address (callback?)'} />
                {r.custom_domain && <Light ok={!!r.domain_login_at} text={r.domain_login_at ? 'Login works on domain' : 'No login yet on domain (callback?)'} />}
              </div>
              {r.owner_note && <p className="hint">Your note: {r.owner_note}</p>}
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {r.status === 'open' && <button className="btn btn-primary" disabled={busy === r.id} onClick={() => void act(r, 'apply')}>Apply their details</button>}
                {r.status === 'open' && r.site_id && <button className="btn btn-secondary" onClick={() => navigate(`/sites/${r.site_id}?step=0&as=setup`)}>Open their setup cards</button>}
                {links.length > 0 && d.whatsapp && <a className="btn btn-secondary" href={waLink(d.whatsapp, msg)} target="_blank" rel="noreferrer">WhatsApp the callback links ↗</a>}
                {links.length > 0 && <CopyButton text={links.join('\n')} label="Copy callback links" />}
                {r.status === 'open'
                  ? <button className="btn btn-secondary" disabled={busy === r.id} onClick={() => void act(r, 'done')}>Mark done</button>
                  : <button className="btn btn-secondary" disabled={busy === r.id} onClick={() => void act(r, 'reopen')}>Reopen</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Fact({ k, v, swatch }: { k: string; v: string; swatch?: string }) {
  return (
    <span className="sr-fact">
      <small>{k}</small>
      <span className="row" style={{ gap: 6, alignItems: 'center' }}>{swatch && <i className="sr-sw" style={{ background: swatch }} />}<b className="mono">{v}</b><CopyButton text={v} label={`Copy ${k}`} className="cpy-sm" /></span>
    </span>
  );
}
function Light({ ok, text }: { ok: boolean; text: string }) {
  return <span className={`sr-light ${ok ? 'ok' : 'bad'}`}><i aria-hidden="true" />{text}</span>;
}
