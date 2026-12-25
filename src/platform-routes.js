// Extra routes op de server: back-ups en Mollie-sleutel per salon (alleen de eigenaar),
// en het platformbeheer (/platform/) voor wie de salons aanbiedt.
import express from 'express';
import path from 'node:path';
import zlib from 'node:zlib';
import dns from 'node:dns/promises';
import { createAuth, createLimiter } from './auth.js';
import { getSettings } from './db.js';
import { accessOf } from './platform.js';

const dl = (res, name, bytes) => {
  res.setHeader('Content-Type', 'application/vnd.sqlite3');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(bytes);
};
/** Geüploade back-up: los databasebestand (.db) of een back-up van de app (.db.gz / .db.gz.enc) */
const asBackup = (buf) => (buf.subarray(0, 15).toString() === 'SQLite format 3' ? zlib.gzipSync(buf) : buf);
const fileStamp = (at) => String(at || '').replace(/[-:]/g, '').replace(' ', '-');

/** Routes per salon (req.salon bekend). Alleen voor de eigenaar. */
export function salonRoutes(app, { sessionUser, platform, backups }) {
  const owner = (req, res, next) => {
    const user = sessionUser(req);
    if (!user) return res.status(401).json({ error: 'Niet ingelogd' });
    if (user.role !== 'eigenaar') return res.status(403).json({ error: 'Dit kan alleen de eigenaar van de salon' });
    req.user = user;
    next();
  };
  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); }
  };
  const salonName = (req) => getSettings(req.salon.db).salon_name;

  // Eigenaar maakt de salon leeg (voorbeeldgegevens, of met all ook klanten/afspraken/bonnen). Eerst een back-up.
  app.post('/api/admin/clear', owner, async (req, res) => {
    const all = req.body?.all === true;
    if (all && String(req.body?.confirm || '').trim().toUpperCase() !== 'WISSEN') return res.status(400).json({ error: 'Typ WISSEN om te bevestigen' });
    try { await backups.run(req.salon.slug); } catch (e) { return res.status(500).json({ error: `Eerst een back-up maken lukte niet: ${e.message}. Er is niets gewist.` }); }
    try {
      const r = platform.clearSample(req.salon.slug, { all });
      req.salon.api.audit({ actor: req.user.name || req.user.email, action: all ? 'Salon helemaal leeggemaakt' : 'Voorbeeldgegevens gewist', detail: JSON.stringify(r) });
      res.json(r);
    } catch (e) { res.status(400).json({ error: e.message, code: e.code, data: e.data }); }
  });

  app.get('/api/admin/backups', owner, wrap(async (req, res) => {
    res.json({ status: backups.status(req.salon.slug), ...(await backups.list(req.salon.slug)) });
  }));
  app.post('/api/admin/backups', owner, wrap(async (req, res) => {
    res.status(201).json(await backups.run(req.salon.slug));
  }));
  // Databasebestand downloaden: een bestaande back-up, of zonder naam een verse kopie
  app.get('/api/admin/backups/download', owner, wrap(async (req, res) => {
    const slug = req.salon.slug;
    let name = String(req.query.name || '');
    if (!name) name = (await backups.run(slug)).name;
    const bytes = await backups.read(slug, name);
    const at = (await backups.list(slug)).items.find((x) => x.name === name)?.at || '';
    req.salon.api.audit({ user: req.user, action: 'Alle gegevens gedownload', detail: `back-up van ${at}` });
    dl(res, `${slug}-${fileStamp(at)}.db`, bytes);
  }));
  app.post('/api/admin/backups/restore', owner, wrap(async (req, res) => {
    if (String(req.body?.confirm || '').trim() !== salonName(req)) throw new Error('Typ de naam van de salon precies over om te bevestigen');
    const r = await backups.restore(req.salon.slug, { name: String(req.body?.name || '') });
    platform.get(req.salon.slug).api.audit({ user: req.user, action: 'Back-up teruggezet', detail: String(req.body?.name || '') });
    res.json(r);
  }));
  app.post('/api/admin/backups/upload', owner, express.raw({ type: () => true, limit: '300mb' }), wrap(async (req, res) => {
    if (String(req.query.confirm || '').trim() !== salonName(req)) throw new Error('Typ de naam van de salon precies over om te bevestigen');
    if (!req.body?.length) throw new Error('Kies een bestand');
    const r = await backups.restore(req.salon.slug, { bytes: asBackup(req.body) });
    platform.get(req.salon.slug).api.audit({ user: req.user, action: 'Back-up teruggezet', detail: 'vanaf een bestand' });
    res.json(r);
  }));

  // Mollie-sleutel van deze salon
  const mollieView = (req) => {
    const key = platform.row(req.salon.slug)?.mollie_key || '';
    return { connected: !!req.salon.mollie, test: !!req.salon.mollie?.test, own_key: !!key, hint: key ? `${key.slice(0, 5)}…${key.slice(-4)}` : '' };
  };
  app.get('/api/admin/mollie', owner, (req, res) => res.json(mollieView(req)));
  app.put('/api/admin/mollie', owner, wrap(async (req, res) => {
    const key = String(req.body?.key || '').trim();
    if (key && !/^(test|live)_[A-Za-z0-9]{20,}$/.test(key)) throw new Error('Dit lijkt geen Mollie API-sleutel (begint met test_ of live_)');
    platform.setMollieKey(req.salon.slug, key);
    // setMollieKey maakt de API opnieuw aan: req.salon verwijst nog naar hetzelfde salon-object
    res.json(mollieView(req));
  }));
}

