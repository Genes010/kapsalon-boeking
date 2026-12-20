// Bekende klant zoekt zichzelf op bij online boeken (e-mail + telefoon)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-22', minutes: 14 * 60 };
let server, base, cookie = '';
before(async () => {
  const db = openDb(':memory:');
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

test('klant vindt zichzelf met e-mail en telefoon, met vorige behandelingen', async () => {
  const cust = { first_name: 'Noor', last_name: 'Vos', email: 'noor@example.nl', phone: '06 1234 5678' };
  await post('admin/appointments', { staff_id: 1, service_id: 1, date: '2026-11-03', start: '10:00', customer: cust }, true);
  await post('admin/appointments', { staff_id: 2, service_id: 5, date: '2026-12-01', start: '11:00', customer: cust }, true);
  const r = await post('customers/lookup', { email: 'NOOR@example.nl', phone: '+31612345678' });
  assert.equal(r.status, 200);
  assert.equal(r.body.found, true);
  assert.equal(r.body.first_name, 'Noor');
  assert.equal(r.body.recent.length, 2);
  assert.equal(r.body.recent[0].date, '2026-12-01'); // nieuwste eerst
  assert.equal(r.body.last.service_id, 5);
});

test('verkeerd telefoonnummer of onbekend e-mailadres: niets gevonden, geen gegevens', async () => {
  const r = await post('customers/lookup', { email: 'noor@example.nl', phone: '0699999999' });
  assert.deepEqual(r.body, { found: false });
  assert.deepEqual((await post('customers/lookup', { email: 'niemand@example.nl', phone: '0612345678' })).body, { found: false });
  assert.equal((await post('customers/lookup', { email: 'geen-mail', phone: '0612345678' })).status, 400);
});

test('na te veel pogingen geblokkeerd', async () => {
  for (let i = 0; i < 8; i++) await post('customers/lookup', { email: 'lisa@example.nl', phone: '0611111111' });
  const r = await post('customers/lookup', { email: 'lisa@example.nl', phone: '0611111111' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Te veel pogingen/);
});
