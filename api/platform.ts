import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { claimInvite, db, query } from './_lib/db.js';
import { audit, clientIp, getBilling, hasAccess, rateLimit, requireOperator, requireOwner, type Operator } from './_lib/guard.js';
import { mpesaConfigured, normalizePhone, stkPush, stkQuery, type StkOutcome } from './_lib/mpesa.js';
import { getSession, noStore, sameOrigin } from './_lib/session.js';
import { derivFetch } from './_lib/deriv.js';
import { ensureDailyTable, saveEarnings, snapshotDays, snapshotMonths, syncStatus, type MarkupStats } from './_lib/earnings.js';
import { ensureReadTokenTable, readTokenUntil, staleReadTokens } from './_lib/readTokens.js';
import { isRange, rangeDates } from '../src/shared/timeline.js';
import { addDomain, buyDomain, checkDomain, domainPrice, domainsConfigured, registrarOrder, removeDomain, searchDomains, type RegistrantContact } from './_lib/vercelDomains.js';
import { RESERVED_SUBDOMAINS, ROOT_DOMAIN, resolveTenant } from './_lib/tenant.js';
import { verifyRegistered } from './_lib/domainCheck.js';
import { burst } from './_lib/burst.js';
import { youtubeId } from '../src/shared/youtube.js';
import { cleanSocials } from '../src/shared/socials.js';
import { checkSteps } from '../src/shared/siteSteps.js';
import { checkVideo } from './_lib/youtube.js';

/**
 * One function for the operator platform (keeps us under Vercel's function limit and shares one warm DB pool).
 * vercel.json rewrites /api/(me|invites|network|billing)/... → /api/platform?group=...&rest=...
 *
 *   GET    /api/me                         who am I + billing state
 *   PUT    /api/me/settings                (owner) { price_kes, period_days }
 *   GET    /api/invites                    my invite links
 *   POST   /api/invites                    create a link { maxUses? }
 *   DELETE /api/invites?code=              revoke
 *   GET    /api/invites/info?code=         (public) who invited me
 *   POST   /api/invites/claim { code }     signed-in, new, empty account joins the inviter's network
 *   GET    /api/setup                      mentor: my "set it up for me" request · owner: everyone's
 *   POST   /api/setup                      mentor: send / update my request (makes a draft site if I have none)
 *   POST   /api/setup/:id { action, note } owner: apply | done | reopen · mentor: cancel
 *   GET    /api/network?q=&page=&scope=    people under me (owner: everyone)
 *   GET    /api/network/:id                details of one person under me
 *   POST   /api/network/:id                (owner) { action: suspend | activate | grant_days, days? }
 *   POST   /api/billing/stk                { phone } → M-Pesa STK push
 *   GET    /api/billing/payment?id=        payment status (settles via Daraja query if the callback is late)
 *   GET    /api/billing                    my payments
 *   POST   /api/billing/mpesa-callback?k=  Safaricom → us
 *   GET    /api/commissions?from=&to=      Deriv markup earnings (needs application_read)
 *   GET|POST /api/xmlbots, PATCH|DELETE /api/xmlbots/:id, GET /api/xmlbots/download?id=
 *   GET|POST /api/support, GET|POST /api/support/:id, GET|PUT /api/support/contacts
 *   GET|PUT /api/settings/profile
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!burst(req, res, 'platform', 300)) return;
  noStore(res);
  const group = String(req.query.group ?? '');
  const rest = String(req.query.rest ?? '').replace(/^\/+|\/+$/g, '');
  try {
    // Safaricom's callback has no browser Origin and no session — handle it before CSRF checks.
    if (group === 'billing' && rest === 'mpesa-callback') return await mpesaCallback(req, res);
    // Public XML download (published bots only) — a plain link, so no Origin header.
    if (group === 'xmlbots' && rest === 'download') return await xmlDownload(req, res);
    if (group === 'sites' && rest === 'logo') return await sitesRoute(req, res, rest);

    if (req.method !== 'GET' && !(group === 'invites' && rest === 'info') && !sameOrigin(req)) {
      return res.status(403).json({ error: 'bad_origin' });
    }
    switch (group) {
      case 'me': return await me(req, res, rest);
      case 'invites': return await invites(req, res, rest);
      case 'network': return await network(req, res, rest);
      case 'billing': return await billing(req, res, rest);
      case 'commissions': return await commissions(req, res);
      case 'xmlbots': return await xmlBots(req, res, rest);
      case 'support': return await support(req, res, rest);
      case 'settings': return await settingsRoute(req, res, rest);
      case 'domains': return await domains(req, res, rest);
      case 'sites': return await sitesRoute(req, res, rest);
      case 'dues': return await duesRoute(req, res, rest);
      case 'setup': return await setupRoute(req, res, rest);
      default: return res.status(404).json({ error: 'not_found' });
    }
  } catch (e) {
    console.error('platform', group, rest, e);
    return res.status(500).json({ error: 'server_error' });
  }
}

const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/* ------------------------------------------------------------------ me */

async function me(req: VercelRequest, res: VercelResponse, rest: string) {
  if (rest === 'settings') {
    if (req.method !== 'PUT') return res.status(405).json({ error: 'method_not_allowed' });
    const owner = await requireOwner(req, res);
    if (!owner) return;
    const b = (req.body ?? {}) as { price_kes?: unknown; period_days?: unknown };
    const price = Number(b.price_kes), days = Number(b.period_days);
    if (!Number.isInteger(price) || price < 0 || price > 1_000_000) return res.status(422).json({ error: 'invalid_price' });
    if (!Number.isInteger(days) || days < 1 || days > 366) return res.status(422).json({ error: 'invalid_period' });
    await query(`insert into settings (key, value, updated_at) values ('billing', $1, now())
                 on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify({ price_kes: price, period_days: days })]);
    await audit(owner.id, 'settings.billing', null, { price_kes: price, period_days: days });
    return res.status(200).json({ billing: await getBilling(true) });
  }
  if (req.method !== 'GET' || rest) return res.status(404).json({ error: 'not_found' });
  const op = await requireOperator(req, res);
  if (!op) return;
  // Markup can only be read with the mentor's own Deriv login, so every time their studio checks in (page load, and
  // every few minutes while it is open) today's figure is refreshed; the owner's Network then shows it.
  const s = getSession(req);
  if (s?.accessToken) await refreshToday(op.id, s.accessToken);
  const bill = await getBilling();
  const [parent] = await query<{ name: string | null; subdomain: string | null }>(
    `select s.name, s.subdomain from operator_primary_site s where s.operator_id = $1`, [op.parent_id],
  );
  const readUntil = await readTokenUntil(op.id).catch(() => null);
  return res.status(200).json({
    readUntil,
    operator: { id: op.id, role: op.role, status: op.status, paidUntil: op.paid_until, parent: op.parent_id ? (parent ?? { name: null, subdomain: null }) : null },
    billing: { priceKes: bill.price_kes, periodDays: bill.period_days, required: bill.price_kes > 0 && op.role !== 'owner', active: hasAccess(op, bill), mpesa: mpesaConfigured() },
  });
}

// EDIT HERE: how old today's markup may get before a mentor's visit fetches it again, and the most a page load waits.
const TODAY_FRESH_MS = 5 * 60_000, REFRESH_WAIT_MS = 2500;

/** Re-read today's (and any unsettled recent day's) markup when the saved figure is older than TODAY_FRESH_MS. Never throws. */
async function refreshToday(operatorId: string, token: string): Promise<void> {
  try {
    await ensureDailyTable();
    const [row] = await query<{ fetched_at: string }>(
      `select fetched_at from operator_daily_earnings where operator_id = $1 and day = (now() at time zone 'utc')::date`, [operatorId]);
    if (row && Date.now() - new Date(row.fetched_at).getTime() < TODAY_FRESH_MS) return;
    await Promise.race([snapshotDays(operatorId, token, 2), new Promise((r) => setTimeout(r, REFRESH_WAIT_MS))]);
  } catch { /* the page still loads; the next check-in tries again */ }
}

// EDIT HERE: on a Network visit, how old a mentor's markup may be before their saved read-only login re-reads it,
// how many mentors one visit refreshes, and the most the page waits for Deriv.
const SAVED_FRESH_MS = 10 * 60_000, SAVED_PER_VISIT = 10, SAVED_WAIT_MS = 4000;

/** Re-read markup for mentors under `rootId` who saved a read-only Deriv login (oldest figures first). Never throws. */
async function refreshSavedLogins(rootId: string): Promise<void> {
  try {
    const ids = (await query<{ id: string }>(
      `with recursive tree as (
         select id, 0 as depth from operators where id = $1
         union all select o.id, t.depth + 1 from operators o join tree t on o.parent_id = t.id where t.depth < 25
       ) select id from tree where depth > 0`, [rootId])).map((r) => r.id);
    const due = await staleReadTokens(ids, SAVED_FRESH_MS, SAVED_PER_VISIT);
    if (!due.length) return;
    await Promise.race([
      Promise.all(due.map((d) => snapshotDays(d.operatorId, d.token, 2, { saved: true }))),
      new Promise((r) => setTimeout(r, SAVED_WAIT_MS)),
    ]);
  } catch (e) {
    console.error('refreshSavedLogins', (e as Error).message);
  }
}

/* ------------------------------------------------------------------ invites */

/** Is this invite code one of `parentId`'s own links? (they opened their own mentor's link again: nothing to do) */
async function inviterIs(code: string, parentId: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(code)) return false;
  const rows = await query(`select 1 from invites where code = $1 and operator_id = $2`, [code, parentId]);
  return rows.length > 0;
}

async function invites(req: VercelRequest, res: VercelResponse, rest: string) {
  if (rest === 'info') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
    if (!(await rateLimit(`invite-info:${clientIp(req)}`, 60, 600))) return res.status(429).json({ error: 'too_many_requests' });
    const code = String(req.query.code ?? '');
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(code)) return res.status(200).json({ valid: false });
    const [row] = await query<{ name: string | null }>(
      `select s.name from invites i join operators o on o.id = i.operator_id left join operator_primary_site s on s.operator_id = o.id
        where i.code = $1 and not i.revoked and i.expires_at > now() and i.uses < i.max_uses and o.status = 'active'`, [code],
    );
    return res.status(200).json(row ? { valid: true, inviter: row.name ?? 'a Mwasya operator' } : { valid: false });
  }

  const op = await requireOperator(req, res);
  if (!op) return;

  // Already signed in when they opened someone's invite link: join that network if the account is still new and empty.
  if (rest === 'claim') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
    if (!(await rateLimit(`invite-claim:${op.id}`, 10, 600))) return res.status(429).json({ error: 'too_many_requests' });
    const code = String((req.body ?? {}).code ?? '');
    const placed = await claimInvite({ query: (t, p) => db().query(t, p) }, op.id, code);
    if (!placed) return res.status(200).json({ joined: false, alreadyUnder: op.parent_id ? await inviterIs(code, op.parent_id) : false });
    await audit(op.id, 'invite.late_join', placed, { code });
    const [s] = await query<{ name: string | null }>(`select name from operator_primary_site where operator_id = $1`, [placed]);
    return res.status(200).json({ joined: true, inviter: s?.name ?? null });
  }

  if (req.method === 'GET') {
    const list = await query(
      `select code, max_uses, uses, revoked, expires_at, created_at from invites where operator_id = $1 order by created_at desc limit 50`, [op.id],
    );
    return res.status(200).json({ invites: list });
  }
  if (req.method === 'POST') {
    if (!hasAccess(op, await getBilling())) return res.status(402).json({ error: 'payment_required' });
    if (!(await rateLimit(`invite-create:${op.id}`, 20, 3600))) return res.status(429).json({ error: 'too_many_requests' });
    const [{ n }] = await query<{ n: string }>(`select count(*) n from invites where operator_id = $1 and not revoked and expires_at > now()`, [op.id]);
    if (Number(n) >= 20) return res.status(409).json({ error: 'too_many_invites' });
    const maxUses = Math.min(1000, Math.max(1, Math.floor(Number((req.body ?? {}).maxUses ?? 100)) || 100));
    const code = randomBytes(12).toString('base64url');
    const [inv] = await query(
      `insert into invites (code, operator_id, max_uses) values ($1, $2, $3) returning code, max_uses, uses, revoked, expires_at, created_at`,
      [code, op.id, maxUses],
    );
    await audit(op.id, 'invite.create', null, { code });
    return res.status(201).json({ invite: inv });
  }
  if (req.method === 'DELETE') {
    const code = String(req.query.code ?? '');
    const rows = await query(`update invites set revoked = true where code = $1 and operator_id = $2 returning code`, [code, op.id]);
    if (rows.length) await audit(op.id, 'invite.revoke', null, { code });
    return rows.length ? res.status(204).end() : res.status(404).json({ error: 'not_found' });
  }
  return res.status(405).json({ error: 'method_not_allowed' });
}

/* ------------------------------------------------------------------ network */

const PAGE_SIZE = 25;

// EDIT HERE: most sites listed on the dashboard (own + network).
const NETWORK_SITES_MAX = 300;

/**
 * Dashboard links. A site gets a link (`url`) only when it is finished: every setup step done (the same rules as the
 * wizard's lights, incl. a connected domain being verified), deployed, AND actually served to visitors (its mentor is
 * active and has access). Until then `url` is null and `why` says what is missing, so nobody is sent to a dead page.
 */
async function networkSites(res: VercelResponse, op: Operator) {
  const tree = op.role === 'owner'
    ? `tree as (select id, case when id = $1 then 0 else 1 end as depth from operators)`
    : `recursive tree as (
         select id, 0 as depth from operators where id = $1
         union all select o.id, t.depth + 1 from operators o join tree t on o.parent_id = t.id where t.depth < 25
       )`;
  const ids = (await query<{ id: string }>(`with ${tree} select id from tree`, [op.id])).map((r) => r.id);
  // Domains waiting for DNS are re-checked first (bounded), so a domain that just went live gets its link now.
  await recheckDomains('operator_id = any($1::uuid[])', [ids]);
  const rows = await query<{
    id: string; name: string; subdomain: string; custom_domain: string | null; domain_status: string | null; status: string; accent: string;
    features: string[] | null; has_app: boolean; has_logo: boolean; updated_at: string; domain_only: boolean;
    depth: number; mentor: string | null; operator_status: string; has_access: boolean;
  }>(
    `with ${tree}
     select s.id, s.name, s.subdomain, s.custom_domain, s.domain_status, s.status, s.accent, s.features,
            coalesce(s.deriv_app_id, '') <> '' as has_app, (s.logo is not null) as has_logo, s.updated_at,
            coalesce((to_jsonb(s)->>'domain_only')::boolean, false) as domain_only,
            t.depth, o.display_name as mentor, o.status as operator_status,
            (o.role = 'owner' or o.paid_until > now()
             or coalesce((select (value->>'price_kes')::numeric from settings where key = 'billing'), 0) <= 0) as has_access
       from tree t join operators o on o.id = t.id join sites s on s.operator_id = o.id
      order by t.depth > 0, s.created_at
      limit ${NETWORK_SITES_MAX}`, [op.id]);
  const view = rows.map((s) => {
    const steps = checkSteps({ ...s, deriv_app_id: s.has_app ? 'set' : null });
    const address = s.custom_domain && (s.domain_status === 'verified' || s.domain_only) ? s.custom_domain : s.domain_only ? null : `${s.subdomain}.${ROOT_DOMAIN}`;
    const why = !steps.review.ok ? steps.review.why
      : s.operator_status !== 'active' ? 'Suspended'
      : !s.has_access ? 'Access expired (not paid)'
      : !address ? 'Own domain not connected yet' : '';
    return {
      id: s.id, name: s.name, accent: s.accent, own: s.depth === 0, mentor: s.mentor,
      logoUrl: s.has_logo ? `/api/sites/logo?id=${s.id}&v=${Date.parse(s.updated_at)}` : null,
      address, url: why ? null : `https://${address}`, why,
    };
  });
  return res.status(200).json({ own: view.filter((s) => s.own), network: view.filter((s) => !s.own), capped: rows.length >= NETWORK_SITES_MAX });
}

