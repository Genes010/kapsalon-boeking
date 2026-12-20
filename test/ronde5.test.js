// Rapportage (omzet/btw per periode, inzichten) en meerdere pauzes per dag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';

let NOW = { date: '2026-05-12', minutes: 600 };
function setup() {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const api = createApi(db, { now: () => NOW, stamp: () => `${NOW.date} 10:00:00` });
  const ctx = { admin: true, actor: 'Sanne', base: 'http://salon.test/' };
  const h = (m, p, b) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, ctx);
  return { db, h };
}
const sell = (h, date, lines, extra = {}) => { NOW = { date, minutes: 600 }; const r = h('POST', 'admin/sales', { lines, payments: [{ method: 'cash', amount_cents: 999999 }], ...extra }); assert.ok(r.status < 300, r.body.error); return r.body; };

test('omzet en btw per maand, kwartaal en jaar, met facturen en zonder cadeaubonnen', () => {
  const { db, h } = setup();
  const svc = db.prepare('SELECT * FROM services WHERE parent_id IS NULL AND vat_rate = 9 LIMIT 1').get();
  const prod = db.prepare('SELECT * FROM products WHERE vat_rate = 21 LIMIT 1').get();
  sell(h, '2026-01-15', [{ kind: 'service', ref_id: svc.id, unit_price_cents: 10900 }]);
  sell(h, '2026-02-03', [{ kind: 'product', ref_id: prod.id, unit_price_cents: 12100 }, { kind: 'giftcard', unit_price_cents: 2500 }]);
  NOW = { date: '2026-04-01', minutes: 600 };
  h('POST', 'admin/invoices', { to_name: 'Bedrijf', lines: [{ kind: 'custom', description: 'Styling', unit_price_cents: 24200, vat_rate: 21 }] });
  let r = h('GET', 'admin/reports/revenue?group=month&year=2026').body;
  assert.equal(r.rows.length, 12);
  assert.equal(r.rows[0].gross_cents, 10900);
  assert.equal(r.rows[0].vat[9].vat_cents, 900);
  assert.equal(r.rows[1].gross_cents, 12100); // cadeaubon telt niet mee
  assert.equal(r.rows[1].vat[21].vat_cents, 2100);
  assert.equal(r.rows[1].giftcards_cents, 2500);
  assert.equal(r.rows[3].invoice_cents, 24200);
  assert.equal(r.total.gross_cents, 10900 + 12100 + 24200);
  assert.equal(r.total.vat_cents, 900 + 2100 + 4200);
  assert.equal(r.total.net_cents, r.total.gross_cents - r.total.vat_cents);
  assert.deepEqual(r.rates, [9, 21]);
  r = h('GET', 'admin/reports/revenue?group=quarter&year=2026').body;
  assert.deepEqual(r.rows.map((x) => x.key), ['2026-K1', '2026-K2', '2026-K3', '2026-K4']);
  assert.equal(r.rows[0].gross_cents, 23000);
  assert.equal(r.rows[1].gross_cents, 24200);
  r = h('GET', 'admin/reports/revenue?group=year').body;
  assert.deepEqual(r.rows.map((x) => x.key), ['2026']);
  assert.equal(r.rows[0].sales, 2);
  assert.equal(r.rows[0].invoices, 1);
});

test('inzichten: populairste behandelingen, drukte, gemiddelde per klant, producten', () => {
  const { db, h } = setup();
  NOW = { date: '2026-05-01', minutes: 600 };
  const [s1, s2] = db.prepare('SELECT * FROM services WHERE parent_id IS NULL AND id NOT IN (SELECT parent_id FROM services WHERE parent_id IS NOT NULL) ORDER BY id LIMIT 2').all();
  const prod = db.prepare('SELECT * FROM products LIMIT 1').get();
  const c1 = h('POST', 'admin/customers', { first_name: 'Anna', last_name: 'A' }).body.id;
  const c2 = h('POST', 'admin/customers', { first_name: 'Bert', last_name: 'B' }).body.id;
  // dinsdag 5 mei 2026, 10:00 twee keer s1, één keer s2 om 14:00
  for (const [cid, sid, start, staff] of [[c1, s1.id, '10:00', 1], [c2, s1.id, '10:00', 2], [c1, s2.id, '14:00', 1]]) {
    const r = h('POST', 'admin/appointments', { customer_id: cid, service_id: sid, staff_id: staff, date: '2026-05-05', start, allow_overlap: true });
    assert.ok(r.status < 300, r.body.error);
  }
  sell(h, '2026-05-05', [{ kind: 'service', ref_id: s1.id, unit_price_cents: 4000, staff_id: 1 }, { kind: 'product', ref_id: prod.id, qty: 2, unit_price_cents: 1000 }], { customer_id: c1 });
  sell(h, '2026-05-05', [{ kind: 'service', ref_id: s1.id, unit_price_cents: 3000, staff_id: 2 }], { customer_id: c2 });
  const r = h('GET', 'admin/reports/insights?from=2026-05-01&to=2026-05-31');
  assert.equal(r.status, 200, r.body.error);
  const x = r.body;
  assert.equal(x.appointments.total, 3);
  assert.equal(x.top_booked[0].label, s1.name);
  assert.equal(x.top_booked[0].count, 2);
  assert.equal(x.top_service_revenue[0].cents, 7000);
  assert.equal(x.top_products[0].count, 2);
  assert.equal(x.heat[2][10], 2); // dinsdag 10 uur
  assert.equal(x.heat[2][14], 1);
  assert.equal(x.by_day[2], 3);
  assert.equal(x.busiest_date.date, '2026-05-05');
  assert.equal(x.revenue.total_cents, 9000);
  assert.equal(x.revenue.avg_customer_cents, 4500);
  assert.equal(x.customers.unique, 2);
  assert.equal(x.customers.new, 2);
  assert.deepEqual(x.staff_revenue.map((s) => s.cents), [4000, 3000]);
  assert.equal(h('GET', 'admin/reports/insights?from=2026-06-01&to=2026-05-01').status, 400);
});

test('twee pauzes op dezelfde dag staan allebei in de agenda', () => {
  const { h } = setup();
  NOW = { date: '2026-05-01', minutes: 600 };
  for (const [label, start, dur] of [['Koffie', '10:30', 15], ['Lunch', '12:30', 30]]) {
    assert.ok(h('POST', 'admin/breaks', { staff_id: 1, label, start_date: '2026-05-05', start, duration_min: dur, repeat: 'weekly' }).status < 300);
  }
  const cal = h('GET', 'admin/calendar?from=2026-05-12&days=1').body;
  assert.deepEqual(cal.breaks.filter((b) => b.staff_id === 1).map((b) => b.label).sort(), ['Koffie', 'Lunch']);
});
