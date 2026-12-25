// Bekende klant logt in bij online boeken: e-mailadres, dan een code van 6 cijfers uit de mail
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-22', minutes: 14 * 60 };
let server, base, cookie = '', db;
before(async () => {
  db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit', lookup_code: true }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', channels: { email: true }, now: () => NOW, stamp: () => '2026-12-22 14:00:00' });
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

const codeFor = (email) => db.prepare("SELECT subject FROM messages WHERE kind = 'login_code' AND to_addr = ? ORDER BY id DESC").get(email)?.subject.match(/(\d{6})$/)[1];

test('klant logt in met e-mailadres en code uit de mail, en ziet dan vorige behandelingen', async () => {
  const cust = { first_name: 'Noor', last_name: 'Vos', email: 'noor@example.nl', phone: '06 1234 5678' };
  await post('admin/appointments', { staff_id: 1, service_id: 1, date: '2026-11-03', start: '10:00', customer: cust }, true);
  await post('admin/appointments', { staff_id: 2, service_id: 5, date: '2026-12-01', start: '11:00', customer: cust }, true);
  const s = await post('customers/lookup', { email: 'NOOR@example.nl' });
  assert.deepEqual(s.body, { sent: true }); // geen naam of gegevens zonder code
  const code = codeFor('noor@example.nl');
  assert.match(code, /^\d{6}$/);
  const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
  assert.equal((await post('customers/lookup/verify', { email: 'noor@example.nl', code: wrong })).status, 400);
  const r = await post('customers/lookup/verify', { email: 'noor@example.nl', code });
  assert.equal(r.status, 200);
  assert.equal(r.body.found, true);
  assert.equal(r.body.first_name, 'Noor');
  assert.equal(r.body.phone, undefined); // telefoonnummer wordt niet getoond
  assert.equal(r.body.recent.length, 2);
  assert.equal(r.body.recent[0].date, '2026-12-01'); // nieuwste eerst
  assert.equal(r.body.last.service_id, 5);
  // Een code werkt één keer
  assert.equal((await post('customers/lookup/verify', { email: 'noor@example.nl', code })).status, 400);
});

test('onbekend adres: zelfde antwoord, geen mail, code werkt nooit', async () => {
  assert.deepEqual((await post('customers/lookup', { email: 'niemand@example.nl' })).body, { sent: true });
  assert.equal(codeFor('niemand@example.nl'), undefined);
  assert.equal((await post('customers/lookup/verify', { email: 'niemand@example.nl', code: '123456' })).status, 400);
  assert.equal((await post('customers/lookup', { email: 'geen-mail' })).status, 400);
});

test('raden gaat niet: na 5 foute codes is de code ongeldig, hooguit 3 codes per uur', async () => {
  const cust = { first_name: 'Sem', last_name: 'Raad', email: 'sem@example.nl', phone: '06 2222 3333' };
  await post('admin/appointments', { staff_id: 1, service_id: 1, date: '2026-11-04', start: '10:00', customer: cust }, true);
  await post('customers/lookup', { email: 'sem@example.nl' });
  const code = codeFor('sem@example.nl');
  const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
  for (let i = 0; i < 5; i++) await post('customers/lookup/verify', { email: 'sem@example.nl', code: wrong });
  const r = await post('customers/lookup/verify', { email: 'sem@example.nl', code });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /verlopen|nieuwe code/);
  await post('customers/lookup', { email: 'sem@example.nl' });
  await post('customers/lookup', { email: 'sem@example.nl' });
  assert.equal((await post('customers/lookup', { email: 'sem@example.nl' })).status, 429);
});

test('zonder code (standaard): bekende klant ziet meteen de gegevens', async () => {
  const { openDb } = await import('../src/db.js');
  const { createApp } = await import('../src/app.js');
  const db = openDb(':memory:');
  db.prepare("INSERT INTO customers (first_name, last_name, email, phone) VALUES ('Eva', 'V', 'eva@x.nl', '0612345678')").run();
  const app = createApp(db, { password: 'p', secret: 's' });
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const post = (email) => fetch(`http://127.0.0.1:${srv.address().port}/api/customers/lookup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) }).then((r) => r.json());
  const r = await post('eva@x.nl');
  assert.equal(r.found, true);
  assert.equal(r.phone, undefined);
  assert.equal((await post('onbekend@x.nl')).found, false);
  srv.close();
});
