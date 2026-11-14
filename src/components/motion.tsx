import { fitScale } from '../lib/fit';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* ---------- Scrollspy: children rise in, staggered, when they scroll into view ---------- */
export function Reveal({ children, as: Tag = 'div', className = '', stagger = 70, style }: {
  children: ReactNode; as?: 'div' | 'section' | 'ul' | 'ol'; className?: string; stagger?: number; style?: CSSProperties;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    Array.from(el.children).forEach((c, i) => (c as HTMLElement).style.setProperty('--rv-delay', `${i * stagger}ms`));
    if (reduced() || !('IntersectionObserver' in window)) { el.classList.add('rv-in'); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { el.classList.add('rv-in'); io.disconnect(); } }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, [stagger]);
  const T = Tag as 'div';
  return <T ref={ref as RefObject<HTMLDivElement>} className={`rv ${className}`} style={style}>{children}</T>;
}

/* ---------- Count-up numbers: "$1,240.50" animates from 0 ---------- */
export function CountUp({ value, duration = 900 }: { value: string; duration?: number }) {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const m = value.match(/-?[\d,]*\.?\d+/);
    if (!m || reduced()) { setOut(value); return; }
    const raw = m[0];
    const target = Number(raw.replace(/,/g, ''));
    const decimals = raw.includes('.') ? raw.split('.')[1].length : 0;
    const comma = raw.includes(',') || Math.abs(target) >= 1000;
    const fmt = (n: number) => (comma ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : n.toFixed(decimals));
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setOut(value.replace(raw, fmt(target * eased)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{out}</>;
}

/* ---------- Spotlight: a soft glow follows the cursor on any .spot element ---------- */
export function useSpotlight() {
  useEffect(() => {
    if (reduced() || !window.matchMedia('(hover: hover)').matches) return;
    const move = (e: PointerEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.('.spot') as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${(e.clientX - r.left) / fitScale()}px`);
      el.style.setProperty('--my', `${(e.clientY - r.top) / fitScale()}px`);
    };
    document.addEventListener('pointermove', move, { passive: true });
    return () => document.removeEventListener('pointermove', move);
  }, []);
}

/** Mount once: enables the cursor spotlight on every `.spot` element. */
export function Spotlight() { useSpotlight(); return null; }

/* ---------- Route progress bar: a thin bar sweeps across the top on every page change ---------- */
export function RouteBar() {
  const { pathname } = useLocation();
  const [k, setK] = useState(0);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } setK((n) => n + 1); }, [pathname]);
  return k ? <span key={k} className="routebar" aria-hidden="true" /> : null;
}

/* ---------- Back to top: appears after scrolling a scroll container ---------- */
export function ToTop({ target }: { target: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el: HTMLElement | Window | null = target === "window" ? window : document.querySelector<HTMLElement>(target);
    if (!el) return;
    const on = () => setShow((el === window ? window.scrollY : (el as HTMLElement).scrollTop) > 480);
    el.addEventListener('scroll', on, { passive: true });
    return () => el.removeEventListener('scroll', on);
  }, [target]);
  return (
    <button className={`totop ${show ? 'on' : ''}`} aria-label="Back to top" tabIndex={show ? 0 : -1}
      onClick={() => (target === "window" ? window : document.querySelector(target))?.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' })}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 15l6-6 6 6" /></svg>
    </button>
  );
}

/* ---------- Notifications: toast('Saved', 'success') from anywhere ---------- */
type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; text: string; kind: ToastKind; out?: boolean }
let push: ((t: Omit<ToastItem, 'id'>) => void) | null = null;
export const toast = (text: string, kind: ToastKind = 'success') => push?.({ text, kind });

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    let id = 0;
    push = (t) => {
      const n = ++id;
      setItems((xs) => [...xs.slice(-3), { ...t, id: n }]);
      setTimeout(() => setItems((xs) => xs.map((x) => (x.id === n ? { ...x, out: true } : x))), 3800);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== n)), 4200);
    };
    return () => { push = null; };
  }, []);
  return (
    <>
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind} ${t.out ? 'out' : ''}`} onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}>
          {t.kind === 'success' ? (
            // Success: the card flips in in 3D with a spinning glossy coin, a light sweep and a few sparks.
            // Transform/opacity animations only (GPU), so it costs nothing while bots and charts run.
            <span className="toast-ic t3-coin" aria-hidden="true">
              <b>✓</b>
              {[0, 1, 2, 3, 4, 5].map((i) => <i key={i} className="t3-spark" style={{ '--a': `${i * 60 + 15}deg` } as CSSProperties} />)}
            </span>
          ) : <span className="toast-ic">{t.kind === 'error' ? '!' : 'i'}</span>}
          <span>{t.text}</span>
          {t.kind === 'success' && <i className="t3-glint" aria-hidden="true" />}
          <i className="toast-bar" />
        </div>
      ))}
    </div>
    <Confirmer />
    </>
  );
}

