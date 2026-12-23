import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test, TestContext } from 'node:test';
import { AppDataSource } from '../config/database';
import { WrappedService, isWrappedActive } from './wrapped.service';
import { getWrappedLeaveDays, getWrappedRange } from '../utils/wrapped';
import type { WrappedLeaveRequest, WrappedPeriod } from '../utils/wrapped';

const yearRange = { from: '2026-01-01', to: '2027-01-01' };
const december = { from: '2026-12-01', to: '2027-01-01' };
const november = { from: '2026-11-01', to: '2026-12-01' };
const leave = (patch: Partial<WrappedLeaveRequest> = {}): WrappedLeaveRequest => ({
  start_date: '2026-12-07', end_date: '2026-12-08', total_days: 2,
  leave_type: 'vacation', status: 'approved', ...patch,
});

test('rok i całość Wrapped obejmują cały i wyłącznie 2026, niezależnie od daty serwera', () => {
  for (const date of ['2025-12-31T23:30:00Z', '2026-12-10T10:00:00Z', '2027-01-05T10:00:00Z']) {
    for (const period of ['year', 'all'] as const) {
      assert.deepEqual(getWrappedRange(period, new Date(date)), yearRange);
    }
  }
});

test('miesiąc pozostaje w 2026 i zmienia się zgodnie z czasem warszawskim', () => {
  assert.deepEqual(getWrappedRange('month', new Date('2026-11-30T22:59:59Z')), november);
  assert.deepEqual(getWrappedRange('month', new Date('2026-11-30T23:00:00Z')), december);
  assert.deepEqual(getWrappedRange('month', new Date('2027-06-10T10:00:00Z')), {
    from: '2026-06-01', to: '2026-07-01',
  });
});

test('liczą się zatwierdzone i oczekujące wnioski, bez odrzuconych i anulowanych', () => {
  for (const status of ['approved', 'pending']) {
    assert.equal(getWrappedLeaveDays(leave({ status }), yearRange), 2);
  }
  for (const status of ['rejected', 'cancelled', '', 'unknown']) {
    assert.equal(getWrappedLeaveDays(leave({ status }), yearRange), 0);
  }
});

test('dzień wolny za święto w sobotę nie liczy się w Wrapped, niezależnie od statusu i zakresu', () => {
  for (const status of ['approved', 'pending']) {
    const request = leave({ leave_type: 'holiday_saturday', status });
    for (const range of [yearRange, december]) {
      assert.equal(getWrappedLeaveDays(request, range), 0);
      assert.equal(getWrappedLeaveDays({ ...request, hours: 1 }, range), 0);
    }
  }
});

test('wniosek rozpoczęty w 2025 uwzględnia tylko dni przypadające na 2026', () => {
  const request = leave({ start_date: '2025-12-29', end_date: '2026-01-07', total_days: 6 });
  assert.equal(getWrappedLeaveDays(request, yearRange), 3);
  assert.equal(getWrappedLeaveDays(request, december), 0);
});

test('wniosek kończący się w 2027 nie dodaje styczniowych dni do 2026', () => {
  for (const status of ['approved', 'pending']) {
    const request = leave({ start_date: '2026-12-28', end_date: '2027-01-08', total_days: 8, status });
    assert.equal(getWrappedLeaveDays(request, yearRange), 4);
    assert.equal(getWrappedLeaveDays(request, december), 4);
    assert.equal(getWrappedLeaveDays(leave({ start_date: '2027-01-04', end_date: '2027-01-08', total_days: 5, status }), yearRange), 0);
    assert.equal(getWrappedLeaveDays(leave({ start_date: '2025-12-29', end_date: '2025-12-31', total_days: 3, status }), yearRange), 0);
  }
});

test('wniosek na przełomie miesięcy jest dzielony i nie znika przez datę rozpoczęcia', () => {
  for (const status of ['approved', 'pending']) {
    const request = leave({ start_date: '2026-11-30', end_date: '2026-12-04', total_days: 5, status });
    assert.equal(getWrappedLeaveDays(request, november), 1);
    assert.equal(getWrappedLeaveDays(request, december), 4);
    assert.equal(getWrappedLeaveDays(request, yearRange), 5);
  }
});

