// Centrale inlogsite op het hoofdadres (bv. kapperagenda.nl): iedereen logt hier in met e-mail en
// wachtwoord, en komt in de agenda van de eigen salon (op het adres van die salon).
// - Het wachtwoord wordt gecontroleerd in de database van elke salon waar het e-mailadres een account heeft.
// - Daarna gaat de browser met een eenmalig, kortlevend bewijs naar <salon>/admin/sso; de salon zet zelf
//   de inlogcookie (cookies horen bij één adres). Heeft iemand accounts bij meer salons: kiezen.
import crypto from 'node:crypto';
import express from 'express';
import path from 'node:path';
import { createLimiter } from './auth.js';
import { getSettings } from './db.js';

const TTL_S = 120; // zo lang is een overstapbewijs geldig

export function createHub({ secret, platform, env = {} }) {
  const key = `${secret}|hub`;
  const sign = (s) => crypto.createHmac('sha256', key).update(s).digest('base64url');
  const used = new Map(); // eenmalig: nonce → verloopt
  const limiter = createLimiter({ max: 10 });
  const root = platform.rootDomain;

  /** Hoort dit adres bij de centrale site? (het hoofdadres, www., of lokaal "localhost" bij meerdere salons) */
  function isHubHost(host) {
    const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
    if (root) return h === root || h === `www.${root}`;
    return (h === 'localhost' || h === '127.0.0.1') && platform.list().length > 1;
  }

  /** Adres van een salon, gezien vanaf dit verzoek */
  function salonBase(row, req) {
    const d = String(row.domains || '').split(/[\s,]+/).filter(Boolean)[0];
    if (d) return `https://${d}/`;
    if (root) return `${req.protocol}://${row.slug}.${root}/`;
    const port = (String(req.get('host') || '').match(/:\d+$/) || [''])[0];
    return `${req.protocol}://${row.slug}.localhost${port}/`;
  }

  function token(slug, uid, ver) {
    const payload = `${slug}.${uid}.${ver}.${Math.floor(Date.now() / 1000) + TTL_S}.${crypto.randomBytes(9).toString('base64url')}`;
    return `${payload}.${sign(payload)}`;
  }
  /** Overstapbewijs controleren (en opmaken): { uid, ver } of null */
  function redeem(t, slug) {
    const parts = String(t || '').split('.');
    if (parts.length !== 6) return null;
    const [s, uid, ver, exp, nonce, sig] = parts;
    const want = sign(parts.slice(0, 5).join('.'));
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    const now = Date.now() / 1000;
    if (s !== slug || Number(exp) <= now || used.has(nonce)) return null;
    for (const [n, e] of used) if (e <= now) used.delete(n);
    used.set(nonce, Number(exp));
    return { uid: Number(uid), ver: Number(ver) };
  }

  /** Salons (actief) waar dit e-mailadres een actief account heeft */
  function salonsFor(email) {
    const out = [];
    for (const row of platform.list()) {
      if (row.status !== 'active') continue;
      const s = platform.get(row.slug);
      const u = s?.db.prepare('SELECT id FROM users WHERE email = ? AND active = 1').get(email);
      if (u) out.push({ row, salon: s });
    }
    return out;
  }

  /** Routes op het hoofdadres; vóór het kiezen van de salon aanroepen */
  function routes(app, { ROOT }) {
    const onHub = (req, res, next) => (isHubHost(req.get('host')) ? next() : next('route'));
    const page = express.static(path.join(ROOT, 'hub-ui'), { extensions: ['html'] });
    const common = express.static(path.join(ROOT, 'public'), { index: false });
    app.get(['/common.js', '/style.css', '/i18n-en.js'], onHub, common);
    app.use((req, res, next) => (isHubHost(req.get('host')) && !req.path.startsWith('/api/') && !req.path.startsWith('/platform') ? page(req, res, next) : next()));

    app.get('/api/hub/info', onHub, (_req, res) => res.json({
      name: env.HUB_NAME || 'Kapperagenda', contact: env.HUB_CONTACT_EMAIL || '', platform: !!env.PLATFORM_PASSWORD,
    }));

    app.post('/api/hub/login', onHub, (req, res) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = String(req.body?.password || '');
      const k = `${req.ip}|${email}`;
      if (limiter.blocked(k)) return res.status(429).json({ error: 'Te vaak geprobeerd. Wacht een kwartier en probeer het opnieuw.' });
      if (!email || !password) return res.status(400).json({ error: 'Vul je e-mailadres en wachtwoord in' });
      const choices = [];
      for (const { row, salon } of salonsFor(email)) {
        const base = salonBase(row, req);
        const r = salon.api.handle('POST', 'auth/login', new URLSearchParams(), { email, password }, { base });
        if (r.status !== 200) { salon.api.audit({ actor: email.slice(0, 80), action: 'Mislukte inlogpoging (centrale inlog)', detail: req.ip }); continue; }
        const t = token(row.slug, r.body.user.id, r.body.pw_version);
        choices.push({ slug: row.slug, name: getSettings(salon.db).salon_name || row.name, user: r.body.user.name, role: r.body.user.role,
          url: `${base}admin/sso?t=${encodeURIComponent(t)}`, admin_url: `${base}admin/` });
      }
      if (!choices.length) {
        limiter.fail(k);
        return res.status(401).json({ error: 'E-mailadres of wachtwoord klopt niet' });
      }
      limiter.reset(k);
      res.json({ salons: choices });
    });

    app.post('/api/hub/forgot', onHub, (req, res) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const k = `${req.ip}|forgot`;
      if (limiter.blocked(k)) return res.status(429).json({ error: 'Te vaak geprobeerd. Wacht een kwartier.' });
      limiter.fail(k);
      if (email) {
        for (const { row, salon } of salonsFor(email)) {
          salon.api.handle('POST', 'auth/forgot', new URLSearchParams(), { email }, { base: salonBase(row, req) });
        }
      }
      // Nooit laten merken of een e-mailadres bekend is
      res.json({ ok: true });
    });
  }

  /** Route per salon: het overstapbewijs inwisselen voor de inlogcookie van die salon */
  function salonRoutes(app, { auth }) {
    app.get('/admin/sso', (req, res) => {
      const salon = req.salon;
      const r = redeem(req.query.t, salon.slug);
      const user = r && salon.api.accounts.session(r.uid, r.ver);
      if (!user) return res.redirect('/admin/?sso=verlopen');
      auth.issue(res, { slug: salon.slug, uid: r.uid, ver: r.ver }, req.secure);
      salon.api.audit({ user, action: 'Ingelogd (centrale inlog)', detail: req.ip });
      res.redirect('/admin/');
    });
  }

  return { isHubHost, routes, salonRoutes, redeem, token };
}
