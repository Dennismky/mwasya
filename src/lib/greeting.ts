import { useEffect, useState } from 'react';

/** Greeting for the visitor's own clock. EDIT HERE: the hours where morning and afternoon end, and the emojis. */
export function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function greetingEmoji(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? '🌅' : h < 17 ? '☀️' : '🌙';
}

/** "Good morning, Dennis 🌅" (no name: "Good morning 🌅"). */
export function greet(name?: string | null, now = new Date()): string {
  return `${greeting(now)}${name ? `, ${name}` : ''} ${greetingEmoji(now)}`;
}

/** The signed-in person's Deriv nickname, fetched once per tab and per Deriv login. null until known or if Deriv has none. */
export function useDerivName(accountId: string | undefined): string | null {
  const KEY = `mw_nickname:${accountId ?? ''}`;
  const enabled = Boolean(accountId);
  const [got, setGot] = useState<{ key: string; name: string } | null>(null);
  const cached = (() => { try { return sessionStorage.getItem(KEY); } catch { return null; } })();
  const name = got?.key === KEY ? got.name : cached;
  const setName = (n: string) => setGot({ key: KEY, name: n });
  useEffect(() => {
    if (!enabled || name) return;
    let live = true;
    fetch('/api/deriv/accounts?who=1', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { nickname?: unknown } | null) => {
        const n = typeof j?.nickname === 'string' ? j.nickname : '';
        if (!live || !n) return;
        setName(n);
        try { sessionStorage.setItem(KEY, n); } catch { /* private mode */ }
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, [enabled, name, KEY]); // eslint-disable-line react-hooks/exhaustive-deps
  return enabled ? name : null;
}