test('weekendy i święta nie powiększają przyciętego wniosku, także Wigilia', () => {
  const request = leave({ start_date: '2026-12-23', end_date: '2027-01-04', total_days: 7 });
  assert.equal(getWrappedLeaveDays(request, december), 5);
  assert.equal(getWrappedLeaveDays(request, yearRange), 5);
  assert.equal(getWrappedLeaveDays(leave({ start_date: '2026-12-26', end_date: '2026-12-27' }), december), 0);
  assert.equal(getWrappedLeaveDays(leave({ start_date: '2025-12-31', end_date: '2026-01-01', total_days: 1 }), yearRange), 0);
});

test('ułamki dni są zachowane i nie dublują się pomiędzy miesiącami', () => {
  const request = leave({ start_date: '2026-11-30', end_date: '2026-12-01', total_days: 1.5 });
  assert.equal(getWrappedLeaveDays(request, november), 0.75);
  assert.equal(getWrappedLeaveDays(request, december), 0.75);
  assert.equal(getWrappedLeaveDays(request, yearRange), 1.5);
  assert.equal(getWrappedLeaveDays(leave({ total_days: 0.5 }), yearRange), 0.5);
});

test('wniosek godzinowy zachowuje zapisany ułamek i nie trafia do innego roku', () => {
  const request = leave({ start_date: '2026-12-07', end_date: '2026-12-07',
    total_days: 0.125, hours: 1, leave_type: 'occasional_hourly' });
  assert.equal(getWrappedLeaveDays(request, december), 0.125);
  assert.equal(getWrappedLeaveDays({ ...request, start_date: '2027-01-04', end_date: '2027-01-04' }, yearRange), 0);
});

test('wyliczenie nie modyfikuje zapisanych dat, statusów ani wymiaru wniosków', () => {
  const request = Object.freeze(leave({ start_date: '2026-12-28', end_date: '2027-01-08', total_days: 8 }));
  const before = structuredClone(request);
  assert.equal(getWrappedLeaveDays(request, yearRange), 4);
  assert.deepEqual(request, before);
  for (const total_days of [0, -1, NaN, Infinity, 'invalid']) {
    assert.equal(getWrappedLeaveDays(leave({ total_days }), yearRange), 0);
  }
});

type RankingRow = {
  user_id: string; first_name: string; last_name: string; department: string | null; avatar_url: string | null;
  value: string | number; count: string | number;
};
const rankingRow = (id: string, value: number, count: number): RankingRow => ({
  user_id: id, first_name: 'Jan', last_name: id, department: null, avatar_url: null,
  value: String(value), count: String(count),
});

interface FixtureRows {
  work?: RankingRow[]; early?: RankingRow[]; attendance?: RankingRow[]; overtime?: RankingRow[];
  projects?: RankingRow[]; chat?: RankingRow[];
}

function fixture(t: TestContext, rows: FixtureRows = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('AS work_hours')) return [{ work_hours: '100', overtime_hours: '2.5', messages: '321' }];
    if (sql.includes('WITH first_in')) return rows.early ?? [];
    if (sql.includes('FROM project_members pm')) return rows.projects ?? [];
    if (sql.includes('FROM messages m')) return rows.chat ?? [];
    if (sql.includes('FROM work_logs wl')) return rows.overtime ?? [];
    if (sql.includes('ORDER BY value DESC, count DESC')) return rows.attendance ?? [];
    if (sql.includes('FROM time_entries te')) return rows.work ?? [];
    throw new Error('Nieoczekiwane zapytanie testowe');
  };
  // Zastępujemy całą warstwę SQL; testy nie otwierają połączenia z bazą.
  t.mock.method(AppDataSource, 'query', query as typeof AppDataSource.query);
  return { calls, service: new WrappedService(() => new Date('2026-12-10T10:00:00Z')) };
}

