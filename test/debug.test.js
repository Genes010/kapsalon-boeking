// Fouten uit de debugronde van december 2026
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';

function setup() {
  const db = openDb(':memory:');
  const api = createApi(db, { now: () => ({ date: '2026-12-21', minutes: 600 }), stamp: () => '2026-12-21 10:00:00' });
  const h = (m, p, b = {}, q = '') => api.handle(m, p, new URLSearchParams(q), b, { admin: true, user: { id: 0, name: 'T', role: 'eigenaar' } });
  return { db, api, h };
}
const line = { kind: 'custom', description: 'Knippen', qty: 1, unit_price_cents: 2500, vat_rate: 9 };

test('klant met een factuur is te verwijderen; de factuur blijft', () => {
  const { db, h } = setup();
  const c = h('POST', 'admin/customers', { first_name: 'Eva', last_name: 'V', email: 'eva@example.com' }).body;
  const inv = h('POST', 'admin/invoices', { customer_id: c.id, to_name: 'Eva V', lines: [line] });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const invId = db.prepare('SELECT id FROM invoices').get().id;
  db.prepare("INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, token, created_at, online_name) VALUES (?, 1, 1, '2026-01-05', 600, 630, 'tok', '2026-01-01', 'Eva V')").run(c.id);
  assert.equal(h('DELETE', `admin/customers/${c.id}`).status, 200);
  const row = db.prepare('SELECT customer_id, to_name FROM invoices WHERE id = ?').get(invId);
  assert.deepEqual({ ...row }, { customer_id: null, to_name: 'Eva V' });
  assert.equal(h('GET', `admin/invoices/${invId}`).status, 200);
  assert.equal(db.prepare("SELECT online_name FROM appointments WHERE token = 'tok'").get().online_name, ''); // ook deze naam is weg
});

test('automatisch anonimiseren werkt ook bij klanten met een factuur', () => {
  const { db, api, h } = setup();
  for (const n of ['A', 'B', 'C']) {
    const id = h('POST', 'admin/customers', { first_name: n, last_name: 'Oud' }).body.id;
    if (n === 'A') assert.equal(h('POST', 'admin/invoices', { customer_id: id, to_name: 'A', lines: [line] }).status, 201);
  }
  db.exec("UPDATE customers SET created_at = '2020-01-01 10:00:00'");
  setSettings(db, { retention_months: 24 });
  assert.deepEqual(api.housekeeping(true), { anonymized: 3 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers').get().n, 0);
});

test('kapotte links en rare invoer geven een nette melding, geen serverfout', () => {
  const { h } = setup();
  for (const p of ['bookings/%E0%A4%A', 'portal/%', 'waitlist/%E0%A4%A', 'unsubscribe/%zz']) assert.equal(h('GET', p).status, 404, p);
  for (const p of ['customers', 'products', 'services']) assert.equal(h('POST', `admin/${p}/import`, { rows: [null] }).status, 400, p);
  assert.equal(h('POST', 'admin/sales', { lines: [null] }).status, 400);
  assert.equal(h('PUT', 'admin/categories', { list: [null] }).status, 400);
  const shift = h('GET', 'admin/roster', {}, 'from=2026-12-21&to=2026-12-27');
  assert.equal(shift.status, 200);
});
