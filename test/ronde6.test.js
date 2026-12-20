// Conceptfacturen: tussentijds opslaan, later bewerken en definitief maken; voorraad gaat meteen af.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';

let NOW = { date: '2026-05-12', minutes: 600 };
function setup() {
  NOW = { date: '2026-05-12', minutes: 600 };
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const api = createApi(db, { now: () => NOW, stamp: () => `${NOW.date} 10:00:00` });
  const ctx = { admin: true, actor: 'Sanne', base: 'http://salon.test/' };
  const h = (m, p, b) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, ctx);
  const pub = (m, p, b) => api.handle(m, p, new URLSearchParams(), b || {}, { base: 'http://salon.test/' });
  return { db, h, pub };
}
const stockOf = (db, id) => db.prepare('SELECT stock FROM products WHERE id = ?').get(id).stock;

test('concept opslaan: geen nummer, wel voorraad eraf; bewerken schuift de voorraad mee', () => {
  const { db, h } = setup();
  const prod = db.prepare('SELECT * FROM products LIMIT 1').get();
  const start = stockOf(db, prod.id);
  let r = h('POST', 'admin/invoices', { draft: true, to_name: 'Bedrijf', lines: [{ kind: 'product', ref_id: prod.id, qty: 3 }] });
  assert.equal(r.status, 201, r.body.error);
  const id = r.body.invoice.id;
  assert.equal(r.body.invoice.status, 'draft');
  assert.match(r.body.invoice.number, /^CONCEPT-/);
  assert.equal(r.body.url, '');
  assert.equal(stockOf(db, prod.id), start - 3);

  // Aanpassen: 3 → 1 stuks, plus een vrije regel
  r = h('PUT', `admin/invoices/${id}`, { to_name: 'Bedrijf BV', lines: [{ kind: 'product', ref_id: prod.id, qty: 1 }, { kind: 'custom', description: 'Advies', unit_price_cents: 5000, vat_rate: 21 }] });
  assert.equal(r.status, 200, r.body.error);
  assert.equal(r.body.invoice.to_name, 'Bedrijf BV');
  assert.equal(r.body.invoice.lines.length, 2);
  assert.equal(stockOf(db, prod.id), start - 1);
  const moves = db.prepare('SELECT delta FROM stock_moves WHERE product_id = ? ORDER BY id').all(prod.id).map((m) => m.delta);
  assert.deepEqual(moves.slice(-2), [-3, 2]);

  // In de lijst onder Concepten, niet bij Open
  assert.equal(h('GET', 'admin/invoices?status=draft').body.invoices.length, 1);
  assert.equal(h('GET', 'admin/invoices?status=open').body.invoices.length, 0);
  assert.equal(h('GET', 'admin/invoices').body.draft_count, 1);
});

test('concept mag nog leeg zijn, definitief maken niet', () => {
  const { h } = setup();
  const r = h('POST', 'admin/invoices', { draft: true, lines: [] });
  assert.equal(r.status, 201, r.body.error);
  const id = r.body.invoice.id;
  assert.equal(h('POST', `admin/invoices/${id}/finalize`, {}).status, 400);
  assert.equal(h('POST', `admin/invoices/${id}/finalize`, { lines: [{ kind: 'service', ref_id: 1 }] }).status, 400); // geen naam
  assert.equal(h('POST', 'admin/invoices', { to_name: 'Jan', lines: [] }).status, 400); // gewone factuur blijft streng
});

test('definitief maken: volgend nummer, geen dubbele voorraad, daarna niet meer te wijzigen', () => {
  const { db, h } = setup();
  const prod = db.prepare('SELECT * FROM products LIMIT 1').get();
  const start = stockOf(db, prod.id);
  const d = h('POST', 'admin/invoices', { draft: true, to_name: 'Later', lines: [{ kind: 'product', ref_id: prod.id, qty: 2 }] }).body.invoice;
  // Intussen een gewone factuur
  assert.equal(h('POST', 'admin/invoices', { to_name: 'Jan', lines: [{ kind: 'service', ref_id: 1 }] }).body.invoice.number, 'F2026-0001');
  // Mailen of betalen kan nog niet
  assert.equal(h('POST', `admin/invoices/${d.id}/send`, { to: 'a@b.nl' }).status, 400);
  assert.equal(h('POST', `admin/invoices/${d.id}/paid`, { method: 'bank' }).status, 400);
  assert.equal(h('POST', `admin/invoices/${d.id}/credit`, {}).status, 400);

  NOW = { date: '2026-05-20', minutes: 600 };
  const r = h('POST', `admin/invoices/${d.id}/finalize`, { to_name: 'Later', date: '2026-05-20', due_days: 14, lines: [{ kind: 'product', ref_id: prod.id, qty: 2 }] });
  assert.equal(r.status, 200, r.body.error);
  assert.equal(r.body.invoice.number, 'F2026-0002');
  assert.equal(r.body.invoice.status, 'open');
  assert.equal(r.body.invoice.due_date, '2026-06-03');
  assert.ok(r.body.url.includes('factuur.html?t='));
  assert.equal(stockOf(db, prod.id), start - 2);
  // Een nieuwe factuur gaat verder met 0003 (ook al heeft het concept een hoger id)
  assert.equal(h('POST', 'admin/invoices', { to_name: 'Piet', lines: [{ kind: 'service', ref_id: 1 }] }).body.invoice.number, 'F2026-0003');
  assert.equal(h('PUT', `admin/invoices/${d.id}`, { to_name: 'X', lines: [] }).status, 400);
  assert.equal(h('DELETE', `admin/invoices/${d.id}`).status, 400);
  assert.equal(h('POST', `admin/invoices/${d.id}/send`, { to: 'a@b.nl' }).status, 200);
});

test('concept verwijderen zet de producten terug op voorraad', () => {
  const { db, h } = setup();
  const prod = db.prepare('SELECT * FROM products LIMIT 1').get();
  const start = stockOf(db, prod.id);
  const d = h('POST', 'admin/invoices', { draft: true, to_name: 'Weg', lines: [{ kind: 'product', ref_id: prod.id, qty: 4 }] }).body.invoice;
  assert.equal(stockOf(db, prod.id), start - 4);
  assert.equal(h('DELETE', `admin/invoices/${d.id}`).status, 200);
  assert.equal(stockOf(db, prod.id), start);
  assert.equal(h('GET', `admin/invoices/${d.id}`).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invoice_lines WHERE invoice_id = ?').get(d.id).n, 0);
});

test('concepten tellen niet mee in omzet, export en de link voor de klant', () => {
  const { db, h, pub } = setup();
  const d = h('POST', 'admin/invoices', { draft: true, to_name: 'Concept', lines: [{ kind: 'custom', description: 'Styling', unit_price_cents: 24200, vat_rate: 21 }] }).body.invoice;
  const token = db.prepare('SELECT token FROM invoices WHERE id = ?').get(d.id).token;
  assert.equal(pub('GET', `invoice/${token}`).status, 404);
  assert.equal(pub('POST', `invoice/${token}/pay`).status, 404);
  const rev = h('GET', 'admin/reports/revenue?group=year').body;
  assert.equal(rev.total.gross_cents, 0);
  const ins = h('GET', 'admin/reports/insights?from=2026-05-01&to=2026-05-31').body;
  assert.ok(!JSON.stringify(ins).includes('Styling'));
  const exp = h('GET', 'admin/export?from=2026-05-01&to=2026-05-31');
  assert.equal(exp.status, 200);
  assert.equal(exp.body.invoices.length, 0);
});
