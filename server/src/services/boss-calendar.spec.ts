import 'reflect-metadata';
import '../types/express-types';
import assert from 'node:assert/strict';
import { test, TestContext } from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../config/database';
import { BossCalendar, BossCalendarEntryType } from '../models/BossCalendar.model';
import { BossCalendarHistory } from '../models/BossCalendarHistory.model';
import { User, UserRole } from '../models/User.model';
import { BossCalendarService } from './boss-calendar.service';
import bossCalendarRoutes from '../routes/boss-calendar.routes';
import { generateAccessToken } from '../utils/jwt.utils';
import { CreateBossCalendarHistory1797300000000 } from '../database/migrations/1797300000000-CreateBossCalendarHistory';
import type { QueryRunner } from 'typeorm';

type Row = Record<string, unknown>;
type Model = { readonly name: string };

// Testy nie otwieraja bazy ani nie wysylaja rzeczywistych powiadomien.
function fixture(t: TestContext) {
  const tables = new Map<Model, Row[]>([
    [BossCalendar, []], [BossCalendarHistory, []],
    [User, [
      { id: 'admin', first_name: 'Jan', last_name: 'Testowy', email: 'admin@example.test' },
      { id: 'boss', first_name: 'Marcin', last_name: 'Szef', email: 'marcin.rokoszewski@itcomplete.pl' },
    ]],
  ]);
  let failHistory = false;
  let failDelete = false;
  const locks: unknown[] = [];
  const queries: { sql: string; parameters: Row }[] = [];
  const table = (model: Model) => {
    assert(tables.has(model), `Nieoczekiwane repozytorium: ${model.name}`);
    return tables.get(model)!;
  };
  const manager = {
    getRepository(model: Model) {
      return {
        create(value: Row) {
          const defaults = model === BossCalendar ? { completed: false, completed_at: null, type: 'meeting' } : {};
          return { ...defaults, ...Object.fromEntries(Object.entries(value).filter(([, value]) => value !== undefined)) };
        },
        async findOne(options: { where: Row; lock?: unknown }) {
          if (options.lock) locks.push(options.lock);
          return structuredClone(table(model).find(row => Object.entries(options.where).every(([key, value]) => row[key] === value)) || null);
        },
        async save(value: Row) {
          if (model === BossCalendarHistory && failHistory) throw new Error('history failed');
          const row = { ...value, id: value.id || `${model.name}-${table(model).length + 1}`, created_at: value.created_at || new Date() };
          const index = table(model).findIndex(existing => existing.id === row.id);
          if (index >= 0) table(model)[index] = structuredClone(row);
          else table(model).push(structuredClone(row));
          return row;
        },
        async delete(id: string) {
          if (failDelete) throw new Error('delete failed');
          tables.set(model, table(model).filter(row => row.id !== id));
          return { affected: 1 };
        },
        createQueryBuilder() {
          let offset = 0;
          let limit = 10;
          return {
            where(sql: string, parameters: Row) { queries.push({ sql, parameters }); return this; },
            async getCount() { return table(model).length; },
            orderBy(field: string, direction: string) { assert.equal(field, 'history.created_at'); assert.equal(direction, 'DESC'); return this; },
            addOrderBy(field: string, direction: string) { assert.equal(field, 'history.id'); assert.equal(direction, 'DESC'); return this; },
            skip(value: number) { offset = value; return this; },
            take(value: number) { limit = value; return this; },
            async getMany() { return structuredClone(table(model).slice(offset, offset + limit)); },
          };
        },
      };
    },
  } as unknown as EntityManager;
  t.mock.method(AppDataSource, 'getRepository', manager.getRepository.bind(manager) as typeof AppDataSource.getRepository);
  let queue = Promise.resolve();
  t.mock.method(AppDataSource, 'transaction', (async (run: (manager: EntityManager) => Promise<unknown>) => {
    const previous = queue;
    let release!: () => void;
    queue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    const before = [...tables].map(([model, rows]) => [model, structuredClone(rows)] as const);
    try { return await run(manager); }
    catch (error) { for (const [model, rows] of before) tables.set(model, rows); throw error; }
    finally { release(); }
  }) as typeof AppDataSource.transaction);
  const service = new BossCalendarService();
  const seed = () => {
    const entry = {
      id: 'entry', date: '2026-12-15', end_date: null, start_time: '09:00', end_time: '10:00',
      title: 'Narada', description: 'Plan pracy', type: BossCalendarEntryType.MEETING, location: null,
      participant_ids: ['boss', 'admin'], completed: false, completed_at: null, created_by: 'admin', updated_by: null,
    };
    table(BossCalendar).push(entry);
    return structuredClone(entry);
  };
  return { service, table, seed, locks, queries, failHistory: () => { failHistory = true; }, failDelete: () => { failDelete = true; } };
}

