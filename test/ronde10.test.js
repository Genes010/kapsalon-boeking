// Accounts met rollen, meerdere salons per server, en back-ups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, setSettings, getSettings } from '../src/db.js';
import { createApp, buildApp, makeSalon } from '../src/app.js';
import { openPlatform } from '../src/platform.js';
import { startBackups, unpack } from '../src/backup.js';
import { signV4 } from '../src/s3.js';
import { fromFor } from '../src/notify.js';

const NOW = { date: '2026-12-21', minutes: 600 };

/** HTTP-verzoek met eigen Host-kop en een koekjestrommel per "browser" */
function client(port, host = '127.0.0.1') {
  const jar = { c: '' };
  const call = (method, p, body, opts = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, method, path: p,
      headers: { Host: opts.host || host, ...(data ? { 'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json', 'Content-Length': data.length } : {}), ...(jar.c ? { Cookie: jar.c } : {}) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const sc = res.headers['set-cookie'];
        if (sc) jar.c = sc[0].split(';')[0];
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString()); } catch { /* geen json */ }
        resolve({ status: res.statusCode, body: json, raw: buf, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
  return { call, jar };
}
const listen = (app) => new Promise((r) => { const s = app.listen(0, () => r(s)); });

test('accounts: oud wachtwoord tot er accounts zijn, uitnodigen, inloggen, rollen', async () => {
  const db = openDb(':memory:');
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-21 10:00:00' });
  const server = await listen(app);
  try {
    const port = server.address().port;
    const a = client(port);
    assert.equal((await a.call('GET', '/api/admin/me')).body.mode, 'password');
    assert.equal((await a.call('POST', '/api/admin/login', { password: 'geheim' })).status, 200);
    const boot = await a.call('GET', '/api/admin/bootstrap');
    assert.equal(boot.body.me.role, 'eigenaar');
    assert.equal(boot.body.accounts, 0);

    // Eerste account wordt altijd eigenaar, ook als er medewerker staat
    const mk = await a.call('POST', '/api/admin/users', { name: 'Anouk', email: 'Anouk@Example.com', role: 'medewerker', staff_id: 1 });
    assert.equal(mk.status, 201);
    assert.equal(mk.body.user.role, 'eigenaar');
    assert.equal(mk.body.user.email, 'anouk@example.com');
    assert.equal(mk.body.mailed, false); // geen e-mail ingesteld: link zelf doorgeven
    const token = new URL(mk.body.link).searchParams.get('invite');
    assert.ok(token.length > 20);

    // Nu er een account is, werkt het oude wachtwoord niet meer (ook de oude sessie niet)
    assert.equal((await a.call('GET', '/api/admin/bootstrap')).status, 401);
    assert.equal((await a.call('POST', '/api/admin/login', { password: 'geheim' })).status, 401);
    assert.equal((await a.call('GET', '/api/admin/me')).body.mode, 'accounts');

    // Uitnodiging: wachtwoord kiezen, dan meteen ingelogd
    const inv = await a.call('GET', `/api/auth/invite/${token}`);
    assert.equal(inv.body.email, 'anouk@example.com');
    assert.equal(inv.body.new_account, true);
    assert.equal((await a.call('POST', `/api/auth/invite/${token}`, { password: 'kort' })).status, 400);
    assert.equal((await a.call('POST', `/api/auth/invite/${token}`, { password: 'lang-genoeg-1' })).status, 200);
    assert.equal((await a.call('GET', '/api/admin/me')).body.user.name, 'Anouk');
    assert.equal((await a.call('GET', `/api/auth/invite/${token}`)).status, 404); // link is gebruikt

    // Medewerker toevoegen
    const m = await a.call('POST', '/api/admin/users', { name: 'Mo', email: 'mo@example.com', role: 'medewerker', staff_id: 2 });
    const mt = new URL(m.body.link).searchParams.get('invite');
    const b = client(port);
    assert.equal((await b.call('POST', `/api/auth/invite/${mt}`, { password: 'wachtwoord-mo' })).status, 200);
    const mb = await b.call('GET', '/api/admin/bootstrap');
    assert.equal(mb.body.me.role, 'medewerker');
    assert.equal(mb.body.me.staff_id, 2);
    // Wat een medewerker wel en niet mag
    assert.equal((await b.call('GET', `/api/admin/calendar?from=${NOW.date}`)).status, 200);
    assert.equal((await b.call('PUT', '/api/admin/settings', { salon_name: 'X' })).status, 403);
    assert.equal((await b.call('GET', '/api/admin/users')).status, 403);
    assert.equal((await b.call('GET', '/api/admin/reports/revenue?from=2026-12-01&to=2026-12-31')).status, 403);
    assert.equal((await b.call('GET', '/api/admin/export?from=2026-12-01&to=2026-12-31')).status, 403);
    assert.equal((await b.call('DELETE', '/api/admin/customers/1')).status, 403);

    // Uitloggen en opnieuw inloggen met e-mail
    await b.call('POST', '/api/admin/logout');
    assert.equal((await b.call('POST', '/api/admin/login', { email: 'mo@example.com', password: 'fout-fout' })).status, 401);
    assert.equal((await b.call('POST', '/api/admin/login', { email: 'MO@example.com', password: 'wachtwoord-mo' })).status, 200);

    // Eigen wachtwoord wijzigen: andere sessies van Mo vervallen, deze blijft
    const c = client(port);
    await c.call('POST', '/api/admin/login', { email: 'mo@example.com', password: 'wachtwoord-mo' });
    assert.equal((await b.call('POST', '/api/admin/account/password', { current: 'fout', password: 'nieuw-wachtwoord' })).status, 400);
    assert.equal((await b.call('POST', '/api/admin/account/password', { current: 'wachtwoord-mo', password: 'nieuw-wachtwoord' })).status, 200);
    assert.equal((await b.call('GET', '/api/admin/bootstrap')).status, 200);
    assert.equal((await c.call('GET', '/api/admin/bootstrap')).status, 401);

    // Laatste eigenaar kan niet weg of medewerker worden
    const list = (await a.call('GET', '/api/admin/users')).body.users;
    const anouk = list.find((u) => u.email === 'anouk@example.com');
    assert.equal((await a.call('PUT', `/api/admin/users/${anouk.id}`, { role: 'medewerker' })).status, 400);
    assert.equal((await a.call('PUT', `/api/admin/users/${anouk.id}`, { active: false })).status, 400);
    assert.equal((await a.call('DELETE', `/api/admin/users/${anouk.id}`)).status, 400);
    // Account uitzetten: die medewerker is meteen uitgelogd
    const mo = list.find((u) => u.email === 'mo@example.com');
    assert.equal((await a.call('PUT', `/api/admin/users/${mo.id}`, { active: false })).status, 200);
    assert.equal((await b.call('GET', '/api/admin/bootstrap')).status, 401);
    assert.equal((await b.call('POST', '/api/admin/login', { email: 'mo@example.com', password: 'nieuw-wachtwoord' })).status, 401);

    // Dubbel e-mailadres
    assert.equal((await a.call('POST', '/api/admin/users', { name: 'X', email: 'mo@example.com' })).status, 400);
    // Wachtwoord vergeten verraadt niet of een adres bestaat
    const f1 = await client(port).call('POST', '/api/auth/forgot', { email: 'anouk@example.com' });
    const f2 = await client(port).call('POST', '/api/auth/forgot', { email: 'niemand@example.com' });
    assert.deepEqual(f1.body, f2.body);
    // Rem op raden
    const g = client(port);
    for (let i = 0; i < 10; i++) await g.call('POST', '/api/admin/login', { email: 'anouk@example.com', password: `fout${i}xxxx` });
    assert.equal((await g.call('POST', '/api/admin/login', { email: 'anouk@example.com', password: 'lang-genoeg-1' })).status, 429);
  } finally { server.close(); }
});

test('wachtwoord vergeten met e-mail: mail klaargezet, niet zichtbaar in de berichtenlijst', async () => {
  const db = openDb(':memory:');
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-21 10:00:00', channels: { email: true } });
  const server = await listen(app);
  try {
    const a = client(server.address().port);
    await a.call('POST', '/api/admin/login', { password: 'geheim' });
    const mk = await a.call('POST', '/api/admin/users', { name: 'Anouk', email: 'anouk@example.com' });
    assert.equal(mk.body.mailed, true);
    await client(server.address().port).call('POST', '/api/auth/forgot', { email: 'anouk@example.com' });
    const mails = db.prepare("SELECT * FROM messages WHERE kind = 'account'").all();
    assert.equal(mails.length, 2);
    assert.match(mails[1].body, /admin\/\?invite=/);
    assert.equal(mails[1].status, 'pending');
    // De eigenaar logt in via de uitnodiging; berichtenlijst bevat geen accountmails
    // De nieuwste link (uit de mail van "wachtwoord vergeten") werkt; de oude uitnodiging niet meer
    const old = new URL(mk.body.link).searchParams.get('invite');
    assert.equal((await a.call('GET', `/api/auth/invite/${old}`)).status, 404);
    const t = mails[1].body.match(/invite=([^\s]+)/)[1];
    assert.equal((await a.call('POST', `/api/auth/invite/${decodeURIComponent(t)}`, { password: 'lang-genoeg-1' })).status, 200);
    const msgs = await a.call('GET', '/api/admin/messages');
    assert.equal(msgs.status, 200, JSON.stringify(msgs.body));
    assert.equal(msgs.body.filter((m) => m.kind === 'account').length, 0);
  } finally { server.close(); }
});

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'salon-')); }
function makePlatform(dir, extra = {}) {
  return openPlatform({
    dir, domain: 'kapper.app', ...extra,
    makeSalon: ({ row, db }) => makeSalon({ slug: row.slug, db, password: row.slug === 'salon' ? 'geheim' : null, now: () => NOW, stamp: () => '2026-12-21 10:00:00' }),
  });
}