async function network(req: VercelRequest, res: VercelResponse, rest: string) {
  const op = await requireOperator(req, res);
  if (!op) return;

  if (!rest) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
    const q = String(req.query.q ?? '').trim().slice(0, 60);
    const like = q ? `%${q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : '';
    const page = Math.max(1, Math.min(1000, Math.floor(Number(req.query.page ?? 1)) || 1));
    const direct = req.query.scope === 'direct';
    const status = ['active', 'suspended'].includes(String(req.query.status)) ? String(req.query.status) : '';
    // Markup column: any range (today, yesterday, this month…), summed from each mentor's daily record.
    const rangeId = isRange(req.query.range) ? req.query.range : 'today';
    const range = rangeDates(rangeId);
    await ensureDailyTable().catch(() => undefined);
    // Mentors who saved a read-only Deriv login get today's markup re-read now, even while they are offline.
    await ensureReadTokenTable().catch(() => undefined);
    await refreshSavedLogins(op.id);
    // The owner's Network shows every site's setup lights: waiting domains are re-checked here too.
    if (op.role === 'owner') await recheckDomains('true', []);

    // Owner sees everyone; operators see their own subtree. Depth-limited recursive walk, indexed on parent_id.
    const rows = await query(
      `with recursive tree as (
         select id, 0 as depth from operators where id = $1
         union all
         select o.id, t.depth + 1 from operators o join tree t on o.parent_id = t.id where t.depth < 25
       )
       select o.id, o.parent_id, t.depth, o.role, o.status, o.paid_until, o.created_at, o.last_login_at,
              s.id as site_id, s.name as site_name, s.subdomain, s.status as site_status,
              (select coalesce((to_jsonb(x)->>'domain_only')::boolean, false) from sites x where x.id = s.id) as domain_only,
              ps.name as parent_site, ps.subdomain as parent_subdomain,
              (select string_agg(a.account_id, ', ' order by a.account_type) from operator_accounts a where a.operator_id = o.id) as accounts,
              (select count(*) from bots b where b.operator_id = o.id and b.status = 'published')::int as bots_published,
              (select count(*) from operators c where c.parent_id = o.id)::int as direct_children,
              (select count(*) from site_clients sc join sites ss on ss.id = sc.site_id where ss.operator_id = o.id)::int as clients,
              e.markup_30d::float as markup_30d, s.custom_domain, s.deriv_app_id,
              s.features as site_features, s.accent as site_accent, s.domain_status as site_domain_status,
              (select rt.expires_at from operator_read_tokens rt where rt.operator_id = o.id and rt.expires_at > now()) as read_until,
              dm.markup, dm.all_markup, dm.days_have, coalesce(dm.updated, e.fetched_at) as earnings_at,
              count(*) over ()::int as total
         from tree t
         join operators o on o.id = t.id
         left join operator_primary_site s on s.operator_id = o.id
         left join operator_primary_site ps on ps.operator_id = o.parent_id
         left join operator_earnings e on e.operator_id = o.id
         left join lateral (
           select sum(d.markup_usd)::float as markup, sum(d.all_markup_usd)::float as all_markup, count(*)::int as days_have, max(d.fetched_at) as updated
             from operator_daily_earnings d where d.operator_id = o.id and d.day between $7::date and $8::date
         ) dm on true
        where t.depth > 0
          and ($2::boolean is false or t.depth = 1)
          and ($3 = '' or o.status = $3)
          and ($4 = '' or s.name ilike $4 or s.subdomain ilike $4
               or exists (select 1 from operator_accounts a where a.operator_id = o.id and a.account_id ilike $4))
        order by o.created_at desc
        limit $5 offset $6`,
      [op.id, direct, status, like, PAGE_SIZE, (page - 1) * PAGE_SIZE, range.from, range.to],
    );
    const [summary] = await query<{ people: number; sites: number; suspended: number; paying: number; markup_30d: number; markup: number }>(
      `with recursive tree as (
         select id, 0 as depth from operators where id = $1
         union all
         select o.id, t.depth + 1 from operators o join tree t on o.parent_id = t.id where t.depth < 25
       )
       select count(*) filter (where t.depth > 0)::int as people,
              coalesce(sum(s.site_count) filter (where t.depth > 0), 0)::int as sites,
              count(*) filter (where t.depth > 0 and o.status = 'suspended')::int as suspended,
              count(*) filter (where t.depth > 0 and o.paid_until > now())::int as paying,
              coalesce(sum(e.markup_30d) filter (where t.depth > 0), 0)::float as markup_30d,
              coalesce((select sum(d.markup_usd) from operator_daily_earnings d
                         where d.operator_id in (select id from tree where depth > 0) and d.day between $2::date and $3::date), 0)::float as markup
         from tree t join operators o on o.id = t.id left join operator_primary_site s on s.operator_id = o.id
         left join operator_earnings e on e.operator_id = o.id`,
      [op.id, range.from, range.to],
    );
    const total = (rows[0] as { total?: number } | undefined)?.total ?? 0;
    // What Deriv said the last time each mentor's markup was read (explains a missing or old figure).
    const sync = await syncStatus(rows.map((r) => (r as { id: string }).id));
    for (const r of rows as { id: string; sync?: unknown }[]) r.sync = sync.get(r.id) ?? null;
    const rangeDays = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 864e5) + 1;
    return res.status(200).json({ people: rows, page, pageSize: PAGE_SIZE, total, summary, range: { id: rangeId, ...range, days: rangeDays } });
  }

  // GET /api/network/sites — links to my sites and to every site of the mentors under me (owner: every site), for the dashboard.
  if (rest === 'sites') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
    return await networkSites(res, op);
  }

  const id = rest;
  if (!isUuid(id)) return res.status(404).json({ error: 'not_found' });
  // Only people in my subtree (owner: everyone).
  const [inTree] = await query(
    `with recursive up as (
       select id, parent_id, 0 as d from operators where id = $2
       union all select o.id, o.parent_id, up.d + 1 from operators o join up on o.id = up.parent_id where up.d < 25
     ) select 1 from up where id = $1 and $1 <> $2 limit 1`, [op.id, id],
  );
  if (!inTree) return res.status(404).json({ error: 'not_found' });

  if (req.method === 'GET') {
    const [person] = await query(
      `select o.id, o.role, o.status, o.paid_until, o.created_at, o.last_login_at, case when $2 then o.phone end as phone,
              s.id as site_id, s.name as site_name, s.subdomain, s.status as site_status, s.deriv_app_id, s.markup,
              ps.name as parent_site
         from operators o left join operator_primary_site s on s.operator_id = o.id left join operator_primary_site ps on ps.operator_id = o.parent_id
        where o.id = $1`, [id, op.role === 'owner'],
    );
    const [earnings] = await query(`select markup_30d::float, volume_30d::float, contracts_30d, clients_30d, breakdown, fetched_at from operator_earnings where operator_id = $1`, [id]);
    const daily = await query(
      `select to_char(day, 'YYYY-MM-DD') as day, markup_usd::float as markup, contracts, fetched_at from operator_daily_earnings
        where operator_id = $1 and day > current_date - 30 order by day desc`, [id]).catch(() => []);
    const accounts = await query(`select account_id, account_type, currency, seen_at from operator_accounts where operator_id = $1 order by account_type`, [id]);
    const bots = await query(`select id, name, risk, status, updated_at from bots where operator_id = $1 and status <> 'archived' order by updated_at desc limit 50`, [id]);
    // Every site this mentor runs, with its client numbers (unique clients, active this week, logins).
    const sites = await query(
      `select s.id, s.name, s.subdomain, s.custom_domain, s.status, s.client_logins, greatest(s.sub_login_at, s.domain_login_at) as last_login,
              coalesce((to_jsonb(s)->>'domain_only')::boolean, false) as domain_only, s.domain_status,
              s.features, s.accent, s.deriv_app_id,
              (select count(*) from site_clients c where c.site_id = s.id)::int as clients,
              (select count(*) from site_clients c where c.site_id = s.id and c.last_seen > now() - interval '7 days')::int as active_7d,
              (select count(*) from site_clients c where c.site_id = s.id and c.first_seen > now() - interval '30 days')::int as new_30d
         from sites s where s.operator_id = $1 order by s.created_at desc limit 50`, [id]);
    const payments = op.role === 'owner'
      ? await query(`select id, amount, status, mpesa_receipt, phone, created_at from payments where operator_id = $1 order by created_at desc limit 20`, [id])
      : [];
    const history = op.role === 'owner'
      ? await query(`select action, meta, created_at from audit_log where target_id = $1 order by created_at desc limit 20`, [id])
      : [];
    // Each site's "Ready for clients" checklist (the same rows the mentor sees), so their mentor/owner sees where they're stuck.
    const full = await query<SiteFull>(`select ${SITE_FULL} from sites where operator_id = $1`, [id]);
    const ready = new Map(full.map((x) => [x.id, readiness(x)]));
    const withReady = sites.map((x) => ({ ...x, ready: ready.get(String(x.id)) ?? null }));
    const setupOpen = op.role === 'owner'
      ? (await ensureSetup().then(() => query(`select 1 from setup_requests where operator_id = $1 and status = 'open' limit 1`, [id]))).length > 0 : false;
    return res.status(200).json({ setupOpen, person, accounts, bots, sites: withReady, payments, history, earnings: earnings ?? null, daily });
  }

  if (req.method === 'POST') {
    if (op.role !== 'owner') return res.status(403).json({ error: 'owner_only' });
    const b = (req.body ?? {}) as { action?: unknown; days?: unknown };
    const [target] = await query<Operator>(`select id, role, status, paid_until, parent_id from operators where id = $1`, [id]);
    if (!target || target.role === 'owner') return res.status(404).json({ error: 'not_found' });
    if (b.action === 'suspend' || b.action === 'activate') {
      const status = b.action === 'suspend' ? 'suspended' : 'active';
      await query(`update operators set status = $2 where id = $1`, [id, status]);
      await audit(op.id, `operator.${b.action}`, id);
      return res.status(200).json({ ok: true, status });
    }
    if (b.action === 'grant_days') {
      const days = Math.floor(Number(b.days));
      if (!(days >= 1 && days <= 366)) return res.status(422).json({ error: 'invalid_days' });
      const [row] = await query<{ paid_until: string }>(
        `update operators set paid_until = greatest(coalesce(paid_until, now()), now()) + make_interval(days => $2) where id = $1 returning paid_until`, [id, days],
      );
      await audit(op.id, 'operator.grant_days', id, { days });
      return res.status(200).json({ ok: true, paidUntil: row.paid_until });
    }
    return res.status(422).json({ error: 'invalid_action' });
  }
  // Owner: terminate a mentor's account (e.g. someone who signed in and did nothing). Their sites, bots, invites and
  // records go with it (cascades); custom domains are released; people they invited move up under you.
  // If they sign in again later they start as a brand-new mentor.
  if (req.method === 'DELETE') {
    if (op.role !== 'owner') return res.status(403).json({ error: 'owner_only' });
    const [target] = await query<{ id: string; role: string }>(`select id, role from operators where id = $1`, [id]);
    if (!target || target.role === 'owner' || target.id === op.id) return res.status(404).json({ error: 'not_found' });
    const sites = await query<{ id: string; name: string; custom_domain: string | null }>(`select id, name, custom_domain from sites where operator_id = $1`, [id]);
    for (const s of sites) if (s.custom_domain) await removeDomain(s.custom_domain).catch(() => undefined);
    const [acct] = await query<{ account_id: string }>(`select account_id from operator_accounts where operator_id = $1 limit 1`, [id]).catch(() => []);
    await query(`delete from operators where id = $1`, [id]);
    await audit(op.id, 'operator.terminate', null, { operatorId: id, account: acct?.account_id ?? null, sites: sites.map((s) => s.name) });
    return res.status(204).end();
  }
  return res.status(405).json({ error: 'method_not_allowed' });
}

/* ------------------------------------------------------------------ billing (M-Pesa) */

/** Settle a pending payment exactly once; on success extend the operator's access. */
async function settle(paymentId: string, outcome: StkOutcome, receipt?: string) {
  if (outcome.state === 'pending') return;
  const client = await db().connect();
  try {
    await client.query('begin');
    const up = await client.query<{ operator_id: string; period_days: number; amount: number; purpose: string }>(
      `update payments set status = $2, result_code = $3, result_desc = $4, mpesa_receipt = coalesce($5, mpesa_receipt), updated_at = now()
        where id = $1 and status = 'pending' returning operator_id, period_days, amount, purpose`,
      [paymentId, outcome.state, outcome.resultCode ?? null, (outcome.resultDesc ?? '').slice(0, 200), receipt ?? null],
    );
    const p = up.rows[0];
    let domainOrder: string | undefined;
    if (p && outcome.state === 'paid' && p.purpose === 'access') {
      await client.query(
        `update operators set paid_until = greatest(coalesce(paid_until, now()), now()) + make_interval(days => $2) where id = $1`,
        [p.operator_id, p.period_days],
      );
    }
    if (p && p.purpose === 'due' && outcome.state === 'paid') {
      // Confirmed by Safaricom, then it waits for the owner: only the owner's approval marks a monthly fee as paid.
      await client.query(`update dues set status = 'pending_review', paid_via = 'mpesa_stk', mpesa_code = coalesce($2, mpesa_code), updated_at = now() where payment_id = $1 and status = 'due'`, [paymentId, receipt ?? null]);
    }
    if (p && p.purpose === 'domain') {
      const d = await client.query<{ id: string }>(
        `update domain_orders set status = $2, updated_at = now() where payment_id = $1 and status = 'awaiting_payment' returning id`,
        [paymentId, outcome.state === 'paid' ? 'paid' : 'cancelled']);
      if (outcome.state === 'paid') domainOrder = d.rows[0]?.id;
    }
    if (p && outcome.state === 'paid') {
      await client.query(`insert into audit_log (actor_id, action, target_id, meta) values ($1, 'payment.paid', $1, $2)`,
        [p.operator_id, JSON.stringify({ paymentId, amount: p.amount, receipt, purpose: p.purpose })]);
    }
    await client.query('commit');
    // Money is in: register the domain now (outside the payment transaction; idempotent).
    if (domainOrder) await processDomainOrder(domainOrder).catch((e) => console.error('domain order', domainOrder, e));
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

async function billing(req: VercelRequest, res: VercelResponse, rest: string) {
  const op = await requireOperator(req, res);
  if (!op) return;

  if (rest === 'stk') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
    const bill = await getBilling(true);
    if (bill.price_kes <= 0 || op.role === 'owner') return res.status(400).json({ error: 'no_payment_needed' });
    if (!mpesaConfigured()) return res.status(503).json({ error: 'mpesa_not_configured' });
    const phone = normalizePhone(String((req.body ?? {}).phone ?? ''));
    if (!phone) return res.status(422).json({ error: 'invalid_phone' });
    if (!(await rateLimit(`stk:${op.id}`, 5, 600))) return res.status(429).json({ error: 'too_many_requests' });

    const [p] = await query<{ id: string }>(
      `insert into payments (operator_id, phone, amount, period_days) values ($1, $2, $3, $4) returning id`,
      [op.id, phone, bill.price_kes, bill.period_days],
    );
    try {
      const r = await stkPush({ phone, amount: bill.price_kes, reference: 'MWASYA', description: 'Mwasya access' });
      await query(`update payments set merchant_request_id = $2, checkout_request_id = $3, updated_at = now() where id = $1`,
        [p.id, r.merchantRequestId, r.checkoutRequestId]);
      await query(`update operators set phone = $2 where id = $1`, [op.id, phone]);
      return res.status(200).json({ id: p.id, message: r.customerMessage ?? 'Check your phone and enter your M-Pesa PIN.' });
    } catch (e) {
      await query(`update payments set status = 'failed', result_desc = $2, updated_at = now() where id = $1`, [p.id, String((e as Error).message).slice(0, 200)]);
      return res.status(502).json({ error: 'mpesa_error' });
    }
  }

  if (rest === 'payment') {
    const id = String(req.query.id ?? '');
    if (!isUuid(id)) return res.status(404).json({ error: 'not_found' });
    const [p] = await query<{ id: string; status: string; checkout_request_id: string | null; created_at: string; amount: number; mpesa_receipt: string | null; result_desc: string | null }>(
      `select id, status, checkout_request_id, created_at, amount, mpesa_receipt, result_desc from payments where id = $1 and operator_id = $2`, [id, op.id],
    );
    if (!p) return res.status(404).json({ error: 'not_found' });
    // Callback late or missing? Ask Safaricom directly (after the customer had time to answer).
    if (p.status === 'pending' && p.checkout_request_id && Date.now() - new Date(p.created_at).getTime() > 20_000) {
      try {
        const outcome = await stkQuery(p.checkout_request_id);
        await settle(p.id, outcome);
        if (outcome.state !== 'pending') p.status = outcome.state;
      } catch { /* try again on the next poll */ }
      if (p.status === 'pending' && Date.now() - new Date(p.created_at).getTime() > 5 * 60_000) {
        await settle(p.id, { state: 'failed', resultDesc: 'Timed out' });
        p.status = 'failed';
      }
    }
    const [fresh] = await query<{ paid_until: string | null }>(`select paid_until from operators where id = $1`, [op.id]);
    return res.status(200).json({ status: p.status, amount: p.amount, receipt: p.mpesa_receipt, paidUntil: fresh?.paid_until ?? null, message: p.result_desc });
  }

  if (!rest && req.method === 'GET') {
    const list = await query(`select id, amount, status, mpesa_receipt, created_at from payments where operator_id = $1 order by created_at desc limit 20`, [op.id]);
    return res.status(200).json({ payments: list });
  }
  return res.status(404).json({ error: 'not_found' });
}

async function mpesaCallback(req: VercelRequest, res: VercelResponse) {
  const ack = () => res.status(200).json({ ResultCode: 0, ResultDesc: 'Accepted' });
  if (req.method !== 'POST') return res.status(405).end();
  const expected = process.env.MPESA_CALLBACK_KEY ?? '';
  const got = String(req.query.k ?? '');
  if (!expected || got.length !== expected.length || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
    console.warn('mpesa callback: bad key from', clientIp(req));
    return res.status(403).end();
  }
  const cb = ((req.body ?? {}) as { Body?: { stkCallback?: { CheckoutRequestID?: string; ResultCode?: number | string; ResultDesc?: string; CallbackMetadata?: { Item?: { Name: string; Value?: string | number }[] } } } }).Body?.stkCallback;
  if (!cb?.CheckoutRequestID) return ack();
  const [p] = await query<{ id: string; amount: number; status: string }>(
    `select id, amount, status from payments where checkout_request_id = $1`, [cb.CheckoutRequestID],
  );
  if (!p || p.status !== 'pending') return ack();

  const items = Object.fromEntries((cb.CallbackMetadata?.Item ?? []).map((i) => [i.Name, i.Value]));
  if (String(cb.ResultCode) === '0') {
    // Never trust the callback alone: confirm with Safaricom and check the amount.
    const confirmed = await stkQuery(cb.CheckoutRequestID).catch(() => ({ state: 'pending' as const }));
    const amountOk = Number(items.Amount ?? 0) >= p.amount;
    if (confirmed.state === 'paid' && amountOk) await settle(p.id, { ...confirmed }, items.MpesaReceiptNumber ? String(items.MpesaReceiptNumber) : undefined);
    else if (!amountOk) await settle(p.id, { state: 'failed', resultDesc: 'Amount mismatch' });
    // If Safaricom still says pending, the status poll will settle it shortly.
  } else {
    await settle(p.id, { state: String(cb.ResultCode) === '1032' ? 'cancelled' : 'failed', resultCode: String(cb.ResultCode), resultDesc: cb.ResultDesc });
  }
  return ack();
}

/* ------------------------------------------------------------------ commissions (Deriv markup statistics) */

const ymd = (d: Date) => d.toISOString().slice(0, 10);

async function commissions(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
  const op = await requireOperator(req, res);
  if (!op) return;
  const s = getSession(req);
  if (!s) return res.status(401).json({ error: 'not_logged_in' });
  if (!s.accessToken) return res.status(200).json({ needsScope: true }); // developer sign-in: no Deriv login to read from
  // ?range=today|yesterday|7d|month|lastmonth|30d|90d, or a custom ?from=&to= (UTC dates, both included).
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const named = isRange(req.query.range) ? rangeDates(req.query.range) : null;
  const to = named?.to ?? (re.test(String(req.query.to)) ? String(req.query.to) : ymd(new Date()));
  const from = named?.from ?? (re.test(String(req.query.from)) ? String(req.query.from) : ymd(new Date(Date.now() - 29 * 864e5)));
  if (from > to || to > ymd(new Date()) || (Date.parse(to) - Date.parse(from)) / 864e5 > 366) return res.status(422).json({ error: 'invalid_range' });
  if (!(await rateLimit(`commissions:${op.id}`, 30, 60))) return res.status(429).json({ error: 'too_many_requests' });

  const r = await derivFetch(`/applications/v1/markup-statistics?date_from=${from}&date_to=${to}`, s.accessToken);
  if (r.status === 401 || r.status === 403) return res.status(200).json({ needsScope: true });
  if (!r.ok) return res.status(502).json({ error: 'deriv_error', status: r.status });
  const j = (await r.json()) as { data?: MarkupStats };
  if (j.data) {
    // The 30-day figure is still kept for fees; the daily record is what the owner and uplines see in Network.
    if (req.query.range === '30d' || (!req.query.range && !req.query.from && !req.query.to)) {
      await saveEarnings(op.id, j.data).catch(() => undefined);
      await snapshotMonths(op.id, s.accessToken).catch(() => undefined);
    }
    await snapshotDays(op.id, s.accessToken);
  }
  const days = await query<{ day: string; markup: number; contracts: number }>(
    `select to_char(day, 'YYYY-MM-DD') as day, markup_usd::float as markup, contracts from operator_daily_earnings
      where operator_id = $1 and day between $2::date and $3::date order by day desc`, [op.id, from, to]).catch(() => []);
  return res.status(200).json({ from, to, data: j.data ?? null, days, at: new Date().toISOString() });
}

/* ------------------------------------------------------------------ XML bots (Deriv Bot strategies) */

/** Accept only Deriv Bot / Blockly XML; reject anything that could be active content. Never parsed server-side. */
function checkXml(xml: unknown): string | null {
  if (typeof xml !== 'string') return 'Choose an XML file';
  if (xml.length > 400_000) return 'File is too large (max 400 KB)';
  const t = xml.replace(/^﻿/, '').trimStart();
  if (!/^<xml[\s>]/i.test(t) && !/^<\?xml[^>]*\?>\s*<xml[\s>]/i.test(t)) return 'This is not a Deriv Bot XML file';
  if (!/xmlns="(https?:\/\/developers\.google\.com\/blockly\/xml|http:\/\/www\.w3\.org\/1999\/xhtml)"/.test(t)) return 'This is not a Deriv Bot XML file';
  if (/<!DOCTYPE|<!ENTITY|<script|javascript:|<iframe|\son\w+\s*=\s*["']/i.test(t)) return 'File contains content that is not allowed';
  return null;
}

const XML_COLS = 'id, name, description, status, catalog, downloads, length(xml) as size, created_at, updated_at';

async function xmlBots(req: VercelRequest, res: VercelResponse, rest: string) {
  const op = await requireOperator(req, res);
  if (!op) return;
  const id = rest;

  if (!id && req.method === 'GET') {
    const list = await query(`select ${XML_COLS} from xml_bots where operator_id = $1 order by updated_at desc limit 200`, [op.id]);
    return res.status(200).json({ bots: list });
  }
  if (!id && req.method === 'POST') {
    if (!(await rateLimit(`xml-upload:${op.id}`, 30, 3600))) return res.status(429).json({ error: 'Too many uploads. Try again later.' });
    const b = (req.body ?? {}) as { name?: unknown; description?: unknown; xml?: unknown };
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 80) : '';
    const description = typeof b.description === 'string' ? b.description.trim().slice(0, 500) : '';
    if (!name) return res.status(422).json({ error: 'Give the bot a name' });
    const bad = checkXml(b.xml);
    if (bad) return res.status(422).json({ error: bad });
    const [{ n }] = await query<{ n: string }>(`select count(*) n from xml_bots where operator_id = $1`, [op.id]);
    if (Number(n) >= 100) return res.status(409).json({ error: 'You can keep up to 100 XML bots' });
    const [bot] = await query(
      `insert into xml_bots (operator_id, name, description, xml) values ($1, $2, $3, $4) returning ${XML_COLS}`,
      [op.id, name, description, String(b.xml)]);
    return res.status(201).json({ bot });
  }
  if (!isUuid(id)) return res.status(404).json({ error: 'not_found' });
  if (req.method === 'PATCH') {
    const b = (req.body ?? {}) as { status?: unknown; name?: unknown; description?: unknown; catalog?: unknown };
    // Only the owner can put a bot in the shared catalog every mentor can offer.
    const catalog = op.role === 'owner' && typeof b.catalog === 'boolean' ? b.catalog : null;
    const status = b.status === 'published' || b.status === 'draft' ? b.status : null;
    if (status === 'published' && !hasAccess(op, await getBilling())) return res.status(402).json({ error: 'payment_required' });
    const [bot] = await query(
      `update xml_bots set status = coalesce($3, status), catalog = coalesce($6, catalog),
              name = coalesce(nullif(left(trim($4), 80), ''), name),
              description = coalesce(left(trim($5), 500), description), updated_at = now()
        where id = $1 and operator_id = $2 returning ${XML_COLS}`,
      [id, op.id, status, typeof b.name === 'string' ? b.name : null, typeof b.description === 'string' ? b.description : null, catalog]);
    return bot ? res.status(200).json({ bot }) : res.status(404).json({ error: 'not_found' });
  }
  if (req.method === 'DELETE') {
    const rows = await query(`delete from xml_bots where id = $1 and operator_id = $2 returning id`, [id, op.id]);
    return rows.length ? res.status(204).end() : res.status(404).json({ error: 'not_found' });
  }
  return res.status(405).json({ error: 'method_not_allowed' });
}

/** GET /api/xmlbots/download?id= — published bots for anyone; drafts only for their owner. Always an attachment. */
async function xmlDownload(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return res.status(405).end();
  const id = String(req.query.id ?? '');
  if (!isUuid(id)) return res.status(404).end();
  if (!(await rateLimit(`xml-dl:${clientIp(req)}`, 120, 600))) return res.status(429).end();
  const me = getSession(req)?.operatorId ?? null;
  // A bot the mentor picked for their site (Free Bots list) loads there for clients too, even if it is still a draft.
  const tenant = await resolveTenant(req).catch(() => null);
  const siteId = tenant?.kind === 'site' ? tenant.site.id : null;
  // Client sites: bots LOAD into Bot Builder, they are never handed out as files. Only the builder's own request
  // (custom header, never a page visit or a plain link) gets the XML there, and it comes without a file name.
  const inApp = req.headers['x-mwasya-load'] === '1' && req.headers['sec-fetch-dest'] !== 'document';
  if (siteId && !inApp) return res.status(403).json({ error: 'load_in_bot_builder' });
  const [bot] = await query<{ name: string; xml: string }>(
    `update xml_bots b set downloads = downloads + case when b.status = 'published' or $3::uuid is not null then 1 else 0 end
       from operators o
      where b.id = $1 and o.id = b.operator_id and o.status = 'active'
        and (b.status = 'published' or b.catalog or b.operator_id = $2
             or exists (select 1 from sites s where s.id = $3::uuid and s.operator_id = b.operator_id and s.free_bots ? b.id::text))
      returning b.name, b.xml`, [id, me, siteId]);
  if (!bot) return res.status(404).end();
  const file = (bot.name.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '_') || 'bot').slice(0, 60);
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  if (!siteId) res.setHeader('Content-Disposition', `attachment; filename="${file}.xml"`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(bot.xml);
}

/* ------------------------------------------------------------------ support tickets */

async function support(req: VercelRequest, res: VercelResponse, rest: string) {
  const op = await requireOperator(req, res);
  if (!op) return;
  const owner = op.role === 'owner';

  if (rest === 'contacts') {
    if (req.method === 'GET') {
      const [row] = await query<{ value: Record<string, string> }>(`select value from settings where key = 'support'`);
      return res.status(200).json({ contacts: row?.value ?? {} });
    }
    if (req.method === 'PUT') {
      if (!owner) return res.status(403).json({ error: 'owner_only' });
      const b = (req.body ?? {}) as Record<string, unknown>;
      const clean = (v: unknown, re: RegExp) => (typeof v === 'string' && re.test(v.trim()) ? v.trim() : '');
      const value = {
        whatsapp: clean(b.whatsapp, /^\+?\d{9,15}$/),
        telegram: clean(b.telegram, /^@?[A-Za-z0-9_]{4,32}$/),
        email: clean(b.email, /^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[A-Za-z]{2,}$/),
      };
      await query(`insert into settings (key, value, updated_at) values ('support', $1, now())
                   on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(value)]);
      await audit(op.id, 'settings.support', null, {});
      return res.status(200).json({ contacts: value });
    }
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  if (!rest && req.method === 'GET') {
    const status = ['open', 'answered', 'closed'].includes(String(req.query.status)) ? String(req.query.status) : '';
    const page = Math.max(1, Math.min(500, Math.floor(Number(req.query.page ?? 1)) || 1));
    const rows = await query(
      `select t.id, t.subject, t.status, t.created_at, t.updated_at, s.name as site_name, s.subdomain,
              (select string_agg(account_id, ', ') from operator_accounts a where a.operator_id = t.operator_id) as accounts,
              count(*) over ()::int as total
         from tickets t left join operator_primary_site s on s.operator_id = t.operator_id
        where ($1::boolean or t.operator_id = $2) and ($3 = '' or t.status = $3)
        order by case t.status when 'open' then 0 when 'answered' then 1 else 2 end, t.updated_at desc
        limit 25 offset $4`, [owner, op.id, status, (page - 1) * 25]);
    return res.status(200).json({ tickets: rows, page, total: (rows[0] as { total?: number } | undefined)?.total ?? 0 });
  }
  if (!rest && req.method === 'POST') {
    if (!(await rateLimit(`ticket:${op.id}`, 10, 3600))) return res.status(429).json({ error: 'Too many tickets. Try again later.' });
    const b = (req.body ?? {}) as { subject?: unknown; body?: unknown };
    const subject = typeof b.subject === 'string' ? b.subject.trim() : '';
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    if (subject.length < 3 || subject.length > 120) return res.status(422).json({ error: 'Subject must be 3 to 120 characters' });
    if (body.length < 1 || body.length > 4000) return res.status(422).json({ error: 'Message must be 1 to 4000 characters' });
    const [t] = await query<{ id: string }>(`insert into tickets (operator_id, subject) values ($1, $2) returning id`, [op.id, subject]);
    await query(`insert into ticket_messages (ticket_id, author_id, from_owner, body) values ($1, $2, $3, $4)`, [t.id, op.id, owner, body]);
    return res.status(201).json({ id: t.id });
  }

  const id = rest;
  if (!isUuid(id)) return res.status(404).json({ error: 'not_found' });
  const [ticket] = await query<{ id: string; operator_id: string; subject: string; status: string }>(
    `select id, operator_id, subject, status from tickets where id = $1 and ($2::boolean or operator_id = $3)`, [id, owner, op.id]);
  if (!ticket) return res.status(404).json({ error: 'not_found' });

  if (req.method === 'GET') {
    const messages = await query(`select id, from_owner, body, created_at from ticket_messages where ticket_id = $1 order by id limit 200`, [id]);
    return res.status(200).json({ ticket: { id: ticket.id, subject: ticket.subject, status: ticket.status }, messages });
  }
  if (req.method === 'POST') {
    const b = (req.body ?? {}) as { body?: unknown; status?: unknown };
    if (b.status === 'closed' || b.status === 'open') {
      await query(`update tickets set status = $2, updated_at = now() where id = $1`, [id, b.status]);
      return res.status(200).json({ ok: true });
    }
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    if (body.length < 1 || body.length > 4000) return res.status(422).json({ error: 'Message must be 1 to 4000 characters' });
    if (!(await rateLimit(`ticket-msg:${op.id}`, 60, 3600))) return res.status(429).json({ error: 'Too many messages. Try again later.' });
    const fromOwner = owner && ticket.operator_id !== op.id;
    await query(`insert into ticket_messages (ticket_id, author_id, from_owner, body) values ($1, $2, $3, $4)`, [id, op.id, fromOwner, body]);
    await query(`update tickets set status = $2, updated_at = now() where id = $1`, [id, fromOwner ? 'answered' : 'open']);
    return res.status(201).json({ ok: true });
  }
  return res.status(405).json({ error: 'method_not_allowed' });
}