test('wynik zawiera sześć kategorii i sumy zespołu, bez nieobecności', async t => {
  const f = fixture(t, {
    work: [rankingRow('anna', 160.5, 20)],
    early: [rankingRow('jan', 7.25, 12)],
    attendance: [rankingRow('ola', 21, 168)],
    overtime: [rankingRow('piotr', 12, 4)],
    projects: [rankingRow('kasia', 7, 0)],
    chat: [rankingRow('ewa', 540, 19)],
  });
  const result = await f.service.getWrapped('year');
  const pick = (rows: typeof result.work) => rows.map(row => ({ id: row.user_id, value: row.value, count: row.count }));
  assert.deepEqual(pick(result.work), [{ id: 'anna', value: 160.5, count: 20 }]);
  assert.deepEqual(pick(result.early_bird), [{ id: 'jan', value: 7.25, count: 12 }]);
  assert.deepEqual(pick(result.attendance), [{ id: 'ola', value: 21, count: 168 }]);
  assert.deepEqual(pick(result.overtime), [{ id: 'piotr', value: 12, count: 4 }]);
  assert.deepEqual(pick(result.projects), [{ id: 'kasia', value: 7, count: 0 }]);
  assert.deepEqual(pick(result.chat), [{ id: 'ewa', value: 540, count: 19 }]);
  assert.deepEqual(result.totals, { work_hours: 100, overtime_hours: 2.5, messages: 321 });
  assert(!('absences' in result));
  assert(f.calls.every(call => !call.sql.includes('leave_requests')));
});

test('ranny ptaszek: najwcześniejszy średni start, bez wpisów ręcznych i z minimalną liczbą dni', async t => {
  const f = fixture(t);
  for (const [period, minDays] of [['month', 5], ['year', 10], ['all', 10]] as const) {
    f.calls.length = 0;
    await f.service.getWrapped(period);
    const query = f.calls.find(call => call.sql.includes('WITH first_in'))!;
    assert.match(query.sql, /ORDER BY value ASC/);
    assert.match(query.sql, /te\.is_manual = false/);
    assert.match(query.sql, /HAVING COUNT\(\*\) >= \$4::int/);
    assert.equal(query.params[3], minDays);
  }
});

test('żelazna obecność liczy tylko dni, w których przepracowano łącznie co najmniej 3 godziny', async t => {
  const f = fixture(t);
  await f.service.getWrapped('year');
  const query = f.calls.find(call => call.sql.includes('WITH per_day'))!;
  assert.match(query.sql, /SUM\(COALESCE\(te\.duration_minutes, 0\)\) AS minutes/);
  assert.match(query.sql, /COUNT\(\*\) FILTER \(WHERE d\.minutes >= \$4::int\) AS value/);
  assert.equal(query.params[3], 180);
});

test('Wrapped pomija oznaczone automatyczne zakończenia po 12h we wszystkich statystykach ewidencji i zakresach', async t => {
  const f = fixture(t);
  for (const period of ['month', 'year', 'all'] as const) {
    f.calls.length = 0;
    await f.service.getWrapped(period);
    const timeQueries = f.calls.filter(call => call.sql.includes('FROM time_entries te'));
    assert.equal(timeQueries.length, 4); // godziny, ranny ptaszek, obecność i suma zespołu
    for (const { sql } of timeQueries) {
      assert.match(sql, /AND COALESCE\(TRIM\(te\.notes\), ''\) NOT IN \(\s*'Automatyczne zakończenie pracy po 12h',\s*'Auto-zakończono po 12h pracy'\s*\)/);
    }
  }
});

test('wykluczenie zależy tylko od oznaczenia 12h, bez odcinania ręcznych wpisów lub innych limitów', async t => {
  const f = fixture(t);
  await f.service.getWrapped('year');
  const work = f.calls.find(call => call.sql.includes('FROM time_entries te') && call.sql.includes('SUM(COALESCE(te.duration_minutes, 0)) / 60.0 AS value'))!;
  const predicate = work.sql.match(/COALESCE\(TRIM\(te\.notes\), ''\) NOT IN \(([^)]+)\)/)![1];
  const labels = [...predicate.matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(labels, ['Automatyczne zakończenie pracy po 12h', 'Auto-zakończono po 12h pracy']);
  assert.doesNotMatch(work.sql, /te\.duration_minutes\s*(?:<|<=|=|!=|<>)\s*720\b|te\.is_manual/);
  assert.match(work.sql, /SUM\(COALESCE\(te\.duration_minutes, 0\)\)/);
  // COALESCE zachowuje wpisy bez opisu; osobno zgłoszone nadgodziny są niezmienione.
  for (const call of f.calls.filter(call => !call.sql.includes('FROM time_entries te'))) {
    assert.doesNotMatch(call.sql, /Automatyczne zakończenie|Auto-zakończono|te\.notes/);
  }
  const totals = f.calls.find(call => call.sql.includes('AS work_hours'))!;
  assert.doesNotMatch(totals.sql.split(') AS work_hours,')[1], /te\.notes/);
});