test('meerdere salons: eigen database, kiezen op adres, geblokkeerd', async () => {
  const dir = tmpDir();
  const platform = makePlatform(dir);
  // Bestaande salon wordt de eerste
  assert.equal(platform.list().length, 1);
  assert.equal(platform.list()[0].slug, 'salon');
  // Eén salon: elk adres hoort erbij
  assert.equal(platform.resolve('willekeurig.nl').salon.slug, 'salon');

  const bella = platform.create({ slug: 'bella', name: 'Kapsalon Bella', domains: 'afspraak.bella.nl', owner_name: 'Bella de Wit' });
  assert.equal(getSettings(bella.db).salon_name, 'Kapsalon Bella');
  assert.equal(bella.db.prepare('SELECT COUNT(*) AS n FROM products').get().n, 0);
  assert.deepEqual(bella.db.prepare('SELECT name FROM staff WHERE active = 1').all().map((s) => s.name), ['Bella']);
  assert.throws(() => platform.create({ slug: 'bella', name: 'X' }), /al in gebruik/);
  assert.throws(() => platform.create({ slug: 'Bella!', name: 'X' }), /kleine letters/);
  assert.throws(() => platform.create({ slug: 'www', name: 'X' }), /gereserveerd/);
  assert.throws(() => platform.create({ slug: 'nog', name: 'X', domains: 'afspraak.bella.nl' }), /hoort al bij/);

  assert.equal(platform.resolve('afspraak.bella.nl').salon.slug, 'bella');
  assert.equal(platform.resolve('AFSPRAAK.bella.nl:443').salon.slug, 'bella');
  assert.equal(platform.resolve('bella.kapper.app').salon.slug, 'bella');
  assert.equal(platform.resolve('salon.kapper.app').salon.slug, 'salon');
  assert.equal(platform.resolve('bella.localhost').salon.slug, 'bella');
  assert.equal(platform.resolve('onbekend.nl'), null); // twee salons: niet raden

  // Via HTTP: elke salon ziet alleen zijn eigen gegevens
  const app = buildApp({ resolve: (h) => platform.resolve(h), secret: 's' });
  const server = await listen(app);
  try {
    const port = server.address().port;
    const s1 = client(port, 'salon.kapper.app');
    const s2 = client(port, 'afspraak.bella.nl');
    assert.equal((await s1.call('GET', '/api/info')).status, 200);
    await s1.call('POST', '/api/admin/login', { password: 'geheim' });
    await s1.call('POST', '/api/admin/customers', { first_name: 'Alleen', last_name: 'Salon', phone: '0611111111' });
    // Bella heeft geen oud wachtwoord: inloggen kan alleen met een account
    assert.equal((await s2.call('POST', '/api/admin/login', { password: 'geheim' })).status, 401);
    const mk = bella.api.handle('POST', 'admin/users', new URLSearchParams(), { name: 'Bella', email: 'bella@example.com' }, { admin: true, base: 'https://afspraak.bella.nl/' });
    const tok = new URL(mk.body.link).searchParams.get('invite');
    assert.equal(mk.body.link.startsWith('https://afspraak.bella.nl/admin/'), true);
    assert.equal((await s2.call('POST', `/api/auth/invite/${tok}`, { password: 'bella-wachtwoord' })).status, 200);
    const cust = await s2.call('GET', '/api/admin/customers?q=Alleen');
    assert.equal(JSON.stringify(cust.body).includes('Alleen'), false);
    // Cookie van de ene salon werkt niet bij de andere
    const stolen = client(port, 'salon.kapper.app');
    stolen.jar.c = s2.jar.c;
    assert.equal((await stolen.call('GET', '/api/admin/bootstrap')).status, 401);
    // Onbekend adres en geblokkeerde salon
    assert.equal((await client(port, 'onbekend.nl').call('GET', '/api/info')).status, 404);
    platform.update('bella', { status: 'blocked' });
    const blocked = await s2.call('GET', '/api/info');
    assert.equal(blocked.status, 404);
    assert.match(blocked.body.error, /Kapsalon Bella/);
  } finally { server.close(); }
});

