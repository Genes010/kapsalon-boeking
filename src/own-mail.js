// Eigen mailserver per salon: mails gaan dan van het eigen adres van de salon (bv. info@salonbella.nl),
// via de mailbox van de salon zelf. Niet ingesteld (of werkt hij even niet): dan via de mailserver van
// het platform, met de naam van de salon als afzender en haar adres als antwoordadres.
// Het wachtwoord staat versleuteld in de database (AES-256-GCM) en gaat nooit terug naar de browser.
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { getSettings } from './db.js';
import { localStamp } from './checkout.js';

const isEmail = (s) => /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/.test(s);

/** Versleutelen met een sleutel afgeleid van het servergeheim */
export function makeSealer(secret) {
  const key = crypto.scryptSync(String(secret || ''), 'own-mail-v1', 32);
  return {
    seal(text) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
    },
    open(b64) {
      try {
        const buf = Buffer.from(String(b64 || ''), 'base64');
        const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
        d.setAuthTag(buf.subarray(12, 28));
        return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
      } catch { return null; }
    },
  };
}

const row = (db) => db.prepare('SELECT * FROM own_mail WHERE id = 1').get() || null;

/** Wat de browser mag zien (zonder wachtwoord) */
export function ownMailView(db) {
  const r = row(db);
  if (!r) return { enabled: false, host: '', port: 465, security: 'ssl', user: '', from_addr: '', pass_set: false, status: '', error: '', checked_at: '' };
  return { enabled: !!r.enabled, host: r.host, port: r.port, security: r.security, user: r.user, from_addr: r.from_addr,
    pass_set: !!r.pass_enc, status: r.status, error: r.error, checked_at: r.checked_at };
}

export function setOwnMailStatus(db, status, error = '') {
  db.prepare('UPDATE own_mail SET status = ?, error = ?, checked_at = ? WHERE id = 1').run(status, String(error).slice(0, 300), localStamp());
}

/** Instellingen + ontsleuteld wachtwoord, of null als de salon geen (werkende) eigen mailserver heeft ingesteld */
export function ownMailConfig(db, sealer) {
  const r = row(db);
  if (!r || !r.enabled || !r.host || !r.pass_enc) return null;
  const pass = sealer.open(r.pass_enc);
  if (pass == null) return null; // servergeheim gewijzigd: opnieuw invullen
  return { host: r.host, port: r.port, security: r.security, user: r.user, from_addr: r.from_addr || r.user, pass };
}

