// Beveiliging: klantgegevens overnemen via online boeken, rem op misbruik, uitloggen, koppen, en mail versturen
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { fromFor } from '../src/notify.js';

const NOW = { date: '2026-12-21', minutes: 600 };
async function start() {
  const db = openDb(':memory:');
  const app = createApp(db, { password: 'geheim', secret: 's', channels: { email: true }, now: () => NOW, stamp: () => '2026-12-21 10:00:00' });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const call = async (method, path, body, cookie = '') => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json(), headers: res.headers, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
  };
  const slot = async (n = 0) => {
    for (let d = 22; d <= 31; d++) {
      const l = (await call('GET', `slots?date=2026-12-${d}&service_id=5`)).body.slots;
      if (l.length > n) return { date: `2026-12-${d}`, time: l[n].time, service_id: 5 };
    }
    throw new Error('geen vrije tijd');
  };
  return { db, server, call, slot };
}
const vera = { first_name: 'Vera', last_name: 'Vos', email: 'vera@example.com', phone: '0612345999' };
const card = (db, email) => db.prepare('SELECT * FROM customers WHERE email = ?').get(email);

test('boeken met het telefoonnummer van een ander geeft geen toegang en verandert niets', async () => {
  const { db, server, call, slot } = await start();
  try {
    assert.equal((await call('POST', 'bookings', { ...vera, ...await slot() })).status, 201);
    const before = card(db, vera.email);
    const r = await call('POST', 'bookings', { first_name: 'Nep', last_name: 'P', email: 'nep@example.com', phone: '06 1234 5999', ...await slot(2) });
    assert.equal(r.status, 201);
    assert.deepEqual({ ...card(db, vera.email) }, { ...before });
    const nep = card(db, 'nep@example.com');
    assert.notEqual(nep.id, before.id);
    // De link in de mail toont alleen de eigen afspraak
    const mail = db.prepare("SELECT body FROM messages WHERE to_addr = 'nep@example.com'").get().body;
    const k = mail.match(/mijn-afspraken\.html\?k=(\S+)/)[1];
    assert.equal((await call('GET', `portal/${k}`)).body.upcoming.length, 1);
    // De salon ziet dat er iets is
    const row = db.prepare('SELECT notes FROM appointments WHERE customer_id = ?').get(nep.id);
    assert.match(row.notes, /staat ook bij een andere klant/);
  } finally { server.close(); }
});

test('boeken met het e-mailadres van een ander toont niets van die klant', async () => {
  const { db, server, call, slot } = await start();
  try {
    await call('POST', 'bookings', { ...vera, notes: 'privé', ...await slot() });
    const before = card(db, vera.email);
    const r = await call('POST', 'bookings', { first_name: 'Nep', last_name: 'P', email: vera.email, phone: '0699999999', ...await slot(2) });
    assert.equal(r.status, 201);
    assert.deepEqual({ ...card(db, vera.email) }, { ...before });
    const last = await call('GET', `bookings/${r.body.token}/last`);
    const seen = JSON.stringify([r.body, last.body, (await call('GET', `bookings/${r.body.token}`)).body]);
    for (const x of ['Vera', 'Vos', vera.phone, 'privé']) assert.ok(!seen.includes(x), x);
    assert.equal(last.body.recent.length, 1);
    // Bevestiging gaat naar de echte klant
    assert.ok(db.prepare('SELECT to_addr FROM messages').all().every((m) => m.to_addr === vera.email));
    // Wachtlijst: idem
    const w = await call('POST', 'waitlist', { first_name: 'Nep', last_name: 'P', email: vera.email, phone: '0699999999', service_id: 5, date_from: '2026-12-22', date_to: '2026-12-31', days: [1, 2, 3], parts: ['morning'] });
    assert.equal(w.status, 201);
    const wl = JSON.stringify([w.body, (await call('GET', `waitlist/${w.body.token}`)).body]);
    for (const x of ['Vera', 'Vos', vera.phone]) assert.ok(!wl.includes(x), x);
  } finally { server.close(); }
});

