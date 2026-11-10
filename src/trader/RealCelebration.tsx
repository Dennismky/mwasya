import { useEffect, useRef, useState, type CSSProperties } from 'react';

/**
 * A short celebration when the client switches to their Real account: "You're on Real" with a burst of confetti.
 * Shows for about a second, then disappears by itself. Nothing to click, and it never blocks the page.
 */
// EDIT HERE: how long the celebration stays on screen (ms) and its confetti colours.
const SHOW_MS = 1200;
const COLOURS = ['#12A07A', '#F5B700', '#1F4FD1', '#E5484D', '#7C3AED', '#22D3EE'];
const PIECES = Array.from({ length: 28 }, (_, i) => ({
  x: Math.cos((i / 28) * Math.PI * 2) * (90 + (i % 4) * 28),
  y: Math.sin((i / 28) * Math.PI * 2) * (70 + (i % 3) * 26) - 30,
  r: (i * 47) % 360,
  c: COLOURS[i % COLOURS.length],
  d: (i % 5) * 18,
}));

export function RealCelebration({ accountId, isReal }: { accountId?: string; isReal: boolean }) {
  const prev = useRef<string | undefined>(undefined);
  const [show, setShow] = useState(0);
  useEffect(() => {
    const before = prev.current;
    prev.current = accountId;
    // Only on a switch made by the client (not when the page first opens on a Real account).
    if (!before || !accountId || before === accountId || !isReal) return;
    setShow(Date.now());
    const t = setTimeout(() => setShow(0), SHOW_MS);
    return () => clearTimeout(t);
  }, [accountId, isReal]);
  if (!show) return null;
  return (
    <div className="rc" key={show} role="status" aria-live="polite">
      <div className="rc-burst" aria-hidden="true">
        {PIECES.map((p, i) => (
          <i key={i} style={{ '--x': `${p.x}px`, '--y': `${p.y}px`, '--r': `${p.r}deg`, '--c': p.c, animationDelay: `${p.d}ms` } as CSSProperties} />
        ))}
      </div>
      <div className="rc-card"><span aria-hidden="true">🎉</span> You're on <b>Real</b></div>
    </div>
  );
}
