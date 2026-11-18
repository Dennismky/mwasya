/**
 * Adds/removes mentors' custom domains on our Vercel project so Vercel serves them (with automatic HTTPS).
 * Env (server only): VERCEL_TOKEN (scoped to this team), VERCEL_PROJECT_ID, VERCEL_TEAM_ID.
 * Docs: https://vercel.com/docs/rest-api/reference/endpoints/projects/add-a-domain-to-a-project
 */
import { apexOf, doh } from './domainCheck.js';

const API = 'https://api.vercel.com';

export function domainsConfigured(): boolean {
  return Boolean(process.env.VERCEL_TOKEN && process.env.VERCEL_PROJECT_ID);
}

async function call(path: string, init: RequestInit = {}) {
  const team = process.env.VERCEL_TEAM_ID ? `${path.includes('?') ? '&' : '?'}teamId=${encodeURIComponent(process.env.VERCEL_TEAM_ID)}` : '';
  const r = await fetch(`${API}${path}${team}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.VERCEL_TOKEN}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: r.ok, status: r.status, j };
}

export interface DnsRecord { type: 'A' | 'CNAME' | 'TXT'; name: string; value: string }
export interface DomainState {
  verified: boolean; configured: boolean; secure?: boolean; records: DnsRecord[]; error?: string;
  /** Plain fixes for what is wrong in the domain's DNS right now (wrong type, parking page, Cloudflare proxy…). */
  problems?: string[];
  /** Where the domain's DNS is managed (from its nameservers), e.g. "Namecheap", so the mentor knows where to go. */
  provider?: string;
  warning?: string;
}

/** True once the domain answers over https (its certificate is issued). DNS can be right minutes or hours before this. */
async function answersHttps(domain: string): Promise<boolean> {
  try {
    const r = await fetch(`https://${domain}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(6000) });
    return r.status > 0;
  } catch { return false; }
}

// Addresses Vercel serves sites on. EDIT HERE if Vercel publishes new ones.
const VERCEL_IP = /^(76\.76\.21\.|216\.198\.79\.|66\.33\.60\.|64\.29\.17\.)/;

/**
 * Looks at the domain's public DNS (Cloudflare / Google resolvers) and says, in plain words, what is wrong:
 * the wrong record type (e.g. the IP saved as TXT), a parking page, an old site, a missing record.
 * Empty = nothing wrong found (DNS may just still be spreading).
 */
export async function dnsProblems(domain: string): Promise<string[]> {
  const { Resolver } = await import('node:dns/promises');
  const dns = new Resolver({ timeout: 2500, tries: 1 });
  dns.setServers(['1.1.1.1', '8.8.8.8']);
  const q = async <T>(fn: () => Promise<T>): Promise<T | null> => { try { return await fn(); } catch { return null; } };
  const out: string[] = [];
  const checkCname = async (host: string, label: string) => {
    const c = await q(() => dns.resolveCname(host));
    if (c?.length) {
      if (!/vercel-dns(-\d+)?\.com\.?$/i.test(c[0])) out.push(`${label} points to ${c[0]} (an old site or a parking page). Change its Value to cname.vercel-dns.com.`);
      return;
    }
    const txt = (await q(() => dns.resolveTxt(host)))?.flat() ?? [];
    if (txt.some((x) => /vercel-dns/i.test(x))) { out.push(`${label} is saved as a TXT record. Delete it and add it again with Type CNAME Record, Value cname.vercel-dns.com.`); return; }
    const a = await q(() => dns.resolve4(host));
    if (a?.length && !a.every((ip) => VERCEL_IP.test(ip))) { out.push(`${label} is an A record pointing to ${a.join(', ')}. Delete it and add a CNAME Record with Value cname.vercel-dns.com.`); return; }
    if (!a?.length) out.push(`${label} is missing. Add a CNAME Record with Value cname.vercel-dns.com.`);
  };
  if (isApex(domain)) {
    const a = await q(() => dns.resolve4(domain));
    const txt = (await q(() => dns.resolveTxt(domain)))?.flat() ?? [];
    if (!a?.length) {
      if (txt.some((x) => VERCEL_IP.test(x.trim()))) out.push('The @ record is saved as a TXT record. Delete it and add it again with Type A Record, Host @, Value 76.76.21.21.');
      else out.push('There is no A record for @. Add one: Type A Record, Host @, Value 76.76.21.21.');
    } else {
      const other = a.filter((ip) => !VERCEL_IP.test(ip));
      if (other.length === a.length) out.push(`The @ record points to ${other.join(', ')} (an old site or a parking page). Change its Value to 76.76.21.21.`);
      else if (other.length) out.push(`Delete the extra A record for @ pointing to ${other.join(', ')}. Keep only 76.76.21.21.`);
    }
    await checkCname(`www.${domain}`, 'The www record');
  } else {
    await checkCname(domain, `The ${hostName(domain, apexOf(domain))} record`);
  }
  return out;
}

