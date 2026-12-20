// Samen afrekenen, fooi en no-show bij een afgerekende afspraak
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-22', minutes: 14 * 60 }; // dinsdag 14:00
let server, base, cookie = '';
before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-22 14:00:00' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body) {
  const res = await fetch(base + '/api/admin/' + path, {
    method, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Actor': 'Sanne' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

test('twee afspraken van twee klanten op één bon, met fooi', async () => {
  const a = await call('POST', 'appointments', { staff_id: 1, service_id: 1, date: NOW.date, start: '10:00', customer: { first_name: 'Eva', last_name: 'Bos' } });
  const b = await call('POST', 'appointments', { staff_id: 2, service_id: 5, date: NOW.date, start: '10:00', customer: { first_name: 'Daan', last_name: 'Bos' } });
  const r = await call('POST', 'sales', {
    customer_id: a.body.customer_id,
    appointment_ids: [a.body.id, b.body.id],
    lines: [
      { kind: 'service', ref_id: 1, staff_id: 1, appointment_id: a.body.id }, // 42,50
      { kind: 'service', ref_id: 5, staff_id: 2, appointment_id: b.body.id }, // 29,00
    ],
    tip_cents: 350, tip_staff_id: 1,
    payments: [{ method: 'pin', amount_cents: 7500 }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.total_cents, 7150);
  assert.equal(r.body.tip_cents, 350);
  assert.equal(r.body.tip_staff_name, 'Sanne');
  assert.equal(r.body.payments[0].amount_cents, 7500);
  assert.match(r.body.lines[1].description, /\(Daan\)$/);
  // Btw alleen over de behandelingen, niet over de fooi
  assert.equal(r.body.vat.reduce((s, v) => s + v.gross_cents, 0), 7150);

  // Beide afspraken betaald
  const cal = await call('GET', `calendar?from=${NOW.date}&days=1`);
  assert.ok(cal.body.appointments.every((x) => x.sale_id === r.body.id));
  // Nogmaals afrekenen kan niet
  assert.equal((await call('POST', 'sales', { appointment_ids: [b.body.id], lines: [{ kind: 'service', ref_id: 5 }], payments: [{ method: 'pin', amount_cents: 2900 }] })).status, 400);

  // Klantpagina van Daan: bon en behandeling staan erbij, omzet alleen zijn deel
  const daan = await call('GET', `customers/${b.body.customer_id}`);
  assert.equal(daan.body.sales.length, 1);
  assert.equal(daan.body.sales[0].shared, true);
  assert.deepEqual(daan.body.services.map((l) => l.ref_id), [5]);
  assert.equal(daan.body.stats.revenue_cents, 2900);
  assert.ok(daan.body.events.some((e) => /Afgerekend op bon .* samen met Eva Bos/.test(e.text)));
  const eva = await call('GET', `customers/${a.body.customer_id}`);
  assert.deepEqual(eva.body.services.map((l) => l.ref_id), [1]);
  assert.equal(eva.body.stats.revenue_cents, 4250);

  // Dagafsluiting: fooi apart, wel in het pintotaal
  const rep = await call('GET', `report?date=${NOW.date}`);
  assert.equal(rep.body.total_cents, 7150);
  assert.equal(rep.body.tips_cents, 350);
  assert.deepEqual(rep.body.tips, [{ name: 'Sanne', cents: 350 }]);
  assert.equal(rep.body.payments.pin, 7500);

  // Creditbon: fooi en beide afspraken terug
  const cr = await call('POST', `sales/${r.body.id}/credit`, { reason: 'fout' });
  assert.equal(cr.status, 201);
  assert.equal(cr.body.tip_cents, -350);
  const cal2 = await call('GET', `calendar?from=${NOW.date}&days=1`);
  assert.ok(cal2.body.appointments.every((x) => x.sale_id === null));
  const rep2 = await call('GET', `report?date=${NOW.date}`);
  assert.equal(rep2.body.tips_cents, 0);
  assert.equal(rep2.body.payments.pin, 0);
});

test('fooi: niet negatief en te weinig betaald wordt geweigerd', async () => {
  assert.equal((await call('POST', 'sales', { lines: [{ kind: 'service', ref_id: 5 }], tip_cents: -100, payments: [{ method: 'pin', amount_cents: 2900 }] })).status, 400);
  const low = await call('POST', 'sales', { lines: [{ kind: 'service', ref_id: 5 }], tip_cents: 200, payments: [{ method: 'pin', amount_cents: 2900 }] });
  assert.equal(low.status, 400);
  const ok = await call('POST', 'sales', { lines: [{ kind: 'service', ref_id: 5 }], tip_cents: 200, payments: [{ method: 'cash', amount_cents: 5000 }] });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.change_cents, 5000 - 3100);
});

test('no-show kan ook bij een afspraak die al geweest en afgerekend is', async () => {
  const a = await call('POST', 'appointments', { staff_id: 3, service_id: 1, date: '2026-12-15', start: '11:00', customer: { first_name: 'Noor' } });
  const s = await call('POST', 'sales', { appointment_ids: [a.body.id], customer_id: a.body.customer_id, lines: [{ kind: 'service', ref_id: 1, appointment_id: a.body.id }], payments: [{ method: 'pin', amount_cents: 4250 }] });
  assert.equal(s.status, 201);
  const ns = await call('POST', `appointments/${a.body.id}/no_show`, {});
  assert.equal(ns.status, 200, JSON.stringify(ns.body));
  assert.equal(ns.body.status, 'no_show');
});
