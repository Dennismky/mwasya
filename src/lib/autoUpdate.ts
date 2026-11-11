import { useEffect, useRef } from 'react';

/**
 * Keeps an open tab on the newest Mwasya. A tab opened before a deploy keeps running the old code (old pages, old
 * figures) until it reloads, so every few minutes, and when the tab comes back, we ask the server which build it serves.
 * When it changed, the tab reloads at the next page change (or right away if the tab was in the background).
 */
// EDIT HERE: how often (ms) an open tab checks for a new version.
const CHECK_MS = 3 * 60_000;

const current = () => document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? null;

async function served(): Promise<string | null> {
  try {
    const r = await fetch(`/?v=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' });
    return r.ok ? (/\/assets\/index-[^"']+\.js/.exec(await r.text())?.[0] ?? null) : null;
  } catch { return null; }
}

/** `path` = the current route; a change of route is when a waiting update is applied. */
export function useAutoUpdate(path: string): void {
  const stale = useRef(false);
  const mine = useRef<string | null>(null);
  useEffect(() => {
    mine.current = current();
    if (!mine.current) return; // dev server: nothing to compare
    const check = async () => {
      if (stale.current) return;
      const now = await served();
      if (now && mine.current && now !== mine.current) {
        stale.current = true;
        if (document.visibilityState === 'hidden') window.location.reload();
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    const id = setInterval(() => void check(), CHECK_MS);
    document.addEventListener('visibilitychange', onVisible);
    void check();
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (stale.current) window.location.reload();
  }, [path]);
}
