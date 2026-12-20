// Mijn afspraken: klant ziet de eigen afspraken, verzet of annuleert zelf (tot 48 uur van tevoren), bevestiging per mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';

let NOW;
function setup(opts = {}) {
  NOW = { date: '2026-12-21', minutes: 600 }; // maandag
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const api = createApi(db, { now: () => NOW, stamp: () => `${NOW.date} ${String(Math.floor(NOW.minutes / 60)).padStart(2, '0')}:00:00`, channels: { email: true }, ...opts });
  const ctx = { base: 'http://salon.test/' };
  const h = (m, p, b, admin) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, admin ? { ...ctx, admin: true, actor: 'Sanne' } : ctx);
  return { db, h };
}
const book = (h, date, time, extra = {}) => {
  const r = h('POST', 'bookings', { service_id: 1, date, time, first_name: 'Anna', last_name: 'de Vries', email: 'anna@example.com', phone: '0612345678', ...extra });
  assert.equal(r.status, 201, r.body.error);
  return r.body;
};
const msgs = (db, kind) => db.prepare('SELECT * FROM messages WHERE kind = ? ORDER BY id').all(kind);

test('bevestiging per mail met de link naar Mijn afspraken; geen link in het antwoord (behalve demo)', () => {
  const { db, h } = setup();
  const r = book(h, '2026-12-29', '10:00');
  assert.equal(r.confirm_sent, true);
  assert.equal(r.portal_url, undefined);
  const [m] = msgs(db, 'confirm');
  assert.equal(m.to_addr, 'anna@example.com');
  assert.match(m.body, /http:\/\/salon\.test\/mijn-afspraken\.html\?k=[\w-]{20,}/);
  assert.match(m.body, /48 uur/);
  const demo = setup({ demo: true, channels: {} });
  const d = book(demo.h, '2026-12-29', '10:00');
  assert.match(d.portal_url, /mijn-afspraken\.html\?k=/);
  assert.equal(msgs(demo.db, 'confirm').length, 0); // zonder e-mail geen bevestiging
});

test('inloggen met e-mail: mail met link, zelfde antwoord voor onbekend adres, max 3 per uur', () => {
  const { db, h } = setup();
  book(h, '2026-12-29', '10:00');
  assert.deepEqual(h('POST', 'portal/login', { email: 'onbekend@example.com' }).body, { sent: true });
  assert.equal(msgs(db, 'portal').length, 0);
  for (let i = 0; i < 5; i++) assert.equal(h('POST', 'portal/login', { email: 'ANNA@example.com' }).body.sent, true);
  assert.equal(msgs(db, 'portal').length, 3);
  assert.equal(h('POST', 'portal/login', { email: 'geen-mail' }).status, 400);
  const noMail = setup({ channels: {} });
  assert.equal(noMail.h('POST', 'portal/login', { email: 'anna@example.com' }).body.no_email, true);
});

test('portaal: toekomstige afspraken met wat mag; te late afspraak niet zelf te wijzigen', () => {
  const { db, h } = setup();
  book(h, '2026-12-22', '15:00'); // morgen: binnen 48 uur
  book(h, '2026-12-30', '11:00');
  const k = db.prepare("SELECT portal_token FROM customers WHERE email = 'anna@example.com'").get().portal_token;
  assert.ok(k);
  const p = h('GET', `portal/${k}`).body;
  assert.equal(p.first_name, 'Anna');
  assert.equal(p.cancel_hours, 48);
  assert.equal(p.upcoming.length, 2);
  assert.equal(p.upcoming[0].can_cancel, false);
  assert.equal(p.upcoming[0].can_change, false);
  assert.match(p.upcoming[0].why_not, /48 uur/);
  assert.equal(p.upcoming[1].can_cancel, true);
  assert.equal(p.upcoming[1].can_change, true);
  assert.ok(p.upcoming[1].token);
  assert.equal(h('GET', 'portal/verkeerd-token-van-genoeg-lengte').status, 404);
  // Annuleren via het token uit het portaal
  assert.equal(h('POST', `bookings/${p.upcoming[1].token}/cancel`).status, 200);
  assert.equal(h('GET', `portal/${k}`).body.upcoming.length, 1);
});

