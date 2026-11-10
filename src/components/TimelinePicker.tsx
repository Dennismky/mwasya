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
        <span aria-hidden="true">📅</span>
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
