/**
 * Adds/removes mentors' custom domains on our Vercel project so Vercel serves them (with automatic HTTPS).
 * Env (server only): VERCEL_TOKEN (scoped to this team), VERCEL_PROJECT_ID, VERCEL_TEAM_ID.
 * Docs: https://vercel.com/docs/rest-api/reference/endpoints/projects/add-a-domain-to-a-project
 */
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
export interface DomainState { verified: boolean; configured: boolean; secure?: boolean; records: DnsRecord[]; error?: string; problems?: string[] }

/** True once the domain answers over https (its certificate is issued). DNS can be right minutes or hours before this. */
async function answersHttps(domain: string): Promise<boolean> {
  try {
    const r = await fetch(`https://${domain}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(6000) });
    return r.status > 0;
  } catch { return false; }
}

/** Is the domain the apex (statefx.pro) or a subdomain (trade.brand.com)? Simple heuristic incl. two-part TLDs like co.ke. */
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
    await checkCname(domain, `The ${domain.split('.')[0]} record`);
  }
  return out;
}

export function isApex(domain: string): boolean {
  const parts = domain.split('.');
  const twoPartTld = /^(co|or|ac|go|ne|com|net|org|gov|edu)\.[a-z]{2}$/.test(parts.slice(-2).join('.'));
  return parts.length === (twoPartTld ? 3 : 2);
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

function recordsFor(domain: string, verification: { type: string; domain: string; value: string }[] = []): DnsRecord[] {
  const apex = isApex(domain);
  const recs: DnsRecord[] = apex
    ? [{ type: 'A', name: '@', value: '76.76.21.21' },
       { type: 'CNAME', name: 'www', value: 'cname.vercel-dns.com' }]
    : [{ type: 'CNAME', name: domain.split('.')[0], value: 'cname.vercel-dns.com' }];
  for (const v of verification) {
    if (v.type === 'TXT') recs.push({ type: 'TXT', name: v.domain.replace(`.${domain}`, '').replace(domain, '@'), value: v.value });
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
    return { verified: false, configured: false, records: recordsFor(domain), error: 'Could not connect this domain. Check it and try again.' };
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

export async function checkDomain(domain: string): Promise<DomainState> {
  const pid = encodeURIComponent(process.env.VERCEL_PROJECT_ID!);
  const d = await call(`/v9/projects/${pid}/domains/${encodeURIComponent(domain)}`);
  if (d.status === 404) return { verified: false, configured: false, records: recordsFor(domain), error: 'Domain is not attached. Save it again.' };
  const cfg = d.ok ? await call(`/v6/domains/${encodeURIComponent(domain)}/config`) : d;
  if (!d.ok || !cfg.ok) {
    // Vercel couldn't be asked (e.g. VERCEL_TOKEN expired or was rotated): that is not the mentor's DNS being wrong.
    // Check the domain directly instead; the server log says why Vercel failed, so the owner can renew the token.
    console.error('checkDomain: Vercel API failed', domain, d.status, cfg.status, (cfg.j.error as { code?: string } | undefined)?.code);
    const live = await servesOurSite(domain);
    return { verified: live, configured: live, secure: live, records: live ? [] : recordsFor(domain), problems: live ? [] : await dnsProblems(domain).catch(() => []) };
  }
  const verified = d.j.verified === true;
  const verification = (d.j.verification as { type: string; domain: string; value: string }[] | undefined) ?? [];
  const configured = cfg.j.misconfigured === false;
  let secure = verified && configured ? await answersHttps(domain) : false;
  // DNS is right but no certificate yet: ask Vercel to issue one now instead of waiting on its own retry.
  if (verified && configured && !secure && (await requestCert(domain))) secure = await answersHttps(domain);
  const problems = configured ? [] : await dnsProblems(domain).catch(() => []);
  return { verified, configured, secure, records: recordsFor(domain, verified ? [] : verification), problems };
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
