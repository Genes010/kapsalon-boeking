// Behandelingen met variaties (bv. kort / lang haar), elk met eigen prijs, duur en inwerktijd
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-21', minutes: 8 * 60 };
const DAY = '2026-12-22';
let server, base, cookie = '';
before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-21 08:00:00' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body) {
  const res = await fetch(base + '/api/' + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}

test('voorbeeldgroep staat online als groep met variaties', async () => {
  const info = (await call('GET', 'info')).body;
  const g = info.services.find((s) => s.name === 'Uitgroei kleuren');
  assert.equal(g.is_group, true);
  assert.equal(g.price_cents, 7200); // vanaf
  assert.equal(g.duration_max, 135);
  const vars = info.services.filter((s) => s.parent_id === g.id);
  assert.deepEqual(vars.map((v) => v.variant_name), ['Kort haar', 'Lang of dik haar', 'Zonder föhnen']);
  assert.equal(vars[0].name, 'Uitgroei kleuren · Kort haar');
});

test('groep zelf is niet te boeken, een variatie wel (met eigen inwerktijd)', async () => {
  const boot = (await call('GET', 'admin/bootstrap')).body;
  const g = boot.services.find((s) => s.name === 'Uitgroei kleuren');
  assert.equal(g.variant_count, 3);
  const v = boot.services.find((s) => s.parent_id === g.id && s.variant_name === 'Lang of dik haar');
  assert.equal((await call('GET', `slots?date=${DAY}&service_id=${g.id}`)).status, 400);
  const slots = (await call('GET', `slots?date=${DAY}&service_id=${v.id}`)).body.slots;
  assert.ok(slots.length > 0);
  const r = await call('POST', 'bookings', { service_id: v.id, date: DAY, time: slots[0].time, first_name: 'Var', email: 'var@example.nl', phone: '0611111111' });
  assert.equal(r.status, 201);
  assert.equal(r.body.appointment.service_name, 'Uitgroei kleuren · Lang of dik haar');
  const bad = await call('POST', 'admin/appointments', { staff_id: 1, service_id: g.id, date: DAY, start: '15:00' });
  assert.equal(bad.status, 400);
  const ok = await call('POST', 'admin/appointments', { staff_id: 2, service_id: v.id, date: DAY, start: '15:00', customer: { first_name: 'Ok' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.gap_min, 45);
});

test('variatie toevoegen, groep hernoemen, variatie verwijderen', async () => {
  const knip = (await call('GET', 'admin/bootstrap')).body.services.find((s) => s.name === 'Knippen dames');
  const v1 = await call('POST', 'admin/services', { parent_id: knip.id, variant_name: 'Kort', duration_min: 30, price_cents: 3500 });
  assert.equal(v1.status, 201);
  assert.equal(v1.body.name, 'Knippen dames · Kort');
  assert.equal(v1.body.category, knip.category);
  await call('POST', 'admin/services', { parent_id: knip.id, variant_name: 'Lang', duration_min: 60, price_cents: 5000 });
  const ren = await call('PUT', `admin/services/${knip.id}`, { ...knip, name: 'Knippen', category: 'Dames' });
  assert.equal(ren.status, 200);
  const boot = (await call('GET', 'admin/bootstrap')).body;
  // De oude prijs en duur blijven als variatie 'Standaard'
  assert.deepEqual(boot.services.filter((s) => s.parent_id === knip.id).map((s) => s.name), ['Knippen · Standaard', 'Knippen · Kort', 'Knippen · Lang']);
  assert.equal(boot.services.find((s) => s.name === 'Knippen · Standaard').price_cents, knip.price_cents);
  // Ongebruikte variatie: echt weg; gebruikte: alleen uit
  assert.equal((await call('DELETE', `admin/services/${v1.body.id}`)).body.deleted, true);
  const used = boot.services.find((s) => s.name === 'Uitgroei kleuren · Lang of dik haar');
  assert.equal((await call('DELETE', `admin/services/${used.id}`)).body.deactivated, true);
  // Hele behandeling: ongebruikt (met variaties) echt weg; al geboekt: alleen uit, met variaties
  const nieuw = (await call('POST', 'admin/services', { name: 'Proefbehandeling', category: 'Dames', duration_min: 30, price_cents: 1000 })).body;
  await call('POST', 'admin/services', { parent_id: nieuw.id, variant_name: 'Kort', duration_min: 30, price_cents: 1000 });
  assert.equal((await call('DELETE', `admin/services/${nieuw.id}`)).body.deleted, true);
  const after = (await call('GET', 'admin/bootstrap')).body.services;
  assert.equal(after.some((s) => s.id === nieuw.id || s.parent_id === nieuw.id), false);
  const group = after.find((s) => s.name === 'Uitgroei kleuren');
  assert.equal((await call('DELETE', `admin/services/${group.id}`)).body.deactivated, true);
  assert.equal((await call('GET', 'admin/bootstrap')).body.services.filter((s) => s.id === group.id || s.parent_id === group.id).every((s) => !s.active), true);
});

test('product verwijderen: ongebruikt echt weg, al verkocht alleen uit', async () => {
  const p = (await call('POST', 'admin/products', { name: 'Testshampoo', price_cents: 1500, vat_rate: 21, stock: 3 })).body;
  assert.equal((await call('DELETE', `admin/products/${p.id}`)).body.deleted, true);
  assert.equal((await call('GET', 'admin/bootstrap')).body.products.some((x) => x.id === p.id), false);
  const q = (await call('POST', 'admin/products', { name: 'Verkochte spray', price_cents: 1200, vat_rate: 21, stock: 3 })).body;
  const sale = await call('POST', 'admin/sales', { lines: [{ kind: 'product', ref_id: q.id, qty: 1 }], payments: [{ method: 'pin', amount_cents: 1200 }] });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));
  assert.equal((await call('DELETE', `admin/products/${q.id}`)).body.deactivated, true);
  assert.equal((await call('GET', 'admin/bootstrap')).body.products.find((x) => x.id === q.id).active, 0);
});
