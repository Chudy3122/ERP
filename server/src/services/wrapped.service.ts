import { AppDataSource } from '../config/database';
import { User } from '../models/User.model';

export type WrappedPeriod = 'month' | 'year' | 'all';

export interface WrappedRankingEntry {
  user_id: string;
  first_name: string;
  last_name: string;
  department: string | null;
  avatar_url: string | null;
  value: number; // hours (work, overtime) or days (absences)
  count: number; // distinct work days / number of leave requests / number of overtime entries
}

export interface WrappedResult {
  period: WrappedPeriod;
  from: string;
  to: string;
  work: WrappedRankingEntry[];
  absences: WrappedRankingEntry[];
  overtime: WrappedRankingEntry[];
  totals: { work_hours: number; absence_days: number; overtime_hours: number };
}

const RANKING_LIMIT = 10;

// Non-admins who may also open ERP Wrapped (matched by name, case-insensitive).
// Keep in sync with WRAPPED_EXTRA_VIEWERS in client/src/components/dashboard/ErpWrappedWidget.tsx.
const EXTRA_VIEWERS: Array<[string, string]> = [
  ['krzysztof', 'lenart'],
  ['marcin', 'rokoszewski'],
];

const norm = (s: string | null | undefined) => (s || '').trim().toLowerCase();

export async function canViewWrapped(userId: string, role: string): Promise<boolean> {
  if (role === 'admin') return true;
  const user = await AppDataSource.getRepository(User).findOne({
    where: { id: userId },
    select: ['id', 'first_name', 'last_name', 'is_active'],
  });
  if (!user || !user.is_active) return false;
  return EXTRA_VIEWERS.some(([first, last]) => norm(user.first_name) === first && norm(user.last_name) === last);
}

// People left out of the rankings and team totals (matched by name, case-insensitive).
const EXCLUDED_USERS: Array<[string, string]> = [['marcin', 'rokoszewski']];

// SQL condition on the joined `users u`: active and not excluded. Values are constants, not user input.
const INCLUDED_USER = [
  'u.is_active = true',
  ...EXCLUDED_USERS.map(
    ([first, last]) => `NOT (LOWER(TRIM(u.first_name)) = '${first}' AND LOWER(TRIM(u.last_name)) = '${last}')`
  ),
].join(' AND ');

// Year-end feature: switches off at 2027-01-01 00:00 Polish time (23:00 UTC on 31 Dec).
const WRAPPED_ACTIVE_UNTIL_UTC = Date.UTC(2026, 11, 31, 23, 0, 0);

export function isWrappedActive(now = new Date()): boolean {
  return now.getTime() < WRAPPED_ACTIVE_UNTIL_UTC;
}

function toDateString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** [from, to) range for the period, as YYYY-MM-DD strings. */
function getRange(period: WrappedPeriod, now = new Date()): { from: string; to: string } {
  if (period === 'month') {
    return {
      from: toDateString(new Date(now.getFullYear(), now.getMonth(), 1)),
      to: toDateString(new Date(now.getFullYear(), now.getMonth() + 1, 1)),
    };
  }
  if (period === 'year') {
    return {
      from: toDateString(new Date(now.getFullYear(), 0, 1)),
      to: toDateString(new Date(now.getFullYear() + 1, 0, 1)),
    };
  }
  // "All time" still ends with the current year, so absences already booked for next year don't count.
  return { from: '1970-01-01', to: toDateString(new Date(now.getFullYear() + 1, 0, 1)) };
}

function mapRows(rows: any[]): WrappedRankingEntry[] {
  return rows.map((r) => ({
    user_id: r.user_id,
    first_name: r.first_name,
    last_name: r.last_name,
    department: r.department ?? null,
    avatar_url: r.avatar_url ?? null,
    value: Math.round(Number(r.value || 0) * 100) / 100,
    count: Number(r.count || 0),
  }));
}