/** Platformbeheer: salons aanmaken, adressen, blokkeren, back-ups. Alleen met PLATFORM_PASSWORD. */
export function platformRoutes(app, { secret, ROOT, platform, backups, env }) {
  const password = env.PLATFORM_PASSWORD || '';
  if (!password) return;
  const auth = createAuth({ secret: `${secret}|platform`, cookie: 'platform_admin' });
  const limiter = createLimiter({ max: 8 });
  const isIn = (req) => { const c = auth.read(req); return !!c && c.slug === 'platform'; };
  const need = (req, res, next) => (isIn(req) ? next() : res.status(401).json({ error: 'Niet ingelogd' }));
  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); }
  };
  /** Wijzen de eigen adressen van een salon naar deze server? Geeft een waarschuwing per adres dat dat (nog) niet doet. */
  async function domainWarnings(row) {
    const ds = String(row?.domains || '').split(/[\s,]+/).filter(Boolean);
    if (!ds.length || !platform.rootDomain) return [];
    const ips = async (h) => { try { return (await dns.lookup(h, { all: true })).map((x) => x.address); } catch { return []; } };
    const ours = new Set([...(await ips(platform.rootDomain)), ...(await ips(`${row.slug}.${platform.rootDomain}`))]);
    const out = [];
    for (const d of ds) {
      const got = await ips(d);
      if (!got.length) out.push(`${d} bestaat (nog) niet: dit adres werkt pas als het bij de domeinprovider naar ${platform.rootDomain} wijst. Uitnodigingslinks gaan naar dit adres; laat het veld leeg als de salon geen eigen domein heeft.`);
      else if (ours.size && !got.some((ip) => ours.has(ip))) out.push(`${d} wijst niet naar HaarHub maar naar een andere server. Uitnodigingslinks gaan naar dit adres en werken dus niet; laat het veld leeg als de salon geen eigen domein heeft.`);
    }
    return out;
  }

  const salonUrl = (row, req) => {
    const d = String(row.domains || '').split(/[\s,]+/).filter(Boolean)[0];
    if (d) return `https://${d}/`;
    if (platform.rootDomain) return `https://${row.slug}.${platform.rootDomain}/`;
    // Lokaal proberen: <slug>.localhost werkt in elke browser
    const host = String(req.get('host') || '');
    const m = host.match(/^(?:[a-z0-9-]+\.)?(localhost|127\.0\.0\.1)(:\d+)?$/);
    if (m) return `${req.protocol}://${row.slug}.localhost${m[2] || ''}/`;
    // Eén salon zonder eigen adres: bereikbaar op het adres van de server
    if (platform.list().length === 1) return `${req.protocol}://${host}/`;
    return '';
  };
  const OWNER = { id: 0, name: 'Platformbeheer', role: 'eigenaar', staff_id: null };
  const inSalon = (slug, req, method, p, body = {}) => {
    const s = platform.get(slug);
    if (!s) throw new Error('Salon niet gevonden');
    const r = s.api.handle(method, p, new URLSearchParams(), body, { admin: true, user: OWNER, base: salonUrl(platform.row(slug), req) || `${req.protocol}://${req.get('host')}/` });
    if (r.status >= 400) throw new Error(r.body?.error || 'Mislukt');
    return r.body;
  };

  app.use('/platform', express.static(path.join(ROOT, 'platform-ui'), { extensions: ['html'] }));

  app.post('/api/platform/login', (req, res) => {
    const key = req.ip;
    if (limiter.blocked(key)) return res.status(429).json({ error: 'Te vaak geprobeerd. Wacht een kwartier.' });
    if (!auth.safeEqual(String(req.body?.password || ''), password)) { limiter.fail(key); return res.status(401).json({ error: 'Onjuist wachtwoord' }); }
    limiter.reset(key);
    auth.issue(res, { slug: 'platform', uid: 1, ver: 1 }, req.secure);
    res.json({ ok: true });
  });
  app.post('/api/platform/logout', (_req, res) => { auth.clear(res); res.json({ ok: true }); });
  app.get('/api/platform/me', (req, res) => res.json({ logged_in: isIn(req), root_domain: platform.rootDomain, backups: backups.status('') }));

  app.get('/api/platform/salons', need, (req, res) => {
    res.json(platform.list().map((row) => {
      const s = row.status === 'active' ? platform.get(row.slug) : null;
      const count = (sql) => (s ? s.db.prepare(sql).get().n : null);
      return {
        slug: row.slug, name: row.name, domains: row.domains, status: row.status, notes: row.notes, created_at: row.created_at,
        url: salonUrl(row, req), mollie: !!row.mollie_key,
        plan: row.plan, trial_ends: row.trial_ends, paid_until: row.paid_until, owner_email: row.owner_email, verified_at: row.verified_at,
        access: accessOf(row),
        customers: count('SELECT COUNT(*) AS n FROM customers'),
        upcoming: count(`SELECT COUNT(*) AS n FROM appointments WHERE status = 'booked' AND date >= date('now')`),
        users: count('SELECT COUNT(*) AS n FROM users WHERE active = 1'),
        backup: backups.status(row.slug),
      };
    }));
  });
  app.post('/api/platform/salons', need, wrap(async (req, res) => {
    const b = req.body || {};
    if (!String(b.owner_email || '').trim()) throw new Error('Vul het e-mailadres van de eigenaar in');
    const s = platform.create({ slug: b.slug, name: b.name, domains: b.domains, owner_name: b.owner_name });
    const staffId = s.db.prepare('SELECT id FROM staff WHERE active = 1 ORDER BY sort, id').get()?.id ?? null;
    const r = inSalon(s.slug, req, 'POST', 'admin/users', { name: b.owner_name || b.name, email: b.owner_email, role: 'eigenaar', staff_id: staffId });
    res.status(201).json({ slug: s.slug, url: salonUrl(platform.row(s.slug), req), link: r.link, mailed: r.mailed, warnings: await domainWarnings(platform.row(s.slug)) });
  }));
  app.put('/api/platform/salons/:slug', need, wrap(async (req, res) => {
    const b = req.body || {};
    const r = platform.update(req.params.slug, { name: b.name, domains: b.domains, status: b.status, notes: b.notes,
      plan: b.plan, trial_ends: b.trial_ends, paid_until: b.paid_until });
    res.json({ ...r, warnings: await domainWarnings(platform.row(req.params.slug)) });
  }));
  // Accounts van een salon (om te zien wie kan inloggen)
  app.get('/api/platform/salons/:slug/users', need, wrap(async (req, res) => {
    const s = platform.get(req.params.slug);
    if (!s) throw new Error('Salon niet gevonden');
    res.json(s.db.prepare(`SELECT id, name, email, role, active, password_hash <> '' AS has_password,
      (invite_token IS NOT NULL AND invite_expires > datetime('now')) AS invite_open, last_login_at FROM users ORDER BY active DESC, role, name`).all()
      .map((u) => ({ ...u, active: !!u.active, has_password: !!u.has_password, invite_open: !!u.invite_open })));
  }));
  // Nieuwe uitnodiging voor een (nieuwe of bestaande) eigenaar
  app.post('/api/platform/salons/:slug/owner', need, wrap(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const s = platform.get(req.params.slug);
    if (!s) throw new Error('Salon niet gevonden');
    const u = s.db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    const r = u
      ? inSalon(req.params.slug, req, 'POST', `admin/users/${u.id}/invite`, {})
      : inSalon(req.params.slug, req, 'POST', 'admin/users', { name: req.body?.name || email, email, role: 'eigenaar' });
    res.json({ link: r.link, mailed: r.mailed, warnings: await domainWarnings(platform.row(req.params.slug)) });
  }));
  app.put('/api/platform/salons/:slug/mollie', need, wrap(async (req, res) => {
    const key = String(req.body?.key || '').trim();
    if (key && !/^(test|live)_[A-Za-z0-9]{20,}$/.test(key)) throw new Error('Dit lijkt geen Mollie API-sleutel');
    platform.setMollieKey(req.params.slug, key);
    res.json({ ok: true });
  }));
  app.get('/api/platform/salons/:slug/backups', need, wrap(async (req, res) => {
    res.json({ status: backups.status(req.params.slug), ...(await backups.list(req.params.slug)) });
  }));
  app.post('/api/platform/salons/:slug/backups', need, wrap(async (req, res) => {
    res.status(201).json(await backups.run(req.params.slug));
  }));
  // Voorbeeldgegevens wissen (alleen bij een salon zonder klanten, afspraken of bonnen); eerst een back-up
  app.post('/api/platform/salons/:slug/clear', need, wrap(async (req, res) => {
    if (!platform.row(req.params.slug)) return res.status(404).json({ error: 'Salon niet gevonden' });
    let r;
    try { r = platform.clearSample(req.params.slug); } catch (e) { return res.status(400).json({ error: e.message }); }
    try { await backups.run(req.params.slug); } catch { /* back-up mislukt: leegmaken is al gelukt */ }
    res.json(r);
  }));
  app.post('/api/platform/backups', need, wrap(async (_req, res) => {
    const out = [];
    for (const r of platform.list().filter((x) => x.status === 'active')) {
      try { out.push({ slug: r.slug, ...(await backups.run(r.slug)) }); } catch (e) { out.push({ slug: r.slug, error: e.message }); }
    }
    res.json(out);
  }));
  app.get('/api/platform/salons/:slug/backups/peek', need, wrap(async (req, res) => {
    res.json(await backups.peek(req.params.slug, String(req.query.name || '')));
  }));
  // Terugzetten vanuit platformbeheer: de huidige stand wordt eerst nog als back-up bewaard
  app.post('/api/platform/salons/:slug/backups/restore', need, wrap(async (req, res) => {
    const s = platform.get(req.params.slug);
    if (!s) throw new Error('Salon niet gevonden');
    const name = String(req.body?.name || '');
    if (!name) throw new Error('Kies een back-up');
    const r = await backups.restore(req.params.slug, { name });
    platform.get(req.params.slug).api.audit({ actor: 'Platformbeheer', action: 'Back-up teruggezet', detail: name });
    res.json(r);
  }));
  app.get('/api/platform/salons/:slug/backups/download', need, wrap(async (req, res) => {
    const name = String(req.query.name || '') || (await backups.run(req.params.slug)).name;
    dl(res, `${req.params.slug}-${fileStamp(name.match(/\d{8}-\d{6}/)?.[0] || '')}.db`, await backups.read(req.params.slug, name));
  }));
}
