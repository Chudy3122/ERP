import 'reflect-metadata';
import '../types/express-types';
import assert from 'node:assert/strict';
import { test, TestContext } from 'node:test';
import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../config/database';
import { User } from '../models/User.model';
import { LeaveYearOpening } from '../models/LeaveYearOpening.model';
import { LeaveYearBalance } from '../models/LeaveYearBalance.model';
import { LeaveYearPlan } from '../models/LeaveYearPlan.model';
import { LeaveRequest, LeaveType, LeaveStatus } from '../models/LeaveRequest.model';
import { LeaveYearOpeningService, leaveYearOpeningService } from './leaveYearOpening.service';
import { WorkScheduleChange } from '../models/WorkScheduleChange.model';
import adminService from './admin.service';
import { EmployeeService } from './employee.service';
import { getLeaveHoursInYear, getScheduledHours, warsawDateKey, resolveWorkingHours } from '../utils/workSchedule';
import { getLeaveDaysInYear } from '../utils/leaveYearAccounting';
import timeController from '../controllers/time.controller';
import type { Request, Response } from 'express';

type Row = Record<string, unknown>;
type TestModel = { readonly name: string };
type Tables = Map<TestModel, Row[]>;

// Repozytoria testowe nie otwierają żadnego połączenia z bazą. Transakcje mają rollback.
function fixture(t: TestContext) {
  let now = '2026-11-18T10:00:00Z';
  let tables: Tables = new Map();
  let failUserWrite = false;
  let userWrites = 0;
  const table = (model: TestModel): Row[] => {
    if (!tables.has(model)) tables.set(model, []);
    return tables.get(model)!;
  };
  const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([key, condition]) => {
    if (condition && typeof condition === 'object' && 'type' in condition) {
      const operator = condition as { type: string; value: unknown };
      if (operator.type === 'not') return row[key] != null;
      if (operator.type === 'in') return (operator.value as unknown[]).includes(row[key]);
      if (operator.type === 'lessThanOrEqual') return String(row[key]) <= String(operator.value);
      if (operator.type === 'moreThanOrEqual') return String(row[key]) >= String(operator.value);
    }
    return row[key] === condition;
  });
  const manager = {
    query: async () => [],
    getRepository(model: TestModel) {
      return {
        async find(options?: { where?: Row; order?: Row }) {
          let rows = table(model).filter(row => matches(row, options?.where || {}));
          if (options?.order?.year === 'DESC') rows = [...rows].sort((a, b) => Number(b.year) - Number(a.year));
          return structuredClone(rows);
        },
        async findOne(options: { where: Row; order?: Row }) {
          return (await this.find(options))[0] || null;
        },
        async upsert(value: Row, keys: string[]) {
          const existing = table(model).find(row => keys.every(key => row[key] === value[key]));
          if (existing) Object.assign(existing, structuredClone(value));
          else table(model).push({ id: `${model.name}-${table(model).length}`, ...structuredClone(value) });
        },
        async update(criteria: Row | number | string, value: Row) {
          if (model === User) {
            if (failUserWrite) throw new Error('Symulowana awaria zapisu');
            userWrites++;
          }
          const where = typeof criteria === 'object' ? criteria
            : model === LeaveYearOpening ? { year: criteria } : { id: criteria };
          for (const row of table(model)) if (matches(row, where)) Object.assign(row, structuredClone(value));
        },
        async save(value: Row) {
          await this.update({ id: value.id }, value);
          return value;
        },
      };
    },
  } as unknown as EntityManager;
  const oldManager = AppDataSource.manager;
  (AppDataSource as unknown as { manager: EntityManager }).manager = manager;
  t.after(() => { (AppDataSource as unknown as { manager: EntityManager }).manager = oldManager; });
  let queue = Promise.resolve();
  const transaction = async (run: (transactionManager: EntityManager) => Promise<unknown>) => {
    const previous = queue;
    let release!: () => void;
    queue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    const before = structuredClone([...tables.entries()].map(([model, rows]) => [model.name, rows]));
    const models = new Map([...tables.keys()].map(model => [model.name, model]));
    try {
      return await run(manager);
    } catch (error) {
      tables = new Map((before as [string, Row[]][]).map(([name, rows]) => [models.get(name)!, rows]));
      throw error;
    } finally { release(); }
  };
  t.mock.method(AppDataSource, 'transaction', transaction as unknown as typeof AppDataSource.transaction);
  table(User).push({ id: 'employee', first_name: 'Jan', last_name: 'Testowy', is_active: true,
    annual_leave_days: 26, carried_over_days: 5, used_leave_days: 12,
    remote_work_days: 24, used_remote_days: 4, working_hours_per_day: 8,
    employment_fraction: '1',
  });
  table(LeaveRequest).push({ user_id: 'employee', start_date: '2026-10-05', end_date: '2026-10-14',
    total_days: 8, status: 'approved', leave_type: 'vacation',
  });
  const service = new LeaveYearOpeningService(() => new Date(now));
  const prepare = async () => {
    await service.savePlan('employee', 2027, 20, 'hr-user');
    const preview = await service.getPreview(2027);
    await service.confirm(2027, preview.fingerprint, 'hr-user');
  };
  return { service, table, prepare, now: (value: string) => { now = value; },
    fail: () => { failUserWrite = true; }, writes: () => userWrites,
  };
}

