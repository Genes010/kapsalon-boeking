import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeSlots, weekday, addDays, isValidDate, nowLocal } from '../src/availability.js';

test('freeSlots respecteert openingstijden en duur', () => {
  const s = freeSlots({ hours: { open: '09:00', close: '10:00' }, duration: 30, step: 15, busy: [] });
  assert.deepEqual(s, [540, 555, 570]); // 09:00, 09:15, 09:30
});

test('freeSlots slaat bezette tijden over', () => {
  const s = freeSlots({
    hours: { open: '09:00', close: '11:00' }, duration: 30, step: 15,
    busy: [{ start_min: 570, end_min: 600 }], // 09:30–10:00
  });
  assert.deepEqual(s, [540, 600, 615, 630]);
});

test('freeSlots met earliest en gesloten dag', () => {
  assert.deepEqual(freeSlots({ hours: null, duration: 30, step: 15, busy: [] }), []);
  const s = freeSlots({ hours: { open: '09:00', close: '10:00' }, duration: 30, step: 15, busy: [], earliest: 560 });
  assert.deepEqual(s, [570]);
});

test('datumhulpjes', () => {
  assert.equal(weekday('2026-12-20'), 0); // zondag
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.ok(isValidDate('2026-02-28'));
  assert.ok(!isValidDate('2026-02-30'));
  assert.ok(!isValidDate('20-12-2026'));
});

test('nowLocal gebruikt de tijdzone van de salon', () => {
  const n = nowLocal('Europe/Amsterdam', new Date('2026-07-01T22:30:00Z'));
  assert.deepEqual(n, { date: '2026-07-02', minutes: 30 }); // zomertijd: UTC+2
});