export function transportFor(cfg) {
  return nodemailer.createTransport({
    host: cfg.host, port: cfg.port, secure: cfg.security === 'ssl', requireTLS: cfg.security === 'starttls',
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
}

/** Leesbare foutmelding voor de salon */
export function friendlyError(e) {
  const m = String(e?.message || e);
  if (/EAUTH|535|534|Invalid login|authentication/i.test(m)) return 'Inloggen bij de mailserver lukt niet: controleer gebruikersnaam en wachtwoord (bij Gmail: een app-wachtwoord).';
  if (/ENOTFOUND|EAI_AGAIN/i.test(m)) return 'Deze mailserver bestaat niet: controleer het adres van de server.';
  if (/ETIMEDOUT|ECONNREFUSED|ESOCKET|ECONNECTION|timeout/i.test(m)) return 'Geen verbinding met de mailserver: controleer server, poort en beveiliging.';
  if (/wrong version number|SSL routines|ssl3/i.test(m)) return 'Verkeerde beveiliging voor deze poort: kies bij poort 465 "SSL" en bij 587 "STARTTLS".';
  if (/550|553|554|sender|not allowed|rejected/i.test(m)) return `De mailserver weigert dit afzenderadres: ${m.slice(0, 160)}`;
  return m.slice(0, 200);
}

/**
 * Routes voor de eigenaar: instellen, testen, uitzetten.
 * @param opts.sealer   makeSealer(geheim)
 * @param opts.makeTransport  (cfg) => transport (te vervangen in tests)
 */
export function ownMailRoutes(app, { sessionUser, sealer, makeTransport = transportFor }) {
  const owner = (req, res, next) => {
    const user = sessionUser(req);
    if (!user) return res.status(401).json({ error: 'Niet ingelogd' });
    if (user.role !== 'eigenaar') return res.status(403).json({ error: 'Dit kan alleen de eigenaar van de salon' });
    req.user = user;
    next();
  };
  const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };

  app.get('/api/admin/own-mail', owner, (req, res) => res.json(ownMailView(req.salon.db)));

  app.put('/api/admin/own-mail', owner, wrap(async (req, res) => {
    const db = req.salon.db;
    const b = req.body || {};
    const host = String(b.host || '').trim().toLowerCase();
    const port = Number(b.port) || 465;
    const security = ['ssl', 'starttls', 'none'].includes(b.security) ? b.security : 'ssl';
    const user = String(b.user || '').trim();
    const from = String(b.from_addr || '').trim().toLowerCase() || user.toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error('Vul het adres van de mailserver in, bv. smtp.strato.de');
    if (!(port > 0 && port < 65536)) throw new Error('Ongeldige poort');
    if (!user) throw new Error('Vul de gebruikersnaam in (meestal het e-mailadres)');
    if (!isEmail(from)) throw new Error('Vul een geldig afzenderadres in');
    const old = row(db);
    const pass = String(b.password || '');
    if (!pass && !old?.pass_enc) throw new Error('Vul het wachtwoord van de mailbox in');
    const enc = pass ? sealer.seal(pass) : old.pass_enc;
    db.prepare(`INSERT INTO own_mail (id, enabled, host, port, security, user, from_addr, pass_enc, status, error, checked_at)
      VALUES (1, 0, ?, ?, ?, ?, ?, ?, '', '', '')
      ON CONFLICT(id) DO UPDATE SET enabled = 0, host = excluded.host, port = excluded.port, security = excluded.security,
        user = excluded.user, from_addr = excluded.from_addr, pass_enc = excluded.pass_enc, status = '', error = '', checked_at = ''`)
      .run(host, port, security, user, from, enc);
    req.salon.api.audit({ user: req.user, action: 'Eigen mailserver ingesteld', detail: `${host}:${port} · ${from}` });
    // Pas aan na een geslaagde test
    res.json(ownMailView(db));
  }));

  // Testen: verbinden, inloggen en een testmail sturen. Lukt het, dan gaat de eigen mailserver aan.
  app.post('/api/admin/own-mail/test', owner, wrap(async (req, res) => {
    const db = req.salon.db;
    const r = row(db);
    if (!r || !r.host || !r.pass_enc) throw new Error('Sla eerst de gegevens van de mailserver op');
    const pass = sealer.open(r.pass_enc);
    if (pass == null) throw new Error('Vul het wachtwoord opnieuw in en sla op');
    const cfg = { host: r.host, port: r.port, security: r.security, user: r.user, from_addr: r.from_addr || r.user, pass };
    const to = String(req.body?.to || req.user.email || cfg.from_addr || '').trim();
    if (!isEmail(to)) throw new Error('Geen adres om de testmail naartoe te sturen');
    const st = getSettings(db);
    try {
      const t = makeTransport(cfg);
      await t.verify();
      await t.sendMail({
        from: `"${String(st.salon_name || '').replace(/["\\\r\n]/g, '')}" <${cfg.from_addr}>`, to,
        subject: `Testmail van ${st.salon_name || 'je salon'}`,
        text: `Gelukt! Mails aan klanten gaan voortaan van ${cfg.from_addr}, via je eigen mailserver (${cfg.host}).`,
      });
    } catch (e) {
      const msg = friendlyError(e);
      db.prepare("UPDATE own_mail SET enabled = 0, status = 'fout', error = ?, checked_at = ? WHERE id = 1").run(msg, localStamp());
      return res.status(400).json({ error: msg });
    }
    db.prepare("UPDATE own_mail SET enabled = 1, status = 'ok', error = '', checked_at = ? WHERE id = 1").run(localStamp());
    req.salon.api.audit({ user: req.user, action: 'Eigen mailserver getest en aangezet', detail: to });
    res.json({ ...ownMailView(db), sent_to: to });
  }));

  // Uitzetten: terug naar mailen via het platform (de gegevens blijven bewaard, wachtwoord wordt gewist)
  app.delete('/api/admin/own-mail', owner, (req, res) => {
    req.salon.db.prepare("UPDATE own_mail SET enabled = 0, pass_enc = '', status = '', error = '' WHERE id = 1").run();
    req.salon.api.audit({ user: req.user, action: 'Eigen mailserver uitgezet' });
    res.json(ownMailView(req.salon.db));
  });
}