test('niezapisany plan proponuje każdemu 26 dni do weryfikacji bez zmiany puli bieżącego roku', async t => {
  const f = fixture(t);
  f.table(User)[0].annual_leave_days = 20;
  f.table(User).push({ ...structuredClone(f.table(User)[0]), id: 'part-time',
    annual_leave_days: 10, used_leave_days: 0,
    employment_fraction: '1/2', working_hours_per_day: 4,
  });
  const originalUsers = structuredClone(f.table(User));
  const preview = await f.service.getPreview(2027);
  assert.equal(preview.rows.length, 2);
  assert(preview.rows.every(row => row.annualLeave === 26 && !row.planSaved));
  assert.equal(preview.missingPlans, 2);
  assert.equal(preview.canConfirm, false);
  const employee = preview.rows.find(row => row.id === 'employee')!;
  assert.equal(employee.carriedOver, 5);
  assert.equal(employee.available, 31);
  assert.deepEqual(f.table(User), originalUsers);
  assert.equal(f.writes(), 0);
  assert.equal(f.table(LeaveYearPlan).length, 0);
  assert.equal(f.table(LeaveYearBalance).length, 0);
  assert.equal(f.table(LeaveYearOpening).length, 0);
});

test('domyślne 26 dni nie nadpisuje już zapisanych limitów, także limitu zerowego', async t => {
  const f = fixture(t);
  const originalUsers = structuredClone(f.table(User));
  for (const limit of [20, 0]) {
    await f.service.savePlan('employee', 2027, limit, 'hr-user');
    const savedPlans = structuredClone(f.table(LeaveYearPlan));
    const preview = await f.service.getPreview(2027);
    assert.equal(preview.rows[0].annualLeave, limit);
    assert.equal(preview.rows[0].planSaved, true);
    assert.equal(preview.missingPlans, 0);
    assert.deepEqual(f.table(LeaveYearPlan), savedPlans);
  }
  assert.deepEqual(f.table(User), originalUsers);
  assert.equal(f.writes(), 0);
});

test('przed 1 stycznia podgląd, zapis i zatwierdzenie nie zmieniają żadnego salda 2026', async t => {
  const f = fixture(t);
  const original = structuredClone(f.table(User));
  await f.service.ensureOpenings();
  await f.prepare();
  const preview = await f.service.getPreview(2027);
  assert.equal(preview.status, 'approved');
  assert.equal(preview.rows[0].carriedOver, 11);
  assert.equal(preview.rows[0].annualLeave, 20);
  assert.equal(f.writes(), 0);
  assert.equal(f.table(LeaveYearBalance).length, 0);
  assert.equal(f.table(LeaveYearOpening)[0].opened_at, null);
  assert.deepEqual(f.table(User), original);
});

test('otwarcie zachowuje historię i przelicza grudniowe wykorzystanie po zatwierdzeniu', async t => {
  const f = fixture(t);
  await f.prepare();
  f.table(LeaveRequest).push({ user_id: 'employee', start_date: '2026-12-21', end_date: '2026-12-21',
    total_days: 1, status: 'approved', leave_type: 'vacation',
  });
  f.now('2026-12-31T23:00:00Z');
  await f.service.ensureOpenings();
  const user = f.table(User)[0];
  assert.equal(user.annual_leave_days, 20);
  assert.equal(user.carried_over_days, 10);
  assert.equal(user.used_leave_days, 0);
  assert.equal(user.used_remote_days, 0);
  const archive = f.table(LeaveYearBalance).find(row => row.year === 2026)!;
  assert.equal(archive.annual_leave_days, 26);
  assert.equal(archive.used_leave_days, 12);
  assert.equal(archive.carried_over_days, 5);
  const [history] = await f.service.getBalances(2026);
  assert.equal(history.available, 10);
});

test('ponowne i równoległe otwarcie nie powiela przeniesienia ani nie zeruje nowych wpisów', async t => {
  const f = fixture(t);
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  await Promise.all([f.service.ensureOpenings(), f.service.ensureOpenings()]);
  await f.service.updateCurrentAllocation('employee', { usedLeaveDays: 2 });
  await f.service.ensureOpenings();
  assert.equal(f.table(User)[0].carried_over_days, 11);
  assert.equal(f.table(User)[0].used_leave_days, 2);
  assert.equal(f.table(LeaveYearBalance).length, 2);
  assert.equal(f.table(LeaveYearOpening).length, 1);
});

test('brak zatwierdzenia lub zmiana zapisanego limitu blokują otwarcie', async t => {
  const f = fixture(t);
  await f.prepare();
  await f.service.savePlan('employee', 2027, 26, 'hr-user');
  f.now('2027-01-01T10:00:00Z');
  await f.service.ensureOpenings();
  assert.equal(f.writes(), 0);
  assert.equal((await f.service.getPreview(2027)).status, 'draft');
  await assert.rejects(() => f.service.getBalances(2027), /nie został jeszcze otwarty/);
});

test('niezapisany aktywny pracownik i nieaktualny podgląd uniemożliwiają potwierdzenie', async t => {
  const f = fixture(t);
  const preview = await f.service.getPreview(2027);
  assert.equal(preview.missingPlans, 1);
  await assert.rejects(() => f.service.confirm(2027, preview.fingerprint, 'hr-user'));
  await f.service.savePlan('employee', 2027, 20, 'hr-user');
  await assert.rejects(() => f.service.confirm(2027, preview.fingerprint, 'hr-user'), /zmieniły się/);
  assert.equal(f.writes(), 0);
});

