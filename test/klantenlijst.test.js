// Klantenlijst: meer dan 50 klanten, in delen ophalen met een totaal
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

let server, base, cookie = '', db;
before(async () => {
  db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const ins = db.prepare("INSERT INTO customers (first_name, last_name, email, phone) VALUES (?, ?, '', '')");
  for (let i = 0; i < 260; i++) ins.run(`Klant${String(i).padStart(3, '0')}`, i % 2 ? 'Even' : 'Oneven');
  const app = createApp(db, { password: 'geheim', secret: 's' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
const get = async (p) => (await fetch(base + '/api/admin/' + p, { headers: { Cookie: cookie } })).json();

test('alle klanten zijn in delen op te halen', async () => {
  const { total } = await get('customers/count');
  assert.ok(total >= 260);
  const seen = new Set();
  for (let off = 0; off < total; off += 100) {
    const rows = await get(`customers?limit=100&offset=${off}`);
    rows.forEach((c) => seen.add(c.id));
  }
  assert.equal(seen.size, total);
  assert.equal((await get('customers')).length, 50); // standaard nog steeds 50 (zoekvelden)
});

test('zoeken geeft het juiste totaal', async () => {
  const { total } = await get('customers/count?q=Oneven');
  assert.equal(total, 130);
  assert.equal((await get('customers?q=Klant25&limit=500')).length, 10);
});
