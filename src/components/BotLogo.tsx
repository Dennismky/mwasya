import { useId, type CSSProperties } from 'react';

/**
 * A glossy 3D robot head, drawn in SVG (no images, no libraries). Each bot gets its own colour, eyes and antenna
 * from its id, so the same bot always looks the same. Floats gently and tilts towards the pointer on hover.
 */
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

// EDIT HERE: the colours bots are drawn in (hue, 0–360). Blues first: they match the site.
const HUES = [218, 199, 262, 168, 32, 340, 190, 245, 148, 12];

export function botHue(seed: string): number { return HUES[hash(seed) % HUES.length]; }

export default function BotLogo({ seed, size = 72, still = false }: { seed: string; size?: number; still?: boolean }) {
  const uid = useId().replace(/:/g, '');
  const h = hash(seed);
  const hue = HUES[h % HUES.length];
  const eyes = (h >> 4) % 3; // 0 round · 1 visor bar · 2 happy arcs
  const antenna = (h >> 7) % 3; // 0 single · 1 double · 2 ears only
  const glow = `hsl(${(hue + 150) % 360} 100% 70%)`;
  const id = (n: string) => `${n}${uid}`;
  return (
    <span className={`bot3d ${still ? 'still' : ''}`} style={{ width: size, height: size, '--bot-glow': `hsl(${hue} 90% 60% / .45)` } as CSSProperties} aria-hidden="true">
      <span className="bot3d-in" style={{ animationDelay: `${-(h % 4000)}ms` }}>
        <svg viewBox="0 0 100 100" width={size} height={size}>
          <defs>
            <radialGradient id={id('h')} cx="35%" cy="28%" r="80%">
              <stop offset="0" stopColor={`hsl(${hue} 95% 78%)`} />
              <stop offset=".55" stopColor={`hsl(${hue} 80% 52%)`} />
              <stop offset="1" stopColor={`hsl(${hue} 85% 26%)`} />
            </radialGradient>
            <linearGradient id={id('v')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#0B1220" />
              <stop offset="1" stopColor={`hsl(${hue} 60% 14%)`} />
            </linearGradient>
            <linearGradient id={id('s')} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor={`hsl(${hue} 70% 30%)`} />
              <stop offset="1" stopColor={`hsl(${hue} 80% 46%)`} />
            </linearGradient>
            <filter id={id('g')} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.6" /></filter>
          </defs>
          {/* floor shadow */}
          <ellipse className="bot3d-shadow" cx="50" cy="93" rx="26" ry="4" fill="#000" opacity=".22" />
          {/* antenna */}
          {antenna !== 2 && (antenna === 0 ? [50] : [36, 64]).map((x) => (
            <g key={x}>
              <line x1={x} y1="26" x2={x} y2="12" stroke={`hsl(${hue} 60% 35%)`} strokeWidth="3" strokeLinecap="round" />
              <circle cx={x} cy="10" r="5" fill={glow} filter={`url(#${id('g')})`} />
              <circle cx={x} cy="10" r="3.4" fill={glow} className="bot3d-blink-slow" />
            </g>
          ))}
          {/* ears */}
          <rect x="8" y="44" width="12" height="22" rx="5" fill={`url(#${id('s')})`} />
          <rect x="80" y="44" width="12" height="22" rx="5" fill={`url(#${id('s')})`} />
          {/* head: a darker lower slab gives it depth */}
          <rect x="16" y="28" width="68" height="60" rx="20" fill={`hsl(${hue} 80% 24%)`} />
          <rect x="16" y="24" width="68" height="58" rx="20" fill={`url(#${id('h')})`} />
          {/* face glass */}
          <rect x="24" y="36" width="52" height="30" rx="13" fill={`url(#${id('v')})`} />
          <rect x="24" y="36" width="52" height="30" rx="13" fill="none" stroke="#fff" strokeOpacity=".14" />
          {/* eyes */}
          <g className="bot3d-eyes" fill={glow}>
            {eyes === 0 && <><circle cx="39" cy="51" r="5.5" filter={`url(#${id('g')})`} /><circle cx="61" cy="51" r="5.5" filter={`url(#${id('g')})`} /><circle cx="39" cy="51" r="4" /><circle cx="61" cy="51" r="4" /></>}
            {eyes === 1 && <><rect x="31" y="48" width="38" height="6" rx="3" filter={`url(#${id('g')})`} /><rect x="31" y="48.5" width="38" height="5" rx="2.5" /></>}
            {eyes === 2 && <g fill="none" stroke={glow} strokeWidth="3.6" strokeLinecap="round"><path d="M33 54 q6 -8 12 0" /><path d="M55 54 q6 -8 12 0" /></g>}
          </g>
          {/* mouth grill */}
          <g stroke="#fff" strokeOpacity=".35" strokeWidth="2.2" strokeLinecap="round">
            <line x1="42" y1="74" x2="42" y2="78" /><line x1="50" y1="74" x2="50" y2="78" /><line x1="58" y1="74" x2="58" y2="78" />
          </g>
          {/* gloss */}
          <path d="M26 34 q8 -9 24 -8" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="3.5" strokeLinecap="round" />
          <ellipse cx="30" cy="31" rx="3" ry="2" fill="#fff" opacity=".7" />
        </svg>
      </span>
    </span>
  );
}