test('błąd w połowie otwarcia wycofuje historię, salda i znacznik wykonania', async t => {
  const f = fixture(t);
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  f.fail();
  await assert.rejects(() => f.service.ensureOpenings(), /Symulowana awaria/);
  assert.equal(f.table(LeaveYearBalance).length, 0);
  assert.equal(f.table(User)[0].used_leave_days, 12);
  assert.equal(f.table(LeaveYearOpening)[0].opened_at, null);
});

test('późniejsze zatwierdzenie starego wniosku koryguje zaległy urlop, a nie nową pulę', async t => {
  const f = fixture(t);
  f.table(LeaveRequest).push({ user_id: 'employee', start_date: '2026-12-21', end_date: '2026-12-23',
    total_days: 3, status: 'pending', leave_type: 'vacation',
  });
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  await f.service.ensureOpenings();
  assert.equal(f.table(User)[0].carried_over_days, 11);
  f.table(LeaveRequest)[1].status = 'approved';
  const [balance] = await f.service.getBalances(2027);
  assert.equal(balance.carriedOver, 8);
  assert.equal(balance.annualLeave, 20);
  assert.equal(balance.usedDays, 0);
  assert.equal(f.table(LeaveYearBalance).find(row => row.year === 2026)!.used_leave_days, 12);
});

test('oczekujące wnioski z poprzedniego roku nie blokują zatwierdzenia planu ani otwarcia 1 stycznia', async t => {
  const f = fixture(t);
  f.table(LeaveRequest).push(
    { user_id: 'employee', start_date: '2026-12-21', end_date: '2026-12-23',
      total_days: 3, status: 'pending', leave_type: 'vacation' },
    { user_id: 'employee', start_date: '2026-12-28', end_date: '2026-12-29',
      total_days: 2, status: 'pending', leave_type: 'remote_work' },
  );
  const currentUsers = structuredClone(f.table(User));
  const requests = structuredClone(f.table(LeaveRequest));
  await f.service.savePlan('employee', 2027, 20, 'hr-user');
  const preview = await f.service.getPreview(2027);
  assert.equal(preview.pendingPreviousYearDays, 3);
  assert.equal(preview.canConfirm, true);
  const approved = await f.service.confirm(2027, preview.fingerprint, 'hr-user');
  assert.equal(approved.status, 'approved');
  assert.deepEqual(f.table(User), currentUsers);
  assert.equal(f.writes(), 0);
  f.now('2026-12-31T23:00:00Z');
  await f.service.ensureOpenings();
  const opened = await f.service.getPreview(2027);
  assert.equal(opened.status, 'opened');
  assert.equal(opened.pendingPreviousYearDays, 3);
  assert.equal(opened.rows[0].annualLeave, 20);
  assert.equal(opened.rows[0].carriedOver, 11);
  assert.equal(opened.rows[0].pendingDays, 0);
  assert.equal(opened.rows[0].remoteAvailable, 24);
  assert.deepEqual(f.table(LeaveRequest), requests);
});

test('rozpatrzenie grudniowych wniosków w lutym koryguje zaległości bez zmiany puli i wpisów nowego roku', async t => {
  const f = fixture(t);
  f.table(LeaveRequest).push(
    { id: 'late-vacation', user_id: 'employee', start_date: '2026-12-21', end_date: '2026-12-23',
      total_days: 3, status: 'pending', leave_type: 'vacation' },
    { id: 'rejected-vacation', user_id: 'employee', start_date: '2026-12-28', end_date: '2026-12-29',
      total_days: 2, status: 'pending', leave_type: 'vacation' },
    { id: 'late-remote', user_id: 'employee', start_date: '2026-12-30', end_date: '2026-12-31',
      total_days: 2, status: 'pending', leave_type: 'remote_work' },
  );
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  await f.service.ensureOpenings();
  const openedAt = f.table(LeaveYearOpening)[0].opened_at;
  f.table(LeaveRequest).push(
    { user_id: 'employee', start_date: '2027-01-11', end_date: '2027-01-14',
      total_days: 4, status: 'approved', leave_type: 'vacation' },
    { user_id: 'employee', start_date: '2027-01-15', end_date: '2027-01-15',
      total_days: 1, status: 'approved', leave_type: 'remote_work' },
    { user_id: 'employee', start_date: '2027-02-22', end_date: '2027-02-22',
      total_days: 1, status: 'pending', leave_type: 'vacation' },
  );
  const newYearRequests = structuredClone(f.table(LeaveRequest).slice(4));
  const [before] = await f.service.getBalances(2027);
  assert.equal(before.available, 27);
  assert.equal(before.usedDays, 4);
  assert.equal(before.pendingDays, 1);
  f.now('2027-02-20T10:00:00Z');
  f.table(LeaveRequest).find(row => row.id === 'late-vacation')!.status = 'approved';
  f.table(LeaveRequest).find(row => row.id === 'rejected-vacation')!.status = 'rejected';
  f.table(LeaveRequest).find(row => row.id === 'late-remote')!.status = 'approved';
  const [after] = await f.service.getBalances(2027);
  const [history] = await f.service.getBalances(2026);
  assert.equal(after.carriedOver, 8);
  assert.equal(after.annualLeave, 20);
  assert.equal(after.annualRemaining, 20);
  assert.equal(after.carriedOverRemaining, 4);
  assert.equal(after.available, 24);
  assert.equal(after.usedDays, 4);
  assert.equal(after.pendingDays, 1);
  assert.equal(after.remoteUsed, 1);
  assert.equal(after.remoteAvailable, 23);
  assert.equal(history.available, 8);
  assert.equal(history.remoteUsed, 6);
  assert.equal(history.pendingDays, 0);
  assert.deepEqual(f.table(LeaveRequest).slice(4), newYearRequests);
  assert.equal(f.table(LeaveYearOpening)[0].opened_at, openedAt);
  assert.equal(f.table(LeaveYearBalance).length, 2);
  assert.equal((await f.service.getPreview(2027)).pendingPreviousYearDays, 0);
});

