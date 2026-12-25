// Tijdstappen per medewerker, categorieën, prijswijzigingen, pauzes, vrije tijden, export,
// instellingen (logo) en online betalen (aanbetaling, betaalverzoek) met een nagebootste Mollie.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';
import { mailParts } from '../src/notify.js';
import { mollieFromEnv } from '../src/mollie.js';

let NOW = { date: '2026-12-21', minutes: 600 }; // maandag 10:00
const stampOf = () => `${NOW.date} ${String(Math.floor(NOW.minutes / 60)).padStart(2, '0')}:${String(NOW.minutes % 60).padStart(2, '0')}:00`;
const TUE = '2026-12-22';
let server, base, cookie = '';

// Nagebootste Mollie: betalingen in een lijstje, status zelf te zetten
const mollieCalls = [];
const molliePays = new Map();
const fakeMollie = {
  test: true,
  async create(p) { const id = `tr_${molliePays.size + 1}`; molliePays.set(id, 'open'); mollieCalls.push(p); return { id, status: 'open', checkout_url: `https://mollie.test/checkout/${id}` }; },
  async status(id) { return molliePays.get(id); },
  refunds: [],
  async refund(id, amount_cents) { this.refunds.push({ id, amount_cents }); return { id: `re_${this.refunds.length}`, status: 'pending' }; },
};

before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: stampOf, mollie: fakeMollie });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