/** Is the domain the apex (statefx.pro, brand.co.ke) or a subdomain (trade.brand.com)? */
export function isApex(domain: string): boolean {
  return apexOf(domain) === domain;
}

/** A host name as registrars want it: relative to the registered domain ("@" for the domain itself). */
function hostName(fqdn: string, apex: string): string {
  const f = fqdn.replace(/\.$/, '').toLowerCase();
  return f === apex ? '@' : f.endsWith(`.${apex}`) ? f.slice(0, -apex.length - 1) : f;
}

// EDIT HERE: who manages a domain's DNS, recognised from its nameservers (shown so mentors know where to add records).
const PROVIDERS: [RegExp, string][] = [
  [/cloudflare\.com$/, 'Cloudflare'], [/domaincontrol\.com$/, 'GoDaddy'], [/registrar-servers\.com$/, 'Namecheap'],
  [/truehost|truehostcloud/, 'Truehost'], [/hostafrica/, 'HostAfrica'], [/safaricom|kenyawebexperts|kenic/, 'your Kenyan registrar'],
  [/dns-parking\.com$|hostinger/, 'Hostinger'], [/googledomains\.com$|squarespacedns|squarespace/, 'Squarespace'],
  [/name\.com$/, 'Name.com'], [/porkbun\.com$/, 'Porkbun'], [/hover\.com$/, 'Hover'], [/bluehost\.com$/, 'Bluehost'],
  [/hostgator\.com$/, 'HostGator'], [/dynadot\.com$/, 'Dynadot'], [/namesilo\.com$/, 'NameSilo'], [/ionos|ui-dns/, 'IONOS'],
  [/awsdns/, 'Amazon Route 53'], [/azure-dns/, 'Azure'], [/googledomains|google\.com$/, 'Google Cloud DNS'],
  [/vercel-dns\.com$/, 'Vercel'], [/digitalocean\.com$/, 'DigitalOcean'], [/wixdns\.net$/, 'Wix'], [/spaceship\.net$/, 'Spaceship'],
  [/web4africa|webhostkenya|kenyahost|hostpinnacle|sasahost|eaglehost/, 'your hosting company'],
];

const answers = async (name: string, type: string, code: number) =>
  ((await doh(name, type))?.answers ?? []).filter((a) => a.type === code).map((a) => a.data.replace(/\.$/, '').toLowerCase());

/**
 * What stops the domain from pointing here, in plain words, the same at every registrar: dnsProblems (wrong record type,
 * parking page, missing record…) plus who manages the DNS, Cloudflare's orange cloud and IPv6 records. Never throws.
 */
async function diagnose(domain: string, records: DnsRecord[]): Promise<{ provider?: string; problems: string[] }> {
  try {
    const apex = apexOf(domain);
    const [found, ns, a, aaaa] = await Promise.all([dnsProblems(domain).catch(() => [] as string[]), answers(apex, 'NS', 2), answers(domain, 'A', 1), answers(domain, 'AAAA', 28)]);
    const provider = PROVIDERS.find(([re]) => ns.some((n) => re.test(n)))?.[1];
    const wantA = records.filter((r) => r.type === 'A').map((r) => r.value);
    let problems = found;
    // Cloudflare's proxy (orange cloud) hides the real record behind Cloudflare's own IPs: that is the fix, not "change the IP".
    if (provider === 'Cloudflare' && a.length && !a.some((ip) => wantA.includes(ip) || VERCEL_IP.test(ip))) {
      problems = ['In Cloudflare, click the orange cloud next to each record in the table so it turns grey ("DNS only"), then Save.',
        ...found.filter((p) => !/points to|old site|parking/.test(p))];
    }
    if (aaaa.length) problems.push(`Delete the AAAA (IPv6) record${aaaa.length > 1 ? 's' : ''} for ${hostName(domain, apex)}. They send visitors to the old site.`);
    return { provider, problems };
  } catch { return { problems: [] }; }
}

// EDIT HERE: how often we may ask Vercel for a certificate for the same domain (stays well inside Let's Encrypt limits).
const CERT_RETRY_MS = 10 * 60_000;
const certAsked = new Map<string, number>();

/** Issue the https certificate for a domain (and its www) on Vercel. True if a certificate was issued. Never throws. */
async function requestCert(domain: string): Promise<boolean> {
  const last = certAsked.get(domain) ?? 0;
  if (Date.now() - last < CERT_RETRY_MS) return false;
  certAsked.set(domain, Date.now());
  let issued = false;
  for (const cn of isApex(domain) ? [domain, `www.${domain}`] : [domain]) {
    const r = await call('/v8/certs', { method: 'POST', body: JSON.stringify({ cns: [cn] }) }).catch(() => null);
    if (r?.ok) issued = issued || cn === domain;
    else console.error('requestCert', cn, r?.status, (r?.j.error as { code?: string } | undefined)?.code);
  }
  return issued;
}

