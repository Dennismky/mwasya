import { useEffect, useRef, type CSSProperties } from 'react';

/*
 * Studio search box (look adapted from Uiverse.io by Galahhad, MIT), in Mwasya's colours, light and dark:
 * a soft filled field with a search icon, a brand-coloured ring when focused, and a small 3D "/" key.
 * Pressing "/" anywhere on the page (when not typing in another field) jumps into the box, like GitHub or Slack.
 */
export function SearchBox({ value, onChange, placeholder = 'Search', label, style, slash = true }: {
  value: string; onChange: (v: string) => void; placeholder?: string; label?: string; style?: CSSProperties; slash?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!slash) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      ref.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slash]);
  return (
    <label className={`sbx ${value ? 'has' : ''}`} style={style}>
      <svg className="sbx-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
      </svg>
      <input ref={ref} type="search" value={value} placeholder={placeholder} aria-label={label ?? placeholder} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { onChange(''); e.currentTarget.blur(); } }} />
      {slash && <kbd className="sbx-key" aria-hidden="true" onMouseDown={(e) => { e.preventDefault(); ref.current?.focus(); }}>/</kbd>}
    </label>
  );
}
