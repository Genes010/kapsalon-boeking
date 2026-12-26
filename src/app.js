// Express-server: statische bestanden, inloggen, en de API uit src/api.js.
// Eén server kan meerdere salons bedienen (src/platform.js); per verzoek wordt de salon gekozen op het adres.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth, createLimiter, sessions } from './auth.js';
import { createApi } from './api.js';
import { getSettings } from './schema.js';
import { nowLocal } from './availability.js';
import { localStamp } from './checkout.js';
import { mollieFromEnv } from './mollie.js';
import { passwords } from './passwords.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Naam van wie iets doet (kop X-Actor), veilig gedecodeerd */
const safeDecode = (v) => { try { return decodeURIComponent(v || ''); } catch { return ''; } };

/**
 * Eén salon: database, API en (eventueel) Mollie-koppeling.
 * @param opts.password  oud gedeeld salonwachtwoord; werkt alleen zolang de salon nog geen accounts heeft
 */
export function makeSalon({ slug = 'salon', db, password = null, channels = {}, mollie = null, now = () => nowLocal(), stamp = () => localStamp() }) {
  const salon = { slug, db, password, channels, mollie, now, stamp };
  salon.rebuild = () => {
    salon.api = createApi(db, {
      now, stamp, passwords,
      channels: { ...channels, mollie: !!salon.mollie, mollie_test: !!salon.mollie?.test },
    });
  };
  salon.setMollieKey = (key) => { salon.mollie = key ? mollieFromEnv({ MOLLIE_API_KEY: key }) : null; salon.rebuild(); };
  salon.rebuild();
  return salon;
}

/** Eén salon zonder platform (zoals in de tests en bij één salon per server) */
export function createApp(db, { password, secret, now, stamp, channels = {}, mollie = mollieFromEnv() } = {}) {
  const salon = makeSalon({ db, password, channels, mollie, now, stamp });
  const app = buildApp({ resolve: () => ({ salon }), secret });
  app.locals.queueReminders = () => salon.api.queueReminders();
  app.locals.salon = salon;
  return app;
}

/**
 * @param resolve  (host) => { salon } | { blocked } | null
 * @param extra       (app, helpers) => void: routes vóór het kiezen van de salon (platformbeheer)
 * @param salonExtra  (app, helpers) => void: routes per salon (req.salon is bekend), zoals back-ups
 */
