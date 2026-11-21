import { promises as dns } from 'node:dns';

/** Two-part public suffixes common for our users: a name like brand.co.ke is the registered domain, not co.ke. */
export const PUBLIC_SUFFIXES = new Set([
  'co.ke', 'or.ke', 'ac.ke', 'go.ke', 'ne.ke', 'me.ke', 'info.ke', 'sc.ke', 'mobi.ke',
  'co.tz', 'or.tz', 'ac.tz', 'go.tz', 'ne.tz', 'co.ug', 'or.ug', 'ac.ug', 'go.ug', 'ne.ug', 'co.rw', 'ac.rw', 'org.rw',
  'com.ng', 'org.ng', 'net.ng', 'edu.ng', 'gov.ng', 'com.gh', 'org.gh', 'edu.gh',
  'co.za', 'org.za', 'net.za', 'web.za', 'co.zw', 'co.zm', 'com.zm', 'co.bw', 'co.mz', 'com.et', 'com.so', 'com.ss',
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'org.nz', 'co.in', 'net.in', 'org.in', 'firm.in',
  'com.br', 'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.ph', 'com.my', 'com.sg', 'com.pk', 'com.bd', 'com.tr', 'com.eg',
  'co.jp', 'co.kr', 'co.id', 'co.th', 'com.cn', 'com.hk', 'com.tw', 'com.vn', 'com.sa', 'com.ae',
]);

/** The registered domain of a name: brand.com for trade.brand.com, brand.co.ke for app.brand.co.ke. */
export function apexOf(domain: string): string {
  const labels = domain.split('.');
  return labels.slice(PUBLIC_SUFFIXES.has(labels.slice(-2).join('.')) ? -3 : -2).join('.');
}

// Only these registry states mean the domain cannot work (unpaid / suspended). "inactive" just means no nameservers yet.
const NOT_ACTIVE = /client ?hold|server ?hold|redemption ?period|pending ?delete/i;

export type DomainVerdict =
  | { ok: true; apex: string; expires?: string; warning?: string }
  | { ok: false; error: string };

let bootstrap: { at: number; map: Map<string, string> } | null = null;
/** IANA's official list of each TLD's registry RDAP server (cached for a day). */
async function rdapServer(tld: string, signal: AbortSignal): Promise<string | null> {
  if (!bootstrap || Date.now() - bootstrap.at > 86_400_000) {
    const r = await fetch('https://data.iana.org/rdap/dns.json', { signal });
    if (!r.ok) return null;
    const j = (await r.json()) as { services: [string[], string[]][] };
    const map = new Map<string, string>();
    for (const [tlds, urls] of j.services) { const u = urls.find((x) => x.startsWith('https://')) ?? urls[0]; for (const t of tlds) map.set(t, u); }
    bootstrap = { at: Date.now(), map };
  }
  return bootstrap.map.get(tld) ?? null;
}

type Lookup = 'yes' | 'no' | 'unknown';

/** DNS over HTTPS (Cloudflare, then Google): a second opinion when the server's own resolver fails or times out. */
export async function doh(name: string, type: string): Promise<{ status: number; answers: { type: number; data: string }[] } | null> {
  for (const base of ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']) {
    try {
      const r = await fetch(`${base}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) });
      if (!r.ok) continue;
      const j = (await r.json()) as { Status: number; Answer?: { type: number; data: string }[] };
      return { status: j.Status, answers: j.Answer ?? [] };
    } catch { /* try the next one */ }
  }
  return null;
}

/** Does `name` have nameservers? 'unknown' when no resolver could answer (never read as "not registered"). */
async function hasNs(name: string): Promise<Lookup> {
  try { if ((await dns.resolveNs(name)).length > 0) return 'yes'; } catch { /* ask DoH below */ }
  const d = await doh(name, 'NS');
  if (!d) return 'unknown';
  if (d.answers.some((a) => a.type === 2)) return 'yes';
  // NXDOMAIN (3) = the name does not exist. Anything else (NOERROR without NS, SERVFAIL…) is not proof either way.
  return d.status === 3 ? 'no' : 'unknown';
}

/**
 * Before connecting a domain bought anywhere (Namecheap, GoDaddy, Truehost, Cloudflare, HostAfrica…):
 * 1. DNS: the registered domain must exist (checked by the server's resolver and DNS over HTTPS).
 * 2. RDAP (the registry's public record): expiry or a hold is reported as a warning, not a refusal, because registry
 *    data lags behind renewals and some registries don't publish it. Only a domain that clearly doesn't exist is refused.
 */
export async function verifyRegistered(domain: string): Promise<DomainVerdict> {
  const apex = apexOf(domain);
  const ns = await hasNs(apex);

  let rdap: 'found' | 'missing' | 'unknown' = 'unknown';
  let expires: string | undefined, warning: string | undefined;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 6000);
    const server = await rdapServer(apex.split('.').pop()!, ctl.signal);
    const r = server ? await fetch(`${server.endsWith('/') ? server : `${server}/`}domain/${encodeURIComponent(apex)}`, { headers: { Accept: 'application/rdap+json' }, signal: ctl.signal }) : null;
    clearTimeout(t);
    if (r?.status === 404) rdap = 'missing';
    else if (r?.ok) {
      rdap = 'found';
      const j = (await r.json()) as { status?: string[]; events?: { eventAction?: string; eventDate?: string }[] };
      const status = (j.status ?? []).join(', ');
      expires = j.events?.find((e) => e.eventAction === 'expiration')?.eventDate;
      if (NOT_ACTIVE.test(status)) warning = `Your registrar shows ${apex} as "${status}". If the site doesn't load, renew or pay for the domain with them.`;
      else if (expires && Date.parse(expires) < Date.now()) warning = `The registry shows ${apex} expired on ${expires.slice(0, 10)}. If you renewed it already, ignore this.`;
    }
  } catch { /* registry lookup unavailable */ }

  // Refuse only when the domain clearly doesn't exist (registry says so, or DNS says so and the registry can't be asked).
  if ((ns === 'no' && rdap !== 'found') || (rdap === 'missing' && ns !== 'yes')) return { ok: false, error: `${apex} is not registered. Check the spelling, or buy it first.` };
  return { ok: true, apex, expires, warning };
}
