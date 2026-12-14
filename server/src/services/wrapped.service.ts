import { AppDataSource } from '../config/database';
import { User } from '../models/User.model';
import { getWrappedRange } from '../utils/wrapped';
import type { WrappedPeriod } from '../utils/wrapped';

export type { WrappedPeriod } from '../utils/wrapped';

export type WrappedCategory = 'work' | 'early_bird' | 'attendance' | 'overtime' | 'projects' | 'chat';

export interface WrappedRankingEntry {
  user_id: string;
  first_name: string;
  last_name: string;
  department: string | null;
  avatar_url: string | null;
  // work/overtime: hours · early_bird: average start hour (7.25 = 7:15) · attendance: days · projects: projects · chat: messages
  value: number;
  // work/early_bird: days at work · attendance: hours worked · overtime: entries · projects: founded · chat: active days
  count: number;
}

export interface WrappedResult {
  period: WrappedPeriod;
  from: string;
  to: string;
  work: WrappedRankingEntry[];
  early_bird: WrappedRankingEntry[];
  attendance: WrappedRankingEntry[];
  overtime: WrappedRankingEntry[];
  projects: WrappedRankingEntry[];
  chat: WrappedRankingEntry[];
  totals: { work_hours: number; overtime_hours: number; messages: number };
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
const EXCLUDED_USERS: Array<[string, string]> = [
  ['marcin', 'rokoszewski'],
  ['test', 'user'], // test account
];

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


// time_entries / messages store UTC wall-clock time in `timestamp` columns (the server runs in UTC).
const localTime = (col: string) => `((${col} AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Warsaw')`;
const TE_LOCAL = localTime('te.clock_in');
const MSG_LOCAL = localTime('m.created_at');

// Finished, non-rejected time entries of included users inside [$1, $2).
const TE_WHERE = `${INCLUDED_USER}
          AND te.clock_out IS NOT NULL
          AND te.status <> 'rejected'
          AND ${TE_LOCAL} >= $1::timestamp
          AND ${TE_LOCAL} < $2::timestamp`;

// Żelazna obecność: a day counts only if at least this many minutes were worked that day.
const MIN_ATTENDANCE_MINUTES = 180;

const USER_COLS ='u.first_name, u.last_name, u.department, u.avatar_url';

export class WrappedService {
  constructor(private readonly clock: () => Date = () => new Date()) {}

