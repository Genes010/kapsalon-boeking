// Verf en oxidant: voorraad in gram/ml, vaste notering in het kleurrecept, afboeken bij afrekenen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';
import { parseMix } from '../src/verf.js';

let NOW = { date: '2026-05-12', minutes: 600 };
function setup() {
  NOW = { date: '2026-05-12', minutes: 600 };
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const api = createApi(db, { now: () => NOW, stamp: () => `${NOW.date} 10:00:00` });
  const ctx = { admin: true, actor: 'Sanne', base: 'http://salon.test/' };
  const h = (m, p, b) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, ctx);
  const cust = h('POST', 'admin/customers', { first_name: 'Anna', last_name: 'de Vries', phone: '0612345678' }).body;
  return { db, h, cust };
}
const P = [{ id: 1, name: 'Kleur 7.1', code: '7.1', unit: 'g' }, { id: 2, name: 'Kleur 7.0', code: '7.0', unit: 'g' }, { id: 3, name: 'Oxidant 6%', code: 'OX6', unit: 'ml' }];
const stock = (db, code) => db.prepare('SELECT stock FROM products WHERE code = ?').get(code).stock;
const sell = (h, customer_id, extra = {}) => {
  const r = h('POST', 'admin/sales', { customer_id, lines: [{ kind: 'service', ref_id: 1 }], payments: [{ method: 'cash', amount_cents: 999999 }], ...extra });
  assert.equal(r.status, 201, r.body.error);
  return r.body;
};

test('notering lezen: code en hoeveelheid in beide volgordes, met of zonder eenheid', () => {
  let r = parseMix('7.1 30 + 7.0 30 + OX6 60', P);
  assert.equal(r.errors, 0);
  assert.deepEqual(r.lines, [{ product_id: 1, amount: 30 }, { product_id: 2, amount: 30 }, { product_id: 3, amount: 60 }]);
  r = parseMix('30 gr 7.1 + 30g 7.0\nox6 60ml', P);
  assert.equal(r.errors, 0);
  assert.deepEqual(r.lines.map((l) => l.amount), [30, 30, 60]);
  r = parseMix('71 30 + 7.1 + 7,0 25', P);
  assert.equal(r.errors, 2);
  assert.match(r.parts[0].error, /onbekend/);
  assert.equal(r.parts[1].error, 'Geen hoeveelheid');
  assert.equal(r.parts[2].product_id, 2); // 7,0 met komma wordt 7.0
  assert.equal(parseMix('', P).parts.length, 0);
});

