// Eigen mailserver per salon: instellen, testen, versleuteld bewaren, en terugvallen op de standaard mailserver
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDb, setSettings } from '../src/db.js';
import { buildApp, makeSalon } from '../src/app.js';
import { makeSealer, ownMailRoutes } from '../src/own-mail.js';
import { sendPending } from '../src/notify.js';

function client(port) {
  let cookie = '';
  return (method, p, body) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, method, path: p,
      headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const sc = res.headers['set-cookie'];
        if (sc) cookie = sc[0].split(';')[0];
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* geen json */ }
        resolve({ status: res.statusCode, body: json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('eigen mailserver: instellen, testmail, versleuteld, en terugval bij een fout', async () => {
  const db = openDb(':memory:');
  setSettings(db, { salon_name: 'Salon Bella', salon_email: 'bella@gmail.com' });
  const salon = makeSalon({ slug: 'salon', db, channels: { email: true } });
  // Eigenaar en medewerker
  const mk = (name, email, role) => {
    const r = salon.api.handle('POST', 'admin/users', new URLSearchParams(), { name, email, role }, { admin: true, base: 'http://x/' });
    const tok = new URL(r.body.link).searchParams.get('invite');
    salon.api.handle('POST', `auth/invite/${tok}`, new URLSearchParams(), { password: 'wachtwoord-123' }, {});
  };
  mk('Bella', 'bella@example.com', 'eigenaar');
  mk('Mo', 'mo@example.com', 'medewerker');

  const sealer = makeSealer('geheim');
  const fake = { verifyFails: null, sent: [] };
  const makeTransport = (cfg) => ({
    verify: async () => { if (fake.verifyFails) throw new Error(fake.verifyFails); return true; },
    sendMail: async (m) => { fake.sent.push({ cfg, m }); },
  });
  const app = buildApp({ resolve: () => ({ salon }), secret: 's', salonExtra: (a, h) => ownMailRoutes(a, { ...h, sealer, makeTransport }) });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  try {
    const port = server.address().port;
    const owner = client(port), staff = client(port);
    assert.equal((await owner('POST', '/api/admin/login', { email: 'bella@example.com', password: 'wachtwoord-123' })).status, 200);
    assert.equal((await staff('POST', '/api/admin/login', { email: 'mo@example.com', password: 'wachtwoord-123' })).status, 200);
    // Alleen de eigenaar
    assert.equal((await staff('GET', '/api/admin/own-mail')).status, 403);
    assert.equal((await owner('GET', '/api/admin/own-mail')).body.enabled, false);
    // Controle op invoer
    assert.equal((await owner('PUT', '/api/admin/own-mail', { host: 'smtp.strato.de', port: 465, user: 'info@salonbella.nl', from_addr: 'info@salonbella.nl' })).status, 400); // geen wachtwoord
    assert.equal((await owner('PUT', '/api/admin/own-mail', { host: 'geen server', port: 465, user: 'x', password: 'p' })).status, 400);
    // Opslaan: nog niet aan, wachtwoord versleuteld en niet terug naar de browser
    const put = await owner('PUT', '/api/admin/own-mail', { host: 'smtp.strato.de', port: 465, security: 'ssl', user: 'info@salonbella.nl', from_addr: 'info@salonbella.nl', password: 'mailgeheim' });
    assert.equal(put.status, 200);
    assert.equal(put.body.enabled, false);
    assert.equal(put.body.pass_set, true);
    assert.ok(!JSON.stringify(put.body).includes('mailgeheim'));
    const stored = db.prepare('SELECT pass_enc FROM own_mail').get().pass_enc;
    assert.ok(stored && !stored.includes('mailgeheim'));
    assert.equal(sealer.open(stored), 'mailgeheim');
    const boot = salon.api.handle('GET', 'admin/bootstrap', new URLSearchParams(), undefined, { admin: true });
    assert.ok(!JSON.stringify(boot.body).includes(stored), 'versleuteld wachtwoord niet in de bootstrap');
    // Test mislukt: blijft uit, met een begrijpelijke melding
    fake.verifyFails = 'Invalid login: 535 Authentication failed';
    const bad = await owner('POST', '/api/admin/own-mail/test', {});
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /gebruikersnaam en wachtwoord/);
    assert.equal((await owner('GET', '/api/admin/own-mail')).body.enabled, false);
    // Test lukt: testmail naar de eigenaar, daarna aan
    fake.verifyFails = null;
    const ok = await owner('POST', '/api/admin/own-mail/test', {});
    assert.equal(ok.status, 200);
    assert.equal(ok.body.enabled, true);
    assert.equal(ok.body.sent_to, 'bella@example.com');
    assert.equal(fake.sent.at(-1).cfg.pass, 'mailgeheim');
    assert.match(fake.sent.at(-1).m.from, /"Salon Bella" <info@salonbella.nl>/);
    // Opnieuw opslaan zonder wachtwoord bewaart het oude, maar zet hem uit tot een nieuwe test
    const again = await owner('PUT', '/api/admin/own-mail', { host: 'smtp.strato.de', port: 587, security: 'starttls', user: 'info@salonbella.nl', from_addr: 'info@salonbella.nl' });
    assert.equal(again.body.pass_set, true);
    assert.equal(again.body.enabled, false);
    await owner('POST', '/api/admin/own-mail/test', {});

    // Versturen: via de eigen mailserver
    const queue = (to) => db.prepare("INSERT INTO messages (kind, channel, to_addr, subject, body, created_at) VALUES ('test', 'email', ?, 'Afspraak', 'Tot dan!', '2026-12-21 10:00:00')").run(to);
    db.prepare("DELETE FROM messages").run(); // eerdere uitnodigingen niet meetellen
    queue('klant1@example.com');
    const ownSent = [], platformSent = [];
    const env = { SMTP_HOST: 'smtp.platform.nl', MAIL_FROM: 'afspraken@haarhub.nl' };
    const silent = { error() {} };
    await sendPending(db, { env, sealer, ownTransport: { sendMail: async (m) => ownSent.push(m) }, transport: { sendMail: async (m) => platformSent.push(m) }, log: silent });
    assert.equal(ownSent.length, 1);
    assert.equal(platformSent.length, 0);
    assert.match(ownSent[0].from, /<info@salonbella.nl>/);
    assert.equal(ownSent[0].replyTo, 'bella@gmail.com'); // antwoorden naar het adres van de salon als dat anders is
    // Eigen mailserver valt uit: toch verstuurd via het platform, en de salon krijgt een melding
    queue('klant2@example.com');
    await sendPending(db, { env, sealer, ownTransport: { sendMail: async () => { throw new Error('connect ETIMEDOUT'); } }, transport: { sendMail: async (m) => platformSent.push(m) }, log: silent });
    assert.equal(platformSent.length, 1);
    assert.match(platformSent[0].from, /"Salon Bella" <afspraken@haarhub.nl>/);
    assert.equal(platformSent[0].replyTo, 'bella@gmail.com');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE status = 'sent'").get().n, 2);
    const warn = salon.api.handle('GET', 'admin/bootstrap', new URLSearchParams(), undefined, { admin: true }).body.own_mail;
    assert.equal(warn.status, 'fout');
    assert.match(warn.error, /Geen verbinding/);
    // Weer gelukt: melding weg
    queue('klant3@example.com');
    await sendPending(db, { env, sealer, ownTransport: { sendMail: async (m) => ownSent.push(m) }, transport: { sendMail: async (m) => platformSent.push(m) }, log: silent });
    assert.equal(ownSent.length, 2);
    assert.equal(salon.api.handle('GET', 'admin/bootstrap', new URLSearchParams(), undefined, { admin: true }).body.own_mail.status, 'ok');
    // Ander servergeheim: wachtwoord niet te openen, dus gewoon via het platform
    queue('klant4@example.com');
    await sendPending(db, { env, sealer: makeSealer('ander-geheim'), transport: { sendMail: async (m) => platformSent.push(m) }, log: silent });
    assert.equal(platformSent.length, 2);
    // Uitzetten: wachtwoord gewist
    const off = await owner('DELETE', '/api/admin/own-mail');
    assert.equal(off.body.enabled, false);
    assert.equal(off.body.pass_set, false);
  } finally { server.close(); }
});
