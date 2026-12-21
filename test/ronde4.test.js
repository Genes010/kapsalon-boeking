// Facturen, eigen betaallink (bank-app), kleur per behandeling, pauzes in het rooster en de maandweergave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApi } from '../src/api.js';

function setup(opts = {}) {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const api = createApi(db, { now: () => ({ date: '2026-12-21', minutes: 600 }), stamp: () => '2026-12-21 10:00:00', ...opts });
  const ctx = { admin: true, actor: 'Sanne', base: 'http://salon.test/' };
  const h = (m, p, b) => api.handle(m, p.split('?')[0], new URLSearchParams(p.split('?')[1] || ''), b || {}, ctx);
  return { db, h };
}
const customer = (h) => h('POST', 'admin/customers', { first_name: 'Anna', last_name: 'de Vries', email: 'anna@example.nl', address: 'Laan 1', postcode: '1234 AB', city: 'Utrecht' }).body;

test('factuur maken: nummer, btw, adres van de klant en voorraad', () => {
  const { db, h } = setup();
  const c = customer(h);
  const stock = db.prepare('SELECT stock FROM products WHERE id = 1').get().stock;
  const r = h('POST', 'admin/invoices', { customer_id: c.id, to_company: 'Bedrijf BV', lines: [
    { kind: 'service', ref_id: 1 }, { kind: 'product', ref_id: 1, qty: 2 }, { kind: 'custom', description: 'Proefkapsel', unit_price_cents: 7500, vat_rate: 21 },
  ] });
  assert.equal(r.status, 201, r.body.error);
  const inv = r.body.invoice;
  assert.equal(inv.number, 'F2026-0001');
  assert.equal(inv.to_name, 'Anna de Vries');
  assert.equal(inv.to_address, 'Laan 1\n1234 AB Utrecht');
  assert.equal(inv.due_date, '2027-01-04'); // 14 dagen
  assert.equal(inv.lines.length, 3);
  assert.equal(inv.total_cents, inv.lines.reduce((n, l) => n + l.total_cents, 0));
  assert.ok(inv.vat.some((v) => v.rate === 21));
  assert.match(r.body.url, /^http:\/\/salon\.test\/factuur\.html\?t=/);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, stock - 2);
  // tweede factuur: volgend nummer
  assert.equal(h('POST', 'admin/invoices', { to_name: 'Jan', lines: [{ kind: 'service', ref_id: 2 }] }).body.invoice.number, 'F2026-0002');
  // bij de klant zichtbaar
  const cu = h('GET', `admin/customers/${c.id}`).body;
  assert.equal(cu.invoices.length, 1);
});

test('factuur: fouten worden geweigerd', () => {
  const { h } = setup();
  assert.equal(h('POST', 'admin/invoices', { to_name: 'Jan', lines: [] }).status, 400);
  assert.equal(h('POST', 'admin/invoices', { lines: [{ kind: 'service', ref_id: 1 }] }).status, 400);
  assert.equal(h('POST', 'admin/invoices', { to_name: 'Jan', lines: [{ kind: 'giftcard', unit_price_cents: 2500 }] }).status, 400);
  assert.equal(h('POST', 'admin/invoices', { to_name: 'Jan', pay_url: 'http://onveilig', lines: [{ kind: 'service', ref_id: 1 }] }).status, 400);
  assert.equal(h('POST', 'admin/invoices', { to_name: 'Jan', due_days: 500, lines: [{ kind: 'service', ref_id: 1 }] }).status, 400);
});

test('factuur: betaald, weer open, mailen en lijst met openstaand', () => {
  const { h } = setup();
  const inv = h('POST', 'admin/invoices', { to_name: 'Jan', to_email: 'jan@example.nl', lines: [{ kind: 'service', ref_id: 1 }] }).body.invoice;
  let list = h('GET', 'admin/invoices?status=open').body;
  assert.equal(list.open_count, 1);
  assert.equal(list.open_cents, inv.total_cents);
  const m = h('POST', `admin/invoices/${inv.id}/send`, {}).body.message;
  assert.equal(m.to_addr, 'jan@example.nl');
  assert.match(m.body, /F2026-0001/);
  assert.match(m.body, /factuur\.html\?t=/);
  assert.match(m.subject, /Factuur F2026-0001/);
  assert.equal(h('POST', `admin/invoices/${inv.id}/paid`, { method: 'bank', date: '2026-12-23' }).status, 200);
  const paid = h('GET', `admin/invoices/${inv.id}`).body.invoice;
  assert.equal(paid.status, 'paid');
  assert.equal(paid.paid_at, '2026-12-23');
  assert.equal(h('GET', 'admin/invoices?status=open').body.invoices.length, 0);
  assert.equal(h('POST', `admin/invoices/${inv.id}/unpaid`).status, 200);
  assert.equal(h('GET', `admin/invoices/${inv.id}`).body.invoice.status, 'open');
  // de klant ziet de factuur via de link, met de gegevens van de salon
  h('PUT', 'admin/settings', { iban: 'nl91 abna 0417 1643 00' });
  const pub = h('GET', `invoice/${inv.token}`).body;
  assert.equal(pub.salon.iban, 'NL91ABNA0417164300');
  assert.equal(pub.invoice.number, 'F2026-0001');
  assert.equal(h('GET', 'invoice/bestaatniet').status, 404);
});