test('w przyszłym roku liczą się jego wnioski i rezerwacje, bez starych liczników zdalnej', async t => {
  const f = fixture(t);
  f.table(LeaveRequest).push(
    { user_id: 'employee', start_date: '2027-01-04', end_date: '2027-01-05', total_days: 2, status: 'approved', leave_type: 'vacation' },
    { user_id: 'employee', start_date: '2027-01-07', end_date: '2027-01-07', total_days: 1, status: 'approved', leave_type: 'remote_work' },
    { user_id: 'employee', start_date: '2027-01-08', end_date: '2027-01-08', total_days: 1, status: 'pending', leave_type: 'vacation' },
  );
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  const [balance] = await f.service.getBalances(2027);
  assert.equal(balance.usedBaseline, 0);
  assert.equal(balance.usedRequests, 2);
  assert.equal(balance.pendingDays, 1);
  assert.equal(balance.carriedOverRemaining, 9);
  assert.equal(balance.annualRemaining, 20);
  assert.equal(balance.remoteUsedBaseline, 0);
  assert.equal(balance.remoteAvailable, 23);
});

test('każdy pracownik zaczyna nowy rok z pulą 24 dni zdalnej niezależnie od etatu i starego limitu', async t => {
  const f = fixture(t);
  f.table(User)[0].remote_work_days = 30;
  f.table(User).push({ ...structuredClone(f.table(User)[0]), id: 'part-time',
    first_name: 'Anna', employment_fraction: '1/2', working_hours_per_day: 4,
    remote_work_days: 12, used_remote_days: 3,
  });
  const originalUsers = structuredClone(f.table(User));
  f.table(LeaveRequest).push(
    { user_id: 'employee', start_date: '2027-01-04', end_date: '2027-01-04',
      total_days: 1, status: 'approved', leave_type: 'remote_work' },
    { user_id: 'part-time', start_date: '2027-01-04', end_date: '2027-01-05',
      total_days: 2, status: 'pending', leave_type: 'remote_work' },
  );
  await f.service.savePlan('employee', 2027, 20, 'hr-user');
  await f.service.savePlan('part-time', 2027, 26, 'hr-user');
  assert(f.table(LeaveYearPlan).every(row => row.remote_work_days === 24));
  // Starszy zapis planu z innym limitem nie może zmienić nowej rocznej puli zdalnej.
  f.table(LeaveYearPlan)[0].remote_work_days = 40;
  const preview = await f.service.getPreview(2027);
  assert(preview.rows.every(row => row.remoteAllowance === 24));
  await f.service.confirm(2027, preview.fingerprint, 'hr-user');
  assert.deepEqual(f.table(User), originalUsers);
  assert.equal(f.writes(), 0);
  f.now('2027-01-01T10:00:00Z');
  const rows = await f.service.getBalances(2027);
  assert(rows.every(row => row.remoteAllowance === 24 && row.remoteUsedBaseline === 0));
  assert.equal(rows.find(row => row.id === 'employee')!.remoteAvailable, 23);
  assert.equal(rows.find(row => row.id === 'part-time')!.remoteAvailable, 24);
  assert.equal(rows.find(row => row.id === 'part-time')!.pendingRemoteDays, 2);
  const history = await f.service.getBalances(2026);
  assert.equal(history.find(row => row.id === 'employee')!.remoteAllowance, 30);
  assert.equal(history.find(row => row.id === 'employee')!.remoteUsedBaseline, 4);
  assert.equal(history.find(row => row.id === 'part-time')!.remoteAllowance, 12);
  assert.equal(history.find(row => row.id === 'part-time')!.remoteUsedBaseline, 3);
});

test('niewykorzystana zdalna przepada również przy kolejnym otwarciu roku 2028', async t => {
  const f = fixture(t);
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  await f.service.updateCurrentAllocation('employee', { remoteWorkDays: 10, usedRemoteDays: 3 });
  f.table(LeaveRequest).push({ user_id: 'employee', start_date: '2027-02-01', end_date: '2027-02-02',
    total_days: 2, status: 'approved', leave_type: 'remote_work',
  });
  await f.service.savePlan('employee', 2028, 20, 'hr-user');
  const preview = await f.service.getPreview(2028);
  assert.equal(preview.rows[0].remoteAllowance, 24);
  assert.equal(preview.rows[0].remoteAvailable, 24);
  await f.service.confirm(2028, preview.fingerprint, 'hr-user');
  assert.equal(f.table(User)[0].remote_work_days, 10);
  assert.equal(f.table(User)[0].used_remote_days, 3);
  f.now('2028-01-01T10:00:00Z');
  const [balance] = await f.service.getBalances(2028);
  const [history] = await f.service.getBalances(2027);
  assert.equal(balance.remoteAllowance, 24);
  assert.equal(balance.remoteUsed, 0);
  assert.equal(balance.remoteAvailable, 24);
  assert.equal(history.remoteAllowance, 10);
  assert.equal(history.remoteUsed, 5);
  assert.equal(history.remoteAvailable, 5);
});

