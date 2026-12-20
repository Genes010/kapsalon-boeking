// Express-server: statische bestanden, inloggen, en de API uit src/api.js.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { createApi } from './api.js';
import { nowLocal } from './availability.js';
import { localStamp } from './checkout.js';
import { mollieFromEnv } from './mollie.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Naam van wie iets doet (kop X-Actor), veilig gedecodeerd */
const safeDecode = (v) => { try { return decodeURIComponent(v || ""); } catch { return ""; } };

export function createApp(db, { password, secret, now = () => nowLocal(), stamp = () => localStamp(), channels = {}, mollie = mollieFromEnv() } = {}) {
  const app = express();
  const auth = createAuth({ password, secret });
  const api = createApi(db, { now, stamp, channels: { ...channels, mollie: !!mollie, mollie_test: !!mollie?.test } });
  app.locals.queueReminders = api.queueReminders;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' })); // ruim voor een productimport
  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  // Inloggen voor de salon
  app.post('/api/admin/login', (req, res) => {
    if (!auth.checkPassword(req.body?.password)) return res.status(401).json({ error: 'Onjuist wachtwoord' });
    auth.login(res, req.secure);
    res.json({ ok: true });
  });
  app.post('/api/admin/logout', (_req, res) => {
    auth.logout(res);
    res.json({ ok: true });
  });
  app.get('/api/admin/me', (req, res) => res.json({ logged_in: auth.isLoggedIn(req) }));

  const baseOf = (req) => (process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/?$/, '/') : `${req.protocol}://${req.get('host')}/`);

  // Online betalen via Mollie: betaling aanmaken, status ophalen en de webhook
  if (mollie) {
    const pay = api.payments;
    const fail = (res, e) => res.status(502).json({ error: `Online betalen lukt nu niet: ${e.message}` });
    app.post('/api/pay/:token/start', async (req, res) => {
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
    app.post('/api/pay/:token/refresh', async (req, res) => {
      const p = pay.byToken(req.params.token);
      if (!p) return res.status(404).json({ error: 'Betaling niet gevonden' });
      try {
        if (p.provider_id && p.status !== 'paid') pay.applyStatus(p, await mollie.status(p.provider_id));
        res.json(pay.publicView(pay.byToken(p.token)));
      } catch (e) { fail(res, e); }
    });
    app.post('/api/mollie/webhook', express.urlencoded({ extended: false }), async (req, res) => {
      const p = req.body?.id ? pay.byProviderId(req.body.id) : null;
      if (!p) return res.status(200).end(); // onbekend: Mollie niet blijven laten proberen
      try {
        pay.applyStatus(p, await mollie.status(p.provider_id));
        res.status(200).end();
      } catch { res.status(500).end(); }
    });
  }

  // Alle andere API-verzoeken
  app.use('/api', (req, res) => {
    const url = new URL(req.originalUrl, 'http://x');
    const p = url.pathname.replace(/^\/api\//, '');
    const base = baseOf(req);
    const r = api.handle(req.method, p, url.searchParams, req.body, { admin: auth.isLoggedIn(req), actor: safeDecode(req.get('x-actor')), base });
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
