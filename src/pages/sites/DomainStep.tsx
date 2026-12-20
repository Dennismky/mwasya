import { useEffect, useState } from 'react';
import BuyDomain from './BuyDomain';
import { CopyButton } from '../../components/CopyButton';

interface DnsRecord { type: string; name: string; value: string }
interface DomainInfo { domain: string | null; status: 'none' | 'pending' | 'verified' | 'error'; records?: DnsRecord[]; error?: string; problems?: string[]; provider?: string; warning?: string; registeredUntil?: string | null; verified?: boolean; configured?: boolean; secure?: boolean }

/** Connect the mentor's own domain (e.g. statefx.pro): we attach it on Vercel and show the DNS records to set. */
/** Connect a domain to one site: buy a new one, or connect one the mentor already owns. */
/**
 * `ownOnly`: only "connect a domain I own" (the owner connecting a mentor's domain from Network: no buying).
 * `prepare`: runs before any change and can stop it (the owner opens a setup request for the mentor first).
 */
export default function DomainStep({ siteId, onChange, initialMode = 'buy', ownOnly, prepare }: { siteId: string; onChange?: () => void; initialMode?: 'buy' | 'own'; ownOnly?: boolean; prepare?: () => Promise<boolean> }) {
  const [info, setInfo] = useState<DomainInfo | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [mode, setMode] = useState<'buy' | 'own'>(ownOnly ? 'own' : initialMode);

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
    if (prepare && !(await prepare())) return;
    setBusy(true); setMsg('');
    await handle(await fetch(`/api/sites/${siteId}/domain`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ domain: input }) }));
    setBusy(false);
  };
  const remove = async () => {
    if (!confirm('Disconnect this domain? Your site stays on its mwasya.site address.')) return;
    if (prepare && !(await prepare())) return;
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
          {!ownOnly && <div className="seg" role="tablist" aria-label="Domain option">
            <button role="tab" aria-selected={mode === 'buy'} className={mode === 'buy' ? 'on' : ''} onClick={() => setMode('buy')}>Buy a new domain</button>
            <button role="tab" aria-selected={mode === 'own'} className={mode === 'own' ? 'on' : ''} onClick={() => setMode('own')}>I already own one</button>
          </div>}
          {mode === 'buy' ? <BuyDomain siteId={siteId} onConnected={() => { void check(); onChange?.(); }} /> : (
            <>
              <div className="row" style={{ gap: 8 }}>
                <input className="input mono" style={{ flex: '1 1 240px' }} placeholder="yoursite.com or trade.yoursite.com" value={input}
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
          {info?.warning && <p className="hint" style={{ color: 'var(--warning, #b45309)' }}>{info.warning}</p>}
          {info?.registeredUntil && <p className="hint" style={{ color: 'var(--success)', fontWeight: 600 }}>✓ Registered and paid until {new Date(info.registeredUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</p>}
          {info?.status === 'verified' ? (
            <p className="hint">Your trading site is live at <a href={`https://${d}`} target="_blank" rel="noreferrer">https://{d}</a>.</p>
          ) : securing ? (
            <p className="hint">DNS is set. Your secure certificate is being issued; this usually takes a few minutes. Press Check again shortly. Share the link only once this says Live.</p>
          ) : (
            <>
              {/* EDIT HERE: what the DNS check found wrong on the mentor's domain (from api/_lib/vercelDomains.ts dnsProblems). */}
              {!!info?.problems?.length && (
                <div className="dns-fix" role="alert">
                  <b>We checked {d}. Fix this at {info.provider ?? 'your domain company'}:</b>
                  <ol>{info.problems.map((p) => <li key={p}>{p}</li>)}</ol>
                  <small>Then click Check again. Changes can take a few minutes to show.</small>
                </div>
              )}
              <p className="hint">Add {info?.records && info.records.length > 1 ? 'these DNS records' : 'this DNS record'}{info?.provider ? <> in <b>{info.provider}</b> (that is where {d}'s DNS is managed)</> : ''}.</p>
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
              <DnsHelp records={info?.records ?? []} provider={info?.provider} />
            </>
          )}
          {/* EDIT HERE: the steps for adding the domain's callback to the mentor's Deriv app. */}
          <div className="notice dom-cb">
            <b>Add this callback to your Deriv app</b>
            <span className="dom-cb-uri"><code className="mono">https://{d}/callback</code><CopyButton text={`https://${d}/callback`} label="Copy URI" /></span>
            <ol>
              <li>Click the copy icon next to the link above.</li>
              <li>Open <a href="https://developers.deriv.com" target="_blank" rel="noreferrer">developers.deriv.com</a> and log in.</li>
              <li>Open <b>Registered apps</b> and click your app.</li>
              <li>Under <b>Redirect URIs</b>, click <b>Add</b> and paste the link. Keep the old one.</li>
              <li>Click <b>Save</b>.</li>
              <li>Come back to Mwasya and click <b>Check again</b>.</li>
            </ol>
          </div>
        </>
      )}
      {(msg || info?.error) && <p className="error" role="alert">{msg || info?.error}</p>}
    </div>
  );
}

// EDIT HERE: step-by-step DNS instructions for each domain company. {rows} = how many records to add.
const PROVIDERS: { id: string; name: string; steps: string[] }[] = [
  { id: 'namecheap', name: 'Namecheap', steps: [
    'Go to namecheap.com and sign in.',
    'Click Domain List on the left.',
    'Next to your domain, click Manage.',
    'On the Domain tab, find NAMESERVERS. It must say Namecheap BasicDNS. If it says Custom DNS, change it to Namecheap BasicDNS and click the green tick. (Records in Advanced DNS do nothing while Custom DNS is on.)',
    'Click the Advanced DNS tab.',
    'Under Host Records, delete any old record whose Host is the same as in the table (often a "URL Redirect" or "CNAME" for @ or www). Click the bin icon.',
    'Click Add New Record and choose the Type from the table: A Record for @, CNAME Record for www. Do not choose TXT Record for these.',
    'Host: paste the Name / Host from the table (only @ or www, never your full domain). Value: paste the Value. TTL: Automatic.',
    'Click the green tick to save. Repeat for each row in the table.',
  ] },
  { id: 'godaddy', name: 'GoDaddy', steps: [
    'Go to godaddy.com and sign in.',
    'Click your name at the top right, then My Products.',
    'Next to your domain, click DNS (or Manage DNS).',
    'If there is already a record with the same Type and Name as in the table (for example an A record for @ that says "Parked"), click the pencil icon on it and change its value instead of adding a new one.',
    'Otherwise click Add New Record. Choose the Type from the table.',
    'Name: paste the Name / Host. Value: paste the Value. Leave TTL as it is.',
    'Click Save. Repeat for each row in the table.',
  ] },
  { id: 'truehost', name: 'Truehost', steps: [
    'Go to truehost.co.ke (or your Truehost site) and log in to the client area.',
    'Click Domains, then My Domains.',
    'Next to your domain, click Manage (or the spanner icon).',
    'Open DNS Management (it may say Manage DNS).',
    'Delete any old record with the same Host as in the table.',
    'Add a record: Host Name = the Name / Host from the table, Record Type = the Type, Address = the Value.',
    'Click Save Changes. Repeat for each row in the table.',
    'If your domain uses Truehost hosting (cPanel), do it there instead: cPanel, then Zone Editor, then Manage next to the domain, then + Add Record.',
  ] },
  { id: 'cloudflare', name: 'Cloudflare', steps: [
    'Go to dash.cloudflare.com and log in.',
    'Click your domain.',
    'Click DNS, then Records.',
    'Delete any old record with the same Name as in the table.',
    'Click Add record. Choose the Type from the table.',
    'Name: paste the Name / Host. IPv4 address (or Target): paste the Value.',
    'Proxy status: click the orange cloud so it turns grey (DNS only). This is required.',
    'Click Save. Repeat for each row in the table.',
  ] },
  { id: 'other', name: 'Other', steps: [
    'Log in where you bought your domain.',
    'Open your domain, then look for DNS, DNS Management, DNS Zone or Manage DNS.',
    'Delete any old record with the same Host / Name as in the table.',
    'Add a new record for each row: Type, Host / Name and Value exactly as in the table.',
    'Save.',
  ] },
];

/** Under the DNS table: pick your domain company, get its exact steps. */
function DnsHelp({ records, provider }: { records: DnsRecord[]; provider?: string }) {
  // Open on the company the DNS check found (from the domain's nameservers), else Namecheap.
  const found = PROVIDERS.find((x) => x.name === provider)?.id ?? (provider ? 'other' : 'namecheap');
  const [p, setP] = useState(found);
  useEffect(() => { setP(found); }, [found]);
  const prov = PROVIDERS.find((x) => x.id === p) ?? PROVIDERS[0];
  return (
    <div className="dns-help">
      <b>How to add {records.length > 1 ? `these ${records.length} records` : 'this record'}</b>
      <span className="hint">Where did you buy your domain?</span>
      <div className="dns-prov" role="tablist" aria-label="Domain company">
        {PROVIDERS.map((x) => <button key={x.id} type="button" role="tab" aria-selected={x.id === p} className={x.id === p ? 'on' : ''} onClick={() => setP(x.id)}>{x.name}</button>)}
      </div>
      <ol>
        {prov.steps.map((s) => <li key={s}>{s}</li>)}
        <li>If the Host box does not accept <span className="mono">@</span>, leave it empty. It means your main domain.</li>
        <li>Come back to Mwasya and click <b>Check again</b>. It can take from a few minutes up to a few hours.</li>
      </ol>
    </div>
  );
}