test('wniosek przez przełom roku rozdziela dni robocze bez weekendów i świąt', () => {
  const request = { start_date: '2026-12-28', end_date: '2027-01-05', total_days: 6 } as unknown as LeaveRequest;
  assert.equal(getLeaveDaysInYear(request, 2026), 4);
  assert.equal(getLeaveDaysInYear(request, 2027), 2);
  assert.equal(getLeaveDaysInYear(request, 2028), 0);
  const hourly = { start_date: '2027-01-04', end_date: '2027-01-04', total_days: 0.5,
    leave_type: LeaveType.OCCASIONAL_HOURLY, status: LeaveStatus.APPROVED,
  } as unknown as LeaveRequest;
  assert.equal(getLeaveDaysInYear(hourly, 2027), 0.5);
});

test('wniosek przez przełom roku pomniejsza osobno zaległości i nowy rok', async t => {
  const f = fixture(t);
  f.table(LeaveRequest).push({ user_id: 'employee', start_date: '2026-12-28', end_date: '2027-01-05',
    total_days: 6, status: 'approved', leave_type: 'vacation',
  });
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  const [balance] = await f.service.getBalances(2027);
  assert.equal(balance.carriedOver, 7);
  assert.equal(balance.usedRequests, 2);
  assert.equal(balance.available, 25);
});

test('ręczna korekta zaległości jest zachowana po późniejszej zmianie starego wniosku', async t => {
  const f = fixture(t);
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  await f.service.updateCurrentAllocation('employee', { carriedOverDays: 13, annualLeaveDays: 24 });
  f.table(LeaveRequest)[0].total_days = 9;
  const [balance] = await f.service.getBalances(2027);
  assert.equal(balance.carriedOver, 12);
  assert.equal(balance.annualLeave, 24);
  assert.equal(f.table(LeaveYearBalance).find(row => row.year === 2026)!.annual_leave_days, 26);
});

test('nieprawidłowe limity i próba edycji otwartego planu są blokowane', async t => {
  const f = fixture(t);
  for (const year of [2026, 2028, NaN, 2027.5]) {
    await assert.rejects(() => f.service.savePlan('employee', year, 26, 'hr-user'));
  }
  for (const value of [-1, 367, '26', null, NaN]) {
    await assert.rejects(() => f.service.savePlan('employee', 2027, value, 'hr-user'));
  }
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  await f.service.ensureOpenings();
  await assert.rejects(() => f.service.savePlan('employee', 2027, 26, 'hr-user'), /już otwarty/);
});

test('pracownik zatrudniony dopiero w 2027 nie dostaje zaległości z 2026', async t => {
  const f = fixture(t);
  f.table(User)[0].hire_date = '2027-01-01';
  f.table(LeaveRequest).length = 0;
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  const [balance] = await f.service.getBalances(2027);
  assert.equal(balance.carriedOver, 0);
  assert.equal(balance.annualLeave, 20);
});

test('ułamki dni nie tworzą pozornego salda zaległego przez błędy zmiennoprzecinkowe', async t => {
  const f = fixture(t);
  Object.assign(f.table(User)[0], { annual_leave_days: 20.1, carried_over_days: 0.2, used_leave_days: 0 });
  f.table(LeaveRequest)[0].total_days = 20.3;
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  const [balance] = await f.service.getBalances(2027);
  assert.equal(balance.carriedOver, 0);
});

test('po 1 stycznia kadry mogą dokończyć przygotowanie i otworzyć zaległy rok', async t => {
  const f = fixture(t);
  f.now('2027-01-02T10:00:00Z');
  await f.service.savePlan('employee', 2027, 20, 'hr-user');
  const preview = await f.service.getPreview(2027);
  const opened = await f.service.confirm(2027, preview.fingerprint, 'hr-user');
  assert.equal(opened.status, 'opened');
  assert.equal(f.table(User)[0].annual_leave_days, 20);
  assert.equal(f.table(LeaveYearBalance).find(row => row.year === 2026)!.used_leave_days, 12);
});

test('starszy zapis profilu pracownika nie może przywrócić puli i liczników z 2026', async t => {
  const f = fixture(t);
  await f.prepare();
  f.now('2027-01-01T10:00:00Z');
  await f.service.ensureOpenings();
  Object.assign(f.table(User)[0], { annual_leave_days: 26, used_leave_days: 12, used_remote_days: 4 });
  const [balance] = await f.service.getBalances(2027);
  assert.equal(balance.annualLeave, 20);
  assert.equal(balance.usedBaseline, 0);
  assert.equal(balance.remoteUsedBaseline, 0);
  await f.service.ensureOpenings();
  assert.equal(f.table(User)[0].annual_leave_days, 20);
  assert.equal(f.table(User)[0].used_leave_days, 0);
});

