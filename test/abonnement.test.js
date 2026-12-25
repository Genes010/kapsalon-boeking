// Aanmelden met bevestigingsmail, proefperiode en abonnement (slot na de einddatum), herinneringsmails,
// en de wijzigingenteller waarmee open agenda's nieuwe afspraken snel tonen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, makeSalon } from '../src/app.js';
import { openPlatform, accessOf, addDaysIso } from '../src/platform.js';
import { createHub } from '../src/hub.js';
import { trialMailsDue, sendTrialMails } from '../src/trial.js';
import { platformMailParts } from '../src/platform-mail.js';

const NOW = { date: '2026-12-21', minutes: 600 };
const today = () => new Date().toISOString().slice(0, 10);

function client(port) {
  const jars = {};
  return (method, p, body, host) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, method, path: p,
      headers: { Host: host, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(jars[host] ? { Cookie: jars[host] } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const sc = res.headers['set-cookie'];
        if (sc) jars[host] = sc[0].split(';')[0];
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* html */ }
        resolve({ status: res.statusCode, body: json, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function fakeMailer() {
  const sent = [];
  return { enabled: true, sent, send: async (m) => { sent.push(m); return true; } };
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abo-'));
  const platform = openPlatform({ dir, domain: 'haar.app',
    makeSalon: ({ row, db }) => makeSalon({ slug: row.slug, db, now: () => NOW, stamp: () => '2026-12-21 10:00:00' }) });
  const mailer = fakeMailer();
  const hub = createHub({ secret: 's', platform, env: { HUB_SIGNUP: 'aan', HUB_TRIAL_DAYS: '30' }, mailer });
  const app = buildApp({ resolve: (h) => platform.resolve(h), secret: 's', extra: (a, h) => hub.routes(a, h), salonExtra: (a, h) => hub.salonRoutes(a, h) });
  return { platform, mailer, app };
}

test('accessOf: gratis, proefperiode, betaald, verlopen', () => {
  assert.deepEqual(accessOf({ plan: 'free' }, '2026-12-21'), { plan: 'free', ends: '', days_left: null, expired: false });
  assert.deepEqual(accessOf({ plan: 'trial', trial_ends: '2026-12-28' }, '2026-12-21'), { plan: 'trial', ends: '2026-12-28', days_left: 7, expired: false });
  assert.equal(accessOf({ plan: 'trial', trial_ends: '2026-12-21' }, '2026-12-21').expired, false); // de laatste dag telt nog mee
  assert.equal(accessOf({ plan: 'trial', trial_ends: '2026-12-20' }, '2026-12-21').expired, true);
  assert.equal(accessOf({ plan: 'paid', paid_until: '2027-01-31' }, '2026-12-21').days_left, 41);
  assert.equal(addDaysIso('2026-12-21', 30), '2027-01-20');
});

test('aanmelden: bevestigingsmail, pas daarna actief met proefperiode en meteen ingelogd', async () => {
  const { platform, mailer, app } = setup();
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  try {
    const call = client(server.address().port);
    const r = await call('POST', '/api/hub/signup', { name: 'Kapsalon Zon', slug: 'zon', owner_name: 'Zara Zon', email: 'Zara@Example.com', password: 'geheim-123', agree: true }, 'haar.app');
    assert.equal(r.status, 201);
    assert.equal(r.body.pending, true);
    assert.equal(platform.row('zon').status, 'pending');
    assert.equal(platform.row('zon').owner_email, 'zara@example.com');
    // Mail met bevestigingslink in de huisstijl
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, 'zara@example.com');
    const link = new URL(mailer.sent[0].button.url);
    assert.equal(link.pathname, '/api/hub/verify');
    // Nog niet bereikbaar, en inloggen zegt: eerst bevestigen
    const site = await call('GET', '/api/info', undefined, 'zon.haar.app');
    assert.equal(site.status, 404);
    assert.match(site.body.error, /nog niet geactiveerd/);
    const login = await call('POST', '/api/hub/login', { email: 'zara@example.com', password: 'geheim-123' }, 'haar.app');
    assert.equal(login.status, 403);
    assert.equal(login.body.code, 'unverified');
    // Verkeerd wachtwoord blijft gewoon "klopt niet"
    assert.equal((await call('POST', '/api/hub/login', { email: 'zara@example.com', password: 'fout-fout' }, 'haar.app')).status, 401);
    // Opnieuw sturen
    await call('POST', '/api/hub/resend', { email: 'zara@example.com' }, 'haar.app');
    assert.equal(mailer.sent.length, 2);
    // Een vervalste link werkt niet
    const bad = await call('GET', `/api/hub/verify?t=${encodeURIComponent(link.searchParams.get('t').slice(0, -2) + 'xx')}`, undefined, 'haar.app');
    assert.equal(bad.status, 302);
    assert.match(bad.headers.location, /bevestigen=verlopen/);
    // Bevestigen: actief, proefperiode van 30 dagen, door naar de agenda
    const ok = await call('GET', `${link.pathname}${link.search}`, undefined, 'haar.app');
    assert.equal(ok.status, 302);
    assert.match(ok.headers.location, /^http:\/\/zon\.haar\.app\/admin\/sso\?t=/);
    const row = platform.row('zon');
    assert.equal(row.status, 'active');
    assert.equal(row.plan, 'trial');
    assert.equal(row.trial_ends, addDaysIso(today(), 30));
    const sso = await call('GET', new URL(ok.headers.location).pathname + new URL(ok.headers.location).search, undefined, 'zon.haar.app');
    assert.equal(sso.headers.location, '/admin/');
    const acc = await call('GET', '/api/admin/access', undefined, 'zon.haar.app');
    assert.equal(acc.body.plan, 'trial');
    assert.equal(acc.body.days_left, 30);
    assert.equal((await call('GET', '/api/admin/bootstrap', undefined, 'zon.haar.app')).status, 200);
    // Nu gewoon inloggen via de centrale site
    assert.equal((await call('POST', '/api/hub/login', { email: 'zara@example.com', password: 'geheim-123' }, 'haar.app')).status, 200);
  } finally { server.close(); }
});

test('verlopen: agenda op slot, geen online boekingen, gegevens downloaden mag; verlengen zet hem weer aan', async () => {
  const { platform, app } = setup();
  const s = platform.create({ slug: 'mo', name: 'Salon Mo', owner_name: 'Mo', plan: 'trial', trial_ends: addDaysIso(today(), -1) });
  const mk = s.api.handle('POST', 'admin/users', new URLSearchParams(), { name: 'Mo', email: 'mo@example.com', role: 'eigenaar' }, { admin: true, base: 'http://mo.haar.app/' });
  s.api.handle('POST', `auth/invite/${new URL(mk.body.link).searchParams.get('invite')}`, new URLSearchParams(), { password: 'wachtwoord-mo' }, {});
  const server = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  try {
    const call = client(server.address().port);
    const h = 'mo.haar.app';
    assert.equal((await call('POST', '/api/admin/login', { email: 'mo@example.com', password: 'wachtwoord-mo' }, h)).status, 200);
    const acc = await call('GET', '/api/admin/access', undefined, h);
    assert.equal(acc.body.expired, true);
    const cal = await call('GET', '/api/admin/calendar?from=2026-12-21&days=1', undefined, h);
    assert.equal(cal.status, 402);
    assert.equal(cal.body.code, 'expired');
    assert.equal((await call('GET', '/api/admin/me', undefined, h)).body.logged_in, true);
    const book = await call('POST', '/api/bookings', {}, h);
    assert.equal(book.status, 403);
    assert.match(book.body.error, /Online boeken kan op dit moment niet/);
    assert.equal((await call('GET', '/api/info', undefined, h)).status, 200); // de boekingspagina zelf laadt nog
    // Platformbeheer verlengt: alles werkt weer
    platform.update('mo', { trial_ends: addDaysIso(today(), 14) });
    assert.equal((await call('GET', '/api/admin/calendar?from=2026-12-21&days=1', undefined, h)).status, 200);
    // Betaald zonder datum mag niet
    assert.throws(() => platform.update('mo', { plan: 'paid', paid_until: '' }), /betaald/);
  } finally { server.close(); }
});

test('herinneringsmails: 7 dagen, 1 dag en na afloop, elk één keer', async () => {
  const { platform } = setup();
  const s = platform.create({ slug: 'lia', name: 'Salon Lia', owner_name: 'Lia', plan: 'trial', trial_ends: '2027-01-10', owner_email: 'lia@example.com' });
  assert.ok(s);
  const mailer = fakeMailer();
  const run = (day) => sendTrialMails(platform, mailer, { today: day, env: { HUB_NAME: 'HaarHub', HUB_CONTACT_EMAIL: 'hallo@haar.app' }, salonUrl: () => 'https://lia.haar.app/' });
  assert.equal(await run('2026-12-30'), 0); // nog 11 dagen
  assert.equal(await run('2027-01-03'), 1); // nog 7 dagen
  assert.match(mailer.sent[0].subject, /loopt over 7 dagen af/);
  assert.equal(mailer.sent[0].to, 'lia@example.com');
  assert.equal(await run('2027-01-05'), 0); // al gestuurd
  assert.equal(await run('2027-01-09'), 1); // morgen
  assert.match(mailer.sent[1].subject, /loopt morgen af/);
  assert.equal(await run('2027-01-11'), 1); // voorbij
  assert.match(mailer.sent[2].subject, /is afgelopen/);
  assert.match(mailer.sent[2].body, /hallo@haar\.app/);
  assert.equal(await run('2027-01-12'), 0);
  // Gratis salons krijgen niets; verlengen zet de herinneringen opnieuw klaar
  platform.update('lia', { trial_ends: '2027-02-01' });
  assert.equal(trialMailsDue(platform, '2027-01-26').length, 1);
});

test('platformmail: huisstijl met logo en knop', () => {
  const m = platformMailParts({ hubName: 'HaarHub', body: 'Hallo <b>daar</b>\n\nTweede alinea', button: { label: 'Bevestigen', url: 'https://haar.app/x?t=1&a=2' } });
  assert.match(m.html, /cid:logo@hub/);
  assert.match(m.html, /Hallo &lt;b&gt;daar&lt;\/b&gt;/);
  assert.match(m.html, /href="https:\/\/haar\.app\/x\?t=1&amp;a=2"/);
  assert.match(m.text, /Bevestigen: https:\/\/haar\.app\/x\?t=1&a=2/);
  assert.equal(m.attachments[0].cid, 'logo@hub');
});

test('wijzigingenteller: verandert bij een boeking of verzetten, niet bij alleen kijken', () => {
  const { platform } = setup();
  const s = platform.get('salon');
  const ctx = { admin: true, user: { id: 0, name: 'x', role: 'eigenaar' } };
  const v = () => s.api.handle('GET', 'admin/changes', new URLSearchParams(), {}, ctx).body.v;
  const a = v();
  s.api.handle('GET', 'admin/calendar', new URLSearchParams('from=2026-12-21&days=1'), {}, ctx);
  assert.equal(v(), a);
  const staff = s.db.prepare('SELECT id FROM staff WHERE active = 1').get().id;
  const svc = s.db.prepare('SELECT id FROM services WHERE active = 1 LIMIT 1').get().id;
  const r = s.api.handle('POST', 'admin/appointments', new URLSearchParams(), { staff_id: staff, service_id: svc, date: '2026-12-22', start: '10:00', allow_overlap: true }, ctx);
  assert.equal(r.status, 201);
  const b = v();
  assert.notEqual(b, a);
  // Mislukt verzoek telt niet
  s.api.handle('POST', 'admin/appointments', new URLSearchParams(), {}, ctx);
  assert.equal(v(), b);
});

test('nieuwe salon is leeg; leegmaken alleen zonder klanten, afspraken of bonnen', () => {
  const { platform } = setup();
  const s = platform.create({ slug: 'nieuw', name: 'Nieuw', owner_name: 'Anouk Sahner' });
  const n = (t) => s.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  assert.equal(n('services'), 0);
  assert.equal(n('products'), 0);
  assert.deepEqual(s.db.prepare('SELECT name FROM staff').all().map((x) => x.name), ['Anouk']);
  assert.ok(n('shifts') > 0); // eigenaar heeft een rooster volgens de openingstijden
  // De standaardsalon heeft voorbeeldgegevens: leegmaken
  const r = platform.clearSample('salon');
  assert.ok(r.services > 0 && r.products > 0 && r.staff === 3);
  const d = platform.get('salon').db;
  assert.equal(d.prepare('SELECT COUNT(*) AS n FROM services').get().n, 0);
  // Met een klant: weigeren
  s.db.prepare("INSERT INTO customers (first_name, last_name, created_at) VALUES ('A', 'B', '2026-12-25')").run();
  assert.throws(() => platform.clearSample('nieuw'), /al 1 klanten/);
  // Alles wissen: ook klanten weg, eigenaar en instellingen blijven
  const r2 = platform.clearSample('nieuw', { all: true });
  assert.equal(r2.customers, 1);
  assert.equal(n('customers'), 0);
  assert.deepEqual(s.db.prepare('SELECT name FROM staff').all().map((x) => x.name), ['Anouk']);
  assert.equal(platform.get('nieuw').db.prepare("SELECT value FROM settings WHERE key = 'salon_name'").get().value, '"Nieuw"');
});

test('verwijderen van een al gebruikte behandeling of product: verdwijnt uit de lijst (archived), blijft voor de geschiedenis', () => {
  const { platform } = setup();
  const s = platform.get('salon');
  const ctx = { admin: true, user: { id: 0, name: 'x', role: 'eigenaar' } };
  const svc = s.db.prepare('SELECT id FROM services WHERE parent_id IS NULL AND id NOT IN (SELECT parent_id FROM services WHERE parent_id IS NOT NULL) LIMIT 1').get().id;
  const staff = s.db.prepare('SELECT id FROM staff WHERE active = 1').get().id;
  assert.equal(s.api.handle('POST', 'admin/appointments', new URLSearchParams(), { staff_id: staff, service_id: svc, date: '2026-12-22', start: '10:00', allow_overlap: true }, ctx).status, 201);
  const r = s.api.handle('DELETE', `admin/services/${svc}`, new URLSearchParams(), {}, ctx).body;
  assert.equal(r.archived, true);
  const row = s.db.prepare('SELECT active, archived FROM services WHERE id = ?').get(svc);
  assert.deepEqual({ ...row }, { active: 0, archived: 1 });
});

test('lege salon blijft leeg na een herstart (geen voorbeeldgegevens terug)', async () => {
  const { openDb } = await import('../src/db.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herstart-'));
  const file = path.join(dir, 'x.db');
  let db = openDb(file);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM services').get().n > 0); // nieuwe losse database: voorbeelden
  db.exec('DELETE FROM services WHERE parent_id IS NOT NULL; DELETE FROM services; DELETE FROM stock_moves; DELETE FROM products;');
  db.close();
  db = openDb(file);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM services').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM products').get().n, 0);
  db.close();
});
