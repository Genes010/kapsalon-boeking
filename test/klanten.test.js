import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-22', minutes: 12 * 60 }; // dinsdag 12:00
let server, base, cookie = '';
before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-22 12:00:00' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body, actor = 'Anouk') {
  const res = await fetch(base + '/api/' + path, {
    method, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Actor': encodeURIComponent(actor) }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

test('klantpagina: gegevens, geschiedenis met wie/wanneer, no-show, verkoop, notities en kleurrecepten', async () => {
  const c = await call('POST', 'admin/customers', { first_name: 'Eva', last_name: 'van Velzen', phone: '06 2555 6748', email: 'eva@example.nl', city: 'Rotterdam', birthday: '1985-04-12' });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const id = c.body.id;
  // Afspraak in het verleden (vanochtend) en een online afspraak
  const a = await call('POST', 'admin/appointments', { staff_id: 1, service_id: 1, date: '2026-12-22', start: '09:00', customer_id: id, allow_overlap: true }, 'Sanne');
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const moved = await call('PUT', `admin/appointments/${a.body.id}`, { start: '09:30' }, 'Mo');
  assert.equal(moved.status, 200);

  // No-show: niet voor een afspraak in de toekomst
  const fut = await call('POST', 'admin/appointments', { staff_id: 1, service_id: 1, date: '2026-12-29', start: '10:00', customer_id: id, allow_overlap: true });
  assert.equal((await call('POST', `admin/appointments/${fut.body.id}/no_show`, {})).status, 400);
  const ns = await call('POST', `admin/appointments/${a.body.id}/no_show`, {}, 'Sanne');
  assert.equal(ns.body.status, 'no_show');
  // Blijft zichtbaar in de agenda
  const cal = await call('GET', 'admin/calendar?from=2026-12-22&days=1');
  assert.equal(cal.body.appointments.find((x) => x.id === a.body.id).status, 'no_show');
  assert.equal((await call('POST', `admin/appointments/${a.body.id}/no_show`, { no_show: false })).body.status, 'booked');
  await call('POST', `admin/appointments/${a.body.id}/no_show`, {});
  await call('DELETE', `admin/appointments/${fut.body.id}`);

  // Verkoop met een product
  const sale = await call('POST', 'admin/sales', { customer_id: id, lines: [{ kind: 'service', ref_id: 2 }, { kind: 'product', ref_id: 1, qty: 1 }], payments: [{ method: 'cash', amount_cents: 999999 }] });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));

  // Notities en kleurrecept
  assert.equal((await call('POST', `admin/customers/${id}/notes`, { text: 'Eerst serum op de hoofdhuid' })).status, 201);
  const r = await call('POST', `admin/customers/${id}/recipes`, { title: 'Uitgroei', formula: '6gr 3.16 + 6gr 6.19, 6% 1:1', staff_id: 1 });
  assert.equal(r.status, 201);
  await call('POST', `admin/customers/${id}/whatsapp`, { what: 'afspraakherinnering' });
  await call('PUT', `admin/customers/${id}`, { address: 'Schiekade 109 A', postcode: '3013bv' });

  const d = (await call('GET', `admin/customers/${id}`)).body;
  assert.equal(d.postcode, '3013BV');
  assert.equal(d.city, 'Rotterdam'); // niet meegestuurd: blijft staan
  assert.deepEqual(d.stats, { appointments: 1, sales: 1, cancelled: 1, no_shows: 1, revenue_cents: sale.body.total_cents });
  assert.equal(d.products.length, 1);
  assert.equal(d.services.length, 1);
  assert.equal(d.notes[0].author, 'Anouk');
  assert.equal(d.recipes[0].staff_name, 'Sanne');
  const texts = d.events.map((e) => `${e.actor}: ${e.text}`);
  for (const t of [
    'Anouk: Klant aangemaakt',
    'Sanne: Afspraak gemaakt voor 22-12-2026 om 09:00',
    'Mo: Afspraak verplaatst naar 22-12-2026 om 09:30',
    'Sanne: No-show: niet gekomen op 22-12-2026 om 09:30',
    'Anouk: No-show van 22-12-2026 om 09:30 ongedaan gemaakt',
    'Anouk: Afspraak op 29-12-2026 om 10:00 geannuleerd',
    'Anouk: Verkoop met nummer',
    'Anouk: Kleurrecept toegevoegd: Uitgroei',
    'Anouk: WhatsApp geopend: afspraakherinnering',
    'Anouk: Klantgegevens gewijzigd: adres, postcode',
  ]) assert.ok(texts.some((x) => x.startsWith(t)), `${t}\n${texts.join('\n')}`);
  const list = (await call('GET', 'admin/customers?q=Velzen')).body;
  assert.equal(list[0].no_shows, 1);
});

