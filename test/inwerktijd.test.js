// Inwerktijd: tijdens het inwerken van de kleuring kan de medewerker een andere klant helpen
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';
import { apptBlocks, clashWith } from '../src/availability.js';

const NOW = { date: '2026-12-21', minutes: 8 * 60 }; // maandag, boeken voor dinsdag
const DAY = '2026-12-22';
let server, base, cookie = '';
before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-21 08:00:00' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body) {
  const res = await fetch(base + '/api/' + path, {
    method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

test('blokken met en zonder inwerktijd', () => {
  assert.deepEqual(apptBlocks(600, 720), [{ start_min: 600, end_min: 720 }]);
  assert.deepEqual(apptBlocks(600, 720, 30, 45), [{ start_min: 600, end_min: 630 }, { start_min: 675, end_min: 720 }]);
  const busy = apptBlocks(600, 720, 30, 45);
  assert.equal(clashWith(busy, 630, 675), undefined); // past precies in de inwerktijd
  assert.ok(clashWith(busy, 630, 690)); // loopt door in het afronden
  // Twee kleuringen in elkaar geschoven: de aanbrengtijd van de tweede valt in de inwerktijd van de eerste
  assert.equal(clashWith(busy, 630, 750, { start: 45, min: 45 }), undefined);
});

test('behandeling met inwerktijd opslaan en controleren', async () => {
  const svc = await call('GET', 'admin/bootstrap');
  const kleur = svc.body.services.find((s) => s.name === 'Knippen + kleuren');
  assert.equal(kleur.apply_min, 30);
  assert.equal(kleur.process_min, 45);
  const bad = await call('PUT', `admin/services/${kleur.id}`, { ...kleur, apply_min: 60, process_min: 60 });
  assert.equal(bad.status, 400); // 60 + 60 laat geen afrondtijd over bij 120 min
  const ok = await call('PUT', `admin/services/${kleur.id}`, { ...kleur, apply_min: 30, process_min: 45 });
  assert.equal(ok.status, 200);
});

test('afspraak in de inwerktijd: in de agenda en online', async () => {
  const boot = (await call('GET', 'admin/bootstrap')).body;
  const kleur = boot.services.find((s) => s.name === 'Knippen + kleuren'); // 120 min, 30 + 45 + 45
  const heren = boot.services.find((s) => s.name === 'Knippen heren'); // 30 min
  const sanne = boot.staff[0].id;
  const a = await call('POST', 'admin/appointments', { staff_id: sanne, service_id: kleur.id, date: DAY, start: '10:00', customer: { first_name: 'Kleur' } });
  assert.equal(a.status, 201);
  assert.equal(a.body.gap_start, 30);
  assert.equal(a.body.gap_min, 45);

  // Online: knippen heren (30 min) kan in de inwerktijd 10:30–11:15, niet in aanbrengen of afronden
  const slots = (await call('GET', `slots?date=${DAY}&service_id=${heren.id}&staff_id=${sanne}`)).body.slots.map((s) => s.time);
  assert.ok(slots.includes('10:30'));
  assert.ok(slots.includes('10:45'));
  assert.ok(!slots.includes('10:15'));
  assert.ok(!slots.includes('11:00'));
  assert.ok(slots.includes('12:00'));

  // In de agenda: 10:30–11:00 past, 11:00 en 10:15 niet
  const b = await call('POST', 'admin/appointments', { staff_id: sanne, service_id: heren.id, date: DAY, start: '10:30', customer: { first_name: 'Tussendoor' } });
  assert.equal(b.status, 201);
  assert.equal((await call('POST', 'admin/appointments', { staff_id: sanne, service_id: heren.id, date: DAY, start: '11:00', customer: { first_name: 'Te laat' } })).status, 409);
  assert.equal((await call('POST', 'admin/appointments', { staff_id: sanne, service_id: heren.id, date: DAY, start: '10:15', customer: { first_name: 'Te vroeg' } })).status, 409);

  // Online boeken van een kleuring zet de inwerktijd ook op de afspraak
  const on = await call('POST', 'bookings', { service_id: kleur.id, staff_id: sanne, date: DAY, time: '14:00', first_name: 'Online', email: 'online@example.nl', phone: '0612345678' });
  assert.equal(on.status, 201);
  const appts = (await call('GET', `admin/calendar?from=${DAY}&to=${DAY}`)).body.appointments;
  assert.equal(appts.find((x) => x.start === '14:00').gap_min, 45);
});

test('inwerktijd aanpassen of weghalen bij één afspraak', async () => {
  const boot = (await call('GET', 'admin/bootstrap')).body;
  const kleur = boot.services.find((s) => s.name === 'Knippen + kleuren');
  const st = boot.staff[1].id;
  const a = await call('POST', 'admin/appointments', { staff_id: st, service_id: kleur.id, date: DAY, start: '13:00', customer: { first_name: 'Eigen' }, gap_start: 40, gap_min: 30 });
  assert.equal(a.body.gap_start, 40);
  const off = await call('PUT', `admin/appointments/${a.body.id}`, { gap_min: 0 });
  assert.equal(off.body.gap_min, 0);
  assert.equal(off.body.gap_start, null);
  const tooLong = await call('PUT', `admin/appointments/${a.body.id}`, { gap_start: 60, gap_min: 60 });
  assert.equal(tooLong.status, 400);
  // Verplaatsen houdt de inwerktijd van de behandeling niet vast als die eraf gehaald was
  const moved = await call('PUT', `admin/appointments/${a.body.id}`, { start: '13:30' });
  assert.equal(moved.body.gap_min, 0);
});
