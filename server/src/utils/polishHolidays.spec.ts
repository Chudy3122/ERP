import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPolishHoliday } from './polishHolidays';
import { LeaveRequest } from '../models/LeaveRequest.model';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

test('Wigilia jest dniem wolnym od 2025 r., wcześniej nie', () => {
  assert.equal(isPolishHoliday(day('2024-12-24')), false);
  for (const year of [2025, 2026, 2027, 2030]) {
    assert.equal(isPolishHoliday(day(`${year}-12-24`)), true, `${year}-12-24`);
  }
  assert.equal(isPolishHoliday(day('2026-12-23')), false);
});

test('urlop obejmujący Wigilię nie odlicza tego dnia z puli', () => {
  const request = new LeaveRequest();
  // pon 21.12 – pt 25.12.2026: 21, 22, 23 robocze; 24 Wigilia; 25 Boże Narodzenie
  request.start_date = day('2026-12-21');
  request.end_date = day('2026-12-25');
  assert.equal(request.calculateTotalDays(), 3);

  // sam dzień Wigilii nie odlicza nic
  request.start_date = day('2026-12-24');
  request.end_date = day('2026-12-24');
  assert.equal(request.calculateTotalDays(), 0);
});
