import { isPolishHoliday } from './polishHolidays';

/** Wigilia became a public holiday in 2025; before the server knew it, it was counted as a working day. */
const FIRST_CHRISTMAS_EVE_HOLIDAY_YEAR = 2025;

export interface ChristmasEveLeaveRow {
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
  total_days: number | string;
  leave_type: string;
}

function eachDay(from: string, to: string, fn: (d: Date) => void) {
  const cur = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${to}T00:00:00Z`);
  while (cur.getTime() <= last.getTime()) {
    fn(cur);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
}

function isWeekend(d: Date) {
  const dow = d.getUTCDay();
  return dow === 0 || dow === 6;
}

function isChristmasEveHoliday(d: Date) {
  return d.getUTCFullYear() >= FIRST_CHRISTMAS_EVE_HOLIDAY_YEAR && d.getUTCMonth() === 11 && d.getUTCDate() === 24;
}

/**
 * New day count for a leave request that was saved while Wigilia still counted as a working day,
 * or null when the request should be left alone:
 *  - hourly leave, or no weekday Wigilia (2025+) inside the request,
 *  - stored days that don't match the old automatic count (manually adjusted, e.g. half a day).
 */
export function christmasEveCorrectedDays(row: ChristmasEveLeaveRow): number | null {
  if (row.leave_type === 'occasional_hourly') return null;
  const stored = Number(row.total_days);
  if (!Number.isFinite(stored) || !row.start_date || !row.end_date || row.start_date > row.end_date) return null;

  let corrected = 0; // working days, Wigilia excluded (isPolishHoliday knows it now)
  let christmasEves = 0; // weekday Wigilias the old count treated as working days
  eachDay(row.start_date, row.end_date, (d) => {
    if (isWeekend(d)) return;
    if (isChristmasEveHoliday(d)) christmasEves++;
    else if (!isPolishHoliday(d)) corrected++;
  });

  if (christmasEves === 0) return null;
  const oldAutomaticCount = corrected + christmasEves;
  if (Math.abs(stored - oldAutomaticCount) > 1e-9) return null;
  return corrected;
}