test('verf als verbruik: code verplicht en uniek, beginvoorraad in tubes, niet te verkopen', () => {
  const { db, h } = setup();
  assert.equal(h('POST', 'admin/products', { name: 'Kleur X', consumable: true, pack_amount: 60 }).status, 400);
  assert.equal(h('POST', 'admin/products', { name: 'Kleur X', consumable: true, code: '7.1', pack_amount: 60 }).status, 400); // al in gebruik (voorbeeldverf)
  assert.equal(h('POST', 'admin/products', { name: 'Kleur X', consumable: true, code: '9 1', pack_amount: 60 }).status, 400);
  const r = h('POST', 'admin/products', { name: 'Kleur 9.1', consumable: true, code: '9.1', pack_amount: 60, stock: 3, price_cents: 999 });
  assert.equal(r.status, 201, r.body.error);
  assert.equal(r.body.stock, 180);
  assert.equal(r.body.price_cents, 0);
  assert.equal(r.body.consumable, 1);
  // Bijboeken in gram
  assert.equal(h('POST', `admin/products/${r.body.id}/stock`, { delta: 120, reason: 'Levering' }).body.stock, 300);
  // Niet te koop
  const s = h('POST', 'admin/sales', { lines: [{ kind: 'product', ref_id: r.body.id }], payments: [{ method: 'cash', amount_cents: 99999 }] });
  assert.equal(s.status, 400);
  // Wisselen tussen verkoop en verbruik kan alleen met voorraad 0
  assert.equal(h('PUT', `admin/products/${r.body.id}`, { name: 'Kleur 9.1', price_cents: 0, consumable: false }).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM products WHERE consumable = 1').get().n, 8);
});

test('recept opslaan: onbekende code geweigerd, tenzij zonder afboeken', () => {
  const { h, cust } = setup();
  let r = h('POST', `admin/customers/${cust.id}/recipes`, { mix: '7.1 30 + 71 30' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /71/);
  r = h('POST', `admin/customers/${cust.id}/recipes`, { mix: '7.1 30 + 71 30', deduct: false });
  assert.equal(r.status, 201, r.body.error);
  assert.deepEqual(r.body.mix_lines, []);
  const p = h('POST', 'admin/recipes/parse', { mix: '7.1 30 + OX6 60' }).body;
  assert.equal(p.errors, 0);
  assert.equal(p.parts[1].unit, 'ml');
});

test('bij afrekenen gaat de verf van het recept van de voorraad, één keer', () => {
  const { db, h, cust } = setup();
  const s71 = stock(db, '7.1'), sox = stock(db, 'OX6');
  const rec = h('POST', `admin/customers/${cust.id}/recipes`, { title: 'Uitgroei', mix: '7.1 30 + 7.1 10 + OX6 60', formula: '1:1, 35 min' }).body;
  assert.equal(rec.deducted_at, null);
  assert.equal(stock(db, '7.1'), s71); // nog niet: pas bij afrekenen
  const sale = sell(h, cust.id);
  assert.equal(stock(db, '7.1'), s71 - 40);
  assert.equal(stock(db, 'OX6'), sox - 60);
  const c = h('GET', `admin/customers/${cust.id}`).body;
  assert.equal(c.recipes[0].deducted_sale_number, sale.number);
  assert.equal(c.recipes[0].mix_lines[0].code, '7.1');
  // Nog een bon die dag: niet nog een keer
  sell(h, cust.id);
  assert.equal(stock(db, '7.1'), s71 - 40);
  const move = db.prepare("SELECT * FROM stock_moves WHERE reason LIKE 'Kleurrecept%' ORDER BY id DESC").get();
  assert.match(move.reason, /Anna de Vries/);
  assert.equal(move.sale_id, sale.id);
});

test('recept na het afrekenen ingevoerd: meteen afgeboekt; aanpassen en verwijderen werken het verschil bij', () => {
  const { db, h, cust } = setup();
  const s70 = stock(db, '7.0');
  sell(h, cust.id);
  const rec = h('POST', `admin/customers/${cust.id}/recipes`, { mix: '7.0 30' }).body;
  assert.ok(rec.deducted_at);
  assert.equal(stock(db, '7.0'), s70 - 30);
  // Aanpassen naar 45 g: nog 15 eraf
  assert.equal(h('PUT', `admin/recipes/${rec.id}`, { mix: '7.0 45' }).status, 200);
  assert.equal(stock(db, '7.0'), s70 - 45);
  // Verwijderen: terug op voorraad
  assert.equal(h('DELETE', `admin/recipes/${rec.id}`).status, 200);
  assert.equal(stock(db, '7.0'), s70);
});

test('oud recept (meer dan twee weken) of andere klant wordt niet afgeboekt', () => {
  const { db, h, cust } = setup();
  const other = h('POST', 'admin/customers', { first_name: 'Bram', last_name: 'Jansen', phone: '0687654321' }).body;
  const s83 = stock(db, '8.3');
  h('POST', `admin/customers/${cust.id}/recipes`, { date: '2026-04-01', mix: '8.3 20' });
  h('POST', `admin/customers/${other.id}/recipes`, { mix: '8.3 10' });
  sell(h, cust.id);
  assert.equal(stock(db, '8.3'), s83);
  sell(h, other.id);
  assert.equal(stock(db, '8.3'), s83 - 10);
});
