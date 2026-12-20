import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSale, settle, vatOf, randomCode } from '../src/checkout.js';

test('btw uit bedrag incl. btw', () => {
  assert.equal(vatOf(12100, 21), 2100);
  assert.equal(vatOf(10900, 9), 900);
  assert.equal(vatOf(1000, 0), 0);
});

test('regelkorting en bonkorting, btw per tarief', () => {
  const r = computeSale([
    { kind: 'service', qty: 1, unit_price_cents: 4250, discount_cents: 250, vat_rate: 9 },
    { kind: 'product', qty: 2, unit_price_cents: 1895, vat_rate: 21 },
  ], 1000);
  assert.equal(r.subtotal_cents, 4000 + 3790);
  assert.equal(r.total_cents, 7790 - 1000);
  assert.equal(r.discount_cents, 1000); // bonkorting; regelkorting zit al in subtotaal
  // Bonkorting naar rato: 4000/7790 en 3790/7790 van 1000
  assert.deepEqual(r.lines.map((l) => l.alloc_discount_cents), [513, 487]);
  assert.equal(r.lines.reduce((s, l) => s + l.total_cents, 0), r.total_cents);
  assert.deepEqual(r.vat.map((v) => v.rate), [9, 21]);
});

test('cadeaubon krijgt geen korting en telt niet mee voor btw', () => {
  const r = computeSale([
    { kind: 'giftcard', qty: 1, unit_price_cents: 5000, vat_rate: 0 },
    { kind: 'service', qty: 1, unit_price_cents: 2900, vat_rate: 9 },
  ], 500);
  assert.equal(r.lines[0].total_cents, 5000);
  assert.equal(r.lines[1].total_cents, 2400);
  assert.deepEqual(r.vat.map((v) => v.rate), [9]);
});

test('afrekenen: wisselgeld alleen bij contant', () => {
  const a = settle(4250, [{ method: 'cash', amount_cents: 5000 }]);
  assert.equal(a.change_cents, 750);
  assert.equal(a.payments[0].amount_cents, 4250);
  const b = settle(4250, [{ method: 'pin', amount_cents: 2000 }, { method: 'cash', amount_cents: 3000 }]);
  assert.equal(b.change_cents, 750);
  assert.throws(() => settle(4250, [{ method: 'pin', amount_cents: 5000 }]), /wisselgeld/);
  assert.throws(() => settle(4250, [{ method: 'pin', amount_cents: 4000 }]), /te betalen/);
});

test('cadeauboncode', () => {
  assert.match(randomCode(), /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
});