test('projekty: tylko obecne członkostwa, bez historycznych przypisań i samego autorstwa lub pola kierownika', async t => {
  const f = fixture(t);
  for (const period of ['month', 'year', 'all'] as const) {
    f.calls.length = 0;
    await f.service.getWrapped(period);
    const query = f.calls.find(call => call.sql.includes('FROM project_members pm'))!;
    assert.match(query.sql, /pm\.role <> 'observer'/);
    assert.match(query.sql, /p\.status <> 'cancelled'/);
    assert.match(query.sql, /pm\.left_at IS NULL/);
    assert.match(query.sql, /pm\.joined_at < \$1::timestamp/);
    assert.match(query.sql, /COUNT\(DISTINCT pm\.project_id\) AS value/);
    assert.match(query.sql, /0 AS count/);
    assert.match(query.sql, /LIMIT \$2::int/);
    assert.doesNotMatch(query.sql, /left_at >=|manager_id|created_by|UNION/);
    assert.deepEqual(query.params, [yearRange.to, 10]);
  }
});

test('czas z ewidencji i czatu liczony jest w strefie warszawskiej, czat bez wiadomości systemowych i usuniętych', async t => {
  const f = fixture(t);
  await f.service.getWrapped('month');
  const timeQueries = f.calls.filter(call => call.sql.includes('FROM time_entries te'));
  assert(timeQueries.length >= 3);
  for (const call of timeQueries) assert.match(call.sql, /AT TIME ZONE 'Europe\/Warsaw'/);
  const chat = f.calls.find(call => call.sql.includes('FROM messages m') && !call.sql.includes('AS work_hours'))!;
  assert.match(chat.sql, /m\.is_deleted = false/);
  assert.match(chat.sql, /m\.message_type <> 'system'/);
  assert.match(chat.sql, /AT TIME ZONE 'Europe\/Warsaw'/);
});

test('każde zapytanie wyklucza nieaktywnych, Marcina Rokoszewskiego i konto testowe, a zakres SQL pozostaje w 2026', async t => {
  const f = fixture(t);
  for (const period of ['month', 'year', 'all'] as WrappedPeriod[]) {
    const result = await f.service.getWrapped(period);
    assert.equal(result.from, period === 'month' ? december.from : yearRange.from);
    assert.equal(result.to, yearRange.to);
  }
  assert.equal(f.calls.length, 21);
  for (const call of f.calls) {
    assert.match(call.sql, /^(SELECT|WITH)\b/);
    assert.match(call.sql, /u\.is_active = true/);
    assert.match(call.sql, /NOT \(LOWER\(TRIM\(u\.first_name\)\) = 'marcin'/);
    assert.match(call.sql, /NOT \(LOWER\(TRIM\(u\.first_name\)\) = 'test' AND LOWER\(TRIM\(u\.last_name\)\) = 'user'\)/);
    if (call.sql.includes('FROM project_members pm')) {
      assert.deepEqual(call.params, ['2027-01-01', 10]);
    } else {
      assert(['2026-01-01', '2026-12-01'].includes(String(call.params[0])));
      assert.equal(call.params[1], '2027-01-01');
    }
  }
});

test('termin wyłączenia Wrapped pozostaje początkiem 2027 w Polsce', () => {
  assert.equal(isWrappedActive(new Date('2026-12-31T22:59:59Z')), true);
  assert.equal(isWrappedActive(new Date('2026-12-31T23:00:00Z')), false);
});
