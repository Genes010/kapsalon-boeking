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
import { SLUG_RE, addDaysIso } from './platform.js';

const TTL_S = 120; // zo lang is een overstapbewijs geldig

export function createHub({ secret, platform, env = {}, mailer = null }) {
  const key = `${secret}|hub`;
  const sign = (s) => crypto.createHmac('sha256', key).update(s).digest('base64url');
  const used = new Map(); // eenmalig: nonce → verloopt
  const limiter = createLimiter({ max: 10 });
  const ipLimiter = createLimiter({ max: 40 }); // foute pogingen per adres, over alle e-mailadressen heen
  const signupLimiter = createLimiter({ max: 3, windowMs: 60 * 60_000 }); // per IP: 3 aanmeldingen per uur
  const signupOn = /^(aan|on|1|true|ja)$/i.test(String(env.HUB_SIGNUP || ''));
  const maxPerDay = Number(env.HUB_SIGNUP_MAX_PER_DAY) || 20; // rem op het hele platform
  const root = platform.rootDomain;
  const trialDays = Math.max(Number(env.HUB_TRIAL_DAYS) || 30, 1);
  const hubName = env.HUB_NAME || 'HaarHub';
  const today = () => new Date().toISOString().slice(0, 10);
  const VERIFY_S = 7 * 86400; // bevestigingslink: 7 dagen geldig
  const verifyToken = (slug, email) => { const p = `v.${slug}.${Buffer.from(email).toString('base64url')}.${Math.floor(Date.now() / 1000) + VERIFY_S}`; return `${p}.${sign(p)}`; };
  function readVerify(t) {
    const parts = String(t || '').split('.');
    if (parts.length !== 5 || parts[0] !== 'v') return null;
    const want = sign(parts.slice(0, 4).join('.'));
    if (parts[4].length !== want.length || !crypto.timingSafeEqual(Buffer.from(parts[4]), Buffer.from(want))) return null;
    if (Number(parts[3]) <= Date.now() / 1000) return null;
    return { slug: parts[1], email: Buffer.from(parts[2], 'base64url').toString() };
  }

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

  /** Zelf aangemelde salons die nog wachten op bevestiging van dit e-mailadres */
  const pendingFor = (email) => platform.list().filter((r) => r.status === 'pending' && r.owner_email === email);
  function sendVerify(row, req) {
    const link = `${req.protocol}://${req.get('host')}/api/hub/verify?t=${encodeURIComponent(verifyToken(row.slug, row.owner_email))}`;
    return mailer.send({
      to: row.owner_email, subject: `Bevestig je e-mailadres voor ${row.name}`,
      body: `Welkom bij ${hubName}!\n\nJe hebt ${row.name} aangemeld. Bevestig je e-mailadres met de knop hieronder. Daarna start je proefperiode van ${trialDays} dagen en ga je meteen naar je agenda.\n\nDe link werkt 7 dagen. Heb je je niet aangemeld? Dan kun je deze mail negeren.`,
      button: { label: 'E-mailadres bevestigen', url: link },
    });
  }

  /** Korte naam (subdomein) voorstellen uit de salonnaam */
  function suggestSlug(name) {
    const base = String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\b(kapsalon|kapper|hairstudio|salon|de|het|van)\b/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '')
      || String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'salon';
    for (let i = 0; i < 50; i++) {
      const s = i ? `${base}-${i + 1}` : base;
      if (slugProblem(s) === '') return s;
    }
    return '';
  }
  /** '' als de korte naam vrij is, anders de reden */
  function slugProblem(slug) {
    if (!SLUG_RE.test(slug) || slug.length < 2) return 'Alleen kleine letters, cijfers en streepjes (2–40 tekens)';
    try { platform.validate({ slug, name: 'x' }); } catch (e) { return e.message; }
    if (platform.row(slug)) return 'Deze naam is al in gebruik';
    return '';
  }
  const signupsToday = () => {
    const day = new Date().toISOString().slice(0, 10);
    return platform.list().filter((r) => String(r.created_at || '').startsWith(day) && /zelf aangemeld/i.test(r.notes || '')).length;
  };

  /** Routes op het hoofdadres; vóór het kiezen van de salon aanroepen */
  function routes(app, { ROOT }) {
    const onHub = (req, res, next) => (isHubHost(req.get('host')) ? next() : next('route'));
    const page = express.static(path.join(ROOT, 'hub-ui'), { extensions: ['html'] });
    const common = express.static(path.join(ROOT, 'public'), { index: false });
    app.get(['/common.js', '/style.css', '/i18n-en.js'], onHub, common);
    app.use((req, res, next) => (isHubHost(req.get('host')) && !req.path.startsWith('/api/') && !req.path.startsWith('/platform') ? page(req, res, next) : next()));

    app.get('/api/hub/info', onHub, (_req, res) => res.json({
      name: env.HUB_NAME || 'Kapperagenda', contact: env.HUB_CONTACT_EMAIL || '', platform: !!env.PLATFORM_PASSWORD,
      signup: signupOn, terms: env.HUB_TERMS_URL || '', privacy: env.HUB_PRIVACY_URL || '', root: root || '',
    }));

    // Zelf een salon aanmelden (alleen als HUB_SIGNUP aan staat)
    app.get('/api/hub/slug', onHub, (req, res) => {
      if (!signupOn) return res.status(404).json({ error: 'Aanmelden staat uit' });
      const s = String(req.query.s || '').trim().toLowerCase();
      if (req.query.name !== undefined) return res.json({ slug: suggestSlug(req.query.name) });
      const problem = slugProblem(s);
      res.json({ ok: !problem, error: problem });
    });
    app.post('/api/hub/signup', onHub, (req, res) => {
      if (!signupOn) return res.status(404).json({ error: 'Aanmelden staat uit' });
      const b = req.body || {};
      const k = `${req.ip}|signup`;
      if (signupLimiter.blocked(k)) return res.status(429).json({ error: 'Je hebt al een paar salons aangemeld. Probeer het over een uur opnieuw.' });
      if (b.website) return res.status(400).json({ error: 'Er ging iets mis' }); // verborgen veld: alleen robots vullen dit in
      const name = String(b.name || '').trim().slice(0, 80);
      const owner = String(b.owner_name || '').trim().slice(0, 80);
      const email = String(b.email || '').trim().toLowerCase();
      const slug = String(b.slug || '').trim().toLowerCase();
      const password = String(b.password || '');
      const err = (msg) => res.status(400).json({ error: msg });
      if (!name) return err('Vul de naam van je salon in');
      if (!owner) return err('Vul je naam in');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err('Vul een geldig e-mailadres in');
      if (password.length < 8) return err('Kies een wachtwoord van minstens 8 tekens');
      if (!b.agree) return err('Ga akkoord met de voorwaarden om verder te gaan');
      const problem = slugProblem(slug);
      if (problem) return err(problem);
      if (signupsToday() >= maxPerDay) return res.status(429).json({ error: 'Er zijn vandaag al veel salons aangemeld. Probeer het morgen opnieuw of neem contact met ons op.' });
      signupLimiter.fail(k);
      // Met mail: eerst het e-mailadres bevestigen. Zonder mailserver (lokaal) start de proefperiode meteen.
      const confirm = !!mailer?.enabled;
      let s;
      try {
        s = platform.create({ slug, name, owner_name: owner, owner_email: email, plan: 'trial',
          status: confirm ? 'pending' : 'active', trial_ends: confirm ? '' : addDaysIso(today(), trialDays) });
      } catch (e) { return err(e.message); }
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      platform.update(slug, { notes: `Zelf aangemeld op ${stamp} door ${owner} <${email}> (voorwaarden geaccepteerd)` });
      const base = salonBase(platform.row(slug), req);
      const staffId = s.db.prepare('SELECT id FROM staff WHERE active = 1 ORDER BY sort, id').get()?.id ?? null;
      const mk = s.api.handle('POST', 'admin/users', new URLSearchParams(), { name: owner, email, role: 'eigenaar', staff_id: staffId }, { admin: true, base });
      const tok = mk.status < 300 && new URL(mk.body.link).searchParams.get('invite');
      const set = tok && s.api.handle('POST', `auth/invite/${tok}`, new URLSearchParams(), { password }, {});
      if (!set || set.status !== 200) return res.status(500).json({ error: 'De salon is aangemaakt, maar het account niet. Neem contact met ons op.' });
      s.api.audit({ actor: email.slice(0, 80), action: 'Salon aangemeld (centrale site)', detail: req.ip });
      if (confirm) {
        sendVerify(platform.row(slug), req);
        return res.status(201).json({ slug, name, pending: true, email });
      }
      const t = token(slug, set.body.user.id, set.body.pw_version);
      res.status(201).json({ slug, name, user: owner, url: `${base}admin/sso?t=${encodeURIComponent(t)}`, admin_url: `${base}admin/`, site_url: base, trial_days: trialDays });
    });

    // Link uit de bevestigingsmail: salon actief, proefperiode start, meteen ingelogd in de eigen agenda
    app.get('/api/hub/verify', onHub, (req, res) => {
      const v = readVerify(req.query.t);
      const row = v && platform.row(v.slug);
      if (!row || row.owner_email !== v.email) return res.redirect('/?bevestigen=verlopen');
      if (row.status === 'pending') {
        platform.update(row.slug, { status: 'active', plan: 'trial', trial_ends: addDaysIso(today(), trialDays), verified_at: new Date().toISOString().slice(0, 16).replace('T', ' ') });
      } else if (row.status !== 'active') return res.redirect('/?bevestigen=verlopen');
      const s = platform.get(row.slug);
      const u = s.db.prepare('SELECT id, pw_version FROM users WHERE email = ? AND active = 1').get(v.email);
      if (!u) return res.redirect('/?bevestigd=1');
      s.api.audit({ actor: v.email.slice(0, 80), action: 'E-mailadres bevestigd (aanmelding)', detail: req.ip });
      res.redirect(`${salonBase(platform.row(row.slug), req)}admin/sso?t=${encodeURIComponent(token(row.slug, u.id, u.pw_version))}`);
    });
    app.post('/api/hub/resend', onHub, (req, res) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const k = `${req.ip}|resend`;
      if (limiter.blocked(k)) return res.status(429).json({ error: 'Te vaak geprobeerd. Wacht een kwartier.' });
      limiter.fail(k);
      if (mailer?.enabled) for (const row of pendingFor(email)) sendVerify(row, req);
      res.json({ ok: true }); // nooit laten merken of een adres bekend is
    });

    app.post('/api/hub/login', onHub, (req, res) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = String(req.body?.password || '');
      const k = `${req.ip}|${email}`;
      if (limiter.blocked(k) || ipLimiter.blocked(req.ip)) return res.status(429).json({ error: 'Te vaak geprobeerd. Wacht een kwartier en probeer het opnieuw.' });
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
        // Juist wachtwoord, maar de aanmelding is nog niet bevestigd
        const waiting = pendingFor(email).some((row) => platform.get(row.slug)?.api.handle('POST', 'auth/login', new URLSearchParams(), { email, password }, {}).status === 200);
        if (waiting) return res.status(403).json({ error: 'Bevestig eerst je e-mailadres met de link in de mail die we je stuurden. Kijk ook bij ongewenste mail.', code: 'unverified' });
        limiter.fail(k);
        ipLimiter.fail(req.ip);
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

  return { isHubHost, routes, salonRoutes, redeem, token, suggestSlug };
}
