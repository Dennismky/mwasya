import { useEffect, useState } from 'react';
import BuyDomain from './BuyDomain';
import { CopyButton } from '../../components/CopyButton';

interface DnsRecord { type: string; name: string; value: string }
interface DomainInfo { domain: string | null; status: 'none' | 'pending' | 'verified' | 'error'; records?: DnsRecord[]; error?: string; registeredUntil?: string | null; verified?: boolean; configured?: boolean; secure?: boolean }

/** Connect the mentor's own domain (e.g. statefx.pro): we attach it on Vercel and show the DNS records to set. */
/** Connect a domain to one site: buy a new one, or connect one the mentor already owns. */
export default function DomainStep({ siteId, onChange, initialMode = 'buy' }: { siteId: string; onChange?: () => void; initialMode?: 'buy' | 'own' }) {
  const [info, setInfo] = useState<DomainInfo | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [mode, setMode] = useState<'buy' | 'own'>(initialMode);

  const handle = async (r: Response) => {
    const j = await r.json().catch(() => ({}));
    if (r.status === 204) { setInfo({ domain: null, status: 'none' }); return; }
    if (r.status === 402) return setMsg('Activate your account in Billing first.');
    if (!r.ok) return setMsg(typeof j.error === 'string' && j.error !== 'server_error' ? j.error : 'Something went wrong. Try again.');
    setInfo(j);
  };
  const check = async () => { setBusy(true); setMsg(''); await handle(await fetch(`/api/sites/${siteId}/domain`, { credentials: 'same-origin' })); setBusy(false); };
  useEffect(() => { void check(); }, [siteId]); // eslint-disable-line react-hooks/exhaustive-deps
  // While the domain is still connecting, check again by itself (this also asks for the https certificate).
  // EDIT HERE: how often (ms) and for how long the domain step re-checks on its own.
  const AUTO_EVERY = 45_000, AUTO_FOR = 30 * 60_000;
  const waiting = info?.status === 'pending';
  useEffect(() => {
    if (!waiting) return;
    const until = Date.now() + AUTO_FOR;
    const t = setInterval(() => {
      if (Date.now() > until) return clearInterval(t);
      if (document.visibilityState === 'visible') void fetch(`/api/sites/${siteId}/domain`, { credentials: 'same-origin' }).then(handle).catch(() => undefined);
    }, AUTO_EVERY);
    return () => clearInterval(t);
  }, [waiting, siteId]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = async () => {
    setBusy(true); setMsg('');
    await handle(await fetch(`/api/sites/${siteId}/domain`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ domain: input }) }));
    setBusy(false);
  };
  const remove = async () => {
    if (!confirm('Disconnect this domain? Your site stays on its mwasya.site address.')) return;
    setBusy(true);
    await handle(await fetch(`/api/sites/${siteId}/domain`, { method: 'DELETE', credentials: 'same-origin' }));
    setBusy(false);
  };

  const d = info?.domain;
  const securing = info?.status === 'pending' && info.verified && info.configured && !info.secure;
  return (
    <div className="stack" style={{ gap: 14, padding: 16, borderRadius: 10, border: '1px solid var(--border)' }}>
      <b>Your own domain</b>
      {!d ? (
        <>
          <div className="seg" role="tablist" aria-label="Domain option">
            <button role="tab" aria-selected={mode === 'buy'} className={mode === 'buy' ? 'on' : ''} onClick={() => setMode('buy')}>Buy a new domain</button>
            <button role="tab" aria-selected={mode === 'own'} className={mode === 'own' ? 'on' : ''} onClick={() => setMode('own')}>I already own one</button>
          </div>
          {mode === 'buy' ? <BuyDomain siteId={siteId} onConnected={() => { void check(); onChange?.(); }} /> : (
            <>
              <div className="row" style={{ gap: 8 }}>
                <input className="input mono" style={{ flex: '1 1 240px' }} placeholder="yourbrand.com or trade.yourbrand.com" value={input}
                  onChange={(e) => setInput(e.target.value.trim().toLowerCase())} aria-label="Your domain" />
                <button className="btn btn-primary" disabled={busy || input.length < 4} onClick={connect}>{busy ? 'Connecting…' : 'Connect'}</button>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <div className="row" style={{ gap: 10, alignItems: 'center' }}>
            <span className="mono" style={{ fontWeight: 700 }}>{d}</span>
            <span className={`badge ${info?.status === 'verified' ? 'badge-green' : 'badge-blue'}`} style={info?.status === 'error' ? { background: 'var(--danger-tint)', color: 'var(--danger)' } : undefined}>
              {info?.status === 'verified' ? 'Live' : info?.status === 'error' ? 'Problem' : securing ? 'Securing (https)' : 'Waiting for DNS'}
            </span>
            <span style={{ flex: 1 }} />
            <button className="btn btn-secondary" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check again'}</button>
            <button className="btn btn-secondary" disabled={busy} onClick={remove}>Disconnect</button>
          </div>
          {info?.registeredUntil && <p className="hint" style={{ color: 'var(--success)', fontWeight: 600 }}>✓ Registered and paid until {new Date(info.registeredUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</p>}
          {info?.status === 'verified' ? (
            <p className="hint">Your trading site is live at <a href={`https://${d}`} target="_blank" rel="noreferrer">https://{d}</a>.</p>
          ) : securing ? (
            <p className="hint">DNS is set. Your secure certificate is being issued; this usually takes a few minutes. Press Check again shortly. Share the link only once this says Live.</p>
          ) : (
            <>
              <p className="hint">Add {info?.records && info.records.length > 1 ? 'these DNS records' : 'this DNS record'}.</p>
              <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflowX: 'auto' }}>
                <table className="table">
                  <thead><tr><th>Type</th><th>Name / Host</th><th>Value / Points to</th></tr></thead>
                  <tbody>
                    {(info?.records ?? []).map((r) => (
                      <tr key={r.type + r.name + r.value}><td className="mono">{r.type}</td><td className="mono"><span className="cpy-cell">{r.name}<CopyButton text={r.name} label="Copy host" className="cpy-sm" /></span></td><td className="mono"><span className="cpy-cell" style={{ overflowWrap: 'anywhere' }}>{r.value}<CopyButton text={r.value} label="Copy value" className="cpy-sm" /></span></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {/* EDIT HERE: the steps for adding the domain's callback to the mentor's Deriv app. */}
          <div className="notice dom-cb">
            <b>Add this callback to your Deriv app</b>
            <span className="dom-cb-uri"><code className="mono">https://{d}/callback</code><CopyButton text={`https://${d}/callback`} label="Copy URI" /></span>
            <ol>
              <li>Click the copy icon above.</li>
              <li>Open <a href="https://developers.deriv.com" target="_blank" rel="noreferrer">developers.deriv.com</a> and log in.</li>
              <li>Open <b>Registered apps</b> and click your app (the one whose App ID you pasted on Card 8).</li>
              <li>Find <b>Redirect URIs</b>, add a new one and paste. <b>Keep the existing one</b> ending in <span className="mono">.mwasya.site/callback</span>.</li>
              <li>Click <b>Save</b>.</li>
            </ol>
            <small>Why: Deriv only sends clients back to addresses on this list. Without it, clients who open {d} can't log in.</small>
          </div>
        </>
      )}
      {(msg || info?.error) && <p className="error" role="alert">{msg || info?.error}</p>}
    </div>
  );
}
