import { isPolishHoliday } from './polishHolidays';

export const WRAPPED_YEAR = 2026;
export type WrappedPeriod = 'month' | 'year' | 'all';

export interface WrappedRange {
  from: string;
  to: string;
}

export interface WrappedLeaveRequest {
  start_date: string;
  end_date: string;
  total_days: number | string;
  status: string;
  leave_type?: string;
  hours?: number | string | null;
}

export function getWrappedRange(period: WrappedPeriod, now = new Date()): WrappedRange {
  if (period !== 'month') return { from: `${WRAPPED_YEAR}-01-01`, to: `${WRAPPED_YEAR + 1}-01-01` };
  const month = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw', month: '2-digit',
  }).format(now));
  return {
    from: `${WRAPPED_YEAR}-${String(month).padStart(2, '0')}-01`,
    to: month === 12 ? `${WRAPPED_YEAR + 1}-01-01` : `${WRAPPED_YEAR}-${String(month + 1).padStart(2, '0')}-01`,
  };
}

function countWorkingDays(from: string, through: string): number {
  const date = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${through}T00:00:00Z`);
  let days = 0;
  while (date <= last) {
    const weekday = date.getUTCDay();
    const christmasEve = date.getUTCFullYear() >= 2025 && date.getUTCMonth() === 11 && date.getUTCDate() === 24;
    if (weekday !== 0 && weekday !== 6 && !christmasEve && !isPolishHoliday(date)) days++;
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return days;
}

/** Wymiar zatwierdzonego lub oczekującego wniosku w przedziale [from, to), bez zmiany danych. */
export function getWrappedLeaveDays(request: WrappedLeaveRequest, range: WrappedRange): number {
  const storedDays = Number(request.total_days);
  const start = request.start_date;
  const end = request.end_date || start;
  if (!['approved', 'pending'].includes(request.status) || request.leave_type === 'holiday_saturday'
    || !Number.isFinite(storedDays) || storedDays <= 0
    || start > end || end < range.from || start >= range.to) return 0;

  if (request.leave_type === 'occasional_hourly' || Number(request.hours) > 0) {
    return start >= range.from && start < range.to ? storedDays : 0;
  }

  const lastInRange = new Date(`${range.to}T00:00:00Z`);
  lastInRange.setUTCDate(lastInRange.getUTCDate() - 1);
  const clippedStart = start < range.from ? range.from : start;
  const clippedEnd = end >= range.to ? lastInRange.toISOString().slice(0, 10) : end;
  const fullWorkingDays = countWorkingDays(start, end);
  if (fullWorkingDays === 0) return 0;
  const selectedWorkingDays = countWorkingDays(clippedStart, clippedEnd);
  // Zachowujemy ułamki dni, a historyczny nadmiar ponad dni robocze nie zawyża statystyk.
  const days = Math.min(storedDays, fullWorkingDays) * selectedWorkingDays / fullWorkingDays;
  return Math.round(days * 100000000) / 100000000;
}