/* ------------------------------------------------------------------ settings (profile + language) */

async function settingsRoute(req: VercelRequest, res: VercelResponse, rest: string) {
  // Profile picture (top left of the studio). '' means the person deleted it, so the plain white picture shows.
  if (rest === 'avatar') {
    const me = await requireOperator(req, res);
    if (!me) return;
    if (req.method === 'GET') {
      const rows = await query<{ avatar: string | null }>(`select avatar from operators where id = $1`, [me.id]).catch(() => []);
      return res.status(200).json({ avatar: rows[0]?.avatar ?? null });
    }
    if (req.method === 'PUT') {
      if (!(await rateLimit(`avatar:${me.id}`, 30, 3600))) return res.status(429).json({ error: 'too_many_requests' });
      const raw = (req.body ?? {}).avatar;
      const avatar = raw === '' ? '' : checkLogo(raw);
      if (avatar === null || avatar === 'invalid') return res.status(422).json({ error: 'invalid_image' });
      await query(`update operators set avatar = $2 where id = $1`, [me.id, avatar]);
      await audit(me.id, 'profile.avatar', me.id, { removed: avatar === '' });
      return res.status(200).json({ avatar });
    }
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  if (rest !== 'profile') return res.status(404).json({ error: 'not_found' });
  const op = await requireOperator(req, res);
  if (!op) return;
  if (req.method === 'GET') {
    const [p] = await query(`select display_name, contact, language from operators where id = $1`, [op.id]);
    return res.status(200).json({ profile: p });
  }
  if (req.method === 'PUT') {
    const b = (req.body ?? {}) as { display_name?: unknown; contact?: unknown; language?: unknown };
    const name = typeof b.display_name === 'string' ? b.display_name.trim().slice(0, 60) : '';
    const contact = typeof b.contact === 'string' ? b.contact.trim().slice(0, 120) : '';
    const language = ['en', 'sw', 'fr'].includes(String(b.language)) ? String(b.language) : 'en';
    if (/[<>]/.test(name + contact)) return res.status(422).json({ error: 'Remove < and > characters' });
    const [p] = await query(
      `update operators set display_name = nullif($2, ''), contact = nullif($3, ''), language = $4 where id = $1
       returning display_name, contact, language`, [op.id, name, contact, language]);
    return res.status(200).json({ profile: p });
  }
  return res.status(405).json({ error: 'method_not_allowed' });
}

/* ------------------------------------------------------------------ domains (mentors buy a domain; we register + connect it) */

interface DomainSettings { enabled: boolean; kes_per_usd: number; margin_pct: number; max_usd: number }
async function domainSettings(): Promise<DomainSettings> {
  const [row] = await query<{ value: Partial<DomainSettings> }>(`select value from settings where key = 'domains'`);
  const v = row?.value ?? {};
  return {
    enabled: v.enabled === true,
    kes_per_usd: Math.max(1, Number(v.kes_per_usd ?? 130)),
    margin_pct: Math.min(500, Math.max(0, Number(v.margin_pct ?? 20))),
    max_usd: Math.max(1, Number(v.max_usd ?? 60)),
  };
}
const kesFor = (usd: number, s: DomainSettings) => Math.ceil((usd * s.kes_per_usd * (1 + s.margin_pct / 100)) / 10) * 10;
const NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const SUGGEST_TLDS = ['com', 'pro', 'net', 'online', 'site', 'trade', 'live', 'co'];

/** Advance a domain order: paid → buy at Vercel → poll → attach to the project and the mentor's site. Safe to call repeatedly. */
async function processDomainOrder(orderId: string): Promise<void> {
  const [o] = await query<{ id: string; operator_id: string; site_id: string | null; domain: string; years: number; usd_price: string; status: string; vercel_order_id: string | null; contact: RegistrantContact }>(
    `select id, operator_id, site_id, domain, years, usd_price, status, vercel_order_id, contact from domain_orders where id = $1`, [orderId]);
  if (!o) return;

  if (o.status === 'paid') {
    const price = await domainPrice(o.domain, o.years);
    const quoted = Number(o.usd_price);
    if (!price || !(price.purchase > 0)) {
      await query(`update domain_orders set status = 'needs_review', error = 'Price unavailable', updated_at = now() where id = $1`, [o.id]);
      return;
    }
    // Never pay more than we quoted (+2% rounding). Otherwise the owner decides.
    if (price.purchase > quoted * 1.02) {
      await query(`update domain_orders set status = 'needs_review', error = $2, updated_at = now() where id = $1`, [o.id, `Price rose to $${price.purchase}`]);
      return;
    }
    // Claim the order exactly once before spending money.
    const claimed = await query(`update domain_orders set status = 'purchasing', updated_at = now() where id = $1 and status = 'paid' returning id`, [o.id]);
    if (!claimed.length) return;
    const r = await buyDomain(o.domain, o.years, price.purchase, o.contact);
    if (!r.orderId) {
      await query(`update domain_orders set status = 'needs_review', error = $2, updated_at = now() where id = $1`, [o.id, `Registrar: ${r.error}`]);
      await audit(o.operator_id, 'domain.buy_failed', o.operator_id, { domain: o.domain, error: r.error });
      return;
    }
    await query(`update domain_orders set vercel_order_id = $2, updated_at = now() where id = $1`, [o.id, r.orderId]);
    await audit(o.operator_id, 'domain.buy', o.operator_id, { domain: o.domain, usd: price.purchase, orderId: r.orderId });
    o.status = 'purchasing'; o.vercel_order_id = r.orderId;
  }

  if (o.status === 'purchasing' && o.vercel_order_id) {
    const st = await registrarOrder(o.vercel_order_id);
    if (st.status === 'failed') {
      await query(`update domain_orders set status = 'needs_review', error = $2, updated_at = now() where id = $1`, [o.id, `Registration failed: ${st.error ?? 'unknown'}`]);
      return;
    }
    if (st.status !== 'completed') return; // still purchasing — checked again on the next status poll
    const attach = await addDomain(o.domain);
    const status = attach.verified && attach.configured ? 'verified' : 'pending';
    const [prev] = await query<{ custom_domain: string | null }>(`select custom_domain from sites where id = $1 and operator_id = $2`, [o.site_id, o.operator_id]);
    if (prev?.custom_domain && prev.custom_domain !== o.domain) await removeDomain(prev.custom_domain).catch(() => undefined);
    await query(`update sites set custom_domain = $3, domain_status = $4, domain_checked_at = now(), updated_at = now() where id = $1 and operator_id = $2`, [o.site_id, o.operator_id, o.domain, status]);
    await query(`update domain_orders set status = 'completed', error = null, updated_at = now() where id = $1`, [o.id]);
    await audit(o.operator_id, 'domain.connected', o.operator_id, { domain: o.domain });
  }
}

async function domains(req: VercelRequest, res: VercelResponse, rest: string) {
  const op = await requireOperator(req, res);
  if (!op) return;
  const owner = op.role === 'owner';
  const cfg = await domainSettings();

  if (rest === 'settings') {
    if (req.method === 'GET') return res.status(200).json({ settings: cfg, configured: domainsConfigured() });
    if (req.method !== 'PUT') return res.status(405).json({ error: 'method_not_allowed' });
    if (!owner) return res.status(403).json({ error: 'owner_only' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const next: DomainSettings = {
      enabled: b.enabled === true,
      kes_per_usd: Math.min(10_000, Math.max(1, Number(b.kes_per_usd) || cfg.kes_per_usd)),
      margin_pct: Math.min(500, Math.max(0, Number(b.margin_pct) || 0)),
      max_usd: Math.min(500, Math.max(1, Number(b.max_usd) || cfg.max_usd)),
    };
    await query(`insert into settings (key, value, updated_at) values ('domains', $1, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(next)]);
    await audit(op.id, 'settings.domains', null, next as unknown as Record<string, unknown>);
    return res.status(200).json({ settings: next });
  }

  if (rest === 'search') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
    if (!cfg.enabled || !domainsConfigured()) return res.status(503).json({ error: 'Buying domains is not enabled yet.' });
    if (!(await rateLimit(`domain-search:${op.id}`, 30, 600))) return res.status(429).json({ error: 'Too many searches. Wait a few minutes.' });
    const q = String(req.query.q ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
    const [label, ...tldParts] = q.split('.');
    if (!NAME_RE.test(label ?? '') || /deriv/.test(label)) return res.status(422).json({ error: 'Use letters, numbers and dashes, like statefx or statefx.pro' });
    const names = tldParts.length ? [q, ...SUGGEST_TLDS.map((t) => `${label}.${t}`).filter((n) => n !== q)] : SUGGEST_TLDS.map((t) => `${label}.${t}`);
    const results = await searchDomains(names.slice(0, 9));
    return res.status(200).json({
      results: results.map((r) => {
        const buyable = r.available && !r.premium && (r.price ?? 0) > 0 && (r.price ?? 0) <= cfg.max_usd;
        return { domain: r.domain, available: r.available, buyable, premium: r.premium, kes: buyable ? kesFor(r.price!, cfg) : null, renewKes: buyable && r.renewalPrice ? kesFor(r.renewalPrice, cfg) : null };
      }),
    });
  }

  if (rest === 'order') {
    if (req.method === 'GET') {
      const id = String(req.query.id ?? '');
      if (!isUuid(id)) return res.status(404).json({ error: 'not_found' });
      const [o] = await query<{ id: string; status: string }>(`select id, status from domain_orders where id = $1 and ($2::boolean or operator_id = $3)`, [id, owner, op.id]);
      if (!o) return res.status(404).json({ error: 'not_found' });
      if (o.status === 'paid' || o.status === 'purchasing') await processDomainOrder(o.id).catch((e) => console.error('domain poll', e));
      const [fresh] = await query(`select id, domain, status, kes_amount, error, payment_id, created_at, updated_at from domain_orders where id = $1`, [id]);
      return res.status(200).json({ order: fresh });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
    if (!cfg.enabled || !domainsConfigured()) return res.status(503).json({ error: 'Buying domains is not enabled yet.' });
    if (!hasAccess(op, await getBilling())) return res.status(402).json({ error: 'payment_required' });
    if (!(await rateLimit(`domain-order:${op.id}`, 5, 3600))) return res.status(429).json({ error: 'Too many orders. Try again later.' });
    const b = (req.body ?? {}) as { domain?: unknown; contact?: Record<string, unknown>; phone?: unknown; siteId?: unknown };
    const siteId = isUuid(b.siteId) ? b.siteId : null;
    const [site] = siteId ? await query(`select 1 from sites where id = $1 and operator_id = $2`, [siteId, op.id]) : [];
    if (!site) return res.status(409).json({ error: 'Choose which of your sites this domain is for.' });
    const domain = String(b.domain ?? '').trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9-]{2,24})+$/.test(domain) || /deriv/.test(domain)) return res.status(422).json({ error: 'Invalid domain' });
    const c = b.contact ?? {};
    const s = (k: string, max = 100) => (typeof c[k] === 'string' ? String(c[k]).trim().slice(0, max) : '');
    const mpesa = normalizePhone(String(b.phone ?? s('phone')));
    const contact: RegistrantContact = {
      firstName: s('firstName', 50), lastName: s('lastName', 50), email: s('email', 120), phone: mpesa ? `+${mpesa}` : s('phone', 20),
      address1: s('address1', 120), city: s('city', 60), state: s('state', 60), zip: s('zip', 16) || '00100', country: (s('country', 2) || 'KE').toUpperCase(),
      ...(s('companyName') ? { companyName: s('companyName', 100) } : {}),
    };
    const missing = (['firstName', 'lastName', 'email', 'address1', 'city', 'state'] as const).filter((k) => !contact[k]);
    if (missing.length) return res.status(422).json({ error: `Fill in: ${missing.join(', ')}` });
    if (!/^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[A-Za-z]{2,}$/.test(contact.email)) return res.status(422).json({ error: 'Enter a valid email' });
    if (!/^\+[1-9]\d{7,14}$/.test(contact.phone)) return res.status(422).json({ error: 'Enter a valid phone number' });
    if (!/^[A-Z]{2}$/.test(contact.country)) return res.status(422).json({ error: 'Country must be a 2-letter code like KE' });
    if (/[<>]/.test(Object.values(contact).join(''))) return res.status(422).json({ error: 'Remove < and > characters' });

    // Re-check availability and price on the server — never trust the browser's quote.
    const [avail] = await searchDomains([domain]);
    if (!avail?.available || avail.premium || !(avail.price && avail.price > 0)) return res.status(409).json({ error: 'That domain is no longer available.' });
    if (avail.price > cfg.max_usd) return res.status(409).json({ error: 'That domain is too expensive to buy here.' });
    const kes = kesFor(avail.price, cfg);
    const taken = await query(`select 1 from domain_orders where domain = $1 and status in ('awaiting_payment','paid','purchasing','completed','needs_review')`, [domain]);
    if (taken.length) return res.status(409).json({ error: 'Someone is already buying this domain.' });

    // The owner buys directly (charged to the Vercel team); everyone else pays with M-Pesa first.
    if (owner) {
      const [o] = await query<{ id: string }>(
        `insert into domain_orders (operator_id, domain, usd_price, kes_amount, contact, status, site_id) values ($1, $2, $3, 0, $4, 'paid', $5) returning id`,
        [op.id, domain, avail.price, JSON.stringify(contact), siteId]);
      await processDomainOrder(o.id).catch((e) => console.error('owner domain', e));
      return res.status(200).json({ orderId: o.id, paymentId: null });
    }
    if (!mpesaConfigured()) return res.status(503).json({ error: 'M-Pesa payments are not set up yet.' });
    if (!mpesa) return res.status(422).json({ error: 'Enter your Safaricom number for M-Pesa' });

    const [p] = await query<{ id: string }>(
      `insert into payments (operator_id, phone, amount, period_days, purpose) values ($1, $2, $3, 1, 'domain') returning id`, [op.id, mpesa, kes]);
    const [o] = await query<{ id: string }>(
      `insert into domain_orders (operator_id, domain, usd_price, kes_amount, payment_id, contact, site_id) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [op.id, domain, avail.price, kes, p.id, JSON.stringify(contact), siteId]);
    try {
      const r = await stkPush({ phone: mpesa, amount: kes, reference: 'DOMAIN', description: 'Domain' });
      await query(`update payments set merchant_request_id = $2, checkout_request_id = $3, updated_at = now() where id = $1`, [p.id, r.merchantRequestId, r.checkoutRequestId]);
      return res.status(200).json({ orderId: o.id, paymentId: p.id, kes, message: r.customerMessage ?? 'Check your phone and enter your M-Pesa PIN.' });
    } catch (e) {
      await query(`update payments set status = 'failed', result_desc = $2, updated_at = now() where id = $1`, [p.id, String((e as Error).message).slice(0, 200)]);
      await query(`update domain_orders set status = 'cancelled', error = 'M-Pesa prompt failed', updated_at = now() where id = $1`, [o.id]);
      return res.status(502).json({ error: 'Could not reach M-Pesa. Try again.' });
    }
  }

  if (!rest && req.method === 'GET') {
    // Owner: every order (to review problems). Mentors: their own.
    const list = await query(
      `select d.id, d.domain, d.status, d.kes_amount, d.usd_price::float, d.error, d.created_at, s.name as site_name
         from domain_orders d left join operator_primary_site s on s.operator_id = d.operator_id
        where ($1::boolean or d.operator_id = $2) order by d.created_at desc limit 50`, [owner, op.id]);
    return res.status(200).json({ orders: list });
  }
  if (rest === 'retry' && req.method === 'POST') {
    if (!owner) return res.status(403).json({ error: 'owner_only' });
    const id = String((req.body ?? {}).id ?? '');
    if (!isUuid(id)) return res.status(404).json({ error: 'not_found' });
    // Owner approved a review: put a paid order back in the queue at today's price.
    const [o] = await query<{ id: string; domain: string; years: number }>(`select id, domain, years from domain_orders where id = $1 and status = 'needs_review'`, [id]);
    if (!o) return res.status(404).json({ error: 'not_found' });
    const price = await domainPrice(o.domain, o.years);
    if (!price) return res.status(409).json({ error: 'Price unavailable' });
    await query(`update domain_orders set status = 'paid', usd_price = $2, error = null, vercel_order_id = null, updated_at = now() where id = $1`, [id, price.purchase]);
    await audit(op.id, 'domain.retry', null, { orderId: id, usd: price.purchase });
    await processDomainOrder(id).catch(() => undefined);
    const [fresh] = await query(`select id, domain, status, error from domain_orders where id = $1`, [id]);
    return res.status(200).json({ order: fresh });
  }
  return res.status(404).json({ error: 'not_found' });
}

/* ------------------------------------------------------------------ sites (many per mentor; built step by step) */

// 'navtabs' is a setting, not a page: phones get a scrolling top bar of pages instead of the ☰ menu (Design step).
const FEATURES = ['bots', 'freebots', 'manual', 'charts', 'analysis', 'risk', 'learn', 'contact', 'deposit', 'navtabs'] as const;
const TEMPLATES = ['workspace', 'bothub', 'signaldesk', 'chartfloor', 'primedesk', 'nightmarket'] as const;
// EDIT HERE: the extra colours a mentor can pick (Colours step): page background, top bars, and the Deposit / Run buttons.
const PALETTE_KEYS = ['bg', 'bar', 'cta'] as const;
let paletteReady: Promise<unknown> | null = null;
/** The palette column is added the first time a mentor saves colours (reads work before it exists: see SITE_FULL). */
let domainOnlyReady: Promise<unknown> | null = null;
/** The domain_only column is added the first time the owner uses the switch (reads work before: see SITE_FULL). */
const ensureDomainOnly = () => (domainOnlyReady ??= query(`alter table sites add column if not exists domain_only boolean not null default false`).catch((e) => { domainOnlyReady = null; throw e; }));
let templatesReady: Promise<unknown> | null = null;
/**
 * The database once only allowed the first five designs (a check on sites.template), so saving a newer one such as
 * 'workspace' failed. The first time a design is saved, that old check is replaced by one listing every design in TEMPLATES.
 */
const ensureTemplates = () => (templatesReady ??= (async () => {
  await query(`do $$ declare c text; begin
    for c in select conname from pg_constraint where conrelid = 'sites'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%template%' loop
      execute format('alter table sites drop constraint %I', c);
    end loop;
  end $$`);
  await query(`alter table sites add constraint sites_template_check check (template in (${TEMPLATES.map((t) => `'${t}'`).join(', ')}))`);
})().catch((e) => { templatesReady = null; throw e; }));
const ensurePalette = () => (paletteReady ??= query(`alter table sites add column if not exists palette jsonb`).catch((e) => { paletteReady = null; throw e; }));
const SITE_FULL = `id, operator_id, name, subdomain, tagline, accent, theme, template, layout, features, free_bots, deriv_app_id, markup::float as markup, status,
  custom_domain, domain_status, (logo is not null) as has_logo, client_logins, sub_login_at, domain_login_at, created_at, updated_at,
  to_jsonb(sites)->'palette' as palette, coalesce((to_jsonb(sites)->>'domain_only')::boolean, false) as domain_only,
  (sites.deriv_app_id is not null and exists (select 1 from sites o where o.deriv_app_id = sites.deriv_app_id and o.operator_id <> sites.operator_id)) as app_shared`;

interface SiteFull {
  id: string; operator_id: string; name: string; subdomain: string; tagline: string | null; accent: string; theme: string; template: string; layout: string;
  features: string[]; free_bots: string[]; deriv_app_id: string | null; markup: number; status: 'draft' | 'live' | 'paused';
  /** Another mentor's site uses the same Deriv App ID (clients' markup would go to whoever owns that app). */
  app_shared?: boolean;
  custom_domain: string | null; domain_status: string; has_logo: boolean; created_at: string; updated_at: string;
  client_logins: number; sub_login_at: string | null; domain_login_at: string | null;
  palette: Partial<Record<(typeof PALETTE_KEYS)[number], string>> | null;
  /** Own-domain-only client (owner sets it): never served on <sub>.mwasya.site, only on their own domain. */
  domain_only: boolean;
}

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/deriv/g, '').slice(0, 30) || 'site';

async function uniqueSubdomain(base: string): Promise<string> {
  let s = slugify(base);
  if (s.length < 3) s = `${s}-site`;
  if (RESERVED_SUBDOMAINS.has(s)) s = `${s}-site`;
  for (let i = 0; i < 6; i++) {
    const cand = i === 0 ? s : `${s}-${randomBytes(2).toString('hex')}`;
    const [hit] = await query(`select 1 from sites where subdomain = $1`, [cand]);
    if (!hit) return cand;
  }
  return `${s}-${randomBytes(4).toString('hex')}`;
}

function siteView(s: SiteFull) {
  const needs: string[] = [];
  if (!s.deriv_app_id) needs.push('deriv_app');
  if (s.custom_domain && s.domain_status !== 'verified') needs.push('dns');
  return {
    ...s,
    url: s.custom_domain && (s.domain_status === 'verified' || s.domain_only) ? `https://${s.custom_domain}` : `https://${s.subdomain}.${ROOT_DOMAIN}`,
    subdomainUrl: `https://${s.subdomain}.${ROOT_DOMAIN}`,
    logoUrl: s.has_logo ? `/api/sites/logo?id=${s.id}&v=${Date.parse(s.updated_at)}` : null,
    needs,
    ready: readiness(s),
  };
}

/**
 * "Ready for clients": everything that must be true for a client to open the site, log in and trade.
 * Redirect URIs can't be read from Deriv, so a successful client login on that address is the proof.
 */
type CheckState = 'ok' | 'todo' | 'warn';
function readiness(s: SiteFull) {
  const sub = `https://${s.subdomain}.${ROOT_DOMAIN}`;
  // EDIT HERE: the words on each row of "Ready for clients" — title, one-line detail, and the numbered steps shown under
  // unfinished rows. Steps are plain text; any https:// link or developers.deriv.com in them becomes a link.
  type Item = { id: string; state: CheckState; title: string; detail: string; steps?: string[]; example?: string; fix?: { label: string; step?: string; copy?: string } };
  const items: Item[] = [];
  const callbackSteps = (site: string, uri: string): string[] => [
    `Tap "Copy link" on this row. It copies ${uri}`,
    'Open developers.deriv.com and log in with your Deriv email and password.',
    `Click "Registered apps" (it may say "Manage applications"), then click your app${s.deriv_app_id ? ` (App ID ${s.deriv_app_id})` : ''}.`,
    'Find the "Redirect URIs" box. Click "Add" (or the + sign) and paste the link. Keep the links already there.',
    'Click "Save" (or "Update application").',
    `Open ${site} and log in once with Deriv. This row turns green by itself.`,
    `Deriv shows "We couldn't find that page" or "Oops! Something went wrong"? Deriv doesn't accept this login: check that the App ID on the Deriv app card is copied from YOUR app (Registered apps on developers.deriv.com) and that ${uri} is under that app's Redirect URIs, exactly.`,
  ];
  items.push(s.status === 'live'
    ? { id: 'deployed', state: 'ok', title: 'Site is live', detail: 'Visitors can open it.' }
    : { id: 'deployed', state: 'todo', title: 'Go live', detail: s.status === 'paused' ? 'It is offline right now.' : 'It is not live yet.',
        steps: ['Tap "Go live" on this row.', 'On the last card, check your site with "Preview as a client".', 'Tap the big "Go live" button.'], fix: { label: 'Go live', step: 'review' } });
  items.push(s.deriv_app_id && s.app_shared
    ? { id: 'app', state: 'warn', title: "Your App ID is also used by another mentor's site", detail: `App ID ${s.deriv_app_id}: clients' markup goes to whoever owns this app. Use an app from your own Deriv account.`,
        steps: ['Open developers.deriv.com and log in with YOUR Deriv account.', 'Register a new application for this site (the Deriv app card shows what to paste).', 'Paste its App ID on the Deriv app card and save.'], fix: { label: 'Change App ID', step: 'deriv' } }
    : s.deriv_app_id
    ? { id: 'app', state: 'ok', title: 'Deriv app connected', detail: `App ID ${s.deriv_app_id}.` }
    : { id: 'app', state: 'todo', title: 'Connect your Deriv app', detail: 'Clients log in to your site through your own Deriv app.',
        steps: [
          'Open developers.deriv.com and log in with your Deriv email and password.',
          'Click "Registered apps", then "Register a new application".',
          `Fill in the form. Redirect URI: ${sub}/callback (copy it from the Deriv app card, don't type it). Tick "trade" only.`,
          'Click "Register". Deriv shows your App ID. Copy it.',
          'Tap "Add App ID" on this row, paste the App ID in the box and tap › to save.',
        ],
        example: 'An App ID looks like 1AbC2dEf3GhI4jKl5MnO (letters and numbers).', fix: { label: 'Add App ID', step: 'deriv' } });
  items.push(s.sub_login_at
    ? { id: 'login_sub', state: 'ok', title: `Client login works on ${s.subdomain}.${ROOT_DOMAIN}`, detail: 'A client has logged in successfully.' }
    : { id: 'login_sub', state: 'warn', title: `Add ${sub}/callback to your Deriv app`, detail: 'Deriv only lets clients log in on addresses saved in your app.',
        steps: callbackSteps(sub, `${sub}/callback`), example: `Your free address always ends in /callback, like https://yoursite.${ROOT_DOMAIN}/callback`, fix: { label: 'Copy', copy: `${sub}/callback` } });
  if (s.custom_domain) {
    const dom = `https://${s.custom_domain}`;
    items.push(s.domain_status === 'verified'
      ? { id: 'domain', state: 'ok', title: `${s.custom_domain} is connected`, detail: 'Live.' }
      : { id: 'domain', state: 'todo', title: `Finish connecting ${s.custom_domain}`,
          detail: s.domain_status === 'error' ? 'There is a problem with the domain. Open it to see what to fix.' : 'Waiting for DNS: your domain company does not point it here yet.',
          steps: [
            'Tap "Open" on this row. It shows the DNS records to add, with a copy button on each.',
            'In a new tab, log in where you bought the domain (Namecheap, GoDaddy, Truehost, Cloudflare…).',
            'Open the domain, then "DNS", "Manage DNS" or "Advanced DNS".',
            'Delete old records with the same Host (often a parking page on @ or www).',
            'Add each row from Mwasya: same Type, Host and Value. Click Save.',
            'Come back and tap "Check again". It can take a few minutes, sometimes a few hours.',
          ],
          example: `The records usually look like: A record, Host @, Value 76.76.21.21 and CNAME record, Host www, Value cname.vercel-dns.com`,
          fix: { label: 'Open', step: 'domain' } });
    items.push(s.domain_login_at
      ? { id: 'login_domain', state: 'ok', title: `Client login works on ${s.custom_domain}`, detail: 'A client has logged in successfully.' }
      : { id: 'login_domain', state: 'warn', title: `Add ${dom}/callback to your Deriv app`, detail: 'Your own domain needs its own link on Deriv, next to the free one.',
          steps: callbackSteps(dom, `${dom}/callback`), example: 'Your domain + /callback, like https://yoursite.com/callback', fix: { label: 'Copy', copy: `${dom}/callback` } });
  }
  const left = items.filter((i) => i.state !== 'ok').length;
  return { items, left, done: left === 0, clientLogins: s.client_logins };
}

/** Accept only PNG/JPEG/WebP data URLs whose bytes really are that image type (≤ ~150 KB). */
function checkLogo(v: unknown): string | null | 'invalid' {
  if (v === null) return null;
  if (typeof v !== 'string') return 'invalid';
  const m = v.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m || v.length > 200_000) return 'invalid';
  const b = Buffer.from(m[2], 'base64');
  const ok = (m[1] === 'png' && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    || (m[1] === 'jpeg' && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    || (m[1] === 'webp' && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP');
  return ok ? v : 'invalid';
}

async function sitesRoute(req: VercelRequest, res: VercelResponse, rest: string) {
  // Public logo image (logos are public on trader sites anyway).
  if (rest === 'logo') {
    const id = String(req.query.id ?? '');
    if (!isUuid(id)) return res.status(404).end();
    const [row] = await query<{ logo: string | null }>(`select logo from sites where id = $1`, [id]);
    const m = row?.logo?.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
    if (!m) return res.status(404).end();
    res.setHeader('Content-Type', m[1]);
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(Buffer.from(m[2], 'base64'));
  }

  const op = await requireOperator(req, res);
  if (!op) return;
  const [id, action] = rest.split('/');

  if (id === 'catalog') {
    // Bots a mentor can show on a site: the shared catalog + their own uploads.
    const list = await query(
      `select b.id, b.name, b.description, b.catalog, (b.operator_id = $1) as mine
         from xml_bots b join operators o on o.id = b.operator_id
        where (b.catalog and o.role = 'owner') or (b.operator_id = $1)
        order by b.catalog desc, b.name limit 300`, [op.id]);
    return res.status(200).json({ bots: list });
  }

  if (!id) {
    if (req.method === 'GET') {
      const status = ['draft', 'live', 'paused'].includes(String(req.query.status)) ? String(req.query.status) : '';
      const q = String(req.query.q ?? '').trim().slice(0, 60);
      const like = q ? `%${q.replace(/[%_\\]/g, (x) => '\\' + x)}%` : '';
      await recheckDomains('operator_id = $1', [op.id]);
      const rows = await query<SiteFull>(
        `select ${SITE_FULL} from sites where operator_id = $1 and ($2 = '' or status = $2)
            and ($3 = '' or name ilike $3 or subdomain ilike $3 or coalesce(custom_domain, '') ilike $3)
          order by created_at desc limit 100`, [op.id, status, like]);
      return res.status(200).json({ sites: rows.map(siteView) });
    }
    if (req.method === 'POST') {
      if (!(await rateLimit(`site-create:${op.id}`, 20, 3600))) return res.status(429).json({ error: 'Too many new sites. Try again later.' });
      const [{ n }] = await query<{ n: string }>(`select count(*) n from sites where operator_id = $1`, [op.id]);
      if (Number(n) >= 25) return res.status(409).json({ error: 'You can have up to 25 sites.' });
      const name = String((req.body ?? {}).name ?? '').trim().slice(0, 40);
      if (name.length < 2) return res.status(422).json({ error: 'Give your site a name (2 to 40 characters).' });
      if (/deriv/i.test(name)) return res.status(422).json({ error: 'Deriv does not allow the word "Deriv" in site names.' });
      const sub = await uniqueSubdomain(name);
      const [site] = await query<SiteFull>(
        `insert into sites (operator_id, name, subdomain, status, markup) values ($1, $2, $3, 'draft', 0) returning ${SITE_FULL}`, [op.id, name, sub]);
      await audit(op.id, 'site.create', op.id, { siteId: site.id, name });
      return res.status(201).json({ site: siteView(site) });
    }
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  if (!isUuid(id)) return res.status(404).json({ error: 'not_found' });
  // The owner may READ any mentor's site (to view it as a client sees it). Every change still requires being its mentor.
  const ownerRead = op.role === 'owner' && req.method === 'GET' && (!action || action === 'socials' || action === 'domain') && isUuid(id);
  // The owner may also DELETE any mentor's site (e.g. someone who isn't a client). Only the site goes: the mentor's account stays.
  const ownerDelete = op.role === 'owner' && req.method === 'DELETE' && !action;
  const ownerSwitch = op.role === 'owner' && req.method === 'POST' && action === 'domain-only';
  // "Set it up for me": while the mentor has an open request, the owner may save, publish, set socials and connect the
  // mentor's own domain on their sites. Everything else still needs the mentor (and every change is in the audit log).
  const ownerHelp = op.role === 'owner' && isUuid(id) && ((req.method === 'PUT' && (!action || action === 'socials')) || (req.method === 'POST' && (action === 'publish' || action === 'domain')) || (req.method === 'DELETE' && action === 'domain'))
    && (await ensureSetup().then(() => query(`select 1 from setup_requests r join sites s on s.operator_id = r.operator_id where s.id = $1 and r.status = 'open' limit 1`, [id]))).length > 0;
  if (req.method === 'GET' && !action) await recheckDomains('id = $1 and ($3::boolean or operator_id = $2)', [id, op.id, ownerRead]);
  const [site] = await query<SiteFull>(`select ${SITE_FULL} from sites where id = $1 and ($3::boolean or operator_id = $2)`, [id, op.id, ownerRead || ownerDelete || ownerSwitch || ownerHelp]);
  if (!site) return res.status(404).json({ error: 'not_found' });
  if (ownerHelp && site.operator_id !== op.id) await audit(op.id, `site.setup_help.${action || 'save'}`, site.operator_id, { siteId: id });
  if (ownerRead && !action && site.operator_id !== op.id) {
    await audit(op.id, 'site.view_as_client', site.operator_id, { siteId: id });
    return res.status(200).json({ site: siteView(site) });
  }

  // Owner: make a site own-domain-only (a separate client: no .mwasya.site address) or normal again.
  if (ownerSwitch) {
    await ensureDomainOnly();
    const on = Boolean((req.body ?? {}).on);
    const [s] = await query<SiteFull>(`update sites set domain_only = $2, updated_at = now() where id = $1 returning ${SITE_FULL}`, [id, on]);
    await audit(op.id, on ? 'site.domain_only.on' : 'site.domain_only.off', site.operator_id, { siteId: id, name: site.name });
    return res.status(200).json({ site: siteView(s) });
  }
  if (action === 'domain') return await siteDomain(req, res, op, site);

  if (action === 'publish' && req.method === 'POST') {
    if (!site.deriv_app_id) return res.status(422).json({ error: 'Add your Deriv App ID first.', step: 'deriv' });
    const [mentor] = site.operator_id === op.id ? [op] : await query<Operator>(`select id, role, status, paid_until, parent_id from operators where id = $1`, [site.operator_id]);
    if (!mentor || !hasAccess(mentor, await getBilling())) return res.status(402).json({ error: 'payment_required' });
    const [s] = await query<SiteFull>(`update sites set status = 'live', updated_at = now() where id = $1 returning ${SITE_FULL}`, [id]);
    await audit(op.id, 'site.publish', op.id, { siteId: id });
    return res.status(200).json({ site: siteView(s) });
  }
  if (action === 'unpublish' && req.method === 'POST') {
    const [s] = await query<SiteFull>(`update sites set status = 'paused', updated_at = now() where id = $1 returning ${SITE_FULL}`, [id]);
    return res.status(200).json({ site: siteView(s) });
  }
  // Socials: links clients open from the site's menu. Every link is checked against the allowed sites in shared/socials.ts.
  if (action === 'socials') {
    if (req.method === 'GET') {
      const rows = await query<{ socials: unknown }>(`select socials from sites where id = $1`, [site.id]).catch(() => []);
      return res.status(200).json({ socials: cleanSocials(rows[0]?.socials).socials });
    }
    if (req.method === 'PUT') {
      if (!(await rateLimit(`socials:${op.id}`, 60, 3600))) return res.status(429).json({ error: 'Too many changes. Try again later.' });
      const c = cleanSocials(req.body);
      if (Object.keys(c.errors).length) return res.status(422).json({ errors: c.errors });
      await query(`update sites set socials = $2::jsonb, updated_at = now() where id = $1`, [site.id, JSON.stringify(c.socials)]);
      await audit(op.id, 'site.socials', op.id, { siteId: site.id });
      return res.status(200).json({ socials: c.socials });
    }
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  // Tutorial videos: the mentor adds YouTube links, clients watch them on the Tutorials tab.
  // EDIT HERE: tutorial videos API: list (GET), add (POST), delete (DELETE). Limits: 50 videos per site, title 80 chars.
  if (action === 'videos') {
    if (req.method === 'GET') {
      const list = await query(`select id, title, youtube_id, created_at from site_videos where site_id = $1 order by created_at desc limit 50`, [site.id]);
      return res.status(200).json({ videos: list });
    }
    if (req.method === 'POST') {
      if (!(await rateLimit(`videos:${op.id}`, 60, 3600))) return res.status(429).json({ error: 'Too many videos added. Try again later.' });
      const b = (req.body ?? {}) as { url?: unknown };
      const youtube = typeof b.url === 'string' ? youtubeId(b.url.slice(0, 300)) : null;
      if (!youtube) return res.status(422).json({ error: 'Paste a YouTube video link.' });
      const [{ n }] = await query<{ n: number }>(`select count(*)::int as n from site_videos where site_id = $1`, [site.id]);
      if (n >= 50) return res.status(409).json({ error: 'This site already has 50 videos. Delete one first.' });
      const video = await checkVideo(youtube);
      if (!video.ok) return res.status(422).json({ error: video.error });
      const [v] = await query(`insert into site_videos (site_id, operator_id, title, youtube_id) values ($1, $2, $3, $4) returning id, title, youtube_id, created_at`, [site.id, op.id, video.title, youtube]);
      await audit(op.id, 'site.video.add', op.id, { siteId: site.id });
      return res.status(201).json({ video: v });
    }
    if (req.method === 'DELETE') {
      const vid = String(req.query.vid ?? '');
      if (!isUuid(vid)) return res.status(404).json({ error: 'not_found' });
      await query(`delete from site_videos where id = $1 and site_id = $2`, [vid, site.id]);
      await audit(op.id, 'site.video.delete', op.id, { siteId: site.id });
      return res.status(204).end();
    }
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  // Announcements: the mentor writes, clients see them under the bell on the trading site.
  // EDIT HERE: announcements API for mentors: list (GET), post (POST), delete (DELETE). Limits: title 80, message 1000 chars.
  if (action === 'announcements') {
    if (req.method === 'GET') {
      const list = await query(`select id, title, body, created_at from site_announcements where site_id = $1 order by created_at desc limit 50`, [site.id]);
      return res.status(200).json({ announcements: list });
    }
    if (req.method === 'POST') {
      if (!(await rateLimit(`announce:${op.id}`, 30, 3600))) return res.status(429).json({ error: 'Too many announcements. Try again later.' });
      const b = (req.body ?? {}) as { title?: unknown; body?: unknown };
      const title = typeof b.title === 'string' ? b.title.trim().slice(0, 80) : '';
      const body = typeof b.body === 'string' ? b.body.trim().slice(0, 1000) : '';
      if (!title || !body) return res.status(422).json({ error: 'Write a title and a message.' });
      const [a] = await query(`insert into site_announcements (site_id, operator_id, title, body) values ($1, $2, $3, $4) returning id, title, body, created_at`, [site.id, op.id, title, body]);
      await audit(op.id, 'site.announce', op.id, { siteId: site.id });
      return res.status(201).json({ announcement: a });
    }
    if (req.method === 'DELETE') {
      const aid = String(req.query.aid ?? '');
      if (!isUuid(aid)) return res.status(404).json({ error: 'not_found' });
      await query(`delete from site_announcements where id = $1 and site_id = $2`, [aid, site.id]);
      return res.status(204).end();
    }
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  if (action) return res.status(404).json({ error: 'not_found' });

  if (req.method === 'GET') return res.status(200).json({ site: siteView(site) });

  if (req.method === 'DELETE') {
    if (site.custom_domain) await removeDomain(site.custom_domain).catch(() => undefined);
    await query(`delete from sites where id = $1 and ($3::boolean or operator_id = $2)`, [id, op.id, ownerDelete]);
    await audit(op.id, 'site.delete', site.operator_id, { siteId: id, name: site.name, byOwner: ownerDelete && site.operator_id !== op.id });
    return res.status(204).end();
  }

  if (req.method === 'PUT') {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const errors: Record<string, string> = {};
    const sets: string[] = [];
    const vals: unknown[] = [id];
    const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };

    if (b.name !== undefined) {
      const name = String(b.name).trim();
      if (name.length < 2 || name.length > 40) errors.name = 'Use 2 to 40 characters';
      else if (/deriv/i.test(name)) errors.name = 'Deriv does not allow the word "Deriv" in names';
      else set('name', name);
    }
    if (b.subdomain !== undefined) {
      const sub = String(b.subdomain).trim().toLowerCase();
      if (!/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(sub)) errors.subdomain = '3 to 40 letters, numbers or dashes';
      else if (RESERVED_SUBDOMAINS.has(sub)) errors.subdomain = 'This address is reserved. Try another one.';
      else if (/deriv/.test(sub)) errors.subdomain = 'Deriv does not allow the word "deriv" in addresses.';
      else {
        const [hit] = await query(`select 1 from sites where subdomain = $1 and id <> $2`, [sub, id]);
        if (hit) errors.subdomain = 'Someone already uses this address';
        else set('subdomain', sub);
      }
    }
    if (b.tagline !== undefined) {
      const t = String(b.tagline ?? '').trim().slice(0, 120);
      if (/[<>]/.test(t)) errors.tagline = 'Remove < and >'; else set('tagline', t || null);
    }
    if (b.accent !== undefined) { if (/^#[0-9A-Fa-f]{6}$/.test(String(b.accent))) set('accent', b.accent); else errors.accent = 'Pick a colour'; }
    if (b.theme !== undefined) set('theme', b.theme === 'dark' ? 'dark' : 'light');
    if (b.template !== undefined) { if ((TEMPLATES as readonly string[]).includes(String(b.template))) { await ensureTemplates(); set('template', b.template); } else errors.template = 'Pick a design'; }
    if (b.palette !== undefined) {
      // Only known keys, only #RRGGBB colours; an empty value means "use the design's own colour".
      const p = (b.palette ?? {}) as Record<string, unknown>;
      const clean: Record<string, string> = {};
      for (const k of PALETTE_KEYS) { const v = String(p[k] ?? ''); if (/^#[0-9A-Fa-f]{6}$/.test(v)) clean[k] = v.toUpperCase(); }
      await ensurePalette();
      set('palette', JSON.stringify(clean));
    }
    if (b.layout !== undefined) { if (['classic', 'rail', 'dock'].includes(String(b.layout))) set('layout', b.layout); else errors.layout = 'Pick a layout'; }
    if (b.features !== undefined) {
      const f = Array.isArray(b.features) ? [...new Set(b.features.map(String))].filter((x) => (FEATURES as readonly string[]).includes(x)) : null;
      if (!f) errors.features = 'Invalid'; else set('features', JSON.stringify(f));
    }
    if (b.free_bots !== undefined) {
      const ids = Array.isArray(b.free_bots) ? [...new Set(b.free_bots.map(String))].filter(isUuid).slice(0, 200) : null;
      if (!ids) errors.free_bots = 'Invalid';
      else {
        // Only the shared catalog or this mentor's own uploads.
        const ok = ids.length ? await query<{ id: string }>(
          `select b.id from xml_bots b join operators o on o.id = b.operator_id
            where b.id = any($1::uuid[]) and ((b.catalog and o.role = 'owner') or b.operator_id = $2)`, [ids, site.operator_id]) : [];
        set('free_bots', JSON.stringify(ok.map((r) => r.id)));
      }
    }
    if (b.logo !== undefined) {
      const l = checkLogo(b.logo);
      if (l === 'invalid') errors.logo = 'Use a PNG, JPG or WebP image under 150 KB'; else set('logo', l);
    }
    if (b.derivAppId !== undefined) {
      const appId = String(b.derivAppId ?? '').trim();
      if (!appId) set('deriv_app_id', null);
      else if (!/^[A-Za-z0-9_-]{2,64}$/.test(appId)) errors.derivAppId = 'Paste the App ID from your Deriv app';
      else if (appId === process.env.DERIV_APP_ID) errors.derivAppId = 'Use your own Deriv App ID';
      // One App ID belongs to one mentor: clients log in through it and its markup goes to the app's owner. The same
      // mentor's sites may share it; another mentor's may not.
      else if (appId !== site.deriv_app_id && (await query(`select 1 from sites where deriv_app_id = $1 and operator_id <> $2 limit 1`, [appId, site.operator_id])).length)
        errors.derivAppId = "This App ID is already used by another mentor's site. Create your own app at developers.deriv.com and paste its App ID.";
      else set('deriv_app_id', appId);
    }
    if (b.markup !== undefined) {
      const m = Math.round(Number(b.markup) * 2) / 2;
      if (!(m >= 0 && m <= 3)) errors.markup = 'Markup must be 0% to 3%'; else set('markup', m);
    }
    if (Object.keys(errors).length) return res.status(422).json({ error: 'invalid_site', errors });
    if (!sets.length) return res.status(200).json({ site: siteView(site) });
    const [s] = await query<SiteFull>(`update sites set ${sets.join(', ')}, updated_at = now() where id = $1 returning ${SITE_FULL}`, vals);
    return res.status(200).json({ site: siteView(s) });
  }
  return res.status(405).json({ error: 'method_not_allowed' });
}

/** Live only once https works too, so clients never land on a "not secure" warning. */
const domainVerdict = (st: { verified: boolean; configured: boolean; secure?: boolean; error?: string }) => (st.error ? 'error' : st.verified && st.configured && st.secure ? 'verified' : 'pending');

// EDIT HERE: how often a domain that is still waiting (DNS / https) is checked again by itself, and how long a page waits for it.
const DOMAIN_RECHECK_MS = 5 * 60_000, DOMAIN_RECHECK_WAIT_MS = 5000, DOMAIN_RECHECK_MAX = 5;
/**
 * Domains still "waiting" are checked again whenever their mentor's sites (or the owner's Network) load, so a domain whose
 * DNS finished after it was connected turns Live by itself, without anyone opening the Domain step. Never throws.
 */
async function recheckDomains(where: string, params: unknown[]): Promise<void> {
  if (!domainsConfigured()) return;
  try {
    const due = await query<{ id: string; custom_domain: string }>(
      `select id, custom_domain from sites where ${where} and custom_domain is not null and domain_status in ('pending', 'error')
         and (domain_checked_at is null or domain_checked_at < now() - make_interval(secs => ${DOMAIN_RECHECK_MS / 1000}))
       order by domain_checked_at nulls first limit ${DOMAIN_RECHECK_MAX}`, params);
    if (!due.length) return;
    const work = Promise.all(due.map(async (s) => {
      const st = await checkDomain(s.custom_domain).catch(() => null);
      if (st) await query(`update sites set domain_status = $2, domain_checked_at = now() where id = $1`, [s.id, domainVerdict(st)]);
    }));
    await Promise.race([work, new Promise((ok) => setTimeout(ok, DOMAIN_RECHECK_WAIT_MS))]);
  } catch (e) { console.error('recheckDomains', (e as Error).message); }
}

const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** /api/sites/:id/domain — POST { domain } connect one you own · GET re-check DNS · DELETE disconnect. */
async function siteDomain(req: VercelRequest, res: VercelResponse, op: Operator, site: SiteFull) {
  if (!domainsConfigured()) return res.status(503).json({ error: 'Custom domains are not enabled yet. Ask the platform owner.' });
  const verdict = domainVerdict;
  if (req.method === 'POST') {
    if (!hasAccess(op, await getBilling())) return res.status(402).json({ error: 'payment_required' });
    if (!(await rateLimit(`domain:${op.id}`, 10, 3600))) return res.status(429).json({ error: 'Too many changes. Try again later.' });
    const d = String((req.body ?? {}).domain ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
    if (d.length > 253 || !DOMAIN_RE.test(d)) return res.status(422).json({ error: 'Enter a domain like trade.yoursite.com or yoursite.com' });
    if (d === ROOT_DOMAIN || d.endsWith(`.${ROOT_DOMAIN}`) || /(^|\.)(vercel\.app|deriv\.com|deriv\.me|binary\.com)$/.test(d)) return res.status(422).json({ error: 'This domain cannot be used' });
    const [taken] = await query(`select 1 from sites where custom_domain = $1 and id <> $2`, [d, site.id]);
    if (taken) return res.status(409).json({ error: 'Another site already uses this domain' });
    const reg = await verifyRegistered(d);
    if (!reg.ok) return res.status(422).json({ error: reg.error });
    if (site.custom_domain && site.custom_domain !== d) await removeDomain(site.custom_domain).catch(() => undefined);
    const st = await addDomain(d);
    await query(`update sites set custom_domain = $2, domain_status = $3, domain_checked_at = now(), updated_at = now() where id = $1`, [site.id, d, verdict(st)]);
    await audit(op.id, 'site.domain.add', op.id, { siteId: site.id, domain: d });
    return res.status(200).json({ domain: d, status: verdict(st), registeredUntil: reg.expires ?? null, ...st, warning: reg.warning });
  }
  if (!site.custom_domain) return res.status(200).json({ domain: null, status: 'none', records: [] });
  if (req.method === 'GET') {
    const st = await checkDomain(site.custom_domain);
    await query(`update sites set domain_status = $2, domain_checked_at = now() where id = $1`, [site.id, verdict(st)]);
    return res.status(200).json({ domain: site.custom_domain, status: verdict(st), ...st });
  }
  if (req.method === 'DELETE') {
    await removeDomain(site.custom_domain).catch(() => undefined);
    await query(`update sites set custom_domain = null, domain_status = 'none', updated_at = now() where id = $1`, [site.id]);
    await audit(op.id, 'site.domain.remove', op.id, { siteId: site.id, domain: site.custom_domain });
    return res.status(204).end();
  }
  return res.status(405).json({ error: 'method_not_allowed' });
}

/* ------------------------------------------------------------------ monthly mentor fees ("dues") */

interface FeeSettings { enabled: boolean; paybill_number: string; paybill_account: string; send_money_phone: string; send_money_name: string; kes_per_usd: number }
/** Account name on a Paybill payment: the owner's fixed one, otherwise the mentor's site, so the owner can see who paid. */
async function dueAccount(cfg: FeeSettings, operatorId: string): Promise<string> {
  if (cfg.paybill_account) return cfg.paybill_account;
  const [s] = await query<{ subdomain: string | null }>(`select subdomain from operator_primary_site where operator_id = $1`, [operatorId]);
  return (s?.subdomain ?? 'MENTOR').toUpperCase().slice(0, 12);
}

async function feeSettings(): Promise<FeeSettings> {
  const [row] = await query<{ value: Partial<FeeSettings> }>(`select value from settings where key = 'fees'`);
  const v = row?.value ?? {};
  return {
    enabled: v.enabled !== false,
    paybill_number: String(v.paybill_number ?? ''),
    paybill_account: String(v.paybill_account ?? ''),
    send_money_phone: String(v.send_money_phone ?? ''),
    send_money_name: String(v.send_money_name ?? ''),
    kes_per_usd: Math.max(1, Number(v.kes_per_usd ?? 130)),
  };
}

/** Today's date in Kenya (dues open on the 10th and are due by the 13th, Nairobi time). */
function nairobiToday() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = p.split('-').map(Number);
  return { y, m, d, period: `${y}-${String(m).padStart(2, '0')}-01` };
}
const prevMonth = (period: string) => { const [y, m] = period.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 10); };
const DUE_OPEN = 10, DUE_BY = 13;

/** Create this month's due for one or all mentors (idempotent). Fixed: KES agreement. Percent: % of last month's commission. */
async function ensureDues(period: string, operatorId?: string) {
  const cfg = await feeSettings();
  if (!cfg.enabled) return;
  const commissionMonth = prevMonth(period);
  await query(
    `insert into dues (operator_id, period, amount_usd, amount_kes, basis)
     select o.id, $1::date,
            case when o.fee_mode = 'percent' then round(coalesce(m.markup_usd, 0) * o.fee_pct / 100, 2)
                 else round(o.fee_kes::numeric / $3, 2) end,
            case when o.fee_mode = 'percent' then ceil(coalesce(m.markup_usd, 0) * o.fee_pct / 100 * $3)::int
                 else o.fee_kes end,
            jsonb_build_object('mode', o.fee_mode, 'fee_kes', o.fee_kes, 'pct', o.fee_pct,
                               'commission_month', $2::date, 'commission_usd', m.markup_usd, 'kes_per_usd', $3::numeric)
       from operators o
       left join operator_monthly_earnings m on m.operator_id = o.id and m.month = $2::date
      where o.role <> 'owner' and o.fee_mode <> 'none' and o.status = 'active'
        and ($4::uuid is null or o.id = $4)
        and exists (select 1 from sites s where s.operator_id = o.id)   -- only mentors who have built a site
     on conflict (operator_id, period) do nothing`,
    [period, commissionMonth, cfg.kes_per_usd, operatorId ?? null],
  );
}

const DUE_COLS = `d.id, d.period, d.amount_usd::float as amount_usd, d.amount_kes, d.basis, d.status, d.paid_via, d.mpesa_code, d.paid_at, d.note, d.created_at`;

async function duesRoute(req: VercelRequest, res: VercelResponse, rest: string) {
  const op = await requireOperator(req, res);
  if (!op) return;
  const owner = op.role === 'owner';
  const today = nairobiToday();
  const [id, action] = rest.split('/');

  // ---- mentor: my dues + how to pay
  if (id === 'mine' && req.method === 'GET') {
    if (!owner && today.d >= DUE_OPEN) await ensureDues(today.period, op.id);
    const cfg = await feeSettings();
    const list = await query(`select ${DUE_COLS} from dues d where d.operator_id = $1 order by d.period desc limit 24`, [op.id]);
    const open = (list as { status: string }[]).filter((x) => x.status === 'due' || x.status === 'pending_review');
    // With a Paybill set, that is the only number mentors see; the owner's own phone stays private.
    const paybill = cfg.paybill_number;
    return res.status(200).json({
      dues: list, open,
      window: { open: DUE_OPEN, by: DUE_BY, today: today.d, overdue: today.d > DUE_BY },
      pay: {
        paybillNumber: paybill, paybillAccount: paybill ? await dueAccount(cfg, op.id) : '',
        sendMoneyPhone: paybill ? '' : cfg.send_money_phone, sendMoneyName: paybill ? '' : cfg.send_money_name, stk: mpesaConfigured(),
      },
    });
  }

  // ---- owner: settings
  if (id === 'settings') {
    if (!owner) return res.status(403).json({ error: 'owner_only' });
    if (req.method === 'GET') return res.status(200).json({ settings: await feeSettings() });
    if (req.method !== 'PUT') return res.status(405).json({ error: 'method_not_allowed' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const phone = String(b.send_money_phone ?? '').trim() ? normalizePhone(String(b.send_money_phone)) : '';
    if (phone === null) return res.status(422).json({ error: 'Enter your Safaricom number, e.g. 0712 345 678' });
    const paybillNumber = String(b.paybill_number ?? '').trim();
    if (paybillNumber && !/^\d{5,7}$/.test(paybillNumber)) return res.status(422).json({ error: 'A Paybill number has 5 to 7 digits.' });
    const paybillAccount = String(b.paybill_account ?? '').trim().toUpperCase();
    if (paybillAccount && !/^[A-Z0-9 -]{1,12}$/.test(paybillAccount)) return res.status(422).json({ error: 'The account name can have up to 12 letters or numbers.' });
    const next: FeeSettings = {
      enabled: b.enabled !== false,
      paybill_number: paybillNumber,
      paybill_account: paybillAccount,
      send_money_phone: phone ? `0${phone.slice(3)}` : '',
      send_money_name: String(b.send_money_name ?? '').trim().slice(0, 60).replace(/[<>]/g, ''),
      kes_per_usd: Math.min(10_000, Math.max(1, Number(b.kes_per_usd) || 130)),
    };
    await query(`insert into settings (key, value, updated_at) values ('fees', $1, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(next)]);
    await audit(op.id, 'settings.fees', null, {});
    return res.status(200).json({ settings: next });
  }

  // ---- owner: issue this month's fee now (before the 10th, e.g. a new mentor or for testing)
  if (id === 'issue' && req.method === 'POST') {
    if (!owner) return res.status(403).json({ error: 'owner_only' });
    const target = (req.body ?? {}).operatorId;
    if (!isUuid(target)) return res.status(404).json({ error: 'not_found' });
    const [o] = await query<{ fee_mode: string }>(`select fee_mode from operators where id = $1 and role <> 'owner'`, [target]);
    if (!o) return res.status(404).json({ error: 'not_found' });
    if (o.fee_mode === 'none') return res.status(409).json({ error: 'This mentor has no fee. Set an agreement first.' });
    await ensureDues(today.period, target);
    const [d] = await query(`select id from dues where operator_id = $1 and period = $2::date`, [target, today.period]);
    if (!d) return res.status(409).json({ error: 'Not issued: the mentor needs at least one site, and must be active.' });
    await audit(op.id, 'due.issue', target, { period: today.period });
    return res.status(200).json({ ok: true });
  }

  // ---- owner: one mentor's agreement
  if (id === 'agreement') {
    if (!owner) return res.status(403).json({ error: 'owner_only' });
    if (req.method !== 'PUT') return res.status(405).json({ error: 'method_not_allowed' });
    const b = (req.body ?? {}) as { operatorId?: unknown; mode?: unknown; fee_kes?: unknown; fee_pct?: unknown };
    if (!isUuid(b.operatorId)) return res.status(404).json({ error: 'not_found' });
    const mode = ['fixed', 'percent', 'none'].includes(String(b.mode)) ? String(b.mode) : null;
    const kes = Math.round(Number(b.fee_kes));
    const pct = Math.round(Number(b.fee_pct) * 100) / 100;
    if (!mode) return res.status(422).json({ error: 'Pick fixed, percent or none' });
    if (mode === 'fixed' && !(kes >= 1000 && kes <= 30000)) return res.status(422).json({ error: 'Fixed fee must be KES 1,000 to 30,000' });
    if (mode === 'percent' && !(pct > 0 && pct <= 100)) return res.status(422).json({ error: 'Percentage must be between 0 and 100' });
    const [row] = await query(
      `update operators set fee_mode = $2, fee_kes = case when $2 = 'fixed' then $3 else fee_kes end, fee_pct = case when $2 = 'percent' then $4 else fee_pct end
        where id = $1 and role <> 'owner' returning fee_mode, fee_kes, fee_pct::float`, [b.operatorId, mode, kes || 1000, pct || 0]);
    if (!row) return res.status(404).json({ error: 'not_found' });
    await audit(op.id, 'fees.agreement', b.operatorId as string, { mode, kes, pct });
    return res.status(200).json({ agreement: row });
  }

  // ---- owner: statement for a month
  if (!id && req.method === 'GET') {
    if (!owner) return res.status(403).json({ error: 'owner_only' });
    const p = /^\d{4}-\d{2}$/.test(String(req.query.month)) ? `${req.query.month}-01` : today.period;
    if (p < today.period || today.d >= DUE_OPEN) await ensureDues(p);
    const commissionMonth = prevMonth(p);
    const rows = await query(
      `select o.id as operator_id, o.fee_mode, o.fee_kes, o.fee_pct::float as fee_pct, o.status as operator_status, o.phone,
              s.name as site_name, s.custom_domain, s.subdomain, s.site_count::int as site_count,
              (select string_agg(a.account_id, ', ') from operator_accounts a where a.operator_id = o.id) as accounts,
              cm.markup_usd::float as commission_prev, cm.fetched_at as commission_prev_at,
              tm.markup_usd::float as commission_this, e.markup_30d::float as commission_30d,
              ${DUE_COLS.replace(/d\.id,/, 'd.id as due_id,')}
         from operators o
         left join operator_primary_site s on s.operator_id = o.id
         left join operator_monthly_earnings cm on cm.operator_id = o.id and cm.month = $2::date
         left join operator_monthly_earnings tm on tm.operator_id = o.id and tm.month = $1::date
         left join operator_earnings e on e.operator_id = o.id
         left join dues d on d.operator_id = o.id and d.period = $1::date
        where o.role <> 'owner'
        order by case d.status when 'pending_review' then 0 when 'due' then 1 when 'paid' then 3 else 2 end, s.name nulls last
        limit 500`, [p, commissionMonth]);
    const sum = (rows as { status: string | null; amount_kes: number | null }[]).reduce((a, r) => {
      if (!r.status) return a;
      if (r.status === 'paid') a.received += r.amount_kes ?? 0; else if (r.status !== 'waived') a.outstanding += r.amount_kes ?? 0;
      if (r.status !== 'waived') a.expected += r.amount_kes ?? 0;
      return a;
    }, { expected: 0, received: 0, outstanding: 0 });
    // Everything waiting for the owner, from any month, so an older payment is never missed.
    const approvals = await query(
      `select d.id, d.period::text as period, d.amount_kes, d.amount_usd::float as amount_usd, d.paid_via, d.mpesa_code, d.updated_at,
              s.name as site_name, s.custom_domain, s.subdomain, pay.phone as pay_phone
         from dues d
         left join operator_primary_site s on s.operator_id = d.operator_id
         left join payments pay on pay.id = d.payment_id
        where d.status = 'pending_review'
        order by d.updated_at limit 200`);
    return res.status(200).json({ period: p, commissionMonth, window: { open: DUE_OPEN, by: DUE_BY, today: today.d, current: p === today.period }, rows, approvals, summary: sum, settings: await feeSettings() });
  }

  if (!isUuid(id)) return res.status(404).json({ error: 'not_found' });
  const [due] = await query<{ id: string; operator_id: string; status: string; amount_kes: number; period: string }>(
    `select id, operator_id, status, amount_kes, period::text from dues where id = $1 and ($2::boolean or operator_id = $3)`, [id, owner, op.id]);
  if (!due) return res.status(404).json({ error: 'not_found' });

  // ---- mentor: "I paid with Send Money, here is the M-Pesa code"
  if (action === 'code' && req.method === 'POST') {
    if (due.status !== 'due' && due.status !== 'pending_review') return res.status(409).json({ error: 'This fee is already settled.' });
    if (!(await rateLimit(`due-code:${op.id}`, 10, 3600))) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    const code = String((req.body ?? {}).code ?? '').trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9]{10}$/.test(code)) return res.status(422).json({ error: 'Enter the 10-character M-Pesa code from your confirmation SMS, e.g. SKA1B2C3D4' });
    const [used] = await query(`select 1 from dues where mpesa_code = $1 and id <> $2`, [code, id]);
    if (used) return res.status(409).json({ error: 'That M-Pesa code was already used.' });
    await query(`update dues set status = 'pending_review', mpesa_code = $2, paid_via = 'send_money', updated_at = now() where id = $1`, [id, code]);
    await audit(op.id, 'due.code', due.operator_id, { dueId: id, code });
    return res.status(200).json({ ok: true, status: 'pending_review' });
  }

  // ---- mentor: pay through an M-Pesa prompt (confirmed automatically by Safaricom)
  if (action === 'pay' && req.method === 'POST') {
    if (due.status !== 'due') return res.status(409).json({ error: 'This fee is already settled or waiting for review.' });
    if (!mpesaConfigured()) return res.status(503).json({ error: 'M-Pesa prompts are not set up yet. Pay manually for now.' });
    const phone = normalizePhone(String((req.body ?? {}).phone ?? ''));
    if (!phone) return res.status(422).json({ error: 'Enter your Safaricom number' });
    if (!(await rateLimit(`stk:${op.id}`, 5, 600))) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    const [p] = await query<{ id: string }>(
      `insert into payments (operator_id, phone, amount, period_days, purpose) values ($1, $2, $3, 1, 'due') returning id`, [op.id, phone, due.amount_kes]);
    await query(`update dues set payment_id = $2, updated_at = now() where id = $1`, [id, p.id]);
    try {
      const r = await stkPush({ phone, amount: due.amount_kes, reference: await dueAccount(await feeSettings(), op.id), description: 'Monthly fee' });
      await query(`update payments set merchant_request_id = $2, checkout_request_id = $3, updated_at = now() where id = $1`, [p.id, r.merchantRequestId, r.checkoutRequestId]);
      return res.status(200).json({ paymentId: p.id, message: r.customerMessage ?? 'Check your phone and enter your M-Pesa PIN.' });
    } catch (e) {
      await query(`update payments set status = 'failed', result_desc = $2, updated_at = now() where id = $1`, [p.id, String((e as Error).message).slice(0, 200)]);
      return res.status(502).json({ error: 'Could not reach M-Pesa. Try again or pay manually.' });
    }
  }

  // ---- owner: approve / reject a payment, or waive
  if (action === 'review' && req.method === 'POST') {
    if (!owner) return res.status(403).json({ error: 'owner_only' });
    const b = (req.body ?? {}) as { decision?: unknown; note?: unknown };
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 300) : null;
    if (b.decision === 'approve') {
      await query(`update dues set status = 'paid', paid_at = now(), paid_via = coalesce(paid_via, 'manual'), note = coalesce($2, note), updated_at = now() where id = $1`, [id, note]);
    } else if (b.decision === 'reject') {
      await query(`update dues set status = 'due', mpesa_code = null, paid_via = null, note = $2, updated_at = now() where id = $1`, [id, note ?? 'Payment not found. Please check and try again.']);
    } else if (b.decision === 'waive') {
      await query(`update dues set status = 'waived', note = coalesce($2, note), updated_at = now() where id = $1`, [id, note]);
    } else if (b.decision === 'reopen') {
      await query(`update dues set status = 'due', paid_at = null, updated_at = now() where id = $1`, [id]);
    } else return res.status(422).json({ error: 'invalid_decision' });
    await audit(op.id, `due.${b.decision}`, due.operator_id, { dueId: id, note });
    return res.status(200).json({ ok: true });
  }
  return res.status(404).json({ error: 'not_found' });
}

/* ------------------------------------------------------------------ setup requests ("Set it up for me") */

let setupReady: Promise<unknown> | null = null;
/** Same table as db/schema.sql, made on first use so the feature works before `npm run db:migrate` runs. */
const ensureSetup = () => (setupReady ??= query(`
  create table if not exists setup_requests (
    id uuid primary key default gen_random_uuid(),
    operator_id uuid not null references operators(id) on delete cascade,
    site_id uuid references sites(id) on delete set null,
    status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
    details jsonb not null default '{}', owner_note text,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now());
  create index if not exists setup_requests_status_idx on setup_requests(status, created_at desc);
  create unique index if not exists setup_requests_one_open on setup_requests(operator_id) where status = 'open';`)
  .catch((e) => { setupReady = null; throw e; }));

interface SetupDetails { name: string; subdomain?: string; accent?: string; logo?: string; domain?: string; derivAppId?: string; whatsapp: string; note?: string }

/** Check what a mentor sends. Returns the clean details, or the problems per field. */
function checkSetup(b: Record<string, unknown>): { details?: SetupDetails; errors?: Record<string, string> } {
  const errors: Record<string, string> = {};
  const str = (k: string, max: number) => String(b[k] ?? '').trim().slice(0, max);
  const name = str('name', 40);
  if (name.length < 2) errors.name = 'Give the site a name (2 to 40 characters)';
  else if (/deriv/i.test(name)) errors.name = 'Deriv does not allow the word "Deriv" in names';
  const subdomain = str('subdomain', 40).toLowerCase().replace(/^https?:\/\//, '').replace(/\.mwasya\.site.*$/, '');
  if (subdomain && (!/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(subdomain) || RESERVED_SUBDOMAINS.has(subdomain) || /deriv/.test(subdomain))) errors.subdomain = '3 to 40 letters, numbers or dashes (no "deriv")';
  const accent = str('accent', 7);
  if (accent && !/^#[0-9A-Fa-f]{6}$/.test(accent)) errors.accent = 'Pick a colour';
  const domain = str('domain', 253).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  if (domain && !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) errors.domain = 'Type the domain like yoursite.com';
  const derivAppId = str('derivAppId', 64);
  if (derivAppId && !/^[A-Za-z0-9_-]{2,64}$/.test(derivAppId)) errors.derivAppId = 'Paste the App ID from your Deriv app';
  const whatsapp = str('whatsapp', 20).replace(/[^\d+]/g, '');
  if (!/^\+?\d{9,15}$/.test(whatsapp)) errors.whatsapp = 'Your WhatsApp number, like 0712345678 or +254712345678';
  const note = str('note', 600);
  if (/[<>]/.test(note)) errors.note = 'Remove < and >';
  let logo: string | undefined;
  if (b.logo) { const l = checkLogo(b.logo); if (l === 'invalid') errors.logo = 'Use a PNG, JPG or WebP image under 150 KB'; else logo = l ?? undefined; }
  if (Object.keys(errors).length) return { errors };
  return { details: { name, whatsapp, ...(subdomain && { subdomain }), ...(accent && { accent }), ...(logo && { logo }), ...(domain && { domain }), ...(derivAppId && { derivAppId }), ...(note && { note }) } };
}

async function setupRoute(req: VercelRequest, res: VercelResponse, rest: string) {
  const op = await requireOperator(req, res);
  if (!op) return;
  await ensureSetup();
  const isOwner = op.role === 'owner';

  if (!rest && req.method === 'GET') {
    if (!isOwner) {
      const [mine] = await query(`select id, site_id, status, details - 'logo' as details, (details ? 'logo') as has_logo, owner_note, created_at, updated_at
        from setup_requests where operator_id = $1 order by created_at desc limit 1`, [op.id]);
      return res.status(200).json({ request: mine ?? null });
    }
    // EDIT HERE: how many finished requests the owner's list keeps showing under the open ones.
    const rows = await query(
      `select r.id, r.operator_id, r.site_id, r.status, r.details - 'logo' as details, (r.details ? 'logo') as has_logo, r.owner_note, r.created_at, r.updated_at,
              s.name as site_name, s.subdomain, s.custom_domain, s.domain_status, s.deriv_app_id, s.status as site_status,
              s.sub_login_at, s.domain_login_at,
              (select string_agg(a.account_id, ', ') from operator_accounts a where a.operator_id = r.operator_id) as accounts
         from setup_requests r left join sites s on s.id = r.site_id
        where r.status = 'open' or r.updated_at > now() - interval '14 days'
        order by (r.status = 'open') desc, r.created_at desc limit 100`);
    return res.status(200).json({ requests: rows });
  }

  if (!rest && req.method === 'POST') {
    // Owner starts helping any mentor (at any depth): opens a request for them, which allows editing their sites.
    if (isOwner) {
      const target = String((req.body ?? {}).operatorId ?? '');
      if (!isUuid(target)) return res.status(400).json({ error: 'bad_request' });
      const [who] = await query<{ id: string; role: string }>(`select id, role from operators where id = $1`, [target]);
      if (!who || who.role === 'owner') return res.status(404).json({ error: 'not_found' });
      const [site] = await query<{ id: string; name: string }>(`select id, name from sites where operator_id = $1 order by created_at desc limit 1`, [target]);
      if (!site) return res.status(409).json({ error: 'This mentor has no site yet. They need to start one (or send a "Set it up for me" request).' });
      const [r] = await query<{ id: string; site_id: string }>(
        `insert into setup_requests (operator_id, site_id, details) values ($1, $2, $3)
         on conflict (operator_id) where status = 'open' do update set updated_at = now()
         returning id, site_id`, [target, site.id, JSON.stringify({ name: site.name, whatsapp: '', by: 'owner' })]);
      await audit(op.id, 'setup.owner_open', target, { requestId: r.id, siteId: site.id });
      return res.status(200).json({ request: r });
    }
    if (!(await rateLimit(`setup:${op.id}`, 10, 3600))) return res.status(429).json({ error: 'Too many requests. Try again later.' });
    const { details, errors } = checkSetup((req.body ?? {}) as Record<string, unknown>);
    if (!details) return res.status(422).json({ error: 'invalid', errors });
    // The site to set up: the one they name in the request, else their newest; none yet → a draft made from the name.
    const wanted = String((req.body ?? {}).siteId ?? '');
    let [site] = await query<{ id: string }>(
      `select id from sites where operator_id = $1 and ($2 = '' or id::text = $2) order by created_at desc limit 1`, [op.id, isUuid(wanted) ? wanted : '']);
    if (!site) {
      const sub = details.subdomain && !(await query(`select 1 from sites where subdomain = $1`, [details.subdomain])).length ? details.subdomain : await uniqueSubdomain(details.name);
      [site] = await query<{ id: string }>(`insert into sites (operator_id, name, subdomain, status, markup) values ($1, $2, $3, 'draft', 0) returning id`, [op.id, details.name, sub]);
      await audit(op.id, 'site.create', op.id, { siteId: site.id, name: details.name, via: 'setup_request' });
    }
    const [r] = await query(
      `insert into setup_requests (operator_id, site_id, details) values ($1, $2, $3)
       on conflict (operator_id) where status = 'open' do update set site_id = excluded.site_id, details = excluded.details, updated_at = now()
       returning id, site_id, status, details - 'logo' as details, (details ? 'logo') as has_logo, owner_note, created_at, updated_at`,
      [op.id, site.id, JSON.stringify(details)]);
    await audit(op.id, 'setup.request', op.id, { siteId: site.id });
    return res.status(200).json({ request: r });
  }

  if (isUuid(rest) && req.method === 'POST') {
    const action = String((req.body ?? {}).action ?? '');
    const note = String((req.body ?? {}).note ?? '').trim().slice(0, 600) || null;
    const [r] = await query<{ id: string; operator_id: string; status: string }>(`select id, operator_id, status from setup_requests where id = $1`, [rest]);
    if (!r || (!isOwner && r.operator_id !== op.id)) return res.status(404).json({ error: 'not_found' });
    // Owner: copy what the mentor sent onto their site in one go (name, address, colour, logo, App ID). Domain: connect it on the site's domain card.
    if (action === 'apply') {
      if (!isOwner || r.status !== 'open') return res.status(400).json({ error: 'bad_action' });
      const [full] = await query<{ site_id: string | null; details: SetupDetails }>(`select site_id, details from setup_requests where id = $1`, [r.id]);
      if (!full?.site_id) return res.status(409).json({ error: 'This request has no site. Ask the mentor to send it again.' });
      const d = full.details; const skipped: string[] = []; const sets: string[] = []; const vals: unknown[] = [full.site_id];
      const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
      set('name', d.name);
      if (d.subdomain) { if ((await query(`select 1 from sites where subdomain = $1 and id <> $2`, [d.subdomain, full.site_id])).length) skipped.push(`address ${d.subdomain} is taken`); else set('subdomain', d.subdomain); }
      if (d.accent) set('accent', d.accent);
      if (d.logo) set('logo', d.logo);
      if (d.derivAppId) {
        if (d.derivAppId === process.env.DERIV_APP_ID || (await query(`select 1 from sites where deriv_app_id = $1 and operator_id <> $2 limit 1`, [d.derivAppId, r.operator_id])).length) skipped.push("App ID is Mwasya's or another mentor's");
        else set('deriv_app_id', d.derivAppId);
      }
      await query(`update sites set ${sets.join(', ')}, updated_at = now() where id = $1`, vals);
      await audit(op.id, 'setup.apply', r.operator_id, { requestId: r.id, siteId: full.site_id, skipped });
      return res.status(200).json({ ok: true, siteId: full.site_id, skipped });
    }
    const to = isOwner && action === 'done' ? 'done' : isOwner && action === 'reopen' ? 'open' : !isOwner && action === 'cancel' && r.status === 'open' ? 'cancelled' : null;
    if (!to) return res.status(400).json({ error: 'bad_action' });
    if (to === 'open' && (await query(`select 1 from setup_requests where operator_id = $1 and status = 'open' and id <> $2`, [r.operator_id, r.id])).length)
      return res.status(409).json({ error: 'This mentor already has an open request.' });
    await query(`update setup_requests set status = $2, owner_note = coalesce($3, owner_note), updated_at = now() where id = $1`, [r.id, to, isOwner ? note : null]);
    await audit(op.id, `setup.${to}`, r.operator_id, { requestId: r.id });
    return res.status(200).json({ ok: true, status: to });
  }
  return res.status(405).json({ error: 'method_not_allowed' });
}