test('back-ups: versleuteld, lijst, terugzetten, externe opslag', async () => {
  const dir = tmpDir();
  const platform = makePlatform(dir);
  const salon = platform.get('salon');
  // Nep-S3: bewaart objecten in een Map
  const store = new Map();
  let signed = true;
  const fetchFn = async (url, init) => {
    if (!/^AWS4-HMAC-SHA256 Credential=AK\//.test(init.headers.authorization || '')) signed = false;
    const u = new URL(url);
    const key = decodeURIComponent(u.pathname.replace(/^\/bucket\/?/, ''));
    if (init.method === 'PUT') { store.set(key, Buffer.from(init.body)); return new Response('', { status: 200 }); }
    if (init.method === 'DELETE') { store.delete(key); return new Response('', { status: 204 }); }
    if (u.searchParams.get('list-type')) {
      const pre = u.searchParams.get('prefix');
      const xml = [...store].filter(([k]) => k.startsWith(pre)).map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.length}</Size></Contents>`).join('');
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${xml}</ListBucketResult>`, { status: 200 });
    }
    const v = store.get(key);
    return v ? new Response(v, { status: 200 }) : new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
  };
  const env = { BACKUP_KEY: 'een lange geheime zin', BACKUP_S3_ENDPOINT: 'https://s3.example.com', BACKUP_S3_BUCKET: 'bucket', BACKUP_S3_ACCESS_KEY: 'AK', BACKUP_S3_SECRET_KEY: 'SK', BACKUP_KEEP_LOCAL: '3' };
  const backups = startBackups(platform, { env, fetchFn, auto: false });

  salon.db.prepare("INSERT INTO customers (first_name, last_name, created_at) VALUES ('Voor', 'Backup', '2026-12-21')").run();
  const b1 = await backups.run('salon');
  assert.match(b1.name, /^salon-\d{8}-\d{6}\.db\.gz\.enc$/);
  assert.equal(b1.remote, true);
  assert.equal(signed, true);
  const file = fs.readFileSync(path.join(dir, 'backups', 'salon', b1.name));
  assert.equal(file.subarray(0, 4).toString(), 'KSB1');
  assert.equal(file.includes(Buffer.from('Backup')), false); // versleuteld
  assert.throws(() => unpack(file, null), /BACKUP_KEY/);
  assert.equal((await backups.read('salon', b1.name)).subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal([...store.keys()][0], `kapsalon/salon/${b1.name}`);
  const st = backups.status('salon');
  assert.equal(st.encrypted, true);
  assert.equal(st.remote, true);
  assert.equal(st.last_name, b1.name);

  // Na de back-up nog een klant; terugzetten haalt hem weer weg
  salon.db.prepare("INSERT INTO customers (first_name, last_name, created_at) VALUES ('Na', 'Backup', '2026-12-21')").run();
  await new Promise((r) => setTimeout(r, 1100)); // andere bestandsnaam (seconden)
  const r = await backups.restore('salon', { name: b1.name });
  assert.match(r.safety, /-voorterugzetten\./);
  const fresh = platform.get('salon');
  assert.notEqual(fresh, salon);
  const names = fresh.db.prepare('SELECT first_name FROM customers').all().map((c) => c.first_name);
  assert.ok(names.includes('Voor'));
  assert.ok(!names.includes('Na'));

  // Lokaal alleen de laatste 3; extern staan ze er allemaal
  for (let i = 0; i < 3; i++) { await new Promise((res) => setTimeout(res, 1050)); await backups.run('salon'); }
  const l = await backups.list('salon');
  assert.equal(l.items.filter((x) => x.local).length, 3);
  assert.equal(l.items.filter((x) => x.remote).length, 5);
  // Oudste staat alleen nog extern, maar is wel te lezen
  const remoteOnly = l.items.find((x) => !x.local);
  assert.equal((await backups.read('salon', remoteOnly.name)).subarray(0, 6).toString(), 'SQLite');
  // Kapotte of vreemde bestanden worden geweigerd
  await assert.rejects(backups.restore('salon', { bytes: Buffer.from('rommel') }));
  await assert.rejects(backups.read('salon', '../../etc/passwd'), /Onbekende back-up/);
  await assert.rejects(backups.read('salon', 'bella-20261221-100000.db.gz'), /Onbekende back-up/);
});

