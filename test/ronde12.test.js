// Ronde 12: scannen met de telefoon (wachtrij naar de kassa) en de volgende afspraak plannen
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';

const mk = () => {
  const db = openDb(':memory:');
  const api = createApi(db, { now: () => ({ date: '2026-12-21', minutes: 600 }), stamp: () => '2026-12-21 10:00:00' });
  const h = (m, p, b) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, { admin: true, actor: 'Mo' });
  return { db, h };
};

test('telefoon scant, kassa haalt het op (één keer)', () => {
  const { db, h } = mk();
  const p = h('POST', 'admin/products', { name: 'Shampoo', price_cents: 1995, stock: 5, barcode: '8712345678906' }).body;
  assert.equal(h('GET', 'admin/pos/barcode?code=8712345678906').body.product.id, p.id);
  assert.equal(h('GET', 'admin/pos/barcode?code=000').body.product, null);
  assert.equal(h('POST', 'admin/pos/scans', { barcode: '000', device: 'tel' }).status, 404);
  assert.equal(h('POST', 'admin/pos/scans', { barcode: '8712345678906', device: 'tel' }).status, 201);
  assert.equal(h('POST', 'admin/pos/scans', { product_id: p.id, device: 'tel', qty: 2 }).status, 201);
  // de telefoon zelf krijgt zijn eigen scans niet terug
  assert.deepEqual(h('POST', 'admin/pos/scans/claim', { device: 'tel' }).body, []);
  const got = h('POST', 'admin/pos/scans/claim', { device: 'surface' }).body;
  assert.deepEqual(got.map((r) => [r.product_id, r.qty]), [[p.id, 1], [p.id, 2]]);
  assert.equal(got[0].actor, 'Mo');
  assert.deepEqual(h('POST', 'admin/pos/scans/claim', { device: 'surface2' }).body, []);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = ?').get(p.id).stock, 5); // voorraad pas bij afrekenen
  // de telefoon ziet welke kassa's openstaan (apparaten die net scans ophaalden), niet zichzelf
  h('POST', 'admin/pos/scans/claim', { device: 'surface', label: 'Windows-computer' });
  assert.deepEqual(h('GET', 'admin/pos/tills?device=tel').body.map((t) => t.label).sort(), ['', 'Windows-computer']);
  assert.equal(h('GET', 'admin/pos/tills?device=surface').body.length, 2);
  assert.equal(h('POST', 'admin/pos/scans', { product_id: p.id, device: 'tel' }).body.tills, 2);
});

test('volgende afspraak: voorkeur van de klant en handige tijden in een week', () => {
  const { db, h } = mk();
  setSettings(db, { slot_mode: 'strak', slot_empty_day: false });
  const c = h('POST', 'admin/customers', { first_name: 'Vera' }).body;
  // twee keer op dinsdag rond 10:00, om de 6 weken
  for (const d of ['2026-10-06', '2026-11-17']) {
    const r = h('POST', 'admin/appointments', { customer_id: c.id, staff_id: 1, service_id: 1, date: d, start: '10:00', allow_overlap: true });
    assert.equal(r.status, 201, r.body.error);
  }
  const info = h('GET', `admin/plan-info?customer_id=${c.id}`).body;
  assert.equal(info.interval_weeks, 6);
  assert.deepEqual([info.pref.weekday, info.pref.start_min], [2, 600]);
  // week met een afspraak op dinsdag 09:00-10:00: aansluitend wordt 10:00 voorgesteld, niet 10:15
  h('POST', 'admin/appointments', { customer_name: 'x', customer: { first_name: 'Ander' }, staff_id: 1, service_id: 1, date: '2027-02-02', start: '09:00', duration_min: 60 });
  const r = h('GET', 'admin/plan-slots?from=2027-02-01&days=7&duration=50&staff_id=1&service_id=1');
  assert.equal(r.status, 200, r.body.error);
  const tue = r.body.slots.filter((s) => s.date === '2027-02-02').map((s) => s.time);
  assert.ok(tue.includes('10:00'), tue.join(','));
  assert.ok(!tue.includes('10:15'));
  assert.ok(r.body.slots.every((s) => s.staff_ids.every((id) => id === 1)));
  assert.equal(h('GET', 'admin/plan-slots?from=2027-02-01&duration=2').status, 400);
  assert.equal(h('POST', `admin/customers/${c.id}/rebook`, { weeks: 8 }).body.rebook_weeks, 8);
  assert.equal(h('GET', `admin/plan-info?customer_id=${c.id}`).body.rebook_weeks, 8);
});

test('onbekende barcode koppelen aan een bestaand product', () => {
  const { h } = mk();
  const a = h('POST', 'admin/products', { name: 'Masker', price_cents: 2450, stock: 3 }).body;
  const b = h('POST', 'admin/products', { name: 'Olie', price_cents: 3100, stock: 2, barcode: '111' }).body;
  const r = h('POST', `admin/products/${a.id}/barcode`, { barcode: '8710000000999' });
  assert.equal(r.status, 200);
  assert.equal(r.body.barcode, '8710000000999');
  assert.equal(r.body.price_cents, 2450);
  assert.equal(r.body.stock, 3);
  assert.equal(h('GET', 'admin/pos/barcode?code=8710000000999').body.product.id, a.id);
  // al in gebruik bij een ander product
  assert.equal(h('POST', `admin/products/${a.id}/barcode`, { barcode: '111' }).status, 400);
  assert.equal(h('POST', `admin/products/${b.id}/barcode`, { barcode: '' }).status, 400);
  assert.equal(h('POST', 'admin/products/9999/barcode', { barcode: '5' }).status, 404);
});