test('online boeking komt in de geschiedenis als online, door de klant', async () => {
  const slots = (await call('GET', 'slots?date=2026-12-23&service_id=1')).body.slots;
  const b = await call('POST', 'bookings', { first_name: 'Noor', last_name: 'Jansen', email: 'noor@example.nl', phone: '0612345678', date: '2026-12-23', time: slots[0].time, service_id: 1 });
  assert.equal(b.status, 201);
  const c = (await call('GET', 'admin/customers?q=Noor')).body[0];
  const ev = (await call('GET', `admin/customers/${c.id}`)).body.events;
  assert.ok(ev.some((e) => e.source === 'online' && e.actor === 'klant' && e.text.startsWith('Online afspraak gemaakt voor 23-12-2026')));
  assert.ok(ev.some((e) => e.text === 'Klant aangemaakt bij het maken van een online afspraak'));
});

test('klanten importeren: voorbeeld, bijwerken op e-mail/telefoon, notitie, terugdraaien', async () => {
  const rows = [
    { row: 2, first_name: 'Eva', last_name: 'van Velzen', phone: '+31 6 25556748', city: 'Schiedam', notes: 'Allergisch voor PPD' },
    { row: 3, first_name: 'Piet', last_name: 'de Vries', email: 'piet@example.nl', birthday: '1990-01-31' },
    { row: 4, first_name: 'Kim', email: 'geen-mail' },
  ];
  const bad = await call('POST', 'admin/customers/import', { rows, dry_run: true });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /Rij 4/);
  const dry = await call('POST', 'admin/customers/import', { rows: rows.slice(0, 2), dry_run: true });
  assert.deepEqual(dry.body.summary, { created: 1, updated: 1, unchanged: 0 });
  assert.deepEqual(dry.body.rows[0].changes, ['plaats', 'notitie']);
  const done = await call('POST', 'admin/customers/import', { rows: rows.slice(0, 2), file_name: 'klanten.xlsx' });
  assert.ok(done.body.import_id);
  const eva = (await call('GET', 'admin/customers?q=Velzen')).body[0];
  assert.equal(eva.city, 'Schiedam');
  assert.ok((await call('GET', `admin/customers/${eva.id}`)).body.notes.some((n) => n.text === 'Allergisch voor PPD'));
  assert.equal((await call('GET', 'admin/customers?q=Piet')).body.length, 1);
  const imps = (await call('GET', 'admin/imports?kind=customers')).body;
  assert.equal(imps[0].file_name, 'klanten.xlsx');
  assert.ok(!(await call('GET', 'admin/imports')).body.some((i) => i.id === done.body.import_id)); // niet bij producten

  const undo = await call('POST', `admin/imports/${done.body.import_id}/undo`);
  assert.deepEqual(undo.body, { removed: 1, restored: 1, kept: [] });
  assert.equal((await call('GET', 'admin/customers?q=Velzen')).body[0].city, 'Rotterdam');
  assert.ok(!(await call('GET', `admin/customers/${eva.id}`)).body.notes.some((n) => n.text === 'Allergisch voor PPD'));
  assert.equal((await call('GET', 'admin/customers?q=Piet')).body.length, 0);
});
