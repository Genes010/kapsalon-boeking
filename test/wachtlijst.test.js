// Wachtlijst: aanmelden met voorkeuren, bericht bij een vrijgekomen plek, boeken via de link
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';
import { sendPending } from '../src/notify.js';

const NOW = { date: '2026-12-22', minutes: 8 * 60 }; // dinsdag 08:00
let server, base, cookie = '', db;
before(async () => {
  db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-22 08:00:00', channels: { email: true } });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body) {
  const res = await fetch(base + '/api/' + path, {
    method, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Actor': 'Lisa' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

const DAY = '2026-12-29'; // dinsdag

test('wachtlijst: aanmelden, plek vrij, bericht, boeken via de link', async () => {
  // Ochtend van Sanne (id 1) helemaal vol: Eva 09:00-10:00, blokkade 10:00-12:00
  const eva = await call('POST', 'admin/appointments', { staff_id: 1, service_id: 1, date: DAY, start: '09:00', duration_min: 60, customer: { first_name: 'Eva' } });
  await call('POST', 'admin/appointments', { staff_id: 1, date: DAY, start: '10:00', duration_min: 120, notes: 'Pauze' });

  // Info zegt dat de wachtlijst aan staat
  assert.equal((await call('GET', 'info')).body.waitlist_enabled, true);

  const bad = await call('POST', 'waitlist', { first_name: 'Noor', email: 'noor@example.nl', phone: '0612345678', service_id: 5, date_to: DAY, days: [], parts: ['morning'] });
  assert.equal(bad.status, 400);

  const w = await call('POST', 'waitlist', {
    first_name: 'Noor', last_name: 'Jansen', email: 'noor@example.nl', phone: '06 1234 5678',
    service_id: 5, staff_id: 1, date_from: DAY, date_to: DAY, days: [2], parts: ['morning'], channel: 'both',
  });
  assert.equal(w.status, 201, JSON.stringify(w.body));
  assert.deepEqual(w.body.matches, []);
  const token = w.body.token;

  // Salon ziet de aanmelding
  const list = await call('GET', 'admin/waitlist');
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].customer_name, 'Noor Jansen');
  assert.match(list.body[0].prefs, /dinsdag 29-12-2026, ochtend/);
  assert.equal((await call('GET', `admin/calendar?from=${DAY}&days=1`)).body.waitlist.waiting, 1);

  // Eva annuleert: plek vrij in de ochtend -> berichten klaar
  await call('DELETE', `admin/appointments/${eva.body.id}`);
  const msgs = (await call('GET', 'admin/messages')).body;
  assert.equal(msgs.length, 2);
  const mail = msgs.find((m) => m.channel === 'email');
  const wa = msgs.find((m) => m.channel === 'whatsapp');
  assert.equal(mail.status, 'pending');   // e-mail is ingesteld: automatisch
  assert.equal(wa.status, 'manual');      // WhatsApp niet: de salon verstuurt zelf
  assert.equal(wa.to_addr, '31612345678');
  assert.equal(mail.to_addr, 'noor@example.nl');
  assert.match(mail.body, /^Hoi Noor, er is een plek vrijgekomen bij Anouk Sahner voor Knippen heren op dinsdag 29 december \(09:00, 09:15, 09:30\)/);
  assert.ok(mail.body.includes(`${base}/?wl=${encodeURIComponent(token)}&date=${DAY}`), mail.body);
  assert.equal((await call('GET', `admin/calendar?from=${DAY}&days=1`)).body.waitlist.manual, 1);

  // Dezelfde plek niet nog eens aanbieden
  const eva2 = await call('POST', 'admin/appointments', { staff_id: 1, service_id: 1, date: DAY, start: '09:00', duration_min: 60, customer: { first_name: 'Eva' } });
  await call('DELETE', `admin/appointments/${eva2.body.id}`);
  assert.equal((await call('GET', 'admin/messages')).body.length, 2);

  // Versturen: e-mail via de server
  const sent = [];
  const n = await sendPending(db, { env: { SMTP_HOST: 'smtp.example.nl', MAIL_FROM: 'salon@example.nl' }, transport: { sendMail: async (m) => sent.push(m) }, log: { error() {} } });
  assert.equal(n, 1);
  assert.equal(sent[0].to, 'noor@example.nl');
  assert.equal(sent[0].subject, 'Er is een plek vrij bij Anouk Sahner');
  // WhatsApp handmatig verstuurd
  assert.equal((await call('POST', `admin/messages/${wa.id}/sent`)).body.status, 'sent');

  // Klant opent de link: gegevens om in te vullen
  const pub = await call('GET', `waitlist/${encodeURIComponent(token)}`);
  assert.equal(pub.body.waitlist.service_id, 5);
  assert.equal(pub.body.first_name, 'Noor');
  // en boekt de plek
  const book = await call('POST', 'bookings', { service_id: 5, staff_id: 1, date: DAY, time: '09:00', first_name: 'Noor', last_name: 'Jansen', email: 'noor@example.nl', phone: '06 1234 5678', waitlist_token: token });
  assert.equal(book.status, 201, JSON.stringify(book.body));
  assert.equal((await call('GET', `waitlist/${encodeURIComponent(token)}`)).body.waitlist.status, 'booked');
  assert.equal((await call('GET', 'admin/waitlist')).body.length, 0);
  const cust = await call('GET', `admin/customers/${list.body[0].customer_id}`);
  assert.ok(cust.body.events.some((e) => e.text === 'Van de wachtlijst: plek geboekt'));
  assert.ok(cust.body.events.some((e) => /Online op de wachtlijst gezet voor Knippen heren bij Sanne/.test(e.text)));
});

test('wachtlijst: salon zet klant erop, biedt handmatig aan, klant meldt zich af', async () => {
  const w = await call('POST', 'admin/waitlist', { customer: { first_name: 'Sem', phone: '0687654321' }, service_id: 5, date_from: '2027-01-05', date_to: '2027-01-12', days: [2, 3, 4], parts: ['afternoon'], channel: 'whatsapp' });
  assert.equal(w.status, 201, JSON.stringify(w.body));
  assert.ok(w.body.matches.length >= 1);
  assert.ok(w.body.matches.every((m) => m.times.every((t) => t >= '12:00' && t < '17:00')));
  const off = await call('POST', `admin/waitlist/${w.body.id}/offer`, {});
  assert.equal(off.status, 200, JSON.stringify(off.body));
  const msg = (await call('GET', 'admin/messages?status=manual')).body.find((m) => m.waitlist_id === w.body.id);
  assert.equal(msg.channel, 'whatsapp');
  // Van de wachtlijst halen
  assert.equal((await call('PUT', `admin/waitlist/${w.body.id}`, { status: 'removed' })).body.status, 'removed');

  // Publiek afmelden
  const p = await call('POST', 'waitlist', { first_name: 'Ida', email: 'ida@example.nl', phone: '0611111111', service_id: 1, date_to: '2027-01-20', days: [1, 2, 3, 4, 5, 6], parts: ['morning', 'afternoon', 'evening'] });
  assert.equal(p.status, 201);
  assert.ok(p.body.matches.length > 0); // er is nu al plek
  assert.equal((await call('POST', `waitlist/${encodeURIComponent(p.body.token)}/cancel`)).status, 200);
  assert.equal((await call('GET', `waitlist/${encodeURIComponent(p.body.token)}`)).body.waitlist.status, 'removed');
});