test('zmiana 7 na 8 godzin 1 grudnia zachowuje saldo godzin i przelicza dni, bez zmiany starych wniosków', async t => {
  const f = fixture(t);
  Object.assign(f.table(User)[0], { working_hours_per_day: 7, employment_fraction: '7/8',
    annual_leave_days: 26, carried_over_days: 0, used_leave_days: 20 });
  f.table(LeaveRequest)[0].total_days = 1;
  const requests = structuredClone(f.table(LeaveRequest));
  const [before] = await f.service.getBalances(2026);
  assert.equal(before.available, 5);
  f.now('2026-12-01T06:00:00Z');
  await f.service.updateCurrentAllocation('employee', { workingHoursPerDay: 8,
    annualLeaveDays: 26, carriedOverDays: 0, usedLeaveDays: 20 }, 2026);
  const [after] = await f.service.getBalances(2026);
  assert.equal(after.hoursPerDay, 8);
  assert.equal(after.employmentFraction, '1');
  assert.equal(after.available, 4.375);
  assert.equal(after.available * 8, before.available * 7);
  assert.equal(after.usedRequests, 0.875);
  assert.equal(after.usedBaseline, 17.5);
  assert.equal(after.annualLeave, 22.75);
  assert.equal(after.remoteAvailable, before.remoteAvailable);
  assert.deepEqual(f.table(LeaveRequest), requests);
  assert.equal(f.table(WorkScheduleChange)[0].effective_from, '2026-12-01');
});

test('stare, nowe i oczekujące wnioski wykorzystują etat z daty nieobecności, nie daty zatwierdzenia', async t => {
  const f = fixture(t);
  Object.assign(f.table(User)[0], { working_hours_per_day: 7, employment_fraction: '7/8' });
  f.table(LeaveRequest).push(
    { user_id: 'employee', start_date: '2026-12-02', end_date: '2026-12-02', total_days: 1, status: 'pending', leave_type: 'vacation' },
    { user_id: 'employee', start_date: '2026-11-30', end_date: '2026-12-02', total_days: 3, status: 'approved', leave_type: 'personal' },
  );
  f.now('2026-12-01T06:00:00Z');
  await f.service.updateCurrentAllocation('employee', { employmentFraction: '1' }, 2026);
  const [balance] = await f.service.getBalances(2026);
  assert.equal(balance.usedRequests, 8 * 7 / 8 + 23 / 8);
  assert.equal(balance.pendingDays, 1);
  f.table(LeaveRequest)[1].status = 'approved';
  const [approved] = await f.service.getBalances(2026);
  assert.equal(approved.available, balance.available - 1);
  assert.equal(approved.pendingDays, 0);
});

test('ponowny zapis i dwie zmiany jednego dnia nie powielają przeliczenia ani nie gubią starego etatu', async t => {
  const f = fixture(t);
  Object.assign(f.table(User)[0], { working_hours_per_day: 7, employment_fraction: '7/8' });
  const [before] = await f.service.getBalances(2026);
  f.now('2026-12-01T06:00:00Z');
  await f.service.updateCurrentAllocation('employee', { workingHoursPerDay: 8 }, 2026);
  const [first] = await f.service.getBalances(2026);
  await f.service.updateCurrentAllocation('employee', { workingHoursPerDay: 8 }, 2026);
  assert.equal((await f.service.getBalances(2026))[0].available, first.available);
  await f.service.updateCurrentAllocation('employee', { workingHoursPerDay: 4 }, 2026);
  const [second] = await f.service.getBalances(2026);
  assert.equal(second.available * 4, before.available * 7);
  assert.equal(f.table(WorkScheduleChange).length, 1);
  assert.equal(f.table(WorkScheduleChange)[0].previous_hours, 7);
  assert.equal(f.table(WorkScheduleChange)[0].hours_per_day, 4);
});

test('awaria zapisu wycofuje jednocześnie przeliczenie puli i historię etatu', async t => {
  const f = fixture(t);
  Object.assign(f.table(User)[0], { working_hours_per_day: 7, employment_fraction: '7/8' });
  const original = structuredClone(f.table(User));
  f.table(WorkScheduleChange);
  f.fail();
  await assert.rejects(() => f.service.updateCurrentAllocation('employee', { workingHoursPerDay: 8 }, 2026), /awaria/);
  assert.deepEqual(f.table(User), original);
  assert.equal(f.table(WorkScheduleChange).length, 0);
});

test('edycja godzin w szczegółach pracownika korzysta z tego samego przeliczenia', async t => {
  const f = fixture(t);
  Object.assign(f.table(User)[0], { working_hours_per_day: 7, employment_fraction: '7/8' });
  const [before] = await f.service.getBalances(2026);
  f.now('2026-12-01T06:00:00Z');
  t.mock.method(leaveYearOpeningService, 'ensureOpenings', async () => undefined);
  const update: typeof leaveYearOpeningService.updateCurrentAllocation = (id, data, _year, manager) =>
    f.service.updateCurrentAllocation(id, data, 2026, manager);
  t.mock.method(leaveYearOpeningService, 'updateCurrentAllocation', update);
  t.mock.method(adminService, 'getUserById', async () => f.table(User)[0] as unknown as User);
  await adminService.updateUser('employee', { working_hours_per_day: 8, annual_leave_days: 26 });
  const [after] = await f.service.getBalances(2026);
  assert.equal(after.employmentFraction, '1');
  assert.equal(after.hoursPerDay, 8);
  assert.equal(after.available * 8, before.available * 7);
  const employeeService = new EmployeeService();
  await employeeService.updateEmployeeProfile('employee', { working_hours_per_day: 7 }, 'hr-user');
  assert.equal((await f.service.getBalances(2026))[0].available, before.available);
});

