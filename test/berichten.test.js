// Berichten aan klanten: no-show, herinneringen, uitloop, overzicht, mailing, en de zwarte lijst
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

let NOW = { date: '2026-12-22', minutes: 9 * 60 }; // dinsdag 09:00
let server, base, cookie = '', app;
before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => `${NOW.date} 08:00:00`, channels: { email: true } });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body) {
  const res = await fetch(base + '/api/' + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Actor': 'Sanne' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}
const appt = (date, start, customer, staff = 1, service = 5) =>
  call('POST', 'admin/appointments', { staff_id: staff, service_id: service, date, start, allow_overlap: true, customer });
const messages = async () => (await call('GET', 'admin/messages')).body;

test('herinneringen: e-mail 2 dagen en WhatsApp 1 dag van tevoren, elk maar één keer', async () => {
  const a = await appt('2026-12-24', '10:00', { first_name: 'Rianne', email: 'rianne@example.nl', phone: '0612345001' }); // over 2 dagen
  const b = await appt('2026-12-23', '11:00', { first_name: 'Bram', email: 'bram@example.nl', phone: '0612345002' }); // morgen
  const c = await appt('2026-12-30', '11:00', { first_name: 'Ver', email: 'ver@example.nl', phone: '0612345003' }); // te ver weg
  await call('GET', 'admin/calendar?from=2026-12-22&days=1');
  let m = await messages();
  const forA = m.filter((x) => x.appointment_id === a.body.id);
  const forB = m.filter((x) => x.appointment_id === b.body.id);
  assert.deepEqual(forA.map((x) => x.channel), ['email']); // WhatsApp pas 1 dag van tevoren
  assert.equal(forA[0].status, 'pending'); // e-mail is ingesteld: automatisch
  assert.match(forA[0].subject, /Herinnering/);
  assert.match(forA[0].body, /Rianne/);
  assert.match(forA[0].body, /afspraak\.html\?t=/);
  assert.deepEqual(forB.map((x) => x.channel).sort(), ['email', 'whatsapp']);
  assert.equal(forB.find((x) => x.channel === 'whatsapp').status, 'manual'); // WhatsApp niet ingesteld: zelf versturen
  assert.equal(m.filter((x) => x.appointment_id === c.body.id).length, 0);
  // Nog een keer: niets dubbel
  await call('GET', 'admin/calendar?from=2026-12-22&days=1');
  assert.equal((await messages()).length, m.length);
  // Volgende dag: A krijgt nu de WhatsApp
  NOW = { date: '2026-12-23', minutes: 9 * 60 };
  assert.equal((await call('POST', 'admin/messages/reminders')).body.queued, 1);
  m = await messages();
  assert.deepEqual(m.filter((x) => x.appointment_id === a.body.id).map((x) => x.channel).sort(), ['email', 'whatsapp']);
  // Verplaatsen: opnieuw herinneren
  await call('PUT', `admin/appointments/${a.body.id}`, { start: '12:00', allow_overlap: true });
  assert.equal((await call('POST', 'admin/messages/reminders')).body.queued, 2);
  NOW = { date: '2026-12-22', minutes: 9 * 60 };
});

test('herinneringen uitzetten in de instellingen', async () => {
  await call('PUT', 'admin/settings', { reminder_email_enabled: false, reminder_wa_enabled: false });
  await appt('2026-12-23', '15:00', { first_name: 'Stil', email: 'stil@example.nl', phone: '0612345009' });
  assert.equal((await call('POST', 'admin/messages/reminders')).body.queued, 0);
  await call('PUT', 'admin/settings', { reminder_email_enabled: true, reminder_wa_enabled: true });
});

test('no-show e-mail met aanpasbaar sjabloon', async () => {
  await call('PUT', 'admin/settings', { noshow_subject: 'Gemist!', noshow_template: 'Beste {voornaam}, je kwam niet op {datum} om {tijd}.' });
  const a = await appt('2026-12-22', '08:00', { first_name: 'Nora', email: 'nora@example.nl' });
  const pre = await call('GET', `admin/messages/compose?kind=noshow&appointment_id=${a.body.id}`);
  assert.equal(pre.body.subject, 'Gemist!');
  assert.equal(pre.body.body, 'Beste Nora, je kwam niet op dinsdag 22 december om 08:00.');
  assert.equal(pre.body.to, 'nora@example.nl');
  const sent = await call('POST', 'admin/messages/compose', { kind: 'noshow', appointment_id: a.body.id, body: pre.body.body + ' Groet!' });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.status, 'pending');
  assert.match(sent.body.body, /Groet!$/);
});

test('afsprakenoverzicht naar een klant', async () => {
  const cust = { first_name: 'Olga', email: 'olga@example.nl', phone: '0612000099' };
  const a = await appt('2026-12-29', '10:00', cust);
  await appt('2027-01-26', '10:00', { ...cust });
  const r = await call('GET', `admin/messages/compose?kind=overview&customer_id=${a.body.customer_id}&channel=whatsapp`);
  assert.equal(r.body.channel, 'whatsapp');
  assert.equal(r.body.to, '31612000099');
  assert.match(r.body.body, /dinsdag 29 december om 10:00/);
  assert.match(r.body.body, /dinsdag 26 januari om 10:00/);
});

test('uitloop: één bericht naar iedereen met een latere afspraak', async () => {
  await appt('2026-12-22', '13:00', { first_name: 'Uit', phone: '0612777001' }, 2);
  await appt('2026-12-22', '14:00', { first_name: 'Loop', phone: '0612777002' }, 2);
  await appt('2026-12-22', '14:30', { first_name: 'Geen', last_name: 'Nummer' }, 2);
  await appt('2026-12-22', '10:00', { first_name: 'Eerder', phone: '0612777003' }, 2);
  const pre = await call('POST', 'admin/messages/delay', { date: '2026-12-22', staff_id: 2, from: '12:00', minutes: 20, dry_run: true });
  assert.deepEqual(pre.body.list.map((x) => x.time), ['13:00', '14:00', '14:30']);
  assert.match(pre.body.list[0].body, /20 minuten later, rond 13:20/);
  const r = await call('POST', 'admin/messages/delay', { date: '2026-12-22', staff_id: 2, from: '12:00', minutes: 20 });
  assert.equal(r.body.messages.length, 2);
  assert.deepEqual(r.body.skipped, ['Geen Nummer']);
  assert.equal(r.body.messages[0].status, 'manual'); // WhatsApp niet ingesteld
});

test('mailing: selectie op laatste bezoek, geen mailing en zwarte lijst tellen niet mee', async () => {
  const old = await appt('2026-09-01', '10:00', { first_name: 'Lang', last_name: 'Geleden', email: 'lang@example.nl' });
  await appt('2026-12-15', '10:00', { first_name: 'Pas', last_name: 'Nog', email: 'pas@example.nl' });
  const nm = await appt('2026-08-01', '10:00', { first_name: 'Geen', last_name: 'Mail', email: 'geenmail@example.nl' });
  await call('PUT', `admin/customers/${nm.body.customer_id}`, { no_mailing: true });
  const f = { last: 'before', weeks: 8 };
  const pre = await call('POST', 'admin/mailing/preview', { filter: f });
  const names = pre.body.customers.map((c) => c.name);
  assert.ok(names.includes('Lang Geleden'));
  assert.ok(!names.includes('Pas Nog'));
  assert.ok(!names.includes('Geen Mail'));
  assert.equal(pre.body.opted_out, 1);
  const sent = await call('POST', 'admin/mailing/send', { filter: f, subject: 'Hoi {voornaam}', body: 'Kom je weer, {voornaam}?' });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.queued, pre.body.with_email);
  const msg = (await messages()).find((m) => m.kind === 'mailing' && m.customer_id === old.body.customer_id);
  assert.equal(msg.subject, 'Hoi Lang');
  assert.equal(msg.status, 'pending');
});