/* ---------- 3D confirm box: `if (await confirm3d('Clear everything?', {...})) …` from anywhere ---------- */
/** plain: a simple card (no 3D). Client sites always get the plain card. */
interface AskOpts { title?: string; ok?: string; cancel?: string; danger?: boolean; icon?: string; plain?: boolean }
interface Ask extends AskOpts { text: string; done: (yes: boolean) => void }
let ask: ((a: Ask) => void) | null = null;
/** Our own confirm box (3D, branded), instead of the browser's plain one. Resolves true on the main button. */
export function confirm3d(text: string, opts: AskOpts = {}): Promise<boolean> {
  return new Promise((done) => { if (ask) ask({ text, ...opts, done }); else done(window.confirm(text)); });
}

function Confirmer() {
  const [cur, setCur] = useState<Ask | null>(null);
  const [out, setOut] = useState(false);
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { ask = (a) => { setOut(false); setCur(a); }; return () => { ask = null; }; }, []);
  const close = (yes: boolean) => {
    if (!cur || out) return;
    setOut(true);
    const c = cur;
    setTimeout(() => { setCur(null); setOut(false); c.done(yes); }, 220);
  };
  useEffect(() => {
    if (!cur) return;
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cur) return null;
  // EDIT HERE: client sites (and anything asking for it) get a plain card instead of the 3D one.
  const site = document.querySelector('.tp');
  if (cur.plain ?? Boolean(site)) {
    const dark = Boolean(site?.classList.contains('tp-dark'));
    return (
      <div className={`cp-wrap ${out ? 'out' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby="c3-title" aria-describedby="c3-text" onClick={() => close(false)}>
        <div className={`cp-card ${dark ? 'dark' : ''}`} onClick={(e) => e.stopPropagation()}>
          <h2 id="c3-title">{cur.title ?? 'Are you sure?'}</h2>
          <p id="c3-text">{cur.text}</p>
          <div className="cp-actions">
            <button className="cp-cancel" onClick={() => close(false)}>{cur.cancel ?? 'Cancel'}</button>
            <button ref={okRef} className={`cp-ok ${cur.danger ? 'danger' : ''}`} onClick={() => close(true)}>{cur.ok ?? 'Yes'}</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    // EDIT HERE: the 3D confirm box (styles: .c3-*). Flips up from the back, the icon floats, the main button glows.
    <div className={`c3-wrap ${out ? 'out' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby="c3-title" aria-describedby="c3-text" onClick={() => close(false)}>
      <div className={`c3-card ${cur.danger ? 'danger' : ''}`} onClick={(e) => e.stopPropagation()}>
        <span className="c3-ico" aria-hidden="true"><span>{cur.icon ?? (cur.danger ? '🗑' : '?')}</span></span>
        <h2 id="c3-title">{cur.title ?? 'Are you sure?'}</h2>
        <p id="c3-text">{cur.text}</p>
        <div className="c3-actions">
          <button className="c3-cancel" onClick={() => close(false)}>{cur.cancel ?? 'Cancel'}</button>
          <button ref={okRef} className="c3-ok" onClick={() => close(true)}>{cur.ok ?? 'Yes'}</button>
        </div>
      </div>
    </div>
  );
}