test('grudniowa zmiana etatu poprawnie przechodzi do 2027, bez zmiany rocznej puli zdalnej', async t => {
  const f = fixture(t);
  Object.assign(f.table(User)[0], { working_hours_per_day: 7, employment_fraction: '7/8' });
  f.now('2026-12-01T06:00:00Z');
  await f.service.updateCurrentAllocation('employee', { workingHoursPerDay: 8 }, 2026);
  const [december] = await f.service.getBalances(2026);
  await f.prepare();
  f.now('2027-01-01T06:00:00Z');
  const [january] = await f.service.getBalances(2027);
  assert.equal(january.carriedOver, december.available);
  assert.equal(january.annualLeave, 20);
  assert.equal(january.remoteAvailable, 24);
  const [history] = await f.service.getBalances(2026);
  assert.equal(history.available, december.available);
  f.now('2027-02-01T06:00:00Z');
  await f.service.updateCurrentAllocation('employee', { workingHoursPerDay: 4 });
  const [partTime] = await f.service.getBalances(2027);
  assert.equal(partTime.available * 4, january.available * 8);
  assert.equal((await f.service.getBalances(2026))[0].available, december.available);
});

test('wymiar na konkretne dni, godziny urlopu i granica dnia warszawskiego są poprawne', () => {
  const changes = [{ user_id: 'test', effective_from: '2026-12-01', previous_hours: 7, hours_per_day: 8 }];
  const hoursOn = (date: string) => getScheduledHours(changes, date, 8);
  assert.equal(hoursOn('2026-11-30'), 7);
  assert.equal(hoursOn('2026-12-01'), 8);
  assert.equal(warsawDateKey(new Date('2026-11-30T23:00:00Z')), '2026-12-01');
  const request = { start_date: '2026-11-30', end_date: '2026-12-02', total_days: 3, leave_type: 'vacation' } as unknown as LeaveRequest;
  assert.equal(getLeaveHoursInYear(request, 2026, hoursOn), 23);
  assert.equal(getLeaveHoursInYear({ ...request, start_date: new Date('2026-11-30'), end_date: new Date('2026-11-30'), hours: 2, total_days: 2 / 7,
    leave_type: LeaveType.OCCASIONAL_HOURLY }, 2026, hoursOn), 2);
  assert.equal(resolveWorkingHours(undefined, '7/8', 8), 7);
  for (const invalid of [0, -1, 25, NaN, Infinity, 0.001]) assert.throws(() => resolveWorkingHours(invalid, undefined, 7));
  for (const invalid of ['0', '-1/2', '1/0', 'abc', '4', '1/10000000']) assert.throws(() => resolveWorkingHours(undefined, invalid, 7));
  assert.throws(() => resolveWorkingHours(8, '7/8', 7));
});

test('wniosek na przełomie roku rozlicza godziny według wymiaru w każdym dniu', () => {
  const history = [{ user_id: 'employee', effective_from: '2027-01-01', previous_hours: 7, hours_per_day: 8 }];
  const leave = { start_date: new Date('2026-12-28'), end_date: new Date('2027-01-05'),
    total_days: 6, leave_type: LeaveType.VACATION, hours: null };
  const hoursOn = (date: string) => getScheduledHours(history, date, 8);
  assert.equal(getLeaveHoursInYear(leave, 2026, hoursOn), 28);
  assert.equal(getLeaveHoursInYear(leave, 2027, hoursOn), 16);
});

test('własny plan uwzględnia styczniowe wnioski bez zmiany salda i danych 2026', async t => {
  const f = fixture(t);
  f.table(LeaveRequest).push(
    { user_id: 'employee', start_date: '2027-01-04', end_date: '2027-01-05', total_days: 2, status: 'approved', leave_type: 'vacation' },
    { user_id: 'employee', start_date: '2027-01-11', end_date: '2027-01-13', total_days: 3, status: 'pending', leave_type: 'personal' },
    { user_id: 'employee', start_date: '2027-01-14', end_date: '2027-01-14', total_days: 1, status: 'approved', leave_type: 'remote_work' },
    { user_id: 'employee', start_date: '2027-01-15', end_date: '2027-01-15', total_days: 1, status: 'rejected', leave_type: 'vacation' },
    { user_id: 'employee', start_date: '2027-01-18', end_date: '2027-01-18', total_days: 1, status: 'cancelled', leave_type: 'vacation' },
  );
  const before = [User, LeaveRequest, LeaveYearPlan, LeaveYearBalance, LeaveYearOpening]
    .map(model => structuredClone(f.table(model)));
  const plan = await f.service.getPersonalPlan('employee', 2027);
  assert.deepEqual(plan, {
    year: 2027, sourceYear: 2026, status: 'draft', planSaved: false, hoursPerDay: 8,
    annualLeave: 26, carriedOver: 11, carriedOverEstimated: true,
    approvedDays: 2, pendingDays: 3, available: 35, availableAfterPending: 32,
  });
  assert.deepEqual([User, LeaveRequest, LeaveYearPlan, LeaveYearBalance, LeaveYearOpening]
    .map(model => f.table(model)), before);
  assert.equal((await f.service.getBalances(2026))[0].available, 11);
  assert.equal(f.writes(), 0);
});

