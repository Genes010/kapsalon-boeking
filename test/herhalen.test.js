// Terugkerende afspraken: volgende met één klik en een reeks tot een einddatum
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-22', minutes: 8 * 60 }; // dinsdag
let server, base, cookie = '';
before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-22 08:00:00' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body) {
  const res = await fetch(base + '/api/admin/' + path, {
    method, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Actor': 'Mo' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

test('volgende afspraak, reeks met voorbeeld, bezet/afwezig en reeks annuleren', async () => {
  // Sanne (id 1) werkt di t/m za 09:00-18:00
  const a = await call('POST', 'appointments', { staff_id: 1, service_id: 1, date: '2026-12-22', start: '10:00', customer: { first_name: 'Eva', last_name: 'Smit' } });
  assert.equal(a.status, 201);
  // Bezet over 6 weken (2027-02-02), en Sanne afwezig over 12 weken (2027-03-16)
  await call('POST', 'appointments', { staff_id: 1, service_id: 5, date: '2027-02-02', start: '10:15', customer: { first_name: 'Ander' } });
  await call('POST', 'absences', { staff_id: 1, description: 'Vakantie', start_date: '2027-03-16', end_date: '2027-03-16' });

  const p = await call('POST', `appointments/${a.body.id}/repeat`, { every_weeks: 6, until: '2027-06-30', dry_run: true });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.deepEqual(p.body.dates.map((d) => d.date), ['2027-02-02', '2027-03-16', '2027-04-27', '2027-06-08']);
  assert.deepEqual(p.body.dates.map((d) => d.ok), [false, false, true, true]);
  assert.match(p.body.dates[0].reason, /Bezet: Ander/);
  assert.match(p.body.dates[1].reason, /afwezig: Vakantie/);

  // Alleen de vrije datums inplannen (standaard), en tussenperiode onthouden
  const r = await call('POST', `appointments/${a.body.id}/repeat`, { every_weeks: 6, until: '2027-06-30' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.created.map((x) => [x.date, x.start, x.staff_id, x.service_id]), [['2027-04-27', '10:00', 1, 1], ['2027-06-08', '10:00', 1, 1]]);
  const series = r.body.created[0].series_id;
  assert.equal(series, a.body.id);
  const c = await call('GET', `customers/${a.body.customer_id}`);
  assert.equal(c.body.rebook_weeks, 6);
  assert.ok(c.body.events.some((e) => /Reeks van 2 afspraken ingepland, elke 6 weken/.test(e.text) && e.actor === 'Mo'));

  // Een bezette datum toch kiezen mag (bewuste keuze in het voorbeeld)
  const forced = await call('POST', `appointments/${a.body.id}/repeat`, { every_weeks: 6, count: 1, dates: ['2027-02-02'] });
  assert.equal(forced.status, 201);

  // Volgende met één klik (count 1)
  const next = await call('POST', `appointments/${r.body.created[1].id}/repeat`, { every_weeks: 6, count: 1, dry_run: true });
  assert.deepEqual(next.body.dates, [{ date: '2027-07-20', ok: true, reason: '' }]);

  // Deze en alle volgende annuleren
  const del = await call('DELETE', `appointments/${r.body.created[0].id}?following=1`);
  assert.equal(del.body.cancelled, 2);
  const left = await call('GET', `customers/${a.body.customer_id}`);
  assert.equal(left.body.appointments.filter((x) => x.status === 'booked').length, 2); // origineel + geforceerde

  // Ongeldige invoer
  assert.equal((await call('POST', `appointments/${a.body.id}/repeat`, { every_weeks: 0, until: '2027-06-30' })).status, 400);
  assert.equal((await call('POST', `appointments/${a.body.id}/repeat`, { every_weeks: 6 })).status, 400);
  // Tussenperiode wissen via klantgegevens
  await call('PUT', `customers/${a.body.customer_id}`, { rebook_weeks: '' });
  assert.equal((await call('GET', `customers/${a.body.customer_id}`)).body.rebook_weeks, null);
});
