// Centrale inlogsite: inloggen op het hoofdadres en doorgaan naar de agenda van de eigen salon
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, makeSalon } from '../src/app.js';
import { openPlatform } from '../src/platform.js';
import { createHub } from '../src/hub.js';

const NOW = { date: '2026-12-21', minutes: 600 };
function client(port, host) {
  const jar = { c: '' };
  const call = (method, p, body, h = host) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, method, path: p,
      headers: { Host: h, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(jar.c ? { Cookie: jar.c } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const sc = res.headers['set-cookie'];
        if (sc) jar.c = sc[0].split(';')[0];
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* html */ }
        resolve({ status: res.statusCode, body: json, text: Buffer.concat(chunks).toString(), headers: res.headers });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
  return { call, jar };
}

test('centrale inlog: juiste salon, kiezen bij twee salons, eenmalig overstapbewijs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
  const platform = openPlatform({ dir, domain: 'kapper.app',
    makeSalon: ({ row, db }) => makeSalon({ slug: row.slug, db, now: () => NOW, stamp: () => '2026-12-21 10:00:00' }) });
  const bella = platform.create({ slug: 'bella', name: 'Kapsalon Bella', owner_name: 'Bella' });
  const salon = platform.get('salon');
  const account = (s, base, name, email, pw) => {
    const mk = s.api.handle('POST', 'admin/users', new URLSearchParams(), { name, email }, { admin: true, base });
    const tok = new URL(mk.body.link).searchParams.get('invite');
    assert.equal(s.api.handle('POST', `auth/invite/${tok}`, new URLSearchParams(), { password: pw }, {}).status, 200);
  };
  account(bella, 'https://bella.kapper.app/', 'Bella', 'bella@example.com', 'bella-wachtwoord');
  account(salon, 'https://salon.kapper.app/', 'Anouk', 'anouk@example.com', 'anouk-wachtwoord');
  account(bella, 'https://bella.kapper.app/', 'Anouk', 'anouk@example.com', 'anouk-wachtwoord'); // werkt bij twee salons

  const hub = createHub({ secret: 's', platform, env: { HUB_NAME: 'Kapperagenda' } });
  const app = buildApp({ resolve: (h) => platform.resolve(h), secret: 's', extra: (a, h) => hub.routes(a, h), salonExtra: (a, h) => hub.salonRoutes(a, h) });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  try {
    const port = server.address().port;
    const c = client(port, 'kapper.app');
    // De pagina en de info staan op het hoofdadres, niet bij een salon
    const page = await c.call('GET', '/');
    assert.equal(page.status, 200);
    assert.match(page.text, /hub-name/);
    assert.equal((await c.call('GET', '/api/hub/info')).body.name, 'Kapperagenda');
    assert.equal((await c.call('GET', '/api/hub/info', undefined, 'bella.kapper.app')).status, 404);
    // Verkeerd wachtwoord
    assert.equal((await c.call('POST', '/api/hub/login', { email: 'bella@example.com', password: 'fout' })).status, 401);
    assert.equal((await c.call('POST', '/api/hub/login', { email: 'niemand@example.com', password: 'x' })).status, 401);
    // Eén salon
    const r1 = await c.call('POST', '/api/hub/login', { email: 'Bella@Example.com', password: 'bella-wachtwoord' });
    assert.equal(r1.status, 200);
    assert.deepEqual(r1.body.salons.map((s) => s.slug), ['bella']);
    const u = new URL(r1.body.salons[0].url);
    assert.equal(u.host, 'bella.kapper.app');
    // Overstappen: de salon zet de cookie en stuurt door naar de agenda
    const b = client(port, 'bella.kapper.app');
    const sso = await b.call('GET', `${u.pathname}${u.search}`);
    assert.equal(sso.status, 302);
    assert.equal(sso.headers.location, '/admin/');
    assert.equal((await b.call('GET', '/api/admin/me')).body.user.name, 'Bella');
    // Nog een keer gebruiken kan niet, en bij een andere salon ook niet
    const again = client(port, 'bella.kapper.app');
    assert.equal((await again.call('GET', `${u.pathname}${u.search}`)).headers.location, '/admin/?sso=verlopen');
    assert.equal((await again.call('GET', '/api/admin/me')).body.logged_in, false);
    const r2 = await c.call('POST', '/api/hub/login', { email: 'bella@example.com', password: 'bella-wachtwoord' });
    const u2 = new URL(r2.body.salons[0].url);
    const other = client(port, 'salon.kapper.app');
    assert.equal((await other.call('GET', `${u2.pathname}${u2.search}`)).headers.location, '/admin/?sso=verlopen');
    // Twee salons: kiezen
    const r3 = await c.call('POST', '/api/hub/login', { email: 'anouk@example.com', password: 'anouk-wachtwoord' });
    assert.deepEqual(r3.body.salons.map((s) => s.slug).sort(), ['bella', 'salon']);
    // Geblokkeerde salon doet niet mee
    platform.update('bella', { status: 'blocked' });
    const r4 = await c.call('POST', '/api/hub/login', { email: 'anouk@example.com', password: 'anouk-wachtwoord' });
    assert.deepEqual(r4.body.salons.map((s) => s.slug), ['salon']);
    // Wachtwoord vergeten zegt nooit of een adres bekend is
    assert.deepEqual((await c.call('POST', '/api/hub/forgot', { email: 'niemand@example.com' })).body, { ok: true });
  } finally { server.close(); }
});