test('S3-handtekening klopt met het voorbeeld van AWS', () => {
  const h = signV4({ method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: { Range: 'bytes=0-9' }, accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', date: new Date('2013-05-24T00:00:00Z') });
  assert.match(h.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

test('afzender krijgt de naam van de salon', () => {
  assert.equal(fromFor('noreply@kapper.app', 'Kapsalon "Bella"'), '"Kapsalon Bella" <noreply@kapper.app>');
  assert.equal(fromFor('Salon <a@b.nl>', 'X'), 'Salon <a@b.nl>');
});

test('AVG: export, afmelden, logboek, bewaartermijn', async () => {
  const db = openDb(':memory:');
  let today = '2026-12-21';
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => ({ date: today, minutes: 600 }), stamp: () => `${today} 10:00:00`, channels: { email: true } });
  const server = await listen(app);
  try {
    const a = client(server.address().port);
    await a.call('POST', '/api/admin/login', { password: 'geheim' });
    const mk = await a.call('POST', '/api/admin/users', { name: 'Anouk', email: 'anouk@example.com' });
    const tok = new URL(mk.body.link).searchParams.get('invite');
    await a.call('POST', `/api/auth/invite/${tok}`, { password: 'lang-genoeg-1' });

    // Klant met afspraak en notitie
    const c1 = await a.call('POST', '/api/admin/customers', { first_name: 'Eva', last_name: 'Oud', email: 'eva@example.com', phone: '0611111111' });
    const id = c1.body.id;
    await a.call('POST', `/api/admin/customers/${id}/notes`, { text: 'Gevoelige hoofdhuid' });
    db.prepare("INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, status, source, token, created_at) VALUES (?, 1, 1, '2023-03-01', 600, 645, 'done', 'salon', 'tok-eva', '2023-03-01 09:00:00')").run(id);
    db.prepare("UPDATE customers SET created_at = '2023-01-01 10:00:00' WHERE id = ?").run(id);

    // Inzage-export: alles, zonder tokens
    const ex = await a.call('GET', `/api/admin/customers/${id}/export`);
    assert.equal(ex.status, 200);
    assert.equal(ex.body.klant.first_name, 'Eva');
    assert.equal(ex.body.customer_notes[0].text, 'Gevoelige hoofdhuid');
    assert.equal(ex.body.appointments.length, 1);
    assert.ok(ex.body.appointments[0].behandeling);
    assert.equal(JSON.stringify(ex.body).includes('tok-eva'), false);

    // Mailing krijgt een afmeldlink; afmelden via die link
    const ml = await a.call('POST', '/api/admin/mailing/send', { subject: 'Nieuws', body: 'Hoi {voornaam}!', filter: { last: 'any' } });
    assert.equal(ml.status, 201, JSON.stringify(ml.body));
    const mail = db.prepare("SELECT body FROM messages WHERE kind = 'mailing' AND customer_id = ?").get(id);
    const link = mail.body.match(/afmelden\.html\?k=(\S+)/);
    assert.ok(link, mail.body);
    const pub = client(server.address().port);
    const u = await pub.call('GET', `/api/unsubscribe/${link[1]}`);
    assert.equal(u.body.subscribed, true);
    assert.equal(u.body.first_name, 'Eva');
    assert.equal((await pub.call('POST', `/api/unsubscribe/${link[1]}`, {})).body.subscribed, false);
    assert.equal(db.prepare('SELECT no_mailing FROM customers WHERE id = ?').get(id).no_mailing, 1);
    assert.equal((await pub.call('GET', '/api/unsubscribe/verkeerd-maar-lang-genoeg-token')).status, 404);

    // Logboek: inloggen, klant bekeken, export, mailing
    await a.call('GET', `/api/admin/customers/${id}`);
    const log = (await a.call('GET', '/api/admin/audit')).body.rows.map((r) => `${r.actor}|${r.action}`);
    for (const want of ['Anouk|Klant bekeken', 'Anouk|Klantgegevens geëxporteerd (inzageverzoek)', 'Anouk|Mailing verstuurd', 'Anouk|Account aangemaakt'.replace('Anouk', 'salonwachtwoord')]) {
      assert.ok(log.includes(want), `${want} ontbreekt in ${log.join(', ')}`);
    }
    assert.equal((await a.call('GET', '/api/admin/audit?q=inzage')).body.rows.length, 1);

    // Bewaartermijn: Eva is sinds maart 2023 niet geweest
    const pre = await a.call('GET', '/api/admin/privacy/retention?months=24');
    assert.equal(pre.body.count, 1);
    assert.equal((await a.call('GET', '/api/admin/privacy/retention?months=60')).body.count, 0);
    assert.equal((await a.call('PUT', '/api/admin/settings', { retention_months: 3 })).status, 400);
    assert.equal((await a.call('PUT', '/api/admin/settings', { retention_months: 24 })).status, 200);
    today = '2026-12-22'; // volgende dag: huishouden draait
    await a.call('GET', `/api/admin/calendar?from=${today}`);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers WHERE id = ?').get(id).n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customer_notes').get().n, 0);
    assert.equal(db.prepare("SELECT customer_id FROM appointments WHERE token = 'tok-eva'").get().customer_id, null); // afspraak blijft, zonder naam
    const log2 = (await a.call('GET', '/api/admin/audit?q=bewaartermijn')).body.rows;
    assert.equal(log2.length, 1);
    assert.equal(log2[0].actor, 'automatisch');
  } finally { server.close(); }
});
