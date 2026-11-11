import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

export interface FloatCard { title: ReactNode; body?: ReactNode; colour: string }

// EDIT HERE: how far a swipe must travel to count. The cards never change by themselves: only a swipe, a tap on a side
// card, the ‹ › arrows or the keyboard arrows move them.
const SWIPE_PX = 36;
const CONTROLS = 'input, select, textarea, button, a';

/** Shortest signed distance around the ring, so the last card sits next to the first. */
const ring = (d: number, n: number) => ((((d + n / 2) % n) + n) % n) - n / 2;

interface Drag { id: number; x: number; dx: number; moved: boolean; card: number | null; width: number }

/**
 * Process steps as floating 3D cards. Positions are written straight to CSS variables, so dragging never re-renders React,
 * and only transform, opacity and filter change, which the graphics card handles on its own.
 * They only move when asked: swipe, tap a side card, the ‹ › arrows, or the keyboard arrows.
 */
export default function FloatingCards({ cards, label, wide = false, show = null }: { cards: FloatCard[]; label: string; paused?: boolean; wide?: boolean; show?: number | null }) {
  const n = cards.length;
  const [index, setIndex] = useState(0);
  const active = n ? index % n : 0;
  const stage = useRef<HTMLDivElement>(null);
  const nodes = useRef<(HTMLElement | null)[]>([]);
  const current = useRef(active);
  const drag = useRef<Drag | null>(null);
  const frame = useRef(0);
  current.current = active;

  const place = useCallback((pos: number) => {
    nodes.current.slice(0, n).forEach((el, i) => {
      if (!el) return;
      const d = ring(i - pos, n), a = Math.abs(d);
      el.style.setProperty('--d', d.toFixed(3));
      el.style.setProperty('--a', a.toFixed(3));
      el.style.zIndex = String(50 - Math.round(a * 10));
    });
  }, [n]);

  useLayoutEffect(() => { place(active); }, [active, place]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  // Bring a card forward from outside, e.g. the one holding a field with an error.
  useEffect(() => { if (show !== null) setIndex(show); }, [show]);


  const go = (i: number) => setIndex(((i % n) + n) % n);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || n < 2) return;
    if ((e.target as Element).closest(CONTROLS)) return; // Sliders, boxes and links keep their own behaviour.
    const hit = (e.target as Element).closest('[data-card]');
    drag.current = { id: e.pointerId, x: e.clientX, dx: 0, moved: false, card: hit ? Number(hit.getAttribute('data-card')) : null, width: nodes.current[0]?.getBoundingClientRect().width || 200 };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    d.dx = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(d.dx) < 6) return;
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.classList.add('fc3-drag');
    }
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (drag.current) place(current.current - drag.current.dx / drag.current.width);
    });
  };
  const end = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    e.currentTarget.classList.remove('fc3-drag');
    place(current.current);
    if (cancelled) return;
    if (d.moved) {
      const steps = Math.round(-d.dx / d.width) || (Math.abs(d.dx) >= SWIPE_PX ? -Math.sign(d.dx) : 0);
      if (steps) go(current.current + steps);
    } else if (d.card !== null && d.card !== current.current) {
      go(d.card);
    }
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as Element).matches('input, select, textarea')) return; // Arrow keys belong to the box or slider.
    const to = e.key === 'ArrowRight' ? active + 1 : e.key === 'ArrowLeft' ? active - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (to === null) return;
    e.preventDefault();
    go(to);
  };

  if (!n) return null;
  return (
    <div className={`fc3 ${wide ? 'fc3-wide' : ''}`} role="group" aria-roledescription="carousel" aria-label={label}>
      <div ref={stage} className="fc3-stage" tabIndex={0} aria-label={`${label}. Use the left and right arrow keys.`}
        onFocus={(e) => {
          const c = e.target.closest('[data-card]');
          if (c) { go(Number(c.getAttribute('data-card'))); e.currentTarget.scrollLeft = 0; } // Tabbing into a side card brings it forward.
        }}
        onKeyDown={key} onPointerDown={down} onPointerMove={move} onPointerUp={(e) => end(e, false)} onPointerCancel={(e) => end(e, true)}>
        {cards.map((c, i) => (
          <article key={i} ref={(el) => { nodes.current[i] = el; }} data-card={i} role="group" aria-roledescription="step" aria-label={`Step ${i + 1} of ${n}`}
            className={`fc3-card ${i === active ? 'on' : ''}`} style={{ '--glow': c.colour, '--i': i } as CSSProperties}>
            <span className="fc3-num" aria-hidden="true">{i + 1}</span>
            <b className="fc3-title">{c.title}</b>
            {c.body && <div className="fc3-body">{c.body}</div>}
          </article>
        ))}
      </div>
      {n > 1 && (
        <>
        <button type="button" className="fc3-arrow prev" aria-label="Previous step" onClick={() => go(active - 1)}>‹</button>
        <button type="button" className="fc3-arrow next" aria-label="Next step" onClick={() => go(active + 1)}>›</button>
        </>
      )}
      {n > 1 && (
        <div className="fc3-dots">
          {cards.map((c, i) => <button key={i} type="button" className={i === active ? 'on' : ''} style={{ '--glow': c.colour } as CSSProperties} aria-label={`Go to step ${i + 1}`} aria-current={i === active ? 'step' : undefined} onClick={() => go(i)} />)}
        </div>
      )}
    </div>
  );
}