async function call(method, path, body, form) {
  const res = await fetch(base + '/api/' + path, {
    method,
    headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', Cookie: cookie, 'X-Actor': 'Sanne' },
    body: form || (body ? JSON.stringify(body) : undefined),
  });
  const txt = await res.text();
  return { status: res.status, body: txt ? JSON.parse(txt) : null };
}
const pub = (method, path, body) => fetch(base + '/api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

test('tijdstappen online per medewerker (bv 45 minuten)', async () => {
  const sanne = (await call('GET', 'admin/bootstrap')).body.staff.find((s) => s.id === 1);
  assert.equal((await call('PUT', 'admin/staff/1', { ...sanne, slot_step_min: 7 })).status, 400);
  assert.equal((await call('PUT', 'admin/staff/1', { ...sanne, slot_step_min: 45 })).status, 200);
  const r = await pub('GET', `slots?date=${TUE}&service_id=1&staff_id=1`);
  assert.deepEqual(r.body.slots.slice(0, 3).map((s) => s.time), ['09:00', '09:45', '10:30']);
  const mo = await pub('GET', `slots?date=${TUE}&service_id=1&staff_id=2`);
  assert.deepEqual(mo.body.slots.slice(0, 2).map((s) => s.time), ['09:00', '09:15']); // salon-standaard
  await call('PUT', 'admin/staff/1', { ...sanne, slot_step_min: null });
});

test('categorieën hernoemen, volgorde en behandelingen slepen', async () => {
  let boot = (await call('GET', 'admin/bootstrap')).body;
  assert.deepEqual(boot.categories, ['Dames', 'Heren', 'Kinderen']);
  const r = await call('PUT', 'admin/categories', { list: [{ name: 'Kids', from: 'Kinderen' }, { name: 'Heren', from: 'Heren' }, { name: 'Dames', from: 'Dames' }, { name: 'Extra' }] });
  assert.equal(r.status, 200);
  boot = (await call('GET', 'admin/bootstrap')).body;
  assert.deepEqual(boot.categories, ['Kids', 'Heren', 'Dames', 'Extra']);
  const info = (await pub('GET', 'info')).body;
  assert.equal(info.services[0].category, 'Kids');
  // Baard trimmen (7) bovenaan bij Heren, en Tondeuse (6) naar Extra
  const heren = boot.services.filter((s) => s.category === 'Heren' && !s.parent_id).map((s) => s.id);
  const order = [7, ...heren.filter((id) => id !== 7 && id !== 6)];
  assert.equal((await call('PUT', 'admin/services/order', { ids: [...order, 6], category: { 6: 'Extra' } })).status, 200);
  boot = (await call('GET', 'admin/bootstrap')).body;
  assert.equal(boot.services.filter((s) => s.category === 'Heren')[0].id, 7);
  assert.equal(boot.services.find((s) => s.id === 6).category, 'Extra');
  // Categorie verwijderen: behandelingen gaan naar een andere
  await call('PUT', 'admin/categories', { list: [{ name: 'Kids', from: 'Kids' }, { name: 'Heren', from: 'Heren' }, { name: 'Dames', from: 'Dames' }], remove: [{ name: 'Extra', move_to: 'Heren' }] });
  boot = (await call('GET', 'admin/bootstrap')).body;
  assert.equal(boot.services.find((s) => s.id === 6).category, 'Heren');
  assert.ok(!boot.categories.includes('Extra'));
});

test('prijswijziging op een datum: met percentage en afronden, gaat vanzelf in', async () => {
  const dry = await call('POST', 'admin/price-changes', { start_date: '2027-01-01', kind: 'service', mode: 'percent', percent: 5, round: 50, dry_run: true });
  assert.equal(dry.status, 200);
  const knip = dry.body.changes.find((c) => c.ref_id === 1);
  assert.equal(knip.price_cents, 4450); // 42,50 + 5% = 44,63 → 44,50 (op 50 cent)
  assert.equal((await call('GET', 'admin/price-changes')).body.pending.length, 0); // proef: niets opgeslagen
  assert.equal((await call('POST', 'admin/price-changes', { start_date: '2027-01-01', kind: 'service', mode: 'percent', percent: 5, round: 50 })).status, 201);
  assert.equal((await call('GET', 'admin/bootstrap')).body.services.find((s) => s.id === 1).price_cents, 4250);
  NOW = { date: '2027-01-01', minutes: 600 };
  assert.equal((await call('GET', 'admin/bootstrap')).body.services.find((s) => s.id === 1).price_cents, 4450);
  NOW = { date: '2026-12-21', minutes: 600 };
  assert.equal((await call('POST', 'admin/price-changes', { start_date: '2026-01-01', kind: 'service', mode: 'percent', percent: 5 })).status, 400); // verleden
});

test('terugkerende pauze blokkeert online en is per dag aan te passen', async () => {
  const br = await call('POST', 'admin/breaks', { staff_id: 2, start_date: TUE, start: '12:30', duration_min: 30, repeat: 'weekly' });
  assert.equal(br.status, 201);
  let slots = (await pub('GET', `slots?date=${TUE}&service_id=6&staff_id=2`)).body.slots.map((s) => s.time);
  assert.ok(!slots.includes('12:30') && slots.includes('13:00'));
  const next = (await pub('GET', `slots?date=2026-12-29&service_id=6&staff_id=2`)).body.slots.map((s) => s.time);
  assert.ok(!next.includes('12:30')); // week later ook
  const cal = (await call('GET', `admin/calendar?from=${TUE}&days=1`)).body;
  assert.equal(cal.breaks.filter((b) => b.staff_id === 2).length, 1);
  // Alleen deze dag verwijderen
  assert.equal((await call('DELETE', `admin/breaks/${br.body.id}?scope=day&date=${TUE}`)).status, 200);
  slots = (await pub('GET', `slots?date=${TUE}&service_id=6&staff_id=2`)).body.slots.map((s) => s.time);
  assert.ok(slots.includes('12:30'));
  assert.ok(!(await pub('GET', `slots?date=2026-12-29&service_id=6&staff_id=2`)).body.slots.some((s) => s.time === '12:30'));
  // Afspraak in de pauze: waarschuwing
  const a = await call('POST', 'admin/appointments', { staff_id: 2, service_id: 6, date: '2026-12-29', start: '12:30', customer: { first_name: 'Pauze' } });
  assert.equal(a.status, 409);
  assert.match(a.body.error, /pauze/i);
  await call('DELETE', `admin/breaks/${br.body.id}?scope=all`);
});

test('eerstvolgende vrije tijd en vrije tijden op een dag', async () => {
  const r = await call('GET', `admin/next-free?from=2026-12-21&service_id=1&count=4`);
  assert.equal(r.status, 200);
  assert.equal(r.body.slots[0].date, TUE); // maandag dicht
  assert.equal(r.body.slots[0].time, '09:00');
  const d = await call('GET', `admin/free?date=${TUE}&service_id=1&staff_id=3`);
  assert.equal(d.body.slots.length, 0); // Lisa werkt dinsdag niet
});

test('instellingen: logo controleren, en het logo komt in de e-mail', async () => {
  assert.equal((await call('PUT', 'admin/settings', { logo: 'data:text/html;base64,AAAA' })).status, 400);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.equal((await call('PUT', 'admin/settings', { logo: png })).status, 200);
  assert.equal((await pub('GET', 'info')).body.logo, png);
  const m = mailParts('Hoi Anna,\nZie https://example.nl/afspraak', { salon_name: 'Anouk Sahner', logo: png });
  assert.match(m.html, /cid:logo@salon/);
  assert.match(m.html, /<a href="https:\/\/example\.nl\/afspraak"/);
  assert.equal(m.attachments[0].cid, 'logo@salon');
  assert.equal(mailParts('x', { salon_name: 'A' }).attachments.length, 0);
  assert.equal((await call('PUT', 'admin/settings', { payment_request_template: 'zonder link' })).status, 400);
  await call('PUT', 'admin/settings', { logo: '' });
});

let depositToken, depositAppt;
test('aanbetaling bij online boeken: alleen nieuwe klanten, via Mollie', async () => {
  await call('PUT', 'admin/settings', { deposit_enabled: true, deposit_who: 'new', deposit_type: 'fixed', deposit_amount_cents: 1000, deposit_minutes: 30 });
  const info = (await pub('GET', 'info')).body;
  assert.equal(info.deposit.amount_cents, 1000);
  const b = await pub('POST', 'bookings', { service_id: 1, date: TUE, time: '15:00', staff_id: 1, first_name: 'Nina', last_name: 'Nieuw', email: 'nina@example.nl', phone: '0612340001' });
  assert.equal(b.status, 201);
  assert.match(b.body.payment_url, /betalen\.html\?t=/);
  assert.equal(b.body.appointment.deposit_status, 'open');
  depositToken = new URL(b.body.payment_url).searchParams.get('t');
  depositAppt = b.body.token;
  const p = await pub('GET', `pay/${depositToken}`);
  assert.equal(p.body.amount_cents, 1000);
  assert.equal(p.body.can_pay, true);
  // Betalen starten: Mollie-betaling met de juiste gegevens
  const s = await pub('POST', `pay/${depositToken}/start`);
  assert.equal(s.body.checkout_url, 'https://mollie.test/checkout/tr_1');
  assert.equal(mollieCalls[0].amount_cents, 1000);
  assert.match(mollieCalls[0].redirectUrl, /betalen\.html\?t=.*&terug=1/);
  // Webhook: Mollie meldt "betaald"
  molliePays.set('tr_1', 'paid');
  assert.equal((await call('POST', 'mollie/webhook', null, 'id=tr_1')).status, 200);
  assert.equal((await pub('GET', `pay/${depositToken}`)).body.status, 'paid');
  assert.equal((await pub('GET', `bookings/${depositAppt}`)).body.appointment.deposit_status, 'paid');
  // Klant die al eerder geweest is: geen aanbetaling
  const again = await pub('POST', 'bookings', { service_id: 5, date: '2026-12-23', time: '10:00', staff_id: 1, first_name: 'Nina', last_name: 'Nieuw', email: 'nina@example.nl', phone: '0612340001' });
  assert.equal(again.body.payment_url, null);
});

test('aanbetaling niet op tijd betaald: afspraak vervalt en plek komt vrij', async () => {
  const b = await pub('POST', 'bookings', { service_id: 1, date: TUE, time: '16:00', staff_id: 2, first_name: 'Laat', email: 'laat@example.nl', phone: '0612340002' });
  assert.ok(b.body.payment_url);
  NOW = { date: '2026-12-21', minutes: 600 + 31 };
  const v = await pub('GET', `bookings/${b.body.token}`);
  assert.equal(v.body.appointment.status, 'cancelled');
  assert.equal(v.body.appointment.deposit_status, 'expired');
  const t = new URL(b.body.payment_url).searchParams.get('t');
  assert.equal((await pub('GET', `pay/${t}`)).body.can_pay, false);
  assert.equal((await pub('POST', `pay/${t}/start`)).status, 400);
  const slots = (await pub('GET', `slots?date=${TUE}&service_id=1&staff_id=2`)).body.slots.map((s) => s.time);
  assert.ok(slots.includes('16:00'));
  NOW = { date: '2026-12-21', minutes: 600 };
});

test('aanbetaling terugstorten via Mollie: deels, dan de rest, niet meer dan betaald', async () => {
  const b = await pub('POST', 'bookings', { service_id: 1, date: TUE, time: '11:00', staff_id: 2, first_name: 'Terug', email: 'terug@example.nl', phone: '0612340003' });
  const t = new URL(b.body.payment_url).searchParams.get('t');
  await pub('POST', `pay/${t}/start`);
  const mid = [...molliePays.keys()].pop();
  molliePays.set(mid, 'paid');
  await pub('POST', `pay/${t}/refresh`);
  const cust = (await call('GET', 'admin/customers?q=terug')).body;
  const c = (cust.customers || cust)[0];
  const dep = (await call('GET', `admin/payments?customer_id=${c.id}`)).body.find((p) => p.kind === 'deposit');
  const url = `admin/appointments/${dep.appointment_id}/refund-deposit`;
  assert.equal((await call('POST', url, { amount_cents: 1500 })).status, 400); // meer dan betaald
  const r1 = await call('POST', url, { amount_cents: 400 });
  assert.equal(r1.status, 200, r1.body.error);
  assert.deepEqual(fakeMollie.refunds.at(-1), { id: mid, amount_cents: 400 });
  assert.equal((await pub('GET', `bookings/${b.body.token}`)).body.appointment.deposit_status, 'paid');
  const r2 = await call('POST', url, {}); // de rest
  assert.equal(r2.status, 200);
  assert.equal(fakeMollie.refunds.at(-1).amount_cents, 600);
  assert.equal((await pub('GET', `bookings/${b.body.token}`)).body.appointment.deposit_status, 'refunded');
  assert.equal((await call('POST', url, {})).status, 400); // al teruggestort
  const hist = (await call('GET', `admin/customers/${c.id}`)).body.events.map((e) => e.text).join(' | ');
  assert.match(hist, /teruggestort via Mollie/);
  // niet ingelogd: nee
  assert.equal((await pub('POST', url, {})).status, 401);
});

test('kassa: online betaalde aanbetaling verrekenen, maar maar één keer', async () => {
  const cust = (await call('GET', 'admin/customers?q=nina')).body;
  const c = (cust.customers || cust)[0];
  const pays = (await call('GET', `admin/payments?customer_id=${c.id}`)).body;
  const dep = pays.find((p) => p.kind === 'deposit' && p.status === 'paid');
  const sale = (extra) => call('POST', 'admin/sales', {
    customer_id: c.id, lines: [{ kind: 'service', ref_id: 1, description: 'Knippen dames', qty: 1, unit_price_cents: 4250, vat_rate: 21 }],
    payments: [{ method: 'online', payment_id: dep.id, amount_cents: 1000 }, { method: 'pin', amount_cents: 3250 }], ...extra,
  });
  const s = await sale();
  assert.equal(s.status, 201);
  const again = await sale();
  assert.equal(again.status, 400);
  assert.match(again.body.error, /al verrekend/);
  const day = (await call('GET', `admin/report?date=${NOW.date}`)).body;
  assert.equal(day.payments.online, 1000);
  // Export voor de boekhouder
  const ex = (await call('GET', `admin/export?from=${NOW.date}&to=${NOW.date}`)).body;
  assert.equal(ex.sales.length, 1);
  assert.equal(ex.sales[0].payments.online, 1000);
  assert.equal(ex.sales[0].payments.pin, 3250);
  assert.ok(ex.methods.online);
  assert.ok(ex.lines.length >= 1 && ex.days.length === 1);
});

test('betaalverzoek sturen met betaallink, betalen en intrekken', async () => {
  const c = (await call('POST', 'admin/customers', { first_name: 'Petra', email: 'petra@example.nl' })).body;
  assert.equal((await call('POST', 'admin/payment-requests', { customer_id: c.id, amount_cents: 50, description: 'x' })).status, 400);
  const r = await call('POST', 'admin/payment-requests', { customer_id: c.id, amount_cents: 2495, description: 'Haarolie' });
  assert.equal(r.status, 201);
  assert.match(r.body.message.body, /€ 24,95/);
  assert.match(r.body.message.body, /betalen\.html\?t=/);
  assert.match(r.body.message.subject, /Betaalverzoek/);
  const t = new URL(r.body.url).searchParams.get('t');
  await pub('POST', `pay/${t}/start`);
  const id = [...molliePays.keys()].pop();
  molliePays.set(id, 'paid');
  // Terug van Mollie zonder webhook: status zelf ophalen
  assert.equal((await pub('POST', `pay/${t}/refresh`)).body.status, 'paid');
  assert.equal((await call('DELETE', `admin/payments/${r.body.payment.id}`)).status, 400); // al betaald
  const r2 = await call('POST', 'admin/payment-requests', { customer_id: c.id, amount_cents: 1000, description: 'Tweede' });
  assert.equal((await call('DELETE', `admin/payments/${r2.body.payment.id}`)).status, 200);
  const t2 = new URL(r2.body.url).searchParams.get('t');
  assert.equal((await pub('POST', `pay/${t2}/start`)).status, 400);
});

test('Mollie-koppeling: juiste aanroep van de API, geen webhook op localhost', async () => {
  const sent = [];
  const fetchFn = async (url, opt) => { sent.push({ url, opt }); return { ok: true, json: async () => ({ id: 'tr_x', status: 'open', _links: { checkout: { href: 'https://www.mollie.com/checkout/x' } } }) }; };
  assert.equal(mollieFromEnv({}, fetchFn), null);
  const m = mollieFromEnv({ MOLLIE_API_KEY: 'test_abc' }, fetchFn);
  assert.equal(m.test, true);
  const r = await m.create({ amount_cents: 1234, description: 'Test', redirectUrl: 'http://localhost:3000/betalen.html', webhookUrl: 'http://localhost:3000/api/mollie/webhook', token: 't' });
  assert.equal(r.checkout_url, 'https://www.mollie.com/checkout/x');
  const body = JSON.parse(sent[0].opt.body);
  assert.deepEqual(body.amount, { currency: 'EUR', value: '12.34' });
  assert.equal(body.webhookUrl, undefined);
  assert.equal(sent[0].opt.headers.Authorization, 'Bearer test_abc');
  await m.create({ amount_cents: 100, description: 'T', redirectUrl: 'https://salon.nl/b', webhookUrl: 'https://salon.nl/api/mollie/webhook', token: 't' });
  assert.equal(JSON.parse(sent[1].opt.body).webhookUrl, 'https://salon.nl/api/mollie/webhook');
});

test('links in mails worden knoppen; afmelden blijft klein', async () => {
  const { bodyHtml } = await import('../src/notify.js');
  const h = bodyHtml('Kies hier je wachtwoord:\nhttps://s.nl/admin/?invite=abc\nBetalen kan hier: https://s.nl/betalen.html?t=1\nAfmelden: https://s.nl/afmelden.html?k=2');
  assert.match(h, />Wachtwoord kiezen</);
  assert.match(h, />Nu betalen</);
  assert.match(h, /Werkt de knop niet\?/);
  assert.doesNotMatch(h, />Openen</);
  assert.match(h, />afmelden</);
});
