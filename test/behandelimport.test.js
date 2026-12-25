import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { parseDuration, parseServicePrice, rowsToServices, groupVariants, parsePastedText, findHeaderRow, guessColumns, SERVICE_FIELDS } from '../public/admin/xlsx.js';

let server, base, cookie = '', DB;
before(async () => {
  DB = openDb(':memory:');
  DB.exec('DELETE FROM services WHERE parent_id IS NOT NULL; DELETE FROM services;');
  const app = createApp(DB, { password: 'geheim', secret: 's' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body) {
  const res = await fetch(base + '/api/admin/' + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}

test('duur en prijs in allerlei schrijfwijzen', () => {
  assert.equal(parseDuration('1u30'), 90);
  assert.equal(parseDuration('1,5 uur'), 90);
  assert.equal(parseDuration(0.0625), 90);
  assert.equal(parseDuration('45 min'), 45);
  assert.deepEqual(parseServicePrice('vanaf € 35,-'), { cents: 3500, from: true });
  assert.equal(parseServicePrice('€ 42,50').cents, 4250);
});

test('een rommelige prijslijst: titelregel, tussenkopjes, variaties met streepje', () => {
  const rows = [
    ['Prijslijst Salon X 2027', null, null],
    [null, null, null],
    ['Behandeling', 'Tijd', 'Tarief'],
    ['Dames', null, null],
    ['Knippen - kort haar', '30 min', '€ 35,-'],
    ['Knippen - lang haar', '45 min', '€ 42,50'],
    ['Kleuren uitgroei', '1u30', 'vanaf 55'],
    ['Heren', null, null],
    ['Tondeuse', null, 18],
  ];
  const hi = findHeaderRow(rows, SERVICE_FIELDS);
  assert.equal(hi, 2);
  const map = guessColumns(rows[hi].map(String), SERVICE_FIELDS);
  const items = rowsToServices(rows.slice(hi + 1), map, rows[hi], hi + 2);
  assert.equal(groupVariants(items), 2);
  const d = items.map((i) => i.data);
  assert.deepEqual(d.map((x) => [x.category, x.name, x.variant, x.duration_min, x.price_cents]), [
    ['Dames', 'Knippen', 'kort haar', 30, 3500], ['Dames', 'Knippen', 'lang haar', 45, 4250],
    ['Dames', 'Kleuren uitgroei', '', 90, 5500], ['Heren', 'Tondeuse', '', 30, 1800],
  ]);
  assert.ok(items[3].warnings.some((w) => /geen duur/.test(w)));
});

test('geplakte tekst van een website', () => {
  const p = parsePastedText('Dames\nKnippen ........ € 35,-\nFöhnen (30 min) € 25\nHeren:\nTondeuse € 18');
  const items = rowsToServices(p.rows.slice(1), { name: 0, duration: 1, price: 2 }, p.rows[0], 2);
  assert.deepEqual(items.map((i) => [i.data.category, i.data.name, i.data.duration_min, i.data.price_cents]),
    [['Dames', 'Knippen', 30, 3500], ['Dames', 'Föhnen', 30, 2500], ['Heren', 'Tondeuse', 30, 1800]]);
});

test('import: nieuw, variaties, bijwerken, terugdraaien', async () => {
  const db = DB;
  const rows = [
    { row: 2, name: 'Knippen', variant: 'kort', category: 'Dames', duration_min: 30, price_cents: 3500 },
    { row: 3, name: 'Knippen', variant: 'lang', category: 'Dames', duration_min: 45, price_cents: 4250 },
    { row: 4, name: 'Tondeuse', category: 'Heren', duration_min: 20, price_cents: 1800 },
  ];
  const dry = (await call('POST', 'services/import', { rows, dry_run: true })).body;
  assert.deepEqual(dry.summary, { created: 3, updated: 0, unchanged: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM services').get().n, 0);
  const r = (await call('POST', 'services/import', { rows, file_name: 'x.xlsx' })).body;
  assert.equal(r.summary.created, 3);
  const knip = db.prepare("SELECT * FROM services WHERE name = 'Knippen'").get();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM services WHERE parent_id = ?').get(knip.id).n, 2);
  assert.equal(knip.price_cents, 3500);
  // Tweede keer: zelfde bestand is ongewijzigd; prijs anders is bijwerken
  rows[2].price_cents = 2000;
  const r2 = (await call('POST', 'services/import', { rows })).body;
  assert.deepEqual(r2.summary, { created: 0, updated: 1, unchanged: 2 });
  assert.equal(db.prepare("SELECT price_cents p FROM services WHERE name = 'Tondeuse'").get().p, 2000);
  await call('POST', `imports/${r2.import_id}/undo`, {});
  assert.equal(db.prepare("SELECT price_cents p FROM services WHERE name = 'Tondeuse'").get().p, 1800);
  const u = (await call('POST', `imports/${r.import_id}/undo`, {})).body;
  assert.equal(u.removed, 4);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM services').get().n, 0);
  assert.equal((await call('GET', 'imports?kind=services')).body.length, 2);
});