class WrappedService {
  async getWrapped(period: WrappedPeriod): Promise<WrappedResult> {
    const { from, to } = getRange(period);
    const params = [from, to, RANKING_LIMIT];

    // Hours actually clocked in the time-tracking module (finished segments only).
    const workRows = await AppDataSource.query(
      `SELECT te.user_id, u.first_name, u.last_name, u.department, u.avatar_url,
              SUM(COALESCE(te.duration_minutes, 0)) / 60.0 AS value,
              COUNT(DISTINCT DATE(te.clock_in)) AS count
         FROM time_entries te
         JOIN users u ON u.id = te.user_id
        WHERE ${INCLUDED_USER}
          AND te.clock_out IS NOT NULL
          AND te.status <> 'rejected'
          AND te.clock_in >= $1::timestamp
          AND te.clock_in < $2::timestamp
        GROUP BY te.user_id, u.first_name, u.last_name, u.department, u.avatar_url
       HAVING SUM(COALESCE(te.duration_minutes, 0)) > 0
        ORDER BY value DESC
        LIMIT $3::int`,
      params
    );

    // Approved absences of every type (remote work included).
    const absenceRows = await AppDataSource.query(
      `SELECT lr.user_id, u.first_name, u.last_name, u.department, u.avatar_url,
              SUM(lr.total_days) AS value,
              COUNT(*) AS count
         FROM leave_requests lr
         JOIN users u ON u.id = lr.user_id
        WHERE ${INCLUDED_USER}
          AND lr.status IN ('approved', 'pending')
          AND lr.start_date >= $1::date
          AND lr.start_date < $2::date
        GROUP BY lr.user_id, u.first_name, u.last_name, u.department, u.avatar_url
       HAVING SUM(lr.total_days) > 0
        ORDER BY value DESC
        LIMIT $3::int`,
      params
    );

    // Logged overtime (work logs of type 'overtime').
    const overtimeRows = await AppDataSource.query(
      `SELECT wl.user_id, u.first_name, u.last_name, u.department, u.avatar_url,
              SUM(wl.hours) AS value,
              COUNT(*) AS count
         FROM work_logs wl
         JOIN users u ON u.id = wl.user_id
        WHERE ${INCLUDED_USER}
          AND wl.work_type = 'overtime'
          AND wl.work_date >= $1::date
          AND wl.work_date < $2::date
        GROUP BY wl.user_id, u.first_name, u.last_name, u.department, u.avatar_url
       HAVING SUM(wl.hours) > 0
        ORDER BY value DESC
        LIMIT $3::int`,
      params
    );

    const [totals] = await AppDataSource.query(
      `SELECT
         (SELECT COALESCE(SUM(te.duration_minutes), 0) / 60.0
            FROM time_entries te JOIN users u ON u.id = te.user_id
           WHERE ${INCLUDED_USER} AND te.clock_out IS NOT NULL AND te.status <> 'rejected'
             AND te.clock_in >= $1::timestamp AND te.clock_in < $2::timestamp) AS work_hours,
         (SELECT COALESCE(SUM(lr.total_days), 0)
            FROM leave_requests lr JOIN users u ON u.id = lr.user_id
           WHERE ${INCLUDED_USER} AND lr.status IN ('approved', 'pending')
             AND lr.start_date >= $1::date AND lr.start_date < $2::date) AS absence_days,
         (SELECT COALESCE(SUM(wl.hours), 0)
            FROM work_logs wl JOIN users u ON u.id = wl.user_id
           WHERE ${INCLUDED_USER} AND wl.work_type = 'overtime'
             AND wl.work_date >= $1::date AND wl.work_date < $2::date) AS overtime_hours`,
      [from, to]
    );

    return {
      period,
      from,
      to,
      work: mapRows(workRows),
      absences: mapRows(absenceRows),
      overtime: mapRows(overtimeRows),
      totals: {
        work_hours: Math.round(Number(totals?.work_hours || 0) * 10) / 10,
        absence_days: Math.round(Number(totals?.absence_days || 0) * 10) / 10,
        overtime_hours: Math.round(Number(totals?.overtime_hours || 0) * 10) / 10,
      },
    };
  }
}

export const wrappedService = new WrappedService();