test('zwarte lijst: niet online boeken of op de wachtlijst, wel zichtbaar in de agenda', async () => {
  const a = await appt('2026-12-29', '16:00', { first_name: 'Zwart', email: 'zwart@example.nl', phone: '0612666001' });
  const put = await call('PUT', `admin/customers/${a.body.customer_id}`, { blocked: true, blocked_reason: '3x niet gekomen' });
  assert.equal(put.status, 200);
  const slots = (await call('GET', 'slots?date=2026-12-30&service_id=5')).body.slots;
  const book = await call('POST', 'bookings', { service_id: 5, date: '2026-12-30', time: slots[0].time, first_name: 'Z', email: 'ZWART@example.nl', phone: '0699999999' });
  assert.equal(book.status, 403);
  assert.match(book.body.error, /niet mogelijk/);
  // Ook met alleen hetzelfde telefoonnummer
  const book2 = await call('POST', 'bookings', { service_id: 5, date: '2026-12-30', time: slots[0].time, first_name: 'Z', email: 'ander@example.nl', phone: '+31 6 12666001' });
  assert.equal(book2.status, 403);
  const wl = await call('POST', 'waitlist', { service_id: 5, date_from: '2026-12-30', date_to: '2026-12-31', days: [3, 4], parts: ['morning'], channel: 'email', first_name: 'Z', email: 'zwart@example.nl', phone: '0612666001' });
  assert.equal(wl.status, 403);
  const got = (await call('GET', `admin/calendar?from=2026-12-29&days=1`)).body.appointments.find((x) => x.id === a.body.id);
  assert.equal(got.customer_blocked, true);
  assert.equal(got.customer_blocked_reason, '3x niet gekomen');
  // Geen herinneringen voor wie op de zwarte lijst staat
  NOW = { date: '2026-12-28', minutes: 9 * 60 };
  await call('POST', 'admin/messages/reminders');
  assert.equal((await messages()).filter((m) => m.appointment_id === a.body.id).length, 0);
  NOW = { date: '2026-12-22', minutes: 9 * 60 };
  await call('PUT', `admin/customers/${a.body.customer_id}`, { blocked: false });
  const ok = await call('POST', 'bookings', { service_id: 5, date: '2026-12-30', time: slots[0].time, first_name: 'Z', email: 'zwart@example.nl', phone: '0612666001' });
  assert.equal(ok.status, 201);
});

test('server: herinneringen via de app beschikbaar voor de verzendlus', () => {
  assert.equal(typeof app.locals.queueReminders, 'function');
});