interface Recommended { recommendedIPv4?: { rank?: number; value?: string[] }[]; recommendedCNAME?: { rank?: number; value?: string }[] }

/** The records to add: Vercel's own recommended values for this domain when it gave them, else its standard ones. */
function recordsFor(domain: string, verification: { type: string; domain: string; value: string }[] = [], rec: Recommended = {}): DnsRecord[] {
  const apex = apexOf(domain);
  const best = <T extends { rank?: number }>(xs?: T[]) => [...(xs ?? [])].sort((x, y) => (x.rank ?? 9) - (y.rank ?? 9))[0];
  const ip = best(rec.recommendedIPv4)?.value?.[0] ?? '76.76.21.21';
  const cname = (best(rec.recommendedCNAME)?.value ?? 'cname.vercel-dns.com').replace(/\.$/, '');
  const recs: DnsRecord[] = domain === apex
    ? [{ type: 'A', name: '@', value: ip }, { type: 'CNAME', name: 'www', value: cname }]
    : [{ type: 'CNAME', name: hostName(domain, apex), value: cname }];
  for (const v of verification) {
    if (v.type === 'TXT') recs.push({ type: 'TXT', name: hostName(v.domain, apex), value: v.value });
  }
  return recs;
}

export async function addDomain(domain: string): Promise<DomainState> {
  const pid = encodeURIComponent(process.env.VERCEL_PROJECT_ID!);
  const r = await call(`/v10/projects/${pid}/domains`, { method: 'POST', body: JSON.stringify({ name: domain }) });
  const err = r.j.error as { code?: string; message?: string } | undefined;
  if (!r.ok && err?.code !== 'domain_already_in_use_by_project' && err?.code !== 'domain_already_exists') {
    // The real reason stays in the server log; the mentor sees a plain message.
    console.error('addDomain', domain, r.status, err?.code, err?.message);
    const why = r.status === 409 || /in_use|taken|already/i.test(err?.code ?? '')
      ? 'This domain is connected to another Vercel account or project. Remove it there first (or ask whoever set it up), then connect it again here.'
      : r.status === 401 || r.status === 403
        ? 'Custom domains are paused on the platform right now. Ask the platform owner to renew the Vercel token.'
        : /invalid/i.test(err?.code ?? '') ? 'That does not look like a valid domain. Check the spelling.' : 'Could not connect this domain. Check it and try again.';
    return { verified: false, configured: false, records: recordsFor(domain), error: why };
  }
  if (isApex(domain)) {
    // www → apex redirect (best effort).
    await call(`/v10/projects/${pid}/domains`, { method: 'POST', body: JSON.stringify({ name: `www.${domain}`, redirect: domain, redirectStatusCode: 308 }) }).catch(() => undefined);
  }
  return checkDomain(domain);
}

/**
 * Proof straight from the domain itself: it answers over https with this platform's own site API, i.e. DNS points at us,
 * the certificate works and our database maps the domain to a live site. Used when Vercel's API can't be asked.
 */