test('creditfactuur: negatieve regels, origineel gecrediteerd, voorraad terug', () => {
  const { db, h } = setup();
  const stock = db.prepare('SELECT stock FROM products WHERE id = 1').get().stock;
  const inv = h('POST', 'admin/invoices', { to_name: 'Jan', lines: [{ kind: 'product', ref_id: 1, qty: 3 }] }).body.invoice;
  const cr = h('POST', `admin/invoices/${inv.id}/credit`, { reason: 'retour' });
  assert.ok(cr.status < 300, cr.body.error);
  assert.equal(cr.body.number, 'F2026-0002');
  const credit = h('GET', `admin/invoices/${cr.body.id}`).body.invoice;
  assert.equal(credit.total_cents, -inv.total_cents);
  assert.equal(credit.credit_of_number, 'F2026-0001');
  const orig = h('GET', `admin/invoices/${inv.id}`).body.invoice;
  assert.equal(orig.status, 'credited');
  assert.equal(orig.credited_by, 'F2026-0002');
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, stock);
  assert.equal(h('POST', `admin/invoices/${inv.id}/credit`, {}).status, 400); // niet twee keer
});

test('factuur online betalen (demo) zet hem op betaald; export bevat facturen', () => {
  const { h } = setup({ demo: true });
  const inv = h('POST', 'admin/invoices', { to_name: 'Jan', lines: [{ kind: 'service', ref_id: 1 }] }).body.invoice;
  assert.equal(h('GET', `invoice/${inv.token}`).body.can_pay_online, true);
  const pt = h('POST', `invoice/${inv.token}/pay`).body.pay_token;
  assert.ok(pt);
  const pv = h('GET', `pay/${pt}`).body;
  assert.equal(pv.invoice_token, inv.token);
  h('POST', `pay/${pt}/demo`, { status: 'paid' });
  const after = h('GET', `admin/invoices/${inv.id}`).body.invoice;
  assert.equal(after.status, 'paid');
  assert.equal(after.paid_method, 'online');
  const ex = h('GET', 'admin/export?from=2026-12-01&to=2026-12-31').body;
  assert.equal(ex.invoices.length, 1);
  assert.equal(ex.invoices[0].number, 'F2026-0001');
});

test('eigen betaallink (bank-app): werkt zonder Mollie en zet je zelf op betaald', () => {
  const { h } = setup(); // geen Mollie, geen demo
  const c = customer(h);
  assert.equal(h('POST', 'admin/payment-requests', { customer_id: c.id, amount_cents: 1500, description: 'Olie', channel: 'email' }).status, 400);
  assert.equal(h('POST', 'admin/payment-requests', { customer_id: c.id, amount_cents: 1500, description: 'Olie', channel: 'email', link: 'http://x' }).status, 400);
  const link = 'https://betaalverzoek.rabobank.nl/betaalverzoek/?id=abc';
  const r = h('POST', 'admin/payment-requests', { customer_id: c.id, amount_cents: 1500, description: 'Olie', channel: 'email', link });
  assert.ok(r.status < 300, r.body.error);
  assert.ok(r.body.message.body.includes(link));
  const list = h('GET', `admin/payments?customer_id=${c.id}`).body;
  assert.equal(list[0].provider, 'link');
  assert.equal(list[0].url, link);
  assert.equal(h('POST', `admin/payments/${list[0].id}/paid`).status, 200);
  assert.equal(h('GET', `admin/payments?customer_id=${c.id}`).body[0].status, 'paid');
});

test('kleur per behandeling en agenda-instelling', () => {
  const { h } = setup();
  const s = h('POST', 'admin/services', { name: 'Föhnen', duration_min: 30, price_cents: 2500, color: '#3fa7d6' });
  assert.ok(s.status < 300, s.body.error);
  const svc = h('GET', 'admin/bootstrap').body.services.find((x) => x.name === 'Föhnen');
  assert.equal(svc.color, '#3fa7d6');
  assert.equal(h('POST', 'admin/services', { name: 'X', duration_min: 30, price_cents: 100, color: 'rood' }).body.color ?? '', '');
  assert.equal(h('PUT', 'admin/settings', { agenda_color: 'staff' }).body.agenda_color, 'staff');
  assert.equal(h('PUT', 'admin/settings', { bar_color: '#F6C5D8' }).body.bar_color, '#f6c5d8');
  assert.equal(h('PUT', 'admin/settings', { bar_color: 'roze' }).status, 400);
  assert.equal(h('PUT', 'admin/settings', { bar_color: '' }).body.bar_color, '');
  assert.equal(h('PUT', 'admin/settings', { iban: 'geen iban' }).status, 400);
  assert.equal(h('PUT', 'admin/settings', { invoice_template: 'zonder link' }).status, 400);
});

test('pauzes in het rooster en de kalender tot 6 weken (maandweergave)', () => {
  const { h } = setup();
  const br = h('POST', 'admin/breaks', { staff_id: 2, start_date: '2026-12-22', start: '12:30', duration_min: 30, repeat: 'weekly' });
  assert.ok(br.status < 300, br.body.error);
  const roster = h('GET', 'admin/roster?from=2026-12-21&days=7').body;
  assert.ok(roster.breaks.some((b) => b.staff_id === 2 && b.date === '2026-12-22'));
  const cal = h('GET', 'admin/calendar?from=2026-11-30&days=42').body;
  assert.equal(cal.to, '2027-01-10');
  assert.deepEqual(cal.breaks.filter((b) => b.staff_id === 2).map((b) => b.date), ['2026-12-22', '2026-12-29', '2027-01-05']);
});