test('rem op veel boekingen, opzoeken en inloggen met steeds een ander adres', async () => {
  const { server, call, slot } = await start();
  try {
    let ok = 0, last;
    for (let i = 0; i < 20; i++) {
      last = await call('POST', 'bookings', { first_name: 'S', email: `s${i}@example.com`, phone: `06888888${10 + i}`, ...await slot() });
      if (last.status !== 201) break;
      ok++;
    }
    assert.equal(ok, 12);
    assert.equal(last.status, 429);
    let n = 0;
    while (n < 60 && (await call('POST', 'customers/lookup', { email: `x${n}@example.com` })).status !== 429) n++;
    assert.ok(n < 40);
    let f = 0;
    while (f < 60 && (await call('POST', 'admin/login', { email: `u${f}@example.com`, password: 'x' })).status !== 429) f++;
    assert.equal(f, 40);
  } finally { server.close(); }
});

test('hooguit 8 online afspraken per klant per dag', async () => {
  const { server, call, slot } = await start();
  try {
    const st = [];
    for (let i = 0; i < 9; i++) st.push((await call('POST', 'bookings', { ...vera, ...await slot() })).status);
    assert.deepEqual(st, [...Array(8).fill(201), 429]);
  } finally { server.close(); }
});

test('na uitloggen werkt een gekopieerde cookie niet meer; andere sessies wel', async () => {
  const { server, call } = await start();
  try {
    const a = (await call('POST', 'admin/login', { password: 'geheim' })).cookie;
    const b = (await call('POST', 'admin/login', { password: 'geheim' })).cookie;
    assert.equal((await call('GET', 'admin/customers', null, a)).status, 200);
    await call('POST', 'admin/logout', {}, a);
    assert.equal((await call('GET', 'admin/customers', null, a)).status, 401);
    const r = await call('GET', 'admin/customers', null, b);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('strict-transport-security'), null); // alleen via https
  } finally { server.close(); }
});

test('rare e-mailadressen worden geweigerd', async () => {
  const { server, call, slot } = await start();
  try {
    const s = await slot();
    for (const email of ['a(x)@b.nl', 'a@b.nl,c@d.nl', '<a@b.nl>', 'a;b@c.nl', '"a"@b.nl']) {
      assert.equal((await call('POST', 'bookings', { ...vera, ...s, email })).status, 400, email);
    }
    assert.equal((await call('POST', 'bookings', { ...vera, ...s, email: "o'neil+x@b-c.co.uk" })).status, 201);
  } finally { server.close(); }
});

test('mail gaat echt de deur uit (nodemailer, naar een nagemaakte mailserver)', async () => {
  let got = '';
  const smtp = net.createServer((c) => {
    let data = false;
    c.write('220 test ESMTP\r\n');
    c.on('data', (d) => {
      got += d;
      if (data) { if (/\r\n\.\r\n$/.test(got)) { data = false; c.write('250 ok\r\n'); } return; }
      for (const l of String(d).split('\r\n').filter(Boolean)) {
        if (/^DATA/i.test(l)) { data = true; c.write('354 go\r\n'); } else if (/^QUIT/i.test(l)) c.end('221 bye\r\n'); else c.write('250 ok\r\n');
      }
    });
    c.on('error', () => {});
  });
  await new Promise((r) => smtp.listen(0, r));
  const t = nodemailer.createTransport({ host: '127.0.0.1', port: smtp.address().port, secure: false, ignoreTLS: true });
  try {
    const info = await t.sendMail({ from: fromFor('info@example.nl', 'Salon "Bella", Knip (NL)'), to: 'vera@example.com', replyTo: 'bella@example.nl',
      subject: 'Je afspraak', text: 'Hoi', html: '<p>Hoi</p><img src="cid:logo">', attachments: [{ filename: 'logo.png', content: Buffer.from('x'), cid: 'logo' }] });
    assert.deepEqual(info.accepted, ['vera@example.com']);
    assert.match(got, /MAIL FROM:<info@example\.nl>/);
    assert.match(got, /Content-Id: <logo>/i);
  } finally { t.close(); smtp.close(); }
});