test('instelbaar: met 0 uur mag het tot de minimale boektijd', () => {
  const { h } = setup();
  const a = book(h, '2026-12-22', '15:00');
  h('PUT', 'admin/settings', { cancel_hours: 0 }, true);
  assert.equal(h('GET', `bookings/${a.token}`).body.can_cancel, true);
  assert.equal(h('PUT', 'admin/settings', { cancel_hours: -1 }, true).status, 400);
  assert.equal(h('PUT', 'admin/settings', { confirm_template: 'Zonder link' }, true).status, 400);
});

test('verzetten: eigen tijd telt niet als bezet, andere vrije tijd, bevestiging opnieuw', () => {
  const { db, h } = setup();
  const a = book(h, '2026-12-29', '10:00');
  const appt = db.prepare('SELECT * FROM appointments WHERE token = ?').get(a.token);
  // Een half uur later overlapt met de eigen afspraak, maar moet kunnen
  const slots = h('GET', `slots?date=2026-12-29&service_id=1&staff_id=${appt.staff_id}&move=${a.token}`).body.slots.map((s) => s.time);
  assert.ok(slots.includes('10:15') || slots.includes('10:30'));
  const time = slots.includes('10:30') ? '10:30' : '10:15';
  let r = h('POST', `bookings/${a.token}/reschedule`, { date: '2026-12-29', time, staff_id: appt.staff_id });
  assert.equal(r.status, 200, r.body.error);
  assert.equal(r.body.appointment.start, time);
  // Naar een andere dag
  r = h('POST', `bookings/${a.token}/reschedule`, { date: '2026-12-31', time: '14:00' });
  assert.equal(r.status, 200, r.body.error);
  assert.equal(r.body.appointment.date, '2026-12-31');
  assert.equal(msgs(db, 'confirm').length, 3);
  const ev = db.prepare("SELECT text FROM events WHERE kind = 'appt_moved' ORDER BY id DESC").get();
  assert.match(ev.text, /online verzet door de klant/);
  // Bezette tijd van iemand anders: geweigerd
  const other = book(h, '2027-01-05', '10:00', { email: 'bram@example.com', first_name: 'Bram', phone: '0687654321' });
  const otherStaff = db.prepare('SELECT staff_id FROM appointments WHERE token = ?').get(other.token).staff_id;
  r = h('POST', `bookings/${a.token}/reschedule`, { date: '2027-01-05', time: '10:00', staff_id: otherStaff });
  assert.equal(r.status, 409);
  // Te laat om te verzetten
  NOW = { date: '2026-12-30', minutes: 600 };
  r = h('POST', `bookings/${a.token}/reschedule`, { date: '2027-01-06', time: '14:00' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /48 uur/);
});

test('bevestiging bij afspraak uit de agenda alleen met het vinkje', () => {
  const { db, h } = setup();
  const mk = (extra) => h('POST', 'admin/appointments', { staff_id: 3, service_id: 5, date: '2026-12-29', start: '13:00', customer: { first_name: 'Dirk', phone: '0611112222', email: 'dirk@example.com' }, ...extra }, true);
  assert.equal(mk().status, 201);
  assert.equal(msgs(db, 'confirm').length, 0);
  assert.equal(mk({ start: '15:00', send_confirm: true }).status, 201);
  assert.equal(msgs(db, 'confirm').length, 1);
});

test('verplaatst in de agenda: bericht met oude en nieuwe tijd en de link, pas versturen na akkoord', () => {
  const { db, h } = setup();
  const a = book(h, '2026-12-29', '10:00');
  const id = db.prepare('SELECT id FROM appointments WHERE token = ?').get(a.token).id;
  assert.equal(h('PUT', `admin/appointments/${id}`, { date: '2026-12-30', start: '14:00' }, true).status, 200);
  assert.equal(msgs(db, 'moved').length, 0); // niets vanzelf
  const d = h('GET', `admin/messages/compose?kind=moved&appointment_id=${id}&old_date=2026-12-29&old_start=10:00`, null, true).body;
  assert.equal(d.channel, 'email');
  assert.match(d.subject, /verplaatst/);
  assert.match(d.body, /Was: dinsdag 29 december om 10:00/);
  assert.match(d.body, /Nu: woensdag 30 december om 14:00/);
  assert.match(d.body, /mijn-afspraken\.html\?k=/);
  const sent = h('POST', 'admin/messages/compose', { kind: 'moved', appointment_id: id, old_date: '2026-12-29', old_start: '10:00', channel: 'email', body: 'Aangepast bericht' }, true);
  assert.equal(sent.status, 201, sent.body.error);
  assert.equal(msgs(db, 'moved')[0].body, 'Aangepast bericht');
});
