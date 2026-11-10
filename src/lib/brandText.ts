/** Picks text colours that stay visible on, or in, any brand colour a mentor chooses. */
type Rgb = [number, number, number];

const toRgb = (hex: string): Rgb | null => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const toHex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const lum = (c: Rgb) => {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const WHITE: Rgb = [255, 255, 255];
// EDIT HERE: the dark text colour, the backgrounds text is measured against, and how much contrast counts as visible.
const DARK_TEXT: Rgb = [11, 18, 32];
const DARK_CARD: Rgb = [18, 34, 59];
const WHITE_ON_BRAND = 3; // white stays on buttons down to this contrast, then the text turns dark
const BRAND_AS_TEXT = 4.5;

/** Text ON the brand colour (buttons, badges): white where it can be seen, dark on pale colours. */
export function onBrand(accent: string): string {
  const c = toRgb(accent);
  return !c || contrast(WHITE, c) >= WHITE_ON_BRAND ? '#fff' : toHex(DARK_TEXT);
}

/** Text IN the brand colour (links, active tabs). Dark mode: dark colours become white. Light mode: pale colours are deepened. */
export function brandInk(accent: string, dark: boolean): string {
  const c = toRgb(accent);
  if (!c) return accent;
  if (dark) return contrast(c, DARK_CARD) >= BRAND_AS_TEXT ? accent : '#fff';
  if (contrast(c, WHITE) >= BRAND_AS_TEXT) return accent;
  for (let t = 0.1; t < 1; t += 0.1) {
    const mixed = c.map((v, i) => v + (DARK_TEXT[i] - v) * t) as Rgb;
    if (contrast(mixed, WHITE) >= BRAND_AS_TEXT) return toHex(mixed);
  }
  return toHex(DARK_TEXT);
}

/** Background for large areas that carry white text (the sign-in panel): pale colours are deepened until white reads well. */
export function brandPanel(accent: string): string {
  return onBrand(accent) === '#fff' ? accent : brandInk(accent, false);
}

/**
 * The brand colour for buttons on a very dark page: dark colours (navy, black) are lifted towards their bright neon
 * version so they still stand out. EDIT HERE: how dark counts as too dark, and how far it is lifted.
 */
export function brandOnDark(accent: string): string {
  const c = toRgb(accent);
  if (!c || contrast(c, DARK_TEXT) >= 3) return accent;
  const n = toRgb(brandNeon(accent))!;
  return toHex(c.map((v, i) => v + (n[i] - v) * 0.55) as Rgb);
}

/** A bright, saturated version of the brand colour for neon glows in dark mode. Greys and black glow near-white. */
export function brandNeon(accent: string): string {
  const c = toRgb(accent);
  if (!c) return '#7CB7FF';
  const [r, g, b] = c.map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const sat = max === 0 ? 0 : d / max;
  if (sat < 0.12) return '#E8EEF8';
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  // EDIT HERE: neon brightness (lightness) and strength (saturation).
  const S = 1, L = 0.62;
  const k = (n: number) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}
