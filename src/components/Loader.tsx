import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

/*
 * Ripple loader (design adapted from Uiverse.io by Smit-Prajapati, MIT): five glass rings breathe out from the brand
 * mark in the middle. Only `transform` animates (the shadows and glass are painted once), so it stays smooth on phones.
 * The middle shows the site's own logo or initials, never Mwasya's, so client sites keep the mentor's brand.
 */

/** The brand in the middle: a logo picture, initials, or (nothing given) a small candlestick mark. */
export interface LoaderBrand { mark?: string; logoUrl?: string | null }

function Ripple({ size = 160, brand }: { size?: number; brand?: LoaderBrand }) {
  return (
    <div className="rl" style={{ ['--rl-size' as string]: `${size}px` }} aria-hidden="true">
      <div className="rl-box">
        <div className="rl-logo">
          {brand?.logoUrl ? <img src={brand.logoUrl} alt="" />
            : brand?.mark ? <b>{brand.mark}</b>
            : (
              <svg viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="9" width="4" height="9" rx="1.2" /><rect x="4.4" y="5" width="1.2" height="16" rx=".6" />
                <rect x="10" y="5" width="4" height="11" rx="1.2" /><rect x="11.4" y="2" width="1.2" height="17" rx=".6" />
                <rect x="17" y="8" width="4" height="7" rx="1.2" /><rect x="18.4" y="5" width="1.2" height="14" rx=".6" /></svg>
            )}
        </div>
      </div>
      <div className="rl-box" /><div className="rl-box" /><div className="rl-box" /><div className="rl-box" />
    </div>
  );
}

/** Full-screen (or inline, `full={false}`) loader with a short label under it. */
export function Loader({ label = 'Loading', mark, logoUrl, size, full = true, accent, dark }: { label?: string; mark?: string; logoUrl?: string | null; size?: number; full?: boolean; accent?: string; dark?: boolean }) {
  const brand = { mark: mark || undefined, logoUrl };
  if (!full) {
    return <div className="rl-inline" role="status" aria-live="polite"><Ripple size={size ?? 96} brand={brand} /><span className="sr-only">{label}…</span></div>;
  }
  return (
    // Matches the site: its own colour (accent) and its light / dark mode.
    <div className="ld-screen" role="status" aria-live="polite" data-theme={dark ? 'dark' : undefined} style={accent ? { ['--accent' as string]: accent } : undefined}>
      <Ripple size={size ?? 170} brand={brand} />
      <span className="ld-label">{label}</span>
    </div>
  );
}

// EDIT HERE: how long the loader shows on a page switch, and on which switch: every EVERY_NTH-th one (not each time).
const PAGE_SWITCH_MS = 1300;
const EVERY_NTH = 20;
const KEY_SWITCHES = 'mw_page_switches';

/**
 * The loader over the whole app: for PAGE_SWITCH_MS on every page switch, and for as long as the device is offline.
 * On a page switch it never blocks taps (pointer-events: none), so nothing waits on it.
 */
export function AppLoader({ brand }: { brand?: LoaderBrand }) {
  const { pathname } = useLocation();
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [switching, setSwitching] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    const on = () => setOffline(false), off = () => setOffline(true);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    // Count page switches in this browser tab; only every 20th one shows the loader.
    let n = 1;
    try { n = Number(sessionStorage.getItem(KEY_SWITCHES) ?? 0) + 1; sessionStorage.setItem(KEY_SWITCHES, String(n)); } catch { /* storage off: never shows */ }
    if (n % EVERY_NTH !== 0) return;
    setSwitching(true);
    const t = setTimeout(() => setSwitching(false), PAGE_SWITCH_MS);
    return () => clearTimeout(t);
  }, [pathname]);
  if (!offline && !switching) return null;
  return (
    <div className={`rl-veil ${offline ? 'offline' : ''}`} role="status" aria-live="polite">
      <Ripple size={150} brand={brand} />
      {offline ? <span className="ld-label">No internet connection. Reconnecting…</span> : <span className="sr-only">Loading…</span>}
    </div>
  );
}

/** Shimmer placeholder rows while data loads. */
export function Skeleton({ rows = 3, height = 16 }: { rows?: number; height?: number }) {
  return (
    <div className="sk" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => <span key={i} style={{ height, width: `${100 - (i % 3) * 14}%` }} />)}
    </div>
  );
}
