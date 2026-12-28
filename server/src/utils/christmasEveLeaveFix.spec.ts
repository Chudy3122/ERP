import assert from 'node:assert/strict';
import { test } from 'node:test';
import { christmasEveCorrectedDays, ChristmasEveLeaveRow } from './christmasEveLeaveFix';
import { isPolishHoliday } from './polishHolidays';

const row = (patch: Partial<ChristmasEveLeaveRow>): ChristmasEveLeaveRow => ({
  start_date: '2026-12-21', end_date: '2026-12-25', total_days: 4, leave_type: 'vacation', ...patch,
});

test('urlop przez święta 2026: Wigilia przestaje odliczać dzień (4 -> 3)', () => {
  // pon 21 – pt 25.12.2026: 21, 22, 23 robocze; 24 Wigilia (dawniej liczona); 25 święto
  assert.equal(christmasEveCorrectedDays(row({})), 3);
});

test('sam dzień Wigilii 2025 i 2026 nie odlicza nic (1 -> 0)', () => {
  for (const d of ['2025-12-24', '2026-12-24']) {
    assert.equal(christmasEveCorrectedDays(row({ start_date: d, end_date: d, total_days: 1 })), 0);
  }
});

test('wniosek przez przełom roku 2026/2027 traci tylko Wigilię', () => {
  // 22.12.2026 – 08.01.2027: robocze 22, 23, 28, 29, 30, 31, 4, 5, 7, 8 = 10 (6.01 święto), + Wigilia = 11 dawniej
  assert.equal(christmasEveCorrectedDays(row({ start_date: '2026-12-22', end_date: '2027-01-08', total_days: 11 })), 10);
});

test('obie Wigilie w jednym wniosku odejmują 2 dni', () => {
  // 22.12.2025 – 31.12.2026; dni robocze liczone z aktualną listą świąt (z Wigilią)
  let workingDays = 0;
  for (const d = new Date('2025-12-22T00:00:00Z'); d <= new Date('2026-12-31T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !isPolishHoliday(d)) workingDays++;
  }
  const oldCount = workingDays + 2; // dawniej obie Wigilie liczone jako robocze
  assert.equal(christmasEveCorrectedDays(row({ start_date: '2025-12-22', end_date: '2026-12-31', total_days: oldCount })), workingDays);
});

test('ręcznie zmienione dni (np. pół dnia) zostają bez zmian', () => {
  assert.equal(christmasEveCorrectedDays(row({ start_date: '2026-12-24', end_date: '2026-12-24', total_days: 0.5 })), null);
  assert.equal(christmasEveCorrectedDays(row({ total_days: 3 })), null); // już poprawny
  assert.equal(christmasEveCorrectedDays(row({ total_days: 5 })), null);
});

test('wnioski godzinowe, bez Wigilii albo sprzed 2025 nie są ruszane', () => {
  assert.equal(christmasEveCorrectedDays(row({ leave_type: 'occasional_hourly', start_date: '2026-12-24', end_date: '2026-12-24', total_days: 0.125 })), null);
  assert.equal(christmasEveCorrectedDays(row({ start_date: '2026-12-28', end_date: '2026-12-30', total_days: 3 })), null);
  assert.equal(christmasEveCorrectedDays(row({ start_date: '2024-12-24', end_date: '2024-12-24', total_days: 1 })), null);
});

test('zapisane dni jako tekst z bazy też są rozpoznane', () => {
  assert.equal(christmasEveCorrectedDays(row({ total_days: '4' })), 3);
});
