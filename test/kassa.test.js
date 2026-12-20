import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-22', minutes: 600 };
let server, base, cookie = '';

before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-22 10:00:00' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

async function call(method, path, body) {
  const res = await fetch(base + '/api/admin/' + path, {
    method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

test('kassa vereist inloggen', async () => {
  const r = await fetch(base + '/api/admin/sales');
  assert.equal(r.status, 401);
});

test('afrekenen van een afspraak met product, korting en contant', async () => {
  const appt = await call('POST', 'appointments', { staff_id: 1, service_id: 1, date: NOW.date, start: '10:00', customer: { first_name: 'Eva' } });
  assert.equal(appt.status, 201);
  const r = await call('POST', 'sales', {
    appointment_id: appt.body.id, customer_id: appt.body.customer_id,
    lines: [
      { kind: 'service', ref_id: 1, staff_id: 1 },            // 42,50 (9%)
      { kind: 'product', ref_id: 1, qty: 2, discount_cents: 395 }, // 2 x 18,95 - 3,95 = 33,95 (21%)
    ],
    discount_cents: 0,
    payments: [{ method: 'cash', amount_cents: 8000 }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.number, '2026-00001');
  assert.equal(r.body.total_cents, 4250 + 3395);
  assert.equal(r.body.change_cents, 8000 - 7645);
  assert.equal(r.body.payments[0].amount_cents, 7645);
  assert.deepEqual(r.body.vat.map((v) => [v.rate, v.vat_cents]), [[9, 351], [21, 589]]);

  const cal = await call('GET', `calendar?from=${NOW.date}&days=1`);
  assert.equal(cal.body.appointments[0].sale_number, '2026-00001');
  assert.equal((await call('POST', 'sales', { appointment_id: appt.body.id, lines: [{ kind: 'service', ref_id: 1 }], payments: [{ method: 'pin', amount_cents: 4250 }] })).status, 400);
  assert.equal((await call('DELETE', `appointments/${appt.body.id}`)).status, 400);

  const prods = await call('GET', 'products');
  assert.equal(prods.body.find((p) => p.id === 1).stock, 10);
});

test('te weinig betaald of wisselgeld bij pin wordt geweigerd', async () => {
  const low = await call('POST', 'sales', { lines: [{ kind: 'service', ref_id: 5 }], payments: [{ method: 'pin', amount_cents: 1000 }] });
  assert.equal(low.status, 400);
  const over = await call('POST', 'sales', { lines: [{ kind: 'service', ref_id: 5 }], payments: [{ method: 'pin', amount_cents: 5000 }] });
  assert.equal(over.status, 400);
});

test('voorraad: waarschuwing bij te weinig, aanvullen', async () => {
  const r = await call('POST', 'sales', { lines: [{ kind: 'product', ref_id: 6, qty: 5 }], payments: [{ method: 'pin', amount_cents: 5 * 2995 }] });
  assert.equal(r.status, 409);
  const add = await call('POST', 'products/6/stock', { delta: 3, reason: 'Levering' });
  assert.equal(add.body.stock, 7);
  const ok = await call('POST', 'sales', { lines: [{ kind: 'product', ref_id: 6, qty: 5 }], payments: [{ method: 'pin', amount_cents: 5 * 2995 }] });
  assert.equal(ok.status, 201);
  const moves = await call('GET', 'products/6/moves');
  assert.deepEqual(moves.body.map((m) => m.delta), [-5, 3]);
});

test('cadeaubon verkopen en inwisselen, saldo blijft over', async () => {
  const sold = await call('POST', 'sales', { lines: [{ kind: 'giftcard', unit_price_cents: 5000 }], discount_cents: 1000, payments: [{ method: 'pin', amount_cents: 5000 }] });
  assert.equal(sold.status, 201);
  assert.equal(sold.body.total_cents, 5000); // geen korting op cadeaubon
  assert.equal(sold.body.vat.length, 0);
  const code = sold.body.lines[0].giftcard_code;
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const used = await call('POST', 'sales', { lines: [{ kind: 'service', ref_id: 5 }], payments: [{ method: 'giftcard', amount_cents: 2900, code: code.toLowerCase() }] });
  assert.equal(used.status, 201, JSON.stringify(used.body));
  const g = await call('GET', `giftcards/code/${code}`);
  assert.equal(g.body.balance_cents, 2100);

  const tooMuch = await call('POST', 'sales', { lines: [{ kind: 'service', ref_id: 2 }], payments: [{ method: 'giftcard', amount_cents: 9500, code }] });
  assert.equal(tooMuch.status, 400);

  // Gebruikte cadeaubon kan niet meer gecrediteerd worden
  const cr = await call('POST', `sales/${sold.body.id}/credit`, { reason: 'test' });
  assert.equal(cr.status, 400);
});

test('creditbon draait bon terug, één keer', async () => {
  const s = await call('POST', 'sales', { lines: [{ kind: 'product', ref_id: 2 }], payments: [{ method: 'cash', amount_cents: 1995 }] });
  const before = (await call('GET', 'products')).body.find((p) => p.id === 2).stock;
  assert.equal((await call('POST', `sales/${s.body.id}/credit`, {})).status, 400); // reden verplicht
  const c = await call('POST', `sales/${s.body.id}/credit`, { reason: 'Verkeerd product' });
  assert.equal(c.status, 201);
  assert.equal(c.body.total_cents, -1995);
  assert.equal(c.body.credit_of_number, s.body.number);
  assert.equal(c.body.payments[0].amount_cents, -1995);
  const after = (await call('GET', 'products')).body.find((p) => p.id === 2).stock;
  assert.equal(after, before + 1);
  assert.equal((await call('POST', `sales/${s.body.id}/credit`, { reason: 'nog eens' })).status, 400);
});

test('dagrapport en dagafsluiting', async () => {
  const r = await call('GET', `report?date=${NOW.date}`);
  assert.equal(r.status, 200);
  const cashIn = r.body.payments.cash;
  assert.equal(cashIn, 7645 + 1995 - 1995);
  assert.equal(r.body.expected_cash_cents, 10000 + cashIn);
  assert.ok(r.body.giftcards_sold_cents === 5000);
  assert.equal(r.body.total_cents, r.body.payments.cash + r.body.payments.pin + r.body.payments.giftcard);

  // Pintotaal is verplicht
  assert.equal((await call('POST', 'closings', { date: NOW.date, counted_cash_cents: 10000 + cashIn })).status, 400);
  const pin = r.body.payments.pin;
  const close = await call('POST', 'closings', { date: NOW.date, counted_cash_cents: 10000 + cashIn - 50, counted_pin_cents: pin + 1000, notes: '50 cent kwijt' });
  assert.equal(close.status, 201);
  assert.equal(close.body.closing.counted_cash_cents - close.body.closing.expected_cash_cents, -50);
  assert.equal(close.body.closing.expected_pin_cents, pin);
  assert.equal(close.body.closing.counted_pin_cents - close.body.closing.expected_pin_cents, 1000);
  assert.equal((await call('POST', 'closings', { date: NOW.date, counted_cash_cents: 0, counted_pin_cents: 0 })).status, 400);
  assert.equal((await call('POST', 'closings', { date: '2026-12-30', counted_cash_cents: 0, counted_pin_cents: 0 })).status, 400);
});

test('bonnummers lopen door en bonnenlijst', async () => {
  const list = await call('GET', `sales?from=${NOW.date}`);
  const nums = list.body.map((s) => s.number).reverse();
  assert.deepEqual(nums, nums.map((_, i) => `2026-${String(i + 1).padStart(5, '0')}`));
});

test('producten importeren: voorbeeld, toevoegen, bijwerken en voorraad', async () => {
  const before = (await call('GET', 'products')).body;
  const shampoo = before.find((p) => p.sku === 'VZ-001');
  const rows = [
    { row: 2, sku: 'VZ-001', name: 'Shampoo herstellend', category: '', size: '', purchase_price_cents: 800, price_cents: 1995, vat_rate: null, stock: 20 },
    { row: 3, sku: 'NW-100', name: 'Droogshampoo', category: 'Nieuwe lijn', size: '200 ml', purchase_price_cents: 650, price_cents: 1595, vat_rate: 21, stock: 6 },
    { row: 4, sku: 'VZ-002', name: 'Conditioner', category: 'Verzorging', size: '250 ml', purchase_price_cents: 845, price_cents: 1995, vat_rate: 21, stock: null },
  ];
  const dry = await call('POST', 'products/import', { rows, stock_mode: 'set', dry_run: true });
  assert.equal(dry.status, 200, JSON.stringify(dry.body));
  assert.deepEqual(dry.body.summary, { created: 1, updated: 1, unchanged: 1 });
  assert.deepEqual(dry.body.rows[0].changes, ['inkoop', 'verkoop', 'voorraad']);
  assert.equal(dry.body.rows[0].stock_to, 20);
  // Voorbeeld verandert niets
  assert.equal((await call('GET', 'products')).body.length, before.length);

  const done = await call('POST', 'products/import', { rows, stock_mode: 'set' });
  assert.equal(done.status, 200);
  const after = (await call('GET', 'products')).body;
  const s = after.find((p) => p.sku === 'VZ-001');
  assert.equal(s.price_cents, 1995);
  assert.equal(s.purchase_price_cents, 800);
  assert.equal(s.category, shampoo.category); // lege cel: blijft staan
  assert.equal(s.size, '250 ml');
  assert.equal(s.stock, 20);
  const n = after.find((p) => p.sku === 'NW-100');
  assert.equal(n.stock, 6);
  assert.equal(n.size, '200 ml');
  const moves = (await call('GET', `products/${s.id}/moves`)).body;
  assert.equal(moves[0].reason, 'Import Excel (telling)');
  assert.equal(moves[0].delta, 20 - shampoo.stock);

  // Optellen (levering)
  const add = await call('POST', 'products/import', { rows: [{ row: 2, sku: 'NW-100', name: 'Droogshampoo', price_cents: 1595, stock: 4 }], stock_mode: 'add' });
  assert.equal(add.body.rows[0].stock_to, 10);

  // Fouten: dubbel en ongeldig
  const dup = await call('POST', 'products/import', { rows: [rows[1], { ...rows[1], row: 9 }], dry_run: true });
  assert.equal(dup.status, 400);
  assert.match(dup.body.error, /Rij 9: staat dubbel/);
  const badVat = await call('POST', 'products/import', { rows: [{ row: 5, name: 'X', price_cents: 100, vat_rate: 15 }], dry_run: true });
  assert.match(badVat.body.error, /Rij 5: btw/);
});

test('product met inhoud komt zo op de bon', async () => {
  const p = (await call('GET', 'products')).body.find((x) => x.sku === 'NW-100');
  const r = await call('POST', 'sales', { lines: [{ kind: 'product', ref_id: p.id }], payments: [{ method: 'pin', amount_cents: 1595 }] });
  assert.equal(r.body.lines[0].description, 'Droogshampoo 200 ml');
});

test('pakbon (foto): bestaande producten alleen voorraad erbij, nieuwe zonder prijs niet in de kassa', async () => {
  const before = (await call('GET', 'products')).body;
  const olie = before.find((p) => p.sku === 'VZ-003');
  const rows = [
    { row: 5, sku: 'VZ-003', name: 'Haarolie herstellend', category: '', size: '100 ml', purchase_price_cents: null, price_cents: null, vat_rate: null, stock: 3 },
    { row: 6, sku: 'PB-900', name: 'Curl Cream', category: '', size: '150 ml', purchase_price_cents: null, price_cents: null, vat_rate: null, stock: 5 },
  ];
  const r = await call('POST', 'products/import', { rows, stock_mode: 'add', source: 'foto' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.rows.map((x) => [x.action, x.changes, x.stock_to, x.no_price]), [
    ['update', ['voorraad'], olie.stock + 3, undefined],
    ['new', undefined, 5, true],
  ]);
  const after = (await call('GET', 'products')).body;
  const o = after.find((p) => p.sku === 'VZ-003');
  assert.equal(o.name, olie.name); // naam van de pakbon overschrijft niets
  assert.equal(o.price_cents, olie.price_cents);
  const cc = after.find((p) => p.sku === 'PB-900');
  assert.equal(cc.active, 0);
  assert.equal(cc.price_cents, 0);
  const moves = (await call('GET', `products/${o.id}/moves`)).body;
  assert.equal(moves[0].reason, 'Import pakbon (levering)');
  // Een Excel zonder prijs werkt ook voor bestaande producten: prijs blijft staan
  const x = await call('POST', 'products/import', { rows: [{ row: 2, sku: 'VZ-003', name: 'Haarolie', stock: 1 }], stock_mode: 'set' });
  assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.equal((await call('GET', 'products')).body.find((p) => p.sku === 'VZ-003').price_cents, olie.price_cents);
});

test('import terugdraaien: nieuw weg, bestaand terug, verkopen blijven kloppen, volgorde bewaakt', async () => {
  const prods = async () => (await call('GET', 'products')).body;
  const before = (await prods()).find((p) => p.id === 2);
  const imp = await call('POST', 'products/import', {
    stock_mode: 'add', source: 'excel', file_name: 'levering.xlsx',
    rows: [
      { row: 2, sku: before.sku || 'X-2', name: before.name, price_cents: before.price_cents + 100, stock: 5 },
      { row: 3, sku: 'UNDO-1', name: 'Proefproduct', price_cents: 999, stock: 3 },
      { row: 4, sku: 'UNDO-2', name: 'Verkocht product', price_cents: 500, stock: 4 },
    ],
  });
  assert.equal(imp.status, 200);
  assert.ok(imp.body.import_id);
  const sold = (await prods()).find((p) => p.sku === 'UNDO-2');
  assert.equal((await call('POST', 'sales', { lines: [{ kind: 'product', ref_id: sold.id, qty: 1 }], payments: [{ method: 'pin', amount_cents: 500 }] })).status, 201);

  // Een latere import die hetzelfde product raakt, moet eerst terug
  const later = await call('POST', 'products/import', { stock_mode: 'add', rows: [{ row: 2, sku: 'UNDO-1', name: 'Proefproduct', stock: 1 }] });
  const refused = await call('POST', `imports/${imp.body.import_id}/undo`);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /latere import/);
  assert.equal((await call('POST', `imports/${later.body.import_id}/undo`)).status, 200);

  const undo = await call('POST', `imports/${imp.body.import_id}/undo`);
  assert.equal(undo.status, 200);
  assert.deepEqual(undo.body, { removed: 1, restored: 1, kept: ['Verkocht product'] });
  const after = await prods();
  assert.ok(!after.some((p) => p.sku === 'UNDO-1'));
  const back = after.find((p) => p.id === 2);
  assert.equal(back.price_cents, before.price_cents);
  assert.equal(back.stock, before.stock);
  const kept = after.find((p) => p.sku === 'UNDO-2');
  assert.equal(kept.active, 0);
  assert.equal(kept.stock, -1); // 4 erbij, 1 verkocht, 4 eraf
  assert.equal((await call('POST', `imports/${imp.body.import_id}/undo`)).status, 400);
  const list = (await call('GET', 'imports')).body;
  assert.ok(list.find((i) => i.id === imp.body.import_id).undone);
  assert.equal(list.find((i) => i.id === imp.body.import_id).file_name, 'levering.xlsx');
});
