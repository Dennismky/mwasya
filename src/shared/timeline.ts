/**
 * Date ranges for markup reports. Deriv counts markup per UTC day (a new day starts at 3:00 am in Kenya), so every
 * range here is a pair of UTC dates, both included. Shared by the server and the pages so they always agree.
 */
export const RANGES = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7 days' },
  { id: 'month', label: 'This month' },
  { id: 'lastmonth', label: 'Last month' },
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
] as const;
export type RangeId = (typeof RANGES)[number]['id'];

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const DAY = 864e5;

export function isRange(x: unknown): x is RangeId { return RANGES.some((r) => r.id === x); }

/** The UTC dates a range covers, from and to included. */
export function rangeDates(id: RangeId, now = new Date()): { from: string; to: string } {
  const t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const back = (n: number) => ymd(new Date(t - n * DAY));
  switch (id) {
    case 'today': return { from: back(0), to: back(0) };
    case 'yesterday': return { from: back(1), to: back(1) };
    case '7d': return { from: back(6), to: back(0) };
    case '30d': return { from: back(29), to: back(0) };
    case '90d': return { from: back(89), to: back(0) };
    case 'month': return { from: ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: back(0) };
    case 'lastmonth': return {
      from: ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))),
      to: ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0))),
    };
  }
}

export const rangeLabel = (id: RangeId) => RANGES.find((r) => r.id === id)?.label ?? id;
