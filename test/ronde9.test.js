// Strakke agenda (anti-gaten): online alleen tijden die aansluiten en geen dood gat achterlaten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tightSlots, toHHMM } from '../src/availability.js';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';

const day = [{ start_min: 540, end_min: 1020 }]; // 09:00-17:00
const times = (o) => tightSlots({ ranges: day, duration: 45, step: 15, busy: [], minGap: 45, ...o }).map(toHHMM);

test('rekenvoorbeeld: 09:00-17:00, afspraak 10:30-12:00, knippen 45 min', () => {
  assert.deepEqual(times({ busy: [{ id: 1, start_min: 630, end_min: 720 }] }), ['09:00', '09:45', '12:00', '16:15']);
});

test('aansluiten op een pauze en op een afspraak die niet op het kwartier eindigt', () => {
  const busy = [{ id: null, start_min: 750, end_min: 780 }, { id: 1, start_min: 540, end_min: 590 }]; // pauze 12:30-13:00, afspraak 09:00-09:50
  assert.deepEqual(times({ busy, minGap: 30 }), ['09:50', '11:45', '13:00', '16:15']);
});

test('dood gat: een tijd die 15 minuten overlaat wordt niet getoond', () => {
  // vrij 09:00-11:00, daarna bezet: 45 min op 10:00 laat 15 min over na
  const busy = [{ id: 1, start_min: 660, end_min: 1020 }];
  assert.deepEqual(times({ busy, minGap: 30 }), ['09:00', '10:15']);
  // past alleen met een dood gat: liever dat dan geen afspraak
  const krap = [{ id: 1, start_min: 600, end_min: 1020 }]; // vrij 09:00-10:00
  assert.deepEqual(times({ busy: krap, minGap: 30 }), ['09:00', '09:15']);
});

test('lege dag: alleen begin van de ochtend en van de middag', () => {
  assert.deepEqual(times({ emptyDay: true, afternoon: 780 }), ['09:00', '13:00']);
  // met een pauze is het begin van de middag het einde van de pauze
  assert.deepEqual(times({ emptyDay: true, afternoon: 780, busy: [{ id: null, start_min: 720, end_min: 750 }] }), ['09:00', '12:30']);
  // zonder de regel: aansluiten op begin en einde
  assert.deepEqual(times({ emptyDay: false }), ['09:00', '16:15']);
});

test('slim: bij weinig aansluitende tijden ook de tijden zonder dood gat', () => {
  const busy = [{ id: 1, start_min: 630, end_min: 720 }];
  // 4 aansluitende tijden: met minimum 3 blijft het strak
  assert.deepEqual(times({ busy, minCount: 3 }), ['09:00', '09:45', '12:00', '16:15']);
  // met minimum 5 komen de tijden zonder dood gat erbij (09:15/09:30 laten een te klein gat over)
  const t = times({ busy, minCount: 5, minGap: 30 });
  assert.ok(t.includes('13:00') && t.includes('09:00') && !t.includes('09:15'));
});

test('inwerktijd van een andere afspraak vullen', () => {
  // kleuring 09:00-11:00 met inwerktijd 09:30-10:15
  const busy = [{ id: 1, start_min: 540, end_min: 570 }, { id: 1, start_min: 615, end_min: 660 }];
  assert.ok(times({ busy, minGap: 30 }).includes('09:30'));
});

test('online: strak is standaard, uit geeft alle tijden, instellingen controleren', () => {
  const db = openDb(':memory:');
  const api = createApi(db, { now: () => ({ date: '2026-12-21', minutes: 600 }), stamp: () => '2026-12-21 10:00:00' });
  const h = (m, p, b, admin) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, admin ? { admin: true, actor: 'S' } : {});
  const slots = () => h('GET', 'slots?service_id=1&date=2026-12-29&staff_id=1').body.slots.map((s) => s.time);
  assert.deepEqual(slots(), ['09:00', '13:00']); // lege dag
  const r = h('POST', 'bookings', { service_id: 1, date: '2026-12-29', time: '13:00', staff_id: 1, first_name: 'A', last_name: 'B', email: 'a@b.nl', phone: '0612345678' });
  assert.equal(r.status, 201, r.body.error);
  assert.deepEqual(slots(), ['09:00', '12:15', '13:45', '17:15']);
  // een tijd die niet wordt aangeboden kan ook niet geboekt worden
  const no = h('POST', 'bookings', { service_id: 1, date: '2026-12-29', time: '10:30', staff_id: 1, first_name: 'C', last_name: 'D', email: 'c@d.nl', phone: '0612345679' });
  assert.equal(no.status, 409);
  // de salon zelf kan wel alles inplannen
  const free = h('GET', 'admin/free?date=2026-12-29&service_id=1&staff_id=1', null, true).body;
  assert.ok(JSON.stringify(free).includes('10:30'));
  assert.equal(h('PUT', 'admin/settings', { slot_mode: 'uit' }, true).status, 200);
  assert.ok(slots().length > 10);
  assert.equal(h('PUT', 'admin/settings', { slot_mode: 'soms' }, true).status, 400);
  assert.equal(h('PUT', 'admin/settings', { slot_mode: 'slim', slot_slim_min: 4 }, true).status, 200);
  assert.equal(h('PUT', 'admin/settings', { slot_slim_min: 0 }, true).status, 400);
  assert.equal(h('PUT', 'admin/settings', { slot_afternoon: '25:00' }, true).status, 400);
  assert.equal(h('PUT', 'admin/settings', { slot_min_gap: 300 }, true).status, 400);
  setSettings(db, { slot_mode: 'strak', slot_empty_day: false });
  assert.ok(slots().includes('09:00'));
});
