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

type AbsenceRow = WrappedLeaveRequest & {
  user_id: string; first_name: string; last_name: string; department: string | null; avatar_url: string | null;
  reason: string | null;
};
const absenceRow = (id: string, patch: Partial<AbsenceRow> = {}): AbsenceRow => ({
  ...leave(), user_id: id, first_name: 'Jan', last_name: id, department: null, avatar_url: null, reason: null, ...patch,
});

function fixture(t: TestContext, rows: AbsenceRow[]) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM leave_requests lr')) return rows;
    if (sql.includes('AS work_hours')) return [{ work_hours: '100', overtime_hours: '2.5', absence_days: '9999' }];
    if (sql.includes('FROM time_entries te') || sql.includes('FROM work_logs wl')) return [];
    throw new Error('Nieoczekiwane zapytanie testowe');
  };
  // Zastępujemy całą warstwę SQL; testy nie otwierają połączenia z bazą.
  t.mock.method(AppDataSource, 'query', query as typeof AppDataSource.query);
  return { calls, service: new WrappedService(() => new Date('2026-12-10T10:00:00Z')) };
}

test('ranking i suma korzystają z tych samych zatwierdzonych i oczekujących, przyciętych wniosków', async t => {
  const f = fixture(t, [
    absenceRow('anna', { start_date: '2026-11-30', end_date: '2026-12-04', total_days: 5 }),
    absenceRow('anna', { status: 'pending', total_days: 2 }),
    absenceRow('anna', { leave_type: 'holiday_saturday' }),
    absenceRow('anna', { leave_type: 'holiday_saturday', status: 'pending' }),
    absenceRow('anna', { status: 'cancelled', total_days: 100 }),
    absenceRow('anna', { status: 'rejected', total_days: 100 }),
    absenceRow('jan', { start_date: '2026-12-28', end_date: '2027-01-08', total_days: 8 }),
    absenceRow('jan', { start_date: '2027-01-04', end_date: '2027-01-05' }),
    absenceRow('ola', { status: 'pending', start_date: '2026-12-09', end_date: '2026-12-11', total_days: 3 }),
    absenceRow('holiday-only', { leave_type: 'holiday_saturday' }),
    absenceRow('no-days', { start_date: '2026-12-26', end_date: '2026-12-27' }),
  ]);
  const result = await f.service.getWrapped('month');
  assert.deepEqual(result.absences.map(row => ({ id: row.user_id, days: row.value, count: row.count })), [
    { id: 'anna', days: 6, count: 2 }, { id: 'jan', days: 4, count: 1 }, { id: 'ola', days: 3, count: 1 },
  ]);
  assert.equal(result.totals.absence_days, 13);
  assert.equal(result.totals.work_hours, 100);
  assert.equal(result.totals.overtime_hours, 2.5);
  const query = f.calls.find(call => call.sql.includes('FROM leave_requests lr'))!;
  assert.match(query.sql, /lr\.status IN \('approved', 'pending'\)/);
  assert.match(query.sql, /lr\.leave_type <> 'holiday_saturday'/);
  assert.doesNotMatch(query.sql, /LIMIT|SUM\(lr\.total_days\)/);
  assert.match(query.sql, /lr\.end_date >= \$1::date/);
  assert.match(query.sql, /lr\.start_date < \$2::date/);
  assert.match(query.sql, /lr\.start_date::text/);
  assert.match(query.sql, /u\.is_active = true/);
  assert.match(query.sql, /NOT \(LOWER\(TRIM\(u\.first_name\)\) = 'marcin'/);
  assert.deepEqual(query.params, [december.from, december.to]);
});

const ctbReason = 'Urlop nieoficjalny, do wykorzystania z CTB (3h) - późniejsze przyjście do pracy.';

test('wskazane późniejsze przyjście Andrzeja nie zwiększa dni ani liczby wniosków w żadnym zakresie', async t => {
  const f = fixture(t, [
    absenceRow('andrzej', { first_name: 'Andrzej', last_name: 'Kuśnierz', leave_type: 'other', reason: ctbReason }),
    absenceRow('andrzej', { first_name: ' ANDRZEJ ', last_name: ' KUŚNIERZ ', leave_type: 'other',
      reason: `  ${ctbReason.toUpperCase().replace(' - ', '\n-  ')}  `, status: 'pending' }),
  ]);
  for (const period of ['month', 'year', 'all'] as const) {
    const result = await f.service.getWrapped(period);
    assert.deepEqual(result.absences, []);
    assert.equal(result.totals.absence_days, 0);
    assert.equal(result.totals.work_hours, 100);
    assert.equal(result.totals.overtime_hours, 2.5);
  }
  const query = f.calls.find(call => call.sql.includes('FROM leave_requests lr'))!;
  assert.match(query.sql, /lr\.reason/);
});

test('wyjątek CTB nie pomija innych osób, typów i opisów ani pozostałych wniosków Andrzeja', async t => {
  const f = fixture(t, [
    absenceRow('andrzej', { first_name: 'Andrzej', last_name: 'Kuśnierz', leave_type: 'other', reason: ctbReason }),
    absenceRow('andrzej', { first_name: 'Andrzej', last_name: 'Kuśnierz', leave_type: 'other', reason: 'Inna nieobecność' }),
    absenceRow('andrzej', { first_name: 'Andrzej', last_name: 'Kuśnierz', leave_type: 'vacation', reason: ctbReason }),
    absenceRow('andrzej', { first_name: 'Andrzej', last_name: 'Kuśnierz', leave_type: 'other', reason: null }),
    absenceRow('adam', { first_name: 'Adam', last_name: 'Kuśnierz', leave_type: 'other', reason: ctbReason }),
    absenceRow('kowalski', { first_name: 'Andrzej', last_name: 'Kowalski', leave_type: 'other', reason: ctbReason }),
  ]);
  const result = await f.service.getWrapped('year');
  assert.deepEqual(result.absences.map(row => ({ id: row.user_id, days: row.value, count: row.count })), [
    { id: 'andrzej', days: 6, count: 3 }, { id: 'kowalski', days: 2, count: 1 }, { id: 'adam', days: 2, count: 1 },
  ]);
  assert.equal(result.totals.absence_days, 10);
  assert(result.absences.every(row => !('reason' in row)));
});

test('suma zespołu obejmuje także osoby spoza TOP 10, bez zliczania zera dni', async t => {
  const f = fixture(t, Array.from({ length: 12 }, (_, i) => absenceRow(`user-${String(i).padStart(2, '0')}`, {
    status: i % 2 === 0 ? 'approved' : 'pending',
  })));
  const result = await f.service.getWrapped('year');
  assert.equal(result.absences.length, 10);
  assert.equal(result.totals.absence_days, 24);
  assert.equal(result.absences.reduce((sum, row) => sum + row.value, 0), 20);
});

test('puste rankingi mają zerowe nieobecności, a każdy zakres SQL pozostaje w 2026', async t => {
  const f = fixture(t, []);
  for (const period of ['month', 'year', 'all'] as WrappedPeriod[]) {
    const result = await f.service.getWrapped(period);
    assert.deepEqual(result.absences, []);
    assert.equal(result.totals.absence_days, 0);
    assert.equal(result.from, period === 'month' ? december.from : yearRange.from);
    assert.equal(result.to, yearRange.to);
  }
  for (const call of f.calls) {
    assert.match(call.sql, /^SELECT\b/);
    assert(['2026-01-01', '2026-12-01'].includes(String(call.params[0])));
    assert.equal(call.params[1], '2027-01-01');
  }
});

test('termin wyłączenia Wrapped pozostaje początkiem 2027 w Polsce', () => {
  assert.equal(isWrappedActive(new Date('2026-12-31T22:59:59Z')), true);
  assert.equal(isWrappedActive(new Date('2026-12-31T23:00:00Z')), false);
});