test('zmiana terminu zapisuje stare i nowe wartosci oraz autora w tej samej transakcji', async t => {
  const f = fixture(t);
  const original = f.seed();
  const result = await f.service.update('entry', { date: '2026-12-16', start_time: '11:00', end_time: '12:00', updated_by: 'admin' });
  assert.equal(result?.changed, true);
  assert.equal(result?.entry.updated_by, 'admin');
  const [history] = f.table(BossCalendarHistory);
  assert.equal(history.entry_id, 'entry');
  assert.equal(history.actor_id, 'admin');
  assert.equal(history.actor_name, 'Testowy Jan');
  assert.equal(history.action, 'updated');
  assert.equal((history.before as Row).date, original.date);
  assert.equal((history.before as Row).start_time, '09:00');
  assert.equal((history.after as Row).date, '2026-12-16');
  assert.equal((history.after as Row).start_time, '11:00');
  assert.deepEqual(f.locks, [{ mode: 'pessimistic_write' }]);
});

test('identyczny termin i przestawiona lista uczestnikow nie tworza pozornej zmiany', async t => {
  const f = fixture(t);
  f.seed();
  const result = await f.service.update('entry', {
    start_time: '09:00:00', end_time: '10:00:00', end_date: '2026-12-15',
    participant_ids: ['admin', 'boss', 'admin'], updated_by: 'admin',
  });
  assert.equal(result?.changed, false);
  assert.equal(f.table(BossCalendarHistory).length, 0);
  assert.equal(f.table(BossCalendar)[0].updated_by, null);
});

test('blad zapisu historii cofa edycje, utworzenie i zakonczenie spotkania', async t => {
  const f = fixture(t);
  f.seed();
  const before = structuredClone(f.table(BossCalendar));
  f.failHistory();
  await assert.rejects(f.service.update('entry', { start_time: '11:00', updated_by: 'admin' }));
  await assert.rejects(f.service.setCompleted('entry', true, 'admin'));
  await assert.rejects(f.service.create({ date: '2026-12-17', start_time: '09:00', end_time: '10:00', title: 'Nowe', created_by: 'admin' }));
  assert.deepEqual(f.table(BossCalendar), before);
  assert.equal(f.table(BossCalendarHistory).length, 0);
});

test('utworzenie, zakonczenie, cofniecie zakonczenia i usuniecie pozostawiaja historie', async t => {
  const f = fixture(t);
  const entry = await f.service.create({
    date: '2026-12-17', start_time: '09:00', end_time: '10:00', title: 'Nowe', created_by: 'admin', participant_ids: [],
  });
  assert.deepEqual(entry.participant_ids, ['boss']);
  await f.service.setCompleted(entry.id, true, 'boss');
  await f.service.setCompleted(entry.id, true, 'boss');
  await f.service.setCompleted(entry.id, false, 'admin');
  await f.service.delete(entry.id, 'admin');
  assert.equal(f.table(BossCalendar).length, 0);
  assert.deepEqual(f.table(BossCalendarHistory).map(row => row.action), ['created', 'completed', 'reopened', 'deleted']);
  assert.equal(f.table(BossCalendarHistory)[0].before, null);
  assert.equal(f.table(BossCalendarHistory)[3].after, null);
  assert.equal((f.table(BossCalendarHistory)[3].before as Row).title, 'Nowe');
});

test('nieudane usuniecie nie zostawia falszywego wpisu historii', async t => {
  const f = fixture(t);
  f.seed();
  f.failDelete();
  await assert.rejects(f.service.delete('entry', 'admin'));
  assert.equal(f.table(BossCalendar).length, 1);
  assert.equal(f.table(BossCalendarHistory).length, 0);
});

test('pola techniczne przeslane w formularzu nie zmieniaja tozsamosci wpisu ani autora', async t => {
  const f = fixture(t);
  f.seed();
  const forged = { id: 'forged', created_by: 'boss', completed: true, actor_name: 'Falszywy autor' };
  await f.service.update('entry', { ...forged, title: 'Nowy tytul', updated_by: 'admin' });
  const [entry] = f.table(BossCalendar);
  assert.equal(entry.id, 'entry');
  assert.equal(entry.created_by, 'admin');
  assert.equal(entry.completed, false);
  assert.equal(f.table(BossCalendarHistory)[0].actor_name, 'Testowy Jan');
  const created = await f.service.create({ ...forged, date: '2026-12-17', start_time: '09:00', end_time: '10:00', title: 'Nowe', created_by: 'admin' });
  assert.notEqual(created.id, 'forged');
  assert.equal(created.completed, false);
});

