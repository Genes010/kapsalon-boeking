// Bekende klant zoekt zichzelf op bij online boeken (e-mail + telefoon)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-22', minutes: 14 * 60 };
let server, base, cookie = '';
before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-22 14:00:00' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
const post = async (path, body, admin) => {
  const res = await fetch(base + '/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(admin ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

test('klant vindt zichzelf met alleen het e-mailadres, met vorige behandelingen', async () => {
  const cust = { first_name: 'Noor', last_name: 'Vos', email: 'noor@example.nl', phone: '06 1234 5678' };
  await post('admin/appointments', { staff_id: 1, service_id: 1, date: '2026-11-03', start: '10:00', customer: cust }, true);
  await post('admin/appointments', { staff_id: 2, service_id: 5, date: '2026-12-01', start: '11:00', customer: cust }, true);
  const r = await post('customers/lookup', { email: 'NOOR@example.nl' });
  assert.equal(r.status, 200);
  assert.equal(r.body.found, true);
  assert.equal(r.body.first_name, 'Noor');
  assert.equal(r.body.phone, undefined); // telefoonnummer wordt niet getoond
  assert.equal(r.body.recent.length, 2);
  assert.equal(r.body.recent[0].date, '2026-12-01'); // nieuwste eerst
  assert.equal(r.body.last.service_id, 5);
});

test('onbekend e-mailadres: niets gevonden', async () => {
  assert.deepEqual((await post('customers/lookup', { email: 'niemand@example.nl' })).body, { found: false });
  assert.equal((await post('customers/lookup', { email: 'geen-mail' })).status, 400);
});