test('zelf een salon aanmelden op de centrale site', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
  const platform = openPlatform({ dir, domain: 'kapper.app',
    makeSalon: ({ row, db }) => makeSalon({ slug: row.slug, db, now: () => NOW, stamp: () => '2026-12-21 10:00:00' }) });
  const start = async (env) => {
    const hub = createHub({ secret: 's', platform, env });
    const app = buildApp({ resolve: (h) => platform.resolve(h), secret: 's', extra: (a, h) => hub.routes(a, h), salonExtra: (a, h) => hub.salonRoutes(a, h) });
    return new Promise((r) => { const s = app.listen(0, () => r(s)); });
  };
  const form = { name: 'Kapsalon Zonneschijn', slug: 'zonneschijn', owner_name: 'Sanne de Vries', email: 'Sanne@Example.com', password: 'zon-wachtwoord', agree: true };
  // Uit: geen aanmelden
  let server = await start({});
  try {
    const c = client(server.address().port, 'kapper.app');
    assert.equal((await c.call('GET', '/api/hub/info')).body.signup, false);
    assert.equal((await c.call('POST', '/api/hub/signup', form)).status, 404);
  } finally { server.close(); }

  server = await start({ HUB_SIGNUP: 'aan', HUB_SIGNUP_MAX_PER_DAY: '2' });
  try {
    const port = server.address().port;
    const c = client(port, 'kapper.app');
    assert.equal((await c.call('GET', '/api/hub/info')).body.signup, true);
    // Korte naam voorstellen en controleren
    assert.equal((await c.call('GET', '/api/hub/slug?name=' + encodeURIComponent('Kapsalon Zonneschijn'))).body.slug, 'zonneschijn');
    assert.equal((await c.call('GET', '/api/hub/slug?s=salon')).body.ok, false); // bestaat al
    assert.equal((await c.call('GET', '/api/hub/slug?s=www')).body.ok, false); // gereserveerd
    assert.equal((await c.call('GET', '/api/hub/slug?s=Niet%20Goed')).body.ok, false);
    assert.equal((await c.call('GET', '/api/hub/slug?s=zonneschijn')).body.ok, true);
    // Verplichte velden
    assert.equal((await c.call('POST', '/api/hub/signup', { ...form, agree: false })).status, 400);
    assert.equal((await c.call('POST', '/api/hub/signup', { ...form, password: 'kort' })).status, 400);
    assert.equal((await c.call('POST', '/api/hub/signup', { ...form, slug: 'salon' })).status, 400);
    assert.equal((await c.call('POST', '/api/hub/signup', { ...form, website: 'spam' })).status, 400);
    assert.equal(platform.row('zonneschijn'), undefined);
    // Aanmelden: salon bestaat, eigenaar kan meteen door naar de eigen agenda
    const r = await c.call('POST', '/api/hub/signup', form);
    assert.equal(r.status, 201);
    assert.match(platform.row('zonneschijn').notes, /Zelf aangemeld/);
    const u = new URL(r.body.url);
    assert.equal(u.host, 'zonneschijn.kapper.app');
    const z = client(port, 'zonneschijn.kapper.app');
    assert.equal((await z.call('GET', `${u.pathname}${u.search}`)).headers.location, '/admin/');
    const me = (await z.call('GET', '/api/admin/me')).body.user;
    assert.equal(me.name, 'Sanne de Vries');
    assert.equal(me.role, 'eigenaar');
    assert.equal(platform.row('zonneschijn').name, 'Kapsalon Zonneschijn');
    // Daarna gewoon inloggen op de centrale site
    const l = await c.call('POST', '/api/hub/login', { email: 'sanne@example.com', password: 'zon-wachtwoord' });
    assert.deepEqual(l.body.salons.map((s) => s.slug), ['zonneschijn']);
    // Nog een keer dezelfde naam kan niet
    assert.equal((await c.call('POST', '/api/hub/signup', form)).status, 400);
    // Rem per dag op het hele platform
    assert.equal((await c.call('POST', '/api/hub/signup', { ...form, slug: 'tweede', name: 'Tweede' })).status, 201);
    assert.equal((await c.call('POST', '/api/hub/signup', { ...form, slug: 'derde', name: 'Derde' })).status, 429);
  } finally { server.close(); }
});