export function buildApp({ resolve, secret, extra = null, salonExtra = null }) {
  const app = express();
  const auth = createAuth({ secret });
  const limiter = createLimiter();
  const ipLimiter = createLimiter({ max: 40 }); // foute inlogpogingen per adres, over alle e-mailadressen heen
  // Rem op misbruik van het online boeken, per bezoeker en per salon
  const hour = 60 * 60_000;
  const bookLimiter = createLimiter({ max: 12, windowMs: hour });
  const formLimiter = createLimiter({ max: 40, windowMs: hour });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // Op Render staat Cloudflare voor de server en geeft die het echte adres van de bezoeker door;
  // zonder dit zouden alle bezoekers achter hetzelfde adres kunnen vallen en elkaar blokkeren.
  if (process.env.RENDER) {
    app.use((req, _res, next) => {
      const ip = req.get('cf-connecting-ip');
      if (ip && /^[0-9a-f.:]{3,45}$/i.test(ip)) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
      next();
    });
  }
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.use(express.json({ limit: '5mb' })); // ruim voor een productimport
  // De pagina's voor klanten mogen in de website van de salon (embed.js); beheer en platform niet (clickjacking)
  app.use((req, res, next) => {
    if (/^\/(admin|platform)(\/|$)/.test(req.path)) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
    }
    next();
  });
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  // Logo en iconen van het platform (HaarHub), op elk adres
  app.use('/brand', express.static(path.join(ROOT, 'brand'), { maxAge: '7d' }));

  const baseOf = (req) => (process.env.PUBLIC_URL && !req.salon?.multi
    ? process.env.PUBLIC_URL.replace(/\/?$/, '/')
    : `${req.protocol}://${req.get('host')}/`);

  /** Ingelogd account bij dit verzoek, of null. Account 0 = oud salonwachtwoord. */
  function sessionUser(req) {
    const c = auth.read(req);
    const salon = req.salon;
    if (!c || !salon || c.slug !== salon.slug || sessions.isRevoked(salon.db, c)) return null;
    if (c.uid === 0) {
      return salon.password && salon.api.accounts.count() === 0 ? { id: 0, name: '', role: 'eigenaar', staff_id: null } : null;
    }
    return salon.api.accounts.session(c.uid, c.ver);
  }
  const helpers = { auth, sessionUser, baseOf, ROOT, secret };

  // Platformbeheer en andere extra routes komen vóór de salonroutes
  if (extra) extra(app, helpers);

  // Salon kiezen bij elk verzoek
  app.use((req, res, next) => {
    const r = resolve(req.get('host'));
    if (r?.salon) { req.salon = r.salon; req.access = r.access || null; return next(); }
    const msg = r?.pending ? `${r.name} is nog niet geactiveerd: het e-mailadres van de eigenaar moet nog bevestigd worden.`
      : r?.blocked ? `${r.name} is op dit moment niet bereikbaar.` : 'Op dit adres staat (nog) geen salon.';
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: msg });
    res.status(404).type('html').send(`<!doctype html><meta charset="utf-8"><title>Niet gevonden</title><body style="font-family:system-ui;padding:3rem;color:#333"><h1>Niet gevonden</h1><p>${msg}</p>`);
  });

  // Abonnement: proefperiode of betaald tot een datum. Verlopen: agenda op slot (gegevens downloaden kan nog),
  // geen nieuwe online boekingen; bestaande afspraken verzetten of annuleren kan wel.
  app.get('/api/admin/access', (req, res) => res.json({
    ...(req.access || { plan: 'free', ends: '', days_left: null, expired: false }),
    hub: process.env.HUB_NAME || 'HaarHub', contact: process.env.HUB_CONTACT_EMAIL || '',
  }));
  app.use((req, res, next) => {
    if (!req.access?.expired) return next();
    const p = req.path;
    if (p.startsWith('/api/admin/') && !/^\/api\/admin\/(login|logout|me|access|backups)(\/|$)/.test(p)) {
      return res.status(402).json({ error: 'Je proefperiode of abonnement is afgelopen. Neem contact met ons op om verder te gaan.', code: 'expired' });
    }
    if (req.method === 'POST' && /^\/api\/(bookings|waitlist)\/?$/.test(p)) {
      return res.status(403).json({ error: 'Online boeken kan op dit moment niet. Neem contact op met de salon.' });
    }
    next();
  });

  // Extra salonroutes (back-ups, Mollie-sleutel), vóór de algemene API
  if (salonExtra) salonExtra(app, helpers);

  // ---------- Inloggen voor de salon ----------
  const ipKey = (req, extraKey = '') => `${req.salon.slug}|${req.ip}|${extraKey}`;
  app.post('/api/admin/login', (req, res) => {
    const salon = req.salon;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const key = ipKey(req, email);
    const all = ipKey(req, '*');
    if (limiter.blocked(key) || ipLimiter.blocked(all)) return res.status(429).json({ error: 'Te vaak geprobeerd. Wacht een kwartier en probeer het opnieuw.' });
    const hasAccounts = salon.api.accounts.count() > 0;
    if (!email) {
      // Oud gedeeld wachtwoord, alleen zolang er nog geen accounts zijn
      const pw = String(req.body?.password || '');
      if (!hasAccounts && salon.password && auth.safeEqual(pw, salon.password)) {
        limiter.reset(key);
        auth.issue(res, { slug: salon.slug, uid: 0, ver: 0 }, req.secure);
        salon.api.audit({ actor: 'salonwachtwoord', action: 'Ingelogd', detail: req.ip });
        return res.json({ ok: true });
      }
      limiter.fail(key);
      ipLimiter.fail(all);
      return res.status(401).json({ error: hasAccounts ? 'Vul je e-mailadres en wachtwoord in' : 'Onjuist wachtwoord' });
    }
    const r = salon.api.handle('POST', 'auth/login', new URLSearchParams(), req.body, { base: baseOf(req) });
    if (r.status !== 200) {
      limiter.fail(key);
      ipLimiter.fail(all);
      salon.api.audit({ actor: email.slice(0, 80), action: 'Mislukte inlogpoging', detail: req.ip });
      return res.status(r.status).json(r.body);
    }
    limiter.reset(key);
    auth.issue(res, { slug: salon.slug, uid: r.body.user.id, ver: r.body.pw_version }, req.secure);
    salon.api.audit({ user: r.body.user, action: 'Ingelogd', detail: req.ip });
    res.json({ ok: true, user: r.body.user });
  });
  app.post('/api/admin/logout', (req, res) => {
    const c = auth.read(req);
    if (c && c.slug === req.salon.slug) sessions.revoke(req.salon.db, c);
    auth.clear(res);
    res.json({ ok: true });
  });
  app.get('/api/admin/me', (req, res) => {
    const user = sessionUser(req);
    res.json({ logged_in: !!user, user, mode: req.salon.api.accounts.count() > 0 || !req.salon.password ? 'accounts' : 'password' });
  });
  // Uitnodiging of "wachtwoord vergeten": wachtwoord kiezen en meteen ingelogd
  app.post('/api/auth/invite/:token', (req, res) => {
    const key = ipKey(req, 'invite');
    if (limiter.blocked(key)) return res.status(429).json({ error: 'Te vaak geprobeerd. Wacht een kwartier.' });
    const r = req.salon.api.handle('POST', `auth/invite/${req.params.token}`, new URLSearchParams(), req.body, { base: baseOf(req) });
    if (r.status !== 200) { limiter.fail(key); return res.status(r.status).json(r.body); }
    auth.issue(res, { slug: req.salon.slug, uid: r.body.user.id, ver: r.body.pw_version }, req.secure);
    res.json({ ok: true, user: r.body.user });
  });
  app.post('/api/auth/forgot', (req, res) => {
    const key = ipKey(req, 'forgot');
    if (limiter.blocked(key)) return res.status(429).json({ error: 'Te vaak geprobeerd. Wacht een kwartier.' });
    limiter.fail(key); // elke aanvraag telt mee
    const r = req.salon.api.handle('POST', 'auth/forgot', new URLSearchParams(), req.body, { base: baseOf(req) });
    res.status(r.status).json(r.body);
  });
  app.post('/api/auth/login', (_req, res) => res.status(404).json({ error: 'Niet gevonden' }));

  // ---------- Online betalen via Mollie (per salon) ----------
  const needMollie = (req, res, next) => (req.salon.mollie ? next() : res.status(404).json({ error: 'Niet gevonden' }));
  const fail = (res, e) => res.status(502).json({ error: `Online betalen lukt nu niet: ${e.message}` });
  app.post('/api/pay/:token/start', needMollie, async (req, res) => {
    const { mollie, api } = req.salon;
    const pay = api.payments;
    pay.expire();
    const p = pay.byToken(req.params.token);
    if (!p) return res.status(404).json({ error: 'Betaling niet gevonden' });
    if (!pay.publicView(p).can_pay) return res.status(400).json({ error: p.status === 'paid' ? 'Deze betaling is al betaald' : 'Deze betaling kan niet meer worden betaald' });
    try {
      const base = baseOf(req);
      const m = await mollie.create({
        amount_cents: p.amount_cents, description: p.description, token: p.token,
        redirectUrl: `${base}betalen.html?t=${p.token}&terug=1`, webhookUrl: `${base}api/mollie/webhook`,
      });
      pay.setProvider(p, m.id, m.checkout_url);
      res.json({ checkout_url: m.checkout_url });
    } catch (e) { fail(res, e); }
  });
  // Na terugkomen van Mollie (en als de webhook niet bereikbaar is): status zelf ophalen
  app.post('/api/pay/:token/refresh', needMollie, async (req, res) => {
    const { mollie, api } = req.salon;
    const pay = api.payments;
    const p = pay.byToken(req.params.token);
    if (!p) return res.status(404).json({ error: 'Betaling niet gevonden' });
    try {
      if (p.provider_id && p.status !== 'paid') pay.applyStatus(p, await mollie.status(p.provider_id));
      res.json(pay.publicView(pay.byToken(p.token)));
    } catch (e) { fail(res, e); }
  });
  app.post('/api/admin/appointments/:id/refund-deposit', needMollie, async (req, res) => {
    const user = sessionUser(req);
    if (!user) return res.status(401).json({ error: 'Niet ingelogd' });
    if (user.role !== 'eigenaar') return res.status(403).json({ error: 'Dit kan alleen de eigenaar van de salon' });
    const { mollie, api } = req.salon;
    const pay = api.payments;
    const p = pay.depositOf(req.params.id);
    let cents;
    try { cents = pay.refundCheck(p, req.body?.amount_cents); } catch (e) { return res.status(400).json({ error: e.message }); }
    try {
      await mollie.refund(p.provider_id, cents, `Terugbetaling aanbetaling ${getSettings(req.salon.db).salon_name}`);
    } catch (e) { return res.status(502).json({ error: `Terugstorten lukt niet: ${e.message}` }); }
    res.json(pay.markRefunded(p, cents, user.name || safeDecode(req.get('x-actor')) || 'salon', user));
  });
  app.post('/api/mollie/webhook', express.urlencoded({ extended: false }), async (req, res) => {
    const { mollie, api } = req.salon;
    const p = mollie && req.body?.id ? api.payments.byProviderId(req.body.id) : null;
    if (!p) return res.status(200).end(); // onbekend: Mollie niet blijven laten proberen
    try {
      api.payments.applyStatus(p, await mollie.status(p.provider_id));
      res.status(200).end();
    } catch { res.status(500).end(); }
  });

  // Alle andere API-verzoeken
  app.use('/api', (req, res) => {
    const url = new URL(req.originalUrl, 'http://x');
    const p = url.pathname.replace(/^\/api\//, '');
    const user = p.startsWith('admin/') ? sessionUser(req) : null;
    // Openbare formulieren: boekingen en aanmeldingen die lukken tellen mee, en alle pogingen samen ook
    const isForm = req.method === 'POST' && /^(bookings|waitlist|portal\/login|customers\/lookup(\/verify)?|bookings\/[^/]+\/reschedule)$/.test(p);
    const isBook = isForm && /^(bookings|waitlist)$/.test(p);
    if (isForm) {
      const k = ipKey(req, 'form');
      if (formLimiter.blocked(k) || (isBook && bookLimiter.blocked(k))) {
        const tel = getSettings(req.salon.db).phone;
        return res.status(429).json({ error: `Er zijn vanaf dit internetadres te veel aanvragen gedaan. Probeer het over een uur opnieuw of neem contact op met de salon${tel ? ` (${tel})` : ''}.` });
      }
      formLimiter.fail(k);
    }
    const r = req.salon.api.handle(req.method, p, url.searchParams, req.body, {
      admin: !!user, user, actor: safeDecode(req.get('x-actor')), base: baseOf(req),
    });
    if (isBook && r.status === 201) bookLimiter.fail(ipKey(req, 'form'));
    // Eigen wachtwoord gewijzigd: nieuwe cookie, de andere sessies vervallen
    if (p === 'admin/account/password' && r.status === 200 && user?.id) {
      auth.issue(res, { slug: req.salon.slug, uid: user.id, ver: r.body.pw_version }, req.secure);
    }
    res.status(r.status).json(r.body);
  });

  // Statische bestanden
  app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));
  // Oude link-vorm blijft werken
  app.get('/afspraak/:token', (req, res) => res.redirect(`/afspraak.html?t=${encodeURIComponent(req.params.token)}`));

  // Foutafhandeling
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ongeldige JSON' });
    console.error(err);
    res.status(500).json({ error: 'Er ging iets mis op de server' });
  });

  return app;
}