test('kolejne edycje zachowuja poprzednia zatwierdzona wersje terminu', async t => {
  const f = fixture(t);
  f.seed();
  await Promise.all([
    f.service.update('entry', { start_time: '11:00', updated_by: 'admin' }),
    f.service.update('entry', { start_time: '12:00', updated_by: 'boss' }),
  ]);
  const history = f.table(BossCalendarHistory);
  assert.equal((history[0].before as Row).start_time, '09:00');
  assert.equal((history[1].before as Row).start_time, '11:00');
  assert.equal((history[1].after as Row).start_time, '12:00');
  assert.equal(history[1].actor_id, 'boss');
});

test('nieistniejacy wpis nie tworzy historii', async t => {
  const f = fixture(t);
  assert.equal(await f.service.update('missing', { title: 'Nowy', updated_by: 'admin' }), null);
  assert.equal(await f.service.setCompleted('missing', true, 'admin'), null);
  assert.equal(await f.service.delete('missing', 'admin'), false);
  assert.equal(f.table(BossCalendarHistory).length, 0);
});

test('historia ma stabilne stronicowanie i bezpieczne parametry wyszukiwania', async t => {
  const f = fixture(t);
  for (let i = 0; i < 35; i++) f.table(BossCalendarHistory).push({ id: String(i) });
  const result = await f.service.getHistory(2, 30, "Narada%'_ OR 1=1");
  assert.equal(result.total, 35);
  assert.equal(result.items.length, 5);
  assert.equal(result.items[0].id, '30');
  assert.equal(result.totalPages, 2);
  assert(!f.queries[0].sql.includes('OR 1=1'));
  assert.equal(f.queries[0].parameters.term, "%Narada\\%'\\_ OR 1=1%");
  assert.equal((await f.service.getHistory(999, 30, '')).page, 2);
});

test('API historii odrzuca szefa i kazda role poza adminem, takze z prawem edycji', async t => {
  const f = fixture(t);
  f.table(User)[0].can_edit_boss_calendar = true;
  let reads = 0;
  t.mock.method(BossCalendarService.prototype, 'getHistory', async (page: number, pageSize: number) => {
    reads++;
    return { items: [], total: 0, page, pageSize, totalPages: 1 };
  });
  const notify = t.mock.method(BossCalendarService.prototype, 'notifyParticipants', async () => {});
  f.seed();
  const app = express();
  app.use(express.json());
  app.use('/boss-calendar', bossCalendarRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/boss-calendar`;
  const headers = (role: UserRole) => ({
    Authorization: `Bearer ${generateAccessToken({ id: 'admin', email: 'test@example.test', role, mobile_allowed: true } as User)}`,
    'Content-Type': 'application/json',
  });
  assert.equal((await fetch(`${origin}/history`)).status, 401);
  for (const role of Object.values(UserRole)) {
    const response = await fetch(`${origin}/history`, { headers: headers(role) });
    assert.equal(response.status, role === UserRole.ADMIN ? 200 : 403, role);
  }
  assert.equal(reads, 1);
  for (const params of ['page=0', 'page=1.5', 'pageSize=100', 'search[x]=test', `search=${'a'.repeat(201)}`]) {
    assert.equal((await fetch(`${origin}/history?${params}`, { headers: headers(UserRole.ADMIN) })).status, 400);
  }
  assert.equal(reads, 1);
  const unchanged = await fetch(`${origin}/entry`, { method: 'PUT', headers: headers(UserRole.ADMIN), body: JSON.stringify({ start_time: '09:00' }) });
  assert.equal(unchanged.status, 200);
  assert.equal(notify.mock.callCount(), 0);
  const changed = await fetch(`${origin}/entry`, { method: 'PUT', headers: headers(UserRole.ADMIN), body: JSON.stringify({ start_time: '11:00', updated_by: 'forged' }) });
  assert.equal(changed.status, 200);
  assert.equal(notify.mock.callCount(), 1);
  assert.equal(f.table(BossCalendarHistory)[0].actor_id, 'admin');
});

test('migracja tworzy tylko nowa tabele i indeks, bez modyfikacji istniejacych spotkan', async () => {
  const statements: string[] = [];
  const runner = { query: async (sql: string) => { statements.push(sql); } } as QueryRunner;
  const migration = new CreateBossCalendarHistory1797300000000();
  await migration.up(runner);
  assert.equal(statements.length, 2);
  assert(statements[0].startsWith('CREATE TABLE "boss_calendar_history"'));
  assert(statements[1].startsWith('CREATE INDEX'));
  assert(!statements.some(sql => /UPDATE|DELETE FROM|ALTER TABLE|INSERT INTO/.test(sql)));
  await migration.down(runner);
  assert.equal(statements[2], 'DROP TABLE "boss_calendar_history"');
});
