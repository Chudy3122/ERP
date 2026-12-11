import { AppDataSource } from '../config/database';
import { User } from '../models/User.model';
import { getWrappedLeaveDays, getWrappedRange } from '../utils/wrapped';
import type { WrappedLeaveRequest, WrappedPeriod } from '../utils/wrapped';

export type { WrappedPeriod } from '../utils/wrapped';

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

type WrappedAbsenceRow = WrappedLeaveRequest & Omit<WrappedRankingEntry, 'value' | 'count'> & {
  reason: string | null;
};

export class WrappedService {
  constructor(private readonly clock: () => Date = () => new Date()) {}

  async getWrapped(period: WrappedPeriod): Promise<WrappedResult> {
    const range = getWrappedRange(period, this.clock());
    const { from, to } = range;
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

    // Odczytujemy zatwierdzone i oczekujące wnioski nachodzące na zakres; daty bez konwersji strefy.
    const absenceRows = await AppDataSource.query(
      `SELECT lr.user_id, u.first_name, u.last_name, u.department, u.avatar_url,
              lr.start_date::text AS start_date, lr.end_date::text AS end_date,
              lr.total_days, lr.status, lr.leave_type, lr.hours, lr.reason
         FROM leave_requests lr
         JOIN users u ON u.id = lr.user_id
        WHERE ${INCLUDED_USER}
          AND lr.status IN ('approved', 'pending')
          AND lr.leave_type <> 'holiday_saturday'
          AND lr.end_date >= $1::date
          AND lr.start_date < $2::date`,
      [from, to]
    ) as WrappedAbsenceRow[];
    const absenceByUser = new Map<string, WrappedRankingEntry>();
    let absenceDays = 0;
    for (const row of absenceRows) {
      // Wskazane późniejsze przyjście z CTB nie jest całodniową nieobecnością we Wrapped.
      if (row.leave_type === 'other' && norm(row.first_name) === 'andrzej' && norm(row.last_name) === 'kuśnierz'
        && norm(row.reason).replace(/\s+/g, ' ')
          === 'urlop nieoficjalny, do wykorzystania z ctb (3h) - późniejsze przyjście do pracy.') continue;
      const days = getWrappedLeaveDays(row, range);
      if (days <= 0) continue;
      const entry = absenceByUser.get(row.user_id) || {
        user_id: row.user_id, first_name: row.first_name, last_name: row.last_name,
        department: row.department, avatar_url: row.avatar_url, value: 0, count: 0,
      };
      entry.value += days;
      entry.count++;
      absenceByUser.set(row.user_id, entry);
      absenceDays += days;
    }
    const absenceRanking = [...absenceByUser.values()].sort((a, b) => b.value - a.value
      || a.last_name.localeCompare(b.last_name, 'pl') || a.first_name.localeCompare(b.first_name, 'pl')
      || a.user_id.localeCompare(b.user_id));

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
      absences: mapRows(absenceRanking.slice(0, RANKING_LIMIT)),
      overtime: mapRows(overtimeRows),
      totals: {
        work_hours: Math.round(Number(totals?.work_hours || 0) * 10) / 10,
        absence_days: Math.round(absenceDays * 10) / 10,
        overtime_hours: Math.round(Number(totals?.overtime_hours || 0) * 10) / 10,
      },
    };
  }
}

export const wrappedService = new WrappedService();
