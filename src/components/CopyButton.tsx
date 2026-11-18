import { useState } from 'react';

/**
 * A copy button: a small copy icon with its word ("Copy") beside it on computers, the icon alone on phones.
 * Shows a tick for a moment after copying. If the browser blocks the clipboard, a box opens with the text to copy by hand.
 */
export function CopyButton({ text, label = 'Copy', className = '' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch { window.prompt('Copy this:', text); return; }
    setDone(true); setTimeout(() => setDone(false), 1600);
  };
  return (
    <button type="button" className={`cpy ${done ? 'done' : ''} ${className}`} onClick={() => void copy()} title={label} aria-label={done ? 'Copied' : label}>
      {done
        ? <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        : <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M15.5 5.5v-.5a2 2 0 0 0-2-2H6a2.5 2.5 0 0 0-2.5 2.5V13a2 2 0 0 0 2 2h.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>}
      <span className="cpy-t">{done ? 'Copied' : label}</span>
    </button>
  );
}
