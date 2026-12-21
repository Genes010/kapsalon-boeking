// Gemiste afspraak / te laat: telling per klant, 1e keer waarschuwing, 2e keer conceptfactuur
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApi } from '../src/api.js';

const mk = () => {
  const db = openDb(':memory:');
  const api = createApi(db, { now: () => ({ date: '2026-12-21', minutes: 600 }), stamp: () => '2026-12-21 10:00:00' });
  const h = (m, p, b) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, { admin: true, actor: 'Mo' });
  return { db, h };
};
const appt = (h, cid, date, start) => h('POST', 'admin/appointments', { staff_id: 1, service_id: 1, date, start, customer_id: cid, allow_overlap: true }).body;

test('1e keer waarschuwing, 2e keer factuur voor het volledige bedrag', () => {
  const { db, h } = mk();
  const c = h('POST', 'admin/customers', { first_name: 'Lotte', last_name: 'Bos', email: 'lotte@example.nl' }).body;
  const price = db.prepare('SELECT price_cents, vat_rate FROM services WHERE id = 1').get();

  // Te laat / no-show kan pas als de afspraak begonnen is; te laat afzeggen alleen binnen 24 uur
  const later = appt(h, c.id, '2026-12-28', '10:00');
  const pre = h('GET', `admin/appointments/${later.id}/missed`).body;
  assert.deepEqual(pre.options, { late: false, no_show: false, late_cancel: false, courtesy: false });
  assert.equal(h('POST', `admin/appointments/${later.id}/missed`, { reason: 'no_show' }).status, 400);
  assert.equal(h('POST', `admin/appointments/${later.id}/missed`, { reason: 'late_cancel' }).status, 400);

  // 1e keer: te laat gekomen
  const a1 = appt(h, c.id, '2026-12-21', '09:00');
  const p1 = h('GET', `admin/appointments/${a1.id}/missed`).body;
  assert.equal(p1.next_strike, 1);
  assert.equal(p1.options.late, true);
  const r1 = h('POST', `admin/appointments/${a1.id}/missed`, { reason: 'late' });
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  assert.equal(r1.body.missed.strike, 1);
  assert.equal(r1.body.appointment.status, 'no_show');
  assert.equal(r1.body.mail.kind, 'warn');
  assert.match(r1.body.mail.body, /zo laat binnen/);
  assert.match(r1.body.mail.body, /niets in rekening/);
  assert.equal(h('POST', `admin/appointments/${a1.id}/missed`, { reason: 'late' }).status, 400); // niet twee keer
  const s1 = h('POST', `admin/appointments/${a1.id}/missed/resolve`, { action: 'send', body: 'Let op, volgende keer betalen.' });
  assert.equal(s1.status, 200, JSON.stringify(s1.body));
  assert.equal(s1.body.missed.action, 'warned');
  assert.equal(db.prepare("SELECT body FROM messages WHERE kind = 'missed'").get().body, 'Let op, volgende keer betalen.');

  // Overmacht telt niet mee en geeft geen mail
  const a2 = appt(h, c.id, '2026-12-21', '08:00');
  const r2 = h('POST', `admin/appointments/${a2.id}/missed`, { reason: 'courtesy' }).body;
  assert.equal(r2.missed.counts, 0);
  assert.equal(r2.missed.action, 'none');
  assert.equal(r2.mail, null);

  // 2e keer: te laat afgezegd (morgen, binnen 24 uur) -> geannuleerd + conceptfactuur
  const a3 = appt(h, c.id, '2026-12-22', '09:00');
  assert.equal(h('GET', `admin/appointments/${a3.id}/missed`).body.next_strike, 2);
  const r3 = h('POST', `admin/appointments/${a3.id}/missed`, { reason: 'late_cancel' }).body;
  assert.equal(r3.missed.strike, 2);
  assert.equal(r3.appointment.status, 'cancelled');
  assert.equal(r3.invoice.invoice.status, 'draft');
  assert.equal(r3.invoice.invoice.total_cents, price.price_cents);
  assert.equal(r3.invoice.invoice.lines[0].vat_rate, price.vat_rate);
  assert.match(r3.invoice.invoice.lines[0].description, /^Gemiste afspraak 22-12-2026 09:00/);
  assert.equal(r3.mail.kind, 'invoice');
  assert.match(r3.mail.body, /2e keer binnen 12 maanden/);
  assert.match(r3.mail.body, /minder dan 24 uur van tevoren afgezegd/);

  // Factuur versturen: wordt definitief met nummer en de link gaat mee
  const s3 = h('POST', `admin/appointments/${a3.id}/missed/resolve`, { action: 'send' });
  assert.equal(s3.status, 200, JSON.stringify(s3.body));
  assert.equal(s3.body.missed.action, 'invoiced');
  assert.match(s3.body.invoice.invoice.number, /^F2026-/);
  const mail = db.prepare("SELECT * FROM messages WHERE kind = 'invoice'").get();
  assert.equal(mail.to_addr, 'lotte@example.nl');
  assert.ok(mail.body.includes(`factuur.html?t=`), mail.body);
  assert.ok(!mail.body.includes('{link}'));
  assert.equal(s3.body.appointment.missed.invoice_number, s3.body.invoice.invoice.number);
  // Ongedaan maken kan niet meer zonder creditfactuur
  assert.equal(h('DELETE', `admin/appointments/${a3.id}/missed`).status, 400);

  // 3e keer, alleen loggen: concept gaat weg
  const a4 = appt(h, c.id, '2026-12-20', '11:00');
  const r4 = h('POST', `admin/appointments/${a4.id}/missed`, { reason: 'no_show' }).body;
  assert.equal(r4.missed.strike, 3);
  const draftId = r4.invoice.invoice.id;
  const l4 = h('POST', `admin/appointments/${a4.id}/missed/resolve`, { action: 'log' }).body;
  assert.equal(l4.missed.action, 'logged');
  assert.equal(db.prepare('SELECT 1 FROM invoices WHERE id = ?').get(draftId), undefined);

  // Klantpagina: teller en lijst
  const cd = h('GET', `admin/customers/${c.id}`).body;
  assert.equal(cd.missed.count, 3);
  assert.equal(cd.missed.list.length, 4);

  // Ongedaan maken van de 1e: afspraak weer gepland, teller omlaag
  const u = h('DELETE', `admin/appointments/${a1.id}/missed`);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.equal(u.body.appointment.status, 'booked');
  assert.equal(h('GET', `admin/customers/${c.id}`).body.missed.count, 2);
});

test('periode: een keer van langer dan 12 maanden geleden telt niet mee', () => {
  const { h } = mk();
  const c = h('POST', 'admin/customers', { first_name: 'Ivo' }).body;
  const old = appt(h, c.id, '2025-11-01', '10:00');
  h('POST', `admin/appointments/${old.id}/missed`, { reason: 'no_show' });
  const a = appt(h, c.id, '2026-12-21', '09:00');
  assert.equal(h('GET', `admin/appointments/${a.id}/missed`).body.next_strike, 1);
  // zonder e-mailadres: waarschuwing kan alleen worden overgeslagen
  h('POST', `admin/appointments/${a.id}/missed`, { reason: 'no_show' });
  assert.equal(h('POST', `admin/appointments/${a.id}/missed/resolve`, { action: 'send' }).status, 400);
  assert.equal(h('POST', `admin/appointments/${a.id}/missed/resolve`, { action: 'skip' }).body.missed.action, 'skipped');
  // instelling: 24 maanden, dan telt hij wel
  h('PUT', 'admin/settings', { missed_window_months: 24 });
  const b = appt(h, c.id, '2026-12-21', '08:00');
  assert.equal(h('GET', `admin/appointments/${b.id}/missed`).body.next_strike, 3);
});
