import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

// Vaste "nu": maandag 21 december 2026, 10:00
const NOW = { date: '2026-12-21', minutes: 600 };
const TUESDAY = '2026-12-22';
let server, base, cookie = '';

before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function call(method, path, body, withCookie) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(withCookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setC = res.headers.get('set-cookie');
  if (setC) cookie = setC.split(';')[0];
  return { status: res.status, body: await res.json() };
}

const booking = (extra = {}) => ({
  service_id: 1, date: TUESDAY, time: '09:00',
  first_name: 'Anna', last_name: 'de Vries', email: 'anna@example.com', phone: '0612345678', ...extra,
});

test('info geeft behandelingen en medewerkers', async () => {
  const r = await call('GET', '/api/info');
  assert.equal(r.status, 200);
  assert.ok(r.body.services.length > 0);
  assert.ok(r.body.staff.length > 0);
});

test('maandag gesloten, dinsdag heeft tijden', async () => {
  const mon = await call('GET', '/api/slots?date=2026-12-21&service_id=1');
  assert.equal(mon.body.slots.length, 0);
  const tue = await call('GET', `/api/slots?date=${TUESDAY}&service_id=1`);
  assert.equal(tue.body.slots[0].time, '09:00');
  // Sanne (1) en Mo (2) werken op dinsdag, Lisa (3) niet
  assert.deepEqual(tue.body.slots[0].staff_ids, [1, 2]);
});

test('boeken, dubbel boeken wordt verdeeld en daarna geweigerd', async () => {
  const a = await call('POST', '/api/bookings', booking());
  assert.equal(a.status, 201);
  const b = await call('POST', '/api/bookings', booking({ email: 'bram@example.com', first_name: 'Bram' }));
  assert.equal(b.status, 201);
  assert.notEqual(a.body.appointment.staff_name, b.body.appointment.staff_name);
  const c = await call('POST', '/api/bookings', booking({ email: 'cor@example.com', first_name: 'Cor' }));
  assert.equal(c.status, 409);

  const tue = await call('GET', `/api/slots?date=${TUESDAY}&service_id=1`);
  assert.ok(!tue.body.slots.some((s) => s.time === '09:00' || s.time === '09:30'));
});

test('validatie van klantgegevens', async () => {
  const r = await call('POST', '/api/bookings', booking({ email: 'geen-email', time: '13:00' }));
  assert.equal(r.status, 400);
});

test('klant kan via token bekijken en annuleren (tot 48 uur van tevoren)', async () => {
  // Morgen: te laat om zelf te annuleren
  const late = await call('POST', '/api/bookings', booking({ time: '15:00' }));
  const lv = await call('GET', `/api/bookings/${late.body.token}`);
  assert.equal(lv.body.can_cancel, false);
  assert.match(lv.body.why_not, /48 uur/);
  assert.equal((await call('POST', `/api/bookings/${late.body.token}/cancel`)).status, 400);
  const a = await call('POST', '/api/bookings', booking({ date: '2026-12-29', time: '14:00' }));
  const t = a.body.token;
  const v = await call('GET', `/api/bookings/${t}`);
  assert.equal(v.body.can_cancel, true);
  const c = await call('POST', `/api/bookings/${t}/cancel`);
  assert.equal(c.status, 200);
  const v2 = await call('GET', `/api/bookings/${t}`);
  assert.equal(v2.body.appointment.status, 'cancelled');
});

test('admin vereist inloggen', async () => {
  assert.equal((await call('GET', '/api/admin/bootstrap')).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { password: 'fout' })).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { password: 'geheim' })).status, 200);
  assert.equal((await call('GET', '/api/admin/bootstrap', null, true)).status, 200);
});

test('admin: afspraak maken, overlap, verplaatsen en annuleren', async () => {
  const mk = (extra) => call('POST', '/api/admin/appointments', {
    staff_id: 3, service_id: 5, date: '2026-12-23', start: '10:00',
    customer: { first_name: 'Dirk', phone: '0687654321' }, ...extra,
  }, true);
  const a = await mk();
  assert.equal(a.status, 201);
  assert.equal(a.body.end, '10:30');
  assert.equal(a.body.customer_name, 'Dirk');

  const clash = await mk({ start: '10:15' });
  assert.equal(clash.status, 409);
  const forced = await mk({ start: '10:15', allow_overlap: true });
  assert.equal(forced.status, 201);

  const moved = await call('PUT', `/api/admin/appointments/${a.body.id}`, { start: '15:00' }, true);
  assert.equal(moved.status, 200);
  assert.equal(moved.body.start, '15:00');
  assert.equal(moved.body.end, '15:30');

  const cal = await call('GET', '/api/admin/calendar?from=2026-12-23&days=1', null, true);
  assert.equal(cal.body.appointments.length, 2);

  await call('DELETE', `/api/admin/appointments/${forced.body.id}`, null, true);
  const cal2 = await call('GET', '/api/admin/calendar?from=2026-12-23&days=1', null, true);
  assert.equal(cal2.body.appointments.length, 1);

  // Online slot bij Lisa om 15:00 is nu bezet
  const slots = await call('GET', '/api/slots?date=2026-12-23&service_id=5&staff_id=3');
  assert.ok(!slots.body.slots.some((s) => s.time === '15:00'));
});

test('admin: klant zoeken met historie', async () => {
  const r = await call('GET', '/api/admin/customers?q=anna', null, true);
  assert.equal(r.body.length, 1);
  const d = await call('GET', `/api/admin/customers/${r.body[0].id}`, null, true);
  assert.ok(d.body.history.length >= 2);
});

test('admin: instellingen valideren', async () => {
  const bad = await call('PUT', '/api/admin/settings', { opening_hours: { 1: { open: '18:00', close: '09:00' } } }, true);
  assert.equal(bad.status, 400);
  const ok = await call('PUT', '/api/admin/settings', { salon_name: 'Test Salon' }, true);
  assert.equal(ok.body.salon_name, 'Test Salon');
});
