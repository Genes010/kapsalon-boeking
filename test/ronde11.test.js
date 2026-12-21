// Ronde 11: medewerker per behandeling, inbouwcode, aanbetaling terugstorten
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';

const mk = () => {
  const db = openDb(':memory:');
  const api = createApi(db, { now: () => ({ date: '2026-12-21', minutes: 600 }), stamp: () => '2026-12-21 10:00:00' });
  const h = (m, p, b, admin) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, admin ? { admin: true, actor: 'S' } : {});
  return { db, api, h };
};

test('medewerker per behandeling: online alleen wie het doet', () => {
  const { db, h } = mk();
  setSettings(db, { slot_mode: 'uit' });
  const staff = db.prepare('SELECT id, name FROM staff WHERE active = 1 ORDER BY id').all();
  assert.ok(staff.length >= 2, 'demo heeft minstens 2 medewerkers');
  const [a, b] = staff;
  const svc = h('GET', 'info').body.services.find((s) => !s.is_group && !s.parent_id);
  assert.equal(svc.staff_ids, null);
  const full = h('GET', `admin/services`, null, true);
  const cur = db.prepare('SELECT * FROM services WHERE id = ?').get(svc.id);
  // Alleen medewerker a
  const put = h('PUT', `admin/services/${svc.id}`, { ...cur, staff_ids: [a.id] }, true);
  assert.equal(put.status, 200, put.body.error);
  assert.equal(put.body.staff_ids, String(a.id));
  assert.deepEqual(h('GET', 'info').body.services.find((s) => s.id === svc.id).staff_ids, [a.id]);
  const date = '2026-12-29';
  const slots = h('GET', `slots?service_id=${svc.id}&date=${date}`).body.slots;
  assert.ok(slots.length > 0);
  assert.ok(slots.every((s) => s.staff_ids.every((id) => id === a.id)), 'alleen medewerker a');
  assert.equal(h('GET', `slots?service_id=${svc.id}&date=${date}&staff_id=${b.id}`).body.slots.length, 0);
  // boeken bij b lukt niet, bij geen voorkeur komt het bij a
  const t = slots[0].time;
  assert.equal(h('POST', 'bookings', { service_id: svc.id, date, time: t, staff_id: b.id, first_name: 'X', email: 'x@y.nl', phone: '0612345678' }).status, 409);
  const ok = h('POST', 'bookings', { service_id: svc.id, date, time: t, first_name: 'X', email: 'x@y.nl', phone: '0612345678' });
  assert.equal(ok.status, 201, ok.body.error);
  assert.equal(ok.body.appointment.staff_name, a.name);
  // vrije tijden voor de salon houden er ook rekening mee
  const free = h('GET', `admin/free?date=${date}&service_id=${svc.id}`, null, true).body.slots;
  assert.ok(free.length && free.every((s) => s.staff_id === a.id));
  // iedereen aangevinkt = geen beperking
  const all = h('PUT', `admin/services/${svc.id}`, { ...cur, staff_ids: staff.map((s) => s.id) }, true);
  assert.equal(all.body.staff_ids, '');
  // zonder staff_ids in de body blijft het zoals het was
  h('PUT', `admin/services/${svc.id}`, { ...cur, staff_ids: [b.id] }, true);
  const keep = h('PUT', `admin/services/${svc.id}`, { ...cur, staff_ids: undefined }, true);
  assert.equal(keep.body.staff_ids, String(b.id));
  void full;
});

test('bon mailen naar de klant', () => {
  const db = openDb(':memory:');
  const api = createApi(db, { now: () => ({ date: '2026-12-21', minutes: 600 }), stamp: () => '2026-12-21 10:00:00', channels: { email: true } });
  const h = (m, p, b) => api.handle(m, p, new URLSearchParams(), b || {}, { admin: true, actor: 'S' });
  const c = h('POST', 'admin/customers', { first_name: 'Bo', email: 'bo@example.nl' }).body;
  const s = h('POST', 'admin/sales', { customer_id: c.id, lines: [{ kind: 'service', ref_id: 1, description: 'Knippen', qty: 1, unit_price_cents: 3000, vat_rate: 21 }], payments: [{ method: 'pin', amount_cents: 3000 }] });
  assert.equal(s.status, 201, s.body.error);
  const id = s.body.id || s.body.sale?.id;
  const number = s.body.number || s.body.sale?.number;
  assert.equal(h('POST', `admin/sales/${id}/email`, { body: 'zonder nummer' }).status, 400);
  const r = h('POST', `admin/sales/${id}/email`, { subject: `Bon ${number}`, body: `Bon ${number}\nTotaal € 30,00` });
  assert.equal(r.status, 201, r.body.error);
  assert.equal(r.body.sent_to, 'bo@example.nl');
  const msg = db.prepare("SELECT * FROM messages WHERE kind = 'receipt'").get();
  assert.equal(msg.to_addr, 'bo@example.nl');
  assert.equal(msg.status, 'pending');
  assert.equal(h('POST', `admin/sales/${id}/email`, { to: 'geen-adres', body: `Bon ${number}` }).status, 400);
  assert.equal(h('PUT', 'admin/settings', { receipt_auto_email: true }).status, 200);
  assert.equal(h('GET', 'admin/bootstrap').body.settings.receipt_auto_email, true);
});