test('klantenstop: nieuwe klanten niet online, bekende wel, VIP-link eenmalig', () => {
  const { db, h } = mk();
  const svc = db.prepare('SELECT id FROM services WHERE parent_id IS NULL AND id NOT IN (SELECT parent_id FROM services WHERE parent_id IS NOT NULL) LIMIT 1').get().id;
  const other = db.prepare('SELECT id FROM services WHERE parent_id IS NULL AND id NOT IN (SELECT parent_id FROM services WHERE parent_id IS NOT NULL) AND id <> ? LIMIT 1').get(svc).id;
  const slot = () => {
    for (let i = 1; i < 30; i++) {
      const d = new Date(Date.UTC(2026, 11, 21 + i)).toISOString().slice(0, 10);
      const r = h('GET', `slots?date=${d}&service_id=${svc}`).body;
      if (r.slots.length) return { date: d, time: r.slots[0].time };
    }
  };
  const book = (who, extra = {}) => h('POST', 'bookings', { first_name: 'X', email: `${who}@example.com`, phone: '0612345678'.replace('5678', String(1000 + who.length)), service_id: svc, ...slot(), ...extra });
  h('POST', 'admin/customers', { first_name: 'Vast', email: 'vast@example.com', phone: '0611111111' });
  h('POST', 'admin/customers', { first_name: 'Tel', email: '', phone: '0622222222' });
  assert.equal(h('GET', 'info').body.intake_stop, null);
  h('PUT', 'admin/settings', { intake_stop: true, intake_stop_message: 'Even vol!' });
  assert.equal(h('GET', 'info').body.intake_stop.message, 'Even vol!');
  const r = book('nieuw');
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'intake_stop');
  assert.equal(r.body.error, 'Even vol!');
  // bekend op e-mail, of op telefoonnummer (andere schrijfwijze)
  assert.equal(book('vast').status, 201);
  assert.equal(h('POST', 'bookings', { first_name: 'V', email: 'ander@example.com', phone: '+31 6 2222 2222', service_id: svc, ...slot() }).status, 201);
  // VIP-link: één keer
  const vip = h('POST', 'admin/vip-links', { note: 'Zus van Sanne', days: 7 }).body;
  const token = vip.url.split('vip=')[1];
  assert.equal(h('GET', `vip/${token}`).body.valid, true);
  assert.equal(book('vipper', { vip: token }).status, 201);
  assert.equal(h('GET', `vip/${token}`).body.valid, false);
  assert.equal(book('vipper2', { vip: token }).status, 403);
  // alleen voor bepaalde behandelingen
  h('PUT', 'admin/settings', { intake_stop_services: [other] });
  assert.equal(book('nieuw3').status, 201);
  // einddatum voorbij: weer open
  h('PUT', 'admin/settings', { intake_stop_services: [], intake_stop_until: '2026-12-20' });
  assert.equal(h('GET', 'info').body.intake_stop, null);
  assert.equal(book('nieuw4').status, 201);
  // de salon zelf kan altijd een nieuwe klant inboeken
  h('PUT', 'admin/settings', { intake_stop_until: '' });
  const s = slot();
  assert.equal(h('POST', 'admin/appointments', { customer: { first_name: 'Nieuw', email: 'n5@example.com' }, staff_id: 1, service_id: svc, date: s.date, start: s.time, allow_overlap: true }).status, 201);
});

test('open bonnen: gedeeld tussen apparaten, versie, en weg na afrekenen', () => {
  const { h } = mk();
  const bon = { customer: null, appts: [], lines: [{ kind: 'product', ref_id: 1, description: 'Shampoo', qty: 1, unit_price_cents: 1895, discount_cents: 0, vat_rate: 21, staff_id: null, appointment_id: null }], discount: { type: 'eur', value: 0 }, tip: 0, payments: [] };
  const r = h('POST', 'admin/pos/open', { data: bon, device: 'laptop' });
  assert.equal(r.status, 201);
  const id = r.body.id;
  assert.equal(r.body.version, 1);
  // telefoon ziet hem en past hem aan
  const list = h('GET', 'admin/pos/open').body;
  assert.equal(list.length, 1);
  assert.equal(list[0].data.lines[0].description, 'Shampoo');
  const u = h('PUT', `admin/pos/open/${id}`, { data: { ...bon, tip: 200 }, version: 1, device: 'tel' });
  assert.equal(u.status, 200);
  assert.equal(u.body.version, 2);
  assert.equal(u.body.updated_by, 'Mo');
  // laptop werkt nog met versie 1: geweigerd
  const old = h('PUT', `admin/pos/open/${id}`, { data: bon, version: 1, device: 'laptop' });
  assert.equal(old.status, 409);
  assert.equal(old.body.code, 'stale');
  assert.equal(h('POST', 'admin/pos/open', { data: { lines: 'x' } }).status, 400);
  // afrekenen met open_ticket_id haalt hem weg
  const sale = h('POST', 'admin/sales', { lines: bon.lines, payments: [{ method: 'pin', amount_cents: 1895 }], open_ticket_id: id, allow_negative_stock: true });
  assert.equal(sale.status, 201, sale.body.error);
  assert.deepEqual(h('GET', 'admin/pos/open').body, []);
  // verwijderen
  const r2 = h('POST', 'admin/pos/open', { data: bon });
  assert.equal(h('DELETE', `admin/pos/open/${r2.body.id}`).status, 200);
  assert.deepEqual(h('GET', 'admin/pos/open').body, []);
});
