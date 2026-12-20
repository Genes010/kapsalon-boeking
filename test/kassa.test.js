import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

const NOW = { date: '2026-12-22', minutes: 600 };
let server, base, cookie = '';

before(async () => {
  const db = openDb(':memory:');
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
