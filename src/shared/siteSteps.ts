/**
 * The steps a mentor goes through to build a site, and whether each one is done and correct. One set of rules for the
 * mentor's own setup cards (their lights) and for the owner's view of every mentor's progress in Network.
 *
 * Setup is 4 cards (STEPS). Everything else is optional and lives under "More settings" on the last card (MORE), with
 * good defaults: every tab on, all published bots free, no own domain, socials blank.
 */
export const STEPS = ['name', 'look', 'deriv', 'review'] as const;
export type Step = (typeof STEPS)[number];
export const MORE = ['features', 'bots', 'domain', 'socials'] as const;
export type More = (typeof MORE)[number];
export type Page = Step | More;
export const PAGES: readonly Page[] = [...STEPS, ...MORE];

// EDIT HERE: the name of each card, shown on its light and on "More settings".
export const STEP_LABEL: Record<Page, string> = {
  name: 'Name & address', look: 'Look', deriv: 'Deriv app', review: 'Go live',
  features: 'What clients can do', bots: 'Free bots', domain: 'Own domain', socials: 'Socials',
};

/** What the rules need to know about a site (the setup cards pass their unsaved changes merged in). */
export interface StepSite {
  name?: string | null; subdomain?: string | null; features?: string[] | null; accent?: string | null;
  deriv_app_id?: string | null; custom_domain?: string | null; domain_status?: string | null; status?: string | null;
}
export interface StepCheck { ok: boolean; why: string }

/** Green (ok) or red (why) for every card. `errors` = the server's complaints about the card on screen, if any. */
export function checkSteps(s: StepSite | null, errors: Partial<Record<Step, string>> = {}): Record<Step, StepCheck> {
  const named = (s?.name ?? '').trim().length >= 2;
  const addressed = /^[a-z0-9-]{3,40}$/.test(s?.subdomain ?? '');
  const c: Record<Step, StepCheck> = {
    name: { ok: named && addressed && !errors.name, why: errors.name ?? (named ? 'Pick a free address (3 or more letters or numbers)' : 'Give the site a name (2 letters or more)') },
    look: { ok: /^#[0-9a-f]{6}$/i.test(s?.accent ?? '') && !errors.look, why: errors.look ?? 'Pick a colour' },
    deriv: { ok: !!s?.deriv_app_id && !errors.deriv, why: errors.deriv ?? 'Paste the Deriv App ID' },
    review: { ok: false, why: '' },
  };
  const missing: string[] = STEPS.filter((x) => x !== 'review' && !c[x].ok).map((x) => STEP_LABEL[x]);
  if (s && (s.features ?? []).length === 0) missing.push(STEP_LABEL.features);
  if (s?.custom_domain && s.domain_status !== 'verified') missing.push(STEP_LABEL.domain);
  c.review = { ok: !missing.length && s?.status === 'live', why: missing.length ? `Fix first: ${missing.join(', ')}` : 'Not live yet' };
  return c;
}