async function servesOurSite(domain: string): Promise<boolean> {
  try {
    const r = await fetch(`https://${domain}/api/site`, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
    if (!r.ok) return false;
    const j = (await r.json().catch(() => null)) as { kind?: string } | null;
    return j?.kind === 'site';
  } catch { return false; }
}

export async function checkDomain(domain: string, reattach = true): Promise<DomainState> {
  const pid = encodeURIComponent(process.env.VERCEL_PROJECT_ID!);
  const d = await call(`/v9/projects/${pid}/domains/${encodeURIComponent(domain)}`);
  if (d.status === 404 && reattach) {
    // Detached on Vercel (removed there, or never attached): attach it again instead of leaving the mentor stuck.
    const again = await call(`/v10/projects/${pid}/domains`, { method: 'POST', body: JSON.stringify({ name: domain }) });
    if (!again.ok) return { verified: false, configured: false, records: recordsFor(domain), error: 'Domain is not attached. Press Disconnect, then connect it again.' };
    return checkDomain(domain, false);
  }
  if (d.status === 404) return { verified: false, configured: false, records: recordsFor(domain), error: 'Domain is not attached. Press Disconnect, then connect it again.' };
  const cfg = d.ok ? await call(`/v6/domains/${encodeURIComponent(domain)}/config`) : d;
  if (!d.ok || !cfg.ok) {
    // Vercel couldn't be asked (e.g. VERCEL_TOKEN expired or was rotated): that is not the mentor's DNS being wrong.
    // Check the domain directly instead; the server log says why Vercel failed, so the owner can renew the token.
    console.error('checkDomain: Vercel API failed', domain, d.status, cfg.status, (cfg.j.error as { code?: string } | undefined)?.code);
    const live = await servesOurSite(domain);
    const records = live ? [] : recordsFor(domain);
    return { verified: live, configured: live, secure: live, records, ...(live ? {} : await diagnose(domain, records)) };
  }
  const verified = d.j.verified === true;
  const verification = (d.j.verification as { type: string; domain: string; value: string }[] | undefined) ?? [];
  let configured = cfg.j.misconfigured === false;
  const records = recordsFor(domain, verified ? [] : verification, cfg.j as Recommended);
  // Vercel only accepts its own IPs, but some providers point here another way (Cloudflare proxy, ALIAS / flattening).
  // If the domain already serves this platform's site over https, it is connected, whatever Vercel's check says.
  if (verified && !configured && (await servesOurSite(domain))) return { verified, configured: true, secure: true, records: [] };
  let secure = verified && configured ? await answersHttps(domain) : false;
  // DNS is right but no certificate yet: ask Vercel to issue one now instead of waiting on its own retry.
  if (verified && configured && !secure && (await requestCert(domain))) secure = await answersHttps(domain);
  const diag = verified && configured ? { problems: [] as string[] } : await diagnose(domain, records);
  if (!verified && verification.length) diag.problems.unshift('Add the TXT record in the table too: it proves the domain is yours (someone connected it to another Vercel account before).');
  return { verified, configured, secure, records, ...diag };
}

/* ---------- Registrar (buying domains) — https://vercel.com/docs/rest-api/domains-registrar ---------- */

export interface SearchResult { domain: string; available: boolean; price?: number; renewalPrice?: number; premium?: boolean; years?: number }

export async function searchDomains(domains: string[]): Promise<SearchResult[]> {
  const r = await call('/v1/registrar/domains/search', { method: 'POST', body: JSON.stringify({ domains: domains.slice(0, 20) }) });
  if (!r.ok) throw new Error((r.j.error as { message?: string } | undefined)?.message ?? `registrar_search_${r.status}`);
  return ((r.j.results as Record<string, unknown>[] | undefined) ?? []).map((x) => ({
    domain: String(x.domain),
    available: x.available === true || x.available === 'true',
    price: x.price !== undefined ? Number(x.price) : undefined,
    renewalPrice: x.renewalPrice !== undefined ? Number(x.renewalPrice) : undefined,
    premium: x.premium === true || x.premium === 'true',
    years: x.years !== undefined ? Number(x.years) : undefined,
  }));
}

export async function domainPrice(domain: string, years = 1): Promise<{ purchase: number; renewal: number } | null> {
  const r = await call(`/v1/registrar/domains/${encodeURIComponent(domain)}/price?years=${years}`);
  if (!r.ok) return null;
  return { purchase: Number(r.j.purchasePrice), renewal: Number(r.j.renewalPrice) };
}

export interface RegistrantContact {
  firstName: string; lastName: string; email: string; phone: string;
  address1: string; city: string; state: string; zip: string; country: string; companyName?: string;
}

/** Starts a purchase (charged to the Vercel team). Returns the registrar order id to poll. */
export async function buyDomain(domain: string, years: number, expectedPrice: number, contact: RegistrantContact): Promise<{ orderId?: string; error?: string }> {
  const r = await call(`/v1/registrar/domains/${encodeURIComponent(domain)}/buy`, {
    method: 'POST',
    // autoRenew off: renewals are billed to the mentor first, never silently to the platform.
    body: JSON.stringify({ autoRenew: false, years, expectedPrice, contactInformation: contact }),
  });
  if (!r.ok) {
    const e = r.j.error as { code?: string; message?: string } | undefined;
    return { error: e?.code ?? e?.message ?? `registrar_buy_${r.status}` };
  }
  return { orderId: String(r.j.orderId) };
}

export async function registrarOrder(orderId: string): Promise<{ status: string; error?: string }> {
  const r = await call(`/v1/registrar/orders/${encodeURIComponent(orderId)}`);
  if (!r.ok) return { status: 'unknown' };
  const err = r.j.error ?? (r.j.domains as { error?: unknown }[] | undefined)?.[0]?.error;
  return { status: String(r.j.status ?? 'unknown'), error: err ? String(typeof err === 'object' ? JSON.stringify(err) : err) : undefined };
}

export async function removeDomain(domain: string): Promise<void> {
  const pid = encodeURIComponent(process.env.VERCEL_PROJECT_ID!);
  await call(`/v9/projects/${pid}/domains/${encodeURIComponent(domain)}`, { method: 'DELETE' });
  if (isApex(domain)) await call(`/v9/projects/${pid}/domains/${encodeURIComponent(`www.${domain}`)}`, { method: 'DELETE' }).catch(() => undefined);
}
