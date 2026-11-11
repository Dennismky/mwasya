/**
 * The steps a mentor goes through to build a site, and whether each one is done and correct. One set of rules for the
 * mentor's own setup wizard (its lights) and for the owner's view of every mentor's progress in Network.
 */
export const STEPS = ['name', 'address', 'features', 'logo', 'design', 'colours', 'bots', 'deriv', 'domain', 'socials', 'review'] as const;
export type Step = (typeof STEPS)[number];

// EDIT HERE: the name of each step, shown on its light.
export const STEP_LABEL: Record<Step, string> = {
  name: 'Name', address: 'Address', features: 'Tabs', logo: 'Logo', design: 'Design', colours: 'Colours',
  bots: 'Free bots', deriv: 'Deriv app', domain: 'Domain', socials: 'Socials', review: 'Deploy',
};

/** What the rules need to know about a site (the wizard passes its unsaved changes merged in). */
export interface StepSite {
  name?: string | null; subdomain?: string | null; features?: string[] | null; accent?: string | null;
  deriv_app_id?: string | null; custom_domain?: string | null; domain_status?: string | null; status?: string | null;
}
export interface StepCheck { ok: boolean; why: string }

/** Green (ok) or red (why) for every step. `errors` = the server's complaints about the step on screen, if any. */
export function checkSteps(s: StepSite | null, errors: Partial<Record<Step, string>> = {}): Record<Step, StepCheck> {
  const c: Record<Step, StepCheck> = {
    name: { ok: (s?.name ?? '').trim().length >= 2 && !errors.name, why: errors.name ?? 'Give the site a name (2 letters or more)' },
    address: { ok: /^[a-z0-9-]{3,40}$/.test(s?.subdomain ?? '') && !errors.address, why: errors.address ?? 'Pick a free address (3 or more letters or numbers)' },
    features: { ok: (s?.features ?? []).length > 0, why: 'Turn on at least one tab' },
    logo: { ok: !errors.logo, why: errors.logo ?? '' },
    design: { ok: true, why: '' },
    colours: { ok: /^#[0-9a-f]{6}$/i.test(s?.accent ?? ''), why: 'Pick a colour' },
    bots: { ok: true, why: '' },
    deriv: { ok: !!s?.deriv_app_id && !errors.deriv, why: errors.deriv ?? 'Paste the Deriv App ID' },
    domain: { ok: !s?.custom_domain || s.domain_status === 'verified', why: s?.domain_status === 'error' ? 'There is a problem with the domain' : 'Domain not connected yet (DNS)' },
    socials: { ok: true, why: '' },
    review: { ok: false, why: '' },
  };
  const missing = STEPS.filter((x) => x !== 'review' && !c[x].ok);
  c.review = { ok: !missing.length && s?.status === 'live', why: missing.length ? `Fix first: ${missing.map((x) => STEP_LABEL[x]).join(', ')}` : 'Not deployed yet' };
  return c;
}