  async getWrapped(period: WrappedPeriod): Promise<WrappedResult> {
    // Always inside 2026 (see utils/wrapped.ts); the month follows Warsaw time.
    const { from, to } = getWrappedRange(period, this.clock());
    const params = [from, to, RANKING_LIMIT];
    // Early bird needs enough days to be fair: a single 6:00 start shouldn't win the year.
    const minDays = period === 'month' ? 5 : 10;

    // Najbardziej pracowity: hours clocked in time tracking.
    const work = AppDataSource.query(
      `SELECT te.user_id, ${USER_COLS},
              SUM(COALESCE(te.duration_minutes, 0)) / 60.0 AS value,
              COUNT(DISTINCT DATE(${TE_LOCAL})) AS count
         FROM time_entries te JOIN users u ON u.id = te.user_id
        WHERE ${TE_WHERE}
        GROUP BY te.user_id, ${USER_COLS}
       HAVING SUM(COALESCE(te.duration_minutes, 0)) > 0
        ORDER BY value DESC
        LIMIT $3::int`,
      params
    );

    // Ranny ptaszek: earliest average first clock-in of the day (manual entries don't count).
    const earlyBird = AppDataSource.query(
      `WITH first_in AS (
         SELECT te.user_id, DATE(${TE_LOCAL}) AS day, MIN(${TE_LOCAL}::time) AS start_time
           FROM time_entries te JOIN users u ON u.id = te.user_id
          WHERE ${TE_WHERE} AND te.is_manual = false
          GROUP BY te.user_id, DATE(${TE_LOCAL})
       )
       SELECT f.user_id, ${USER_COLS},
              AVG(EXTRACT(EPOCH FROM f.start_time)) / 3600.0 AS value,
              COUNT(*) AS count
         FROM first_in f JOIN users u ON u.id = f.user_id
        GROUP BY f.user_id, ${USER_COLS}
       HAVING COUNT(*) >= $4::int
        ORDER BY value ASC
        LIMIT $3::int`,
      [...params, minDays]
    );

    // Żelazna obecność: days at work, counting only days with at least 3 hours worked in total.
    const attendance = AppDataSource.query(
      `WITH per_day AS (
         SELECT te.user_id, DATE(${TE_LOCAL}) AS day, SUM(COALESCE(te.duration_minutes, 0)) AS minutes
           FROM time_entries te JOIN users u ON u.id = te.user_id
          WHERE ${TE_WHERE}
          GROUP BY te.user_id, DATE(${TE_LOCAL})
       )
       SELECT d.user_id, ${USER_COLS},
              COUNT(*) FILTER (WHERE d.minutes >= $4::int) AS value,
              ROUND(SUM(d.minutes) FILTER (WHERE d.minutes >= $4::int) / 60.0) AS count
         FROM per_day d JOIN users u ON u.id = d.user_id
        GROUP BY d.user_id, ${USER_COLS}
       HAVING COUNT(*) FILTER (WHERE d.minutes >= $4::int) > 0
        ORDER BY value DESC, count DESC
        LIMIT $3::int`,
      [...params, MIN_ATTENDANCE_MINUTES]
    );

    // Zawsze o krok dalej: logged overtime.
    const overtime = AppDataSource.query(
      `SELECT wl.user_id, ${USER_COLS},
              SUM(wl.hours) AS value,
              COUNT(*) AS count
         FROM work_logs wl JOIN users u ON u.id = wl.user_id
        WHERE ${INCLUDED_USER}
          AND wl.work_type = 'overtime'
          AND wl.work_date >= $1::date
          AND wl.work_date < $2::date
        GROUP BY wl.user_id, ${USER_COLS}
       HAVING SUM(wl.hours) > 0
        ORDER BY value DESC
        LIMIT $3::int`,
      params
    );

    // Człowiek wielu projektów: projects the person took part in during the period (member or manager;
    // observers and cancelled projects don't count). `count` = projects they founded in the period.
    const projects = AppDataSource.query(
      `WITH involvement AS (
         SELECT pm.user_id, pm.project_id
           FROM project_members pm JOIN projects p ON p.id = pm.project_id
          WHERE pm.role <> 'observer'
            AND p.status <> 'cancelled'
            AND pm.joined_at < $2::timestamp
            AND (pm.left_at IS NULL OR pm.left_at >= $1::timestamp)
         UNION
         SELECT p.manager_id AS user_id, p.id AS project_id
           FROM projects p
          WHERE p.manager_id IS NOT NULL
            AND p.status <> 'cancelled'
            AND p.created_at < $2::timestamp
       )
       SELECT i.user_id, ${USER_COLS},
              COUNT(DISTINCT i.project_id) AS value,
              (SELECT COUNT(*) FROM projects pc
                WHERE pc.created_by = i.user_id AND pc.status <> 'cancelled'
                  AND pc.created_at >= $1::timestamp AND pc.created_at < $2::timestamp) AS count
         FROM involvement i JOIN users u ON u.id = i.user_id
        WHERE ${INCLUDED_USER}
        GROUP BY i.user_id, ${USER_COLS}
        ORDER BY value DESC, count DESC
        LIMIT $3::int`,
      params
    );

    // Dusza zespołu: chat messages sent (no system or deleted messages).
    const chat = AppDataSource.query(
      `SELECT m.sender_id AS user_id, ${USER_COLS},
              COUNT(*) AS value,
              COUNT(DISTINCT DATE(${MSG_LOCAL})) AS count
         FROM messages m JOIN users u ON u.id = m.sender_id
        WHERE ${INCLUDED_USER}
          AND m.is_deleted = false
          AND m.message_type <> 'system'
          AND ${MSG_LOCAL} >= $1::timestamp
          AND ${MSG_LOCAL} < $2::timestamp
        GROUP BY m.sender_id, ${USER_COLS}
        ORDER BY value DESC
        LIMIT $3::int`,
      params
    );

    const totals = AppDataSource.query(
      `SELECT
         (SELECT COALESCE(SUM(te.duration_minutes), 0) / 60.0
            FROM time_entries te JOIN users u ON u.id = te.user_id
           WHERE ${TE_WHERE}) AS work_hours,
         (SELECT COALESCE(SUM(wl.hours), 0)
            FROM work_logs wl JOIN users u ON u.id = wl.user_id
           WHERE ${INCLUDED_USER} AND wl.work_type = 'overtime'
             AND wl.work_date >= $1::date AND wl.work_date < $2::date) AS overtime_hours,
         (SELECT COUNT(*)
            FROM messages m JOIN users u ON u.id = m.sender_id
           WHERE ${INCLUDED_USER} AND m.is_deleted = false AND m.message_type <> 'system'
             AND ${MSG_LOCAL} >= $1::timestamp AND ${MSG_LOCAL} < $2::timestamp) AS messages`,
      [from, to]
    );

    const [workRows, earlyRows, attendanceRows, overtimeRows, projectRows, chatRows, [totalsRow]] = await Promise.all([
      work,
      earlyBird,
      attendance,
      overtime,
      projects,
      chat,
      totals,
    ]);

    return {
      period,
      from,
      to,
      work: mapRows(workRows),
      early_bird: mapRows(earlyRows),
      attendance: mapRows(attendanceRows),
      overtime: mapRows(overtimeRows),
      projects: mapRows(projectRows),
      chat: mapRows(chatRows),
      totals: {
        work_hours: Math.round(Number(totalsRow?.work_hours || 0) * 10) / 10,
        overtime_hours: Math.round(Number(totalsRow?.overtime_hours || 0) * 10) / 10,
        messages: Number(totalsRow?.messages || 0),
      },
    };
  }
}

export const wrappedService = new WrappedService();
