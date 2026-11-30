import type { LeaveRequest } from '../models/LeaveRequest.model';
import { LeaveType } from '../models/LeaveRequest.model';
import { isPolishHoliday } from './polishHolidays';
import { leaveDateKey } from './leaveYearAccounting';

export type ScheduleChange = {
  user_id: string; effective_from: string; previous_hours: number; hours_per_day: number;
};
export const roundLeaveDays = (value: number) => Math.round(value * 100000000) / 100000000;
export const warsawDateKey = (date: Date) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);

export function getScheduledHours(changes: ScheduleChange[], date: string, fallback: number): number {
  const ordered = [...changes].sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  let hours = Number(ordered[0]?.previous_hours ?? fallback);
  for (const change of ordered) {
    if (change.effective_from > date) break;
    hours = Number(change.hours_per_day);
  }
  return hours;
}

export function getLeaveHoursInYear(
  request: Pick<LeaveRequest, 'start_date' | 'end_date' | 'total_days' | 'leave_type' | 'hours'>,
  year: number, hoursOn: (date: string) => number,
): number {
  const start = leaveDateKey(request.start_date);
  const end = leaveDateKey(request.end_date || request.start_date);
  if (end < `${year}-01-01` || start > `${year}-12-31`) return 0;
  if (request.leave_type === LeaveType.OCCASIONAL_HOURLY || Number(request.hours) > 0) {
    return start.slice(0, 4) === String(year)
      ? Number(request.hours) || Number(request.total_days) * hoursOn(start) : 0;
  }
  const current = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  let days = 0;
  let hours = 0;
  while (current <= last) {
    const weekday = current.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !isPolishHoliday(current)) {
      days++;
      const date = leaveDateKey(current);
      if (current.getUTCFullYear() === year) hours += hoursOn(date);
    }
    current.setUTCDate(current.getUTCDate() + 1);
  }
  // Zachowujemy zapisany wymiar (np. pół dnia), nie zmieniamy historycznych wniosków.
  return roundLeaveDays(days > 0 ? hours * Number(request.total_days) / days
    : start.slice(0, 4) === String(year) ? Number(request.total_days) * hoursOn(start) : 0);
}

export function resolveWorkingHours(hours: number | undefined, fraction: string | null | undefined, current: number) {
  if (hours !== undefined) {
    if (!Number.isFinite(hours) || hours < 0.01 || hours > 24 || Math.abs(hours * 100 - Math.round(hours * 100)) > 0.000001) {
      throw new Error('Podaj dzienny wymiar pracy od 0,01 do 24 godzin, z dokładnością do dwóch miejsc po przecinku.');
    }
    if (fraction && Math.abs(resolveWorkingHours(undefined, fraction, current) - hours) > 0.001) {
      throw new Error('Wymiar godzin i podany etat są ze sobą sprzeczne.');
    }
    return hours;
  }
  if (fraction == null || fraction.trim() === '') return Number(current);
  const parts = fraction.trim().replace(',', '.').split('/').map(Number);
  const value = parts.length === 1 ? parts[0] : parts.length === 2 && parts[1] > 0 ? parts[0] / parts[1] : NaN;
  if (!Number.isFinite(value) || value <= 0 || value > 3) throw new Error('Podaj prawidłowy etat, np. 1 lub 7/8.');
  return resolveWorkingHours(Math.round(8 * value * 100) / 100, undefined, current);
}

export function employmentFractionForHours(hours: number): string {
  const numerator = Math.round(hours * 100);
  const denominator = 800;
  const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
  const divisor = gcd(numerator, denominator);
  return numerator === denominator ? '1' : `${numerator / divisor}/${denominator / divisor}`;
}
