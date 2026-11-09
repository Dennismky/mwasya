/** A mentor's social links. Used by the studio, the client site and the server, so all three follow the same rules. */
export type SocialId = 'whatsapp' | 'telegram' | 'tiktok';
export type Socials = Partial<Record<SocialId, string>>;

// EDIT HERE: which socials a mentor can add, in menu order, and the only addresses each one accepts.
// Only these exact sites are allowed, so a mentor's menu can never send clients to a look-alike address.
export const SOCIALS: { id: SocialId; name: string; placeholder: string; re: RegExp }[] = [
  { id: 'whatsapp', name: 'WhatsApp', placeholder: 'https://chat.whatsapp.com/…', re: /^https:\/\/(chat\.whatsapp\.com|wa\.me|(www\.)?whatsapp\.com\/channel)\/[^\s<>"'`]+$/i },
  { id: 'telegram', name: 'Telegram', placeholder: 'https://t.me/yourchannel', re: /^https:\/\/(t\.me|telegram\.me)\/[^\s<>"'`]+$/i },
  { id: 'tiktok', name: 'TikTok', placeholder: 'https://www.tiktok.com/@yourname', re: /^https:\/\/((www|vm|vt|m)\.)?tiktok\.com\/[^\s<>"'`]+$/i },
];

/** The full link for what was typed: '' when empty, null when it isn't a valid link for that social. Accepts @names and international numbers too. */
export function cleanSocial(id: SocialId, raw: string): string | null {
  const social = SOCIALS.find((s) => s.id === id)!;
  let v = raw.trim();
  if (!v) return '';
  if (v.length > 200 || /[\s<>"'`]/.test(v)) return null;
  if (id === 'telegram' && /^@?[A-Za-z0-9_]{4,32}$/.test(v)) v = `https://t.me/${v.replace('@', '')}`;
  if (id === 'tiktok' && /^@[\w.]{2,24}$/.test(v)) v = `https://www.tiktok.com/${v}`;
  if (id === 'whatsapp' && /^\+?[1-9]\d{8,14}$/.test(v)) v = `https://wa.me/${v.replace('+', '')}`;
  v = v.replace(/^http:\/\//i, 'https://');
  if (!/^https:\/\//i.test(v)) v = `https://${v}`;
  return social.re.test(v) ? v : null;
}

/** Cleans a whole set of links. Empty ones are left out; invalid ones are listed in `errors`. */
export function cleanSocials(input: unknown): { socials: Socials; errors: Partial<Record<SocialId, string>> } {
  const socials: Socials = {};
  const errors: Partial<Record<SocialId, string>> = {};
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  for (const s of SOCIALS) {
    const c = cleanSocial(s.id, typeof src[s.id] === 'string' ? (src[s.id] as string) : '');
    if (c === null) errors[s.id] = `Paste a ${s.name} link, e.g. ${s.placeholder.replace('…', 'yourgroup')}`;
    else if (c) socials[s.id] = c;
  }
  return { socials, errors };
}
