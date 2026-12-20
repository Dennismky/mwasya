import { useState } from 'react';

/**
 * One-trip Deriv helper: one big button copies each value Deriv's form needs, in the order the form asks for it, and
 * says which box to paste it into. Every Redirect URI the site needs (free address and own domain) is in the same trip.
 * "I already have a Deriv app" leaves only the Redirect URIs (for a domain added after the app was made).
 */
export interface DerivField { label: string; value: string; where: string }

// EDIT HERE: the boxes of Deriv's "Register a new application" form, in its order, and what goes in each.
export function derivFields(site: { name: string; subdomainUrl: string; custom_domain: string | null }, existingApp: boolean): DerivField[] {
  const uris: DerivField[] = [
    { label: 'Redirect URI', value: `${site.subdomainUrl}/callback`, where: 'Paste it in the "Redirect URIs" box.' },
    ...(site.custom_domain ? [{ label: 'Redirect URI for your domain', value: `https://${site.custom_domain}/callback`, where: 'Click "Add" (or +) under Redirect URIs and paste it as a second one. Keep the first one.' }] : []),
  ];
  if (existingApp) return uris;
  return [
    { label: 'App name', value: site.name, where: 'Paste it in the "App name" box.' },
    { label: 'Website URL', value: site.subdomainUrl, where: 'Paste it in the "Website URL" (or "Homepage") box.' },
    ...uris,
  ];
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { window.prompt('Copy this:', text); return false; }
}

export function DerivHelper({ site, existingApp = false }: { site: { name: string; subdomainUrl: string; custom_domain: string | null }; existingApp?: boolean }) {
  const [existing, setExisting] = useState(existingApp);
  const [i, setI] = useState(0);
  const [copied, setCopied] = useState<number | null>(null);
  const fields = derivFields(site, existing);
  const done = i >= fields.length;
  const cur = fields[Math.min(i, fields.length - 1)];

  const copy = async () => {
    await copyText(cur.value);
    setCopied(i);
  };
  const next = () => { setCopied(null); setI((n) => n + 1); };

  return (
    <div className="dh">
      <div className="dh-mode" role="radiogroup" aria-label="Do you have a Deriv app?">
        <button type="button" role="radio" aria-checked={!existing} className={!existing ? 'on' : ''} onClick={() => { setExisting(false); setI(0); setCopied(null); }}>New Deriv app</button>
        <button type="button" role="radio" aria-checked={existing} className={existing ? 'on' : ''} onClick={() => { setExisting(true); setI(0); setCopied(null); }}>I already have one (only add links)</button>
      </div>
      {existing && <p className="hint">On developers.deriv.com open <b>Registered apps</b>, click your app, then add these under <b>Redirect URIs</b> and click <b>Save</b>.</p>}

      <ol className="dh-dots" aria-label="Progress">
        {fields.map((f, n) => <li key={f.label} className={n < i ? 'ok' : n === i ? 'now' : ''} title={f.label}><span>{n < i ? '✓' : n + 1}</span>{f.label}</li>)}
      </ol>

      {!done ? (
        <div className="dh-card">
          <small className="hint">Box {i + 1} of {fields.length}</small>
          <b className="dh-label">{cur.label}</b>
          <code className="mono dh-value">{cur.value}</code>
          {copied === i
            ? <>
                <p className="dh-where">✓ Copied. Now go to the Deriv tab: {cur.where}</p>
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-primary dh-btn" onClick={next}>{i + 1 < fields.length ? `Pasted it · next: ${fields[i + 1].label}` : 'Pasted it · done'}</button>
                  <button type="button" className="btn btn-secondary" onClick={() => void copy()}>Copy again</button>
                </div>
              </>
            : <button type="button" className="btn btn-primary dh-btn" onClick={() => void copy()}>Copy {cur.label}</button>}
          {i > 0 && <button type="button" className="auth-link" onClick={() => { setCopied(null); setI(i - 1); }}>‹ Back</button>}
        </div>
      ) : (
        <div className="dh-card dh-done">
          <b>All boxes filled.</b>
          {existing
            ? <p>Click <b>Save</b> (or <b>Update application</b>) on Deriv. Then log in once on your site to check it.</p>
            : <p>Tick <b>trade</b> only under Scopes, then click <b>Register</b>. Deriv shows your <b>App ID</b>: copy it and paste it in part 3 below.</p>}
          <button type="button" className="auth-link" onClick={() => { setI(0); setCopied(null); }}>Start again</button>
        </div>
      )}
    </div>
  );
}

/**
 * Clean what a mentor pastes into the App ID box: people often paste a whole line or link from Deriv.
 * Takes app_id=/client_id= values from links, else the longest ID-looking word. `warn` explains a likely mistake.
 */
export function cleanAppId(raw: string): { id: string; warn?: string } {
  const t = raw.trim();
  const fromLink = t.match(/(?:app_id|client_id|appId)=([A-Za-z0-9_-]{2,64})/);
  const words = t.match(/[A-Za-z0-9_-]{2,64}/g) ?? [];
  const id = fromLink?.[1] ?? (words.length > 1 ? words.reduce((a, b) => (b.length > a.length ? b : a)) : words[0] ?? '');
  // EDIT HERE: the hint shown for an App ID that looks wrong.
  if (/^\d+$/.test(id)) return { id, warn: 'This is an old number-only ID. New Deriv apps have letters and numbers (like 1AbC2dEf3GhI4jKl5MnO). Copy it from Registered apps on developers.deriv.com.' };
  if (id && id.length < 10) return { id, warn: 'This looks too short for an App ID. Use the copy button next to the App ID on developers.deriv.com.' };
  return { id };
}