test('własny podgląd respektuje zapisany limit i zatwierdzenie planu bez otwierania roku', async t => {
  const f = fixture(t);
  await f.service.savePlan('employee', 2027, 20, 'hr-user');
  const saved = await f.service.getPersonalPlan('employee', 2027);
  assert.equal(saved.annualLeave, 20);
  assert.equal(saved.planSaved, true);
  assert.equal(saved.status, 'draft');
  assert.equal(saved.availableAfterPending, 31);
  await f.prepare();
  const confirmed = await f.service.getPersonalPlan('employee', 2027);
  assert.equal(confirmed.status, 'approved');
  assert.equal(f.table(LeaveYearOpening)[0].opened_at, null);
  assert.equal(f.writes(), 0);
});

test('wniosek na przełomie roku trafia do prognozy tylko w części przypadającej na nowy rok', async t => {
  const f = fixture(t);
  f.table(LeaveRequest).push({ user_id: 'employee', start_date: '2026-12-31', end_date: '2027-01-05',
    total_days: 3, status: 'approved', leave_type: 'vacation' });
  const plan = await f.service.getPersonalPlan('employee', 2027);
  assert.equal(plan.carriedOver, 10);
  assert.equal(plan.approvedDays, 2);
  assert.equal(plan.availableAfterPending, 34);
  assert.equal(f.writes(), 0);
});

test('prognoza nie dubluje zatwierdzonych dni, a anulowanie przywraca przewidywane saldo', async t => {
  const f = fixture(t);
  f.table(LeaveRequest).push({ user_id: 'employee', start_date: '2027-01-04', end_date: '2027-01-05',
    total_days: 2, status: 'pending', leave_type: 'vacation' });
  const pending = await f.service.getPersonalPlan('employee', 2027);
  assert.equal(pending.pendingDays, 2);
  assert.equal(pending.availableAfterPending, 35);
  f.table(LeaveRequest)[1].status = 'approved';
  const approved = await f.service.getPersonalPlan('employee', 2027);
  assert.equal(approved.pendingDays, 0);
  assert.equal(approved.approvedDays, 2);
  assert.equal(approved.availableAfterPending, pending.availableAfterPending);
  f.table(LeaveRequest)[1].status = 'cancelled';
  assert.equal((await f.service.getPersonalPlan('employee', 2027)).availableAfterPending, 37);
});

test('własny plan obsługuje limit zerowy i nie zwraca ujemnego salda', async t => {
  const f = fixture(t);
  f.table(User)[0].used_leave_days = 23;
  await f.service.savePlan('employee', 2027, 0, 'hr-user');
  f.table(LeaveRequest).push({ user_id: 'employee', start_date: '2027-01-04', end_date: '2027-01-05',
    total_days: 2, status: 'pending', leave_type: 'vacation' });
  const plan = await f.service.getPersonalPlan('employee', 2027);
  assert.equal(plan.annualLeave, 0);
  assert.equal(plan.carriedOver, 0);
  assert.equal(plan.pendingDays, 2);
  assert.equal(plan.availableAfterPending, 0);
});

test('własny plan ogranicza zakres roku i nie zwraca cudzych danych', async t => {
  const f = fixture(t);
  f.table(User).push({ ...structuredClone(f.table(User)[0]), id: 'other', email: 'private@example.test', annual_leave_days: 30 });
  f.table(LeaveRequest).push({ user_id: 'other', start_date: '2027-01-04', end_date: '2027-01-05',
    total_days: 2, status: 'pending', leave_type: 'vacation' });
  const plan = await f.service.getPersonalPlan('employee', 2027);
  assert.equal(plan.pendingDays, 0);
  assert(!('rows' in plan));
  assert(!('fingerprint' in plan));
  assert(!JSON.stringify(plan).includes('private@example.test'));
  for (const year of [2026, 2028, NaN, 2027.5]) {
    await assert.rejects(() => f.service.getPersonalPlan('employee', year), /następny rok/);
  }
  await assert.rejects(() => f.service.getPersonalPlan('missing', 2027), /Nie znaleziono/);
  assert.equal(f.writes(), 0);
});

test('endpoint własnego planu ignoruje userId z zapytania i używa tożsamości z sesji', async t => {
  const f = fixture(t);
  const calls: string[] = [];
  t.mock.method(leaveYearOpeningService, 'getPersonalPlan', async (id: string, year: number) => {
    calls.push(id);
    return f.service.getPersonalPlan(id, year);
  });
  let status = 200;
  let body: { success: boolean; data?: { year: number }; message?: string } | undefined;
  const res = {
    status(code: number) { status = code; return this; },
    json(value: typeof body) { body = value; return this; },
  } as unknown as Response;
  const req = { user: { userId: 'employee', role: 'pracownik' }, query: { year: '2027', userId: 'other' } } as unknown as Request;
  await timeController.getPersonalLeaveYearPlan(req, res);
  assert.deepEqual(calls, ['employee']);
  assert.equal(status, 200);
  assert.equal(body?.success, true);
  assert.equal(body?.data?.year, 2027);
  req.query.year = ['2027', '2028'];
  await timeController.getPersonalLeaveYearPlan(req, res);
  assert.equal(status, 400);
  assert.equal(body?.success, false);
});
