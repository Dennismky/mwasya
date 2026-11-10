import { RANGES, type RangeId } from '../shared/timeline';

export type Timeline = RangeId | 'custom';

/** Timeline dropdown for markup reports. `custom` adds two date boxes (UTC days, as Deriv counts them). */
export function TimelinePicker({ value, onChange, custom, from, to, onDates }: {
  value: Timeline; onChange: (v: Timeline) => void;
  custom?: boolean; from?: string; to?: string; onDates?: (from: string, to: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="tl-pick">
      <label className="tl-sel">
        {/* Calendar in the signature colour (an emoji would show in the phone's own colours). */}
        <svg className="tl-ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /><rect x="7" y="13" width="3" height="3" rx=".6" fill="currentColor" stroke="none" />
        </svg>
        <select value={value} onChange={(e) => onChange(e.target.value as Timeline)} aria-label="Timeline">
          {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          {custom && <option value="custom">Custom dates…</option>}
        </select>
      </label>
      {custom && value === 'custom' && onDates && (
        <span className="tl-dates">
          <input type="date" className="input" aria-label="From" max={to || today} value={from} onChange={(e) => onDates(e.target.value, to ?? today)} />
          <span>to</span>
          <input type="date" className="input" aria-label="To" min={from} max={today} value={to} onChange={(e) => onDates(from ?? today, e.target.value)} />
        </span>
      )}
    </div>
  );
}
