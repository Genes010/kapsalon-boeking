import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSettings, setSettings, tx } from './db.js';
import { createAuth } from './auth.js';
import {
  addDays,
  busyFor,
  isValidDate,
  nowLocal,
  onlineSlots,
  overlaps,
  toHHMM,
  toMin,
} from './availability.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);

const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export function createApp(db, { password, secret, now = () => nowLocal() } = {}) {
  const app = express();
  const auth = createAuth({ password, secret });
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));
  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  // ---------- Hulpfuncties ----------
  const activeStaff = () =>
    db.prepare('SELECT * FROM staff WHERE active = 1 ORDER BY sort, id').all();
  const activeServices = () =>
    db.prepare('SELECT * FROM services WHERE active = 1 ORDER BY sort, id').all();
  const service = (id) => db.prepare('SELECT * FROM services WHERE id = ?').get(Number(id));
  const staffMember = (id) => db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(id));

  const APPT_SELECT = `
    SELECT a.*, c.first_name, c.last_name, c.email, c.phone,
           s.name AS service_name, s.price_cents, st.name AS staff_name, st.color AS staff_color
    FROM appointments a
    LEFT JOIN customers c ON c.id = a.customer_id
    LEFT JOIN services s ON s.id = a.service_id
    LEFT JOIN staff st ON st.id = a.staff_id`;

  const presentAppt = (a) =>
    a && {
      id: a.id,
      date: a.date,
      start: toHHMM(a.start_min),
      end: toHHMM(a.end_min),
      start_min: a.start_min,
      end_min: a.end_min,
      staff_id: a.staff_id,
      staff_name: a.staff_name,
      staff_color: a.staff_color,
      service_id: a.service_id,
      service_name: a.service_name,
      price_cents: a.price_cents,
      customer_id: a.customer_id,
      customer_name: [a.first_name, a.last_name].filter(Boolean).join(' '),
      email: a.email,
      phone: a.phone,
      notes: a.notes,
      source: a.source,
      status: a.status,
      created_at: a.created_at,
    };

  const getBusy = (staffId, date) => busyFor(db, staffId, date);

  const getAppt = (id) => presentAppt(db.prepare(`${APPT_SELECT} WHERE a.id = ?`).get(Number(id)));

  function findOrCreateCustomer({ first_name, last_name, email, phone }) {
    let c = null;
    if (email) c = db.prepare('SELECT * FROM customers WHERE lower(email) = lower(?)').get(email);
    if (!c && phone) c = db.prepare('SELECT * FROM customers WHERE phone = ?').get(phone);
    if (c) {
      db.prepare(
        `UPDATE customers SET first_name = ?, last_name = ?,
           email = CASE WHEN ? <> '' THEN ? ELSE email END,
           phone = CASE WHEN ? <> '' THEN ? ELSE phone END
         WHERE id = ?`
      ).run(first_name, last_name, email, email, phone, phone, c.id);
      return c.id;
    }
    return Number(
      db
        .prepare('INSERT INTO customers (first_name, last_name, email, phone) VALUES (?, ?, ?, ?)')
        .run(first_name, last_name, email, phone).lastInsertRowid
    );
  }

  // ---------- Publieke API ----------
  const pub = express.Router();

  pub.get('/info', (_req, res) => {
    const s = getSettings(db);
    res.json({
      salon_name: s.salon_name,
      address: s.address,
      phone: s.phone,
      opening_hours: s.opening_hours,
      max_days_ahead: s.max_days_ahead,
      today: now().date,
      services: activeServices().map(({ id, name, category, duration_min, price_cents, description }) => ({
        id, name, category, duration_min, price_cents, description,
      })),
      staff: activeStaff().map(({ id, name, color, work_days }) => ({ id, name, color, work_days })),
    });
  });

  pub.get('/slots', (req, res) => {
    const { date, service_id, staff_id } = req.query;
    if (!isValidDate(date)) throw bad('Ongeldige datum');
    const svc = service(service_id);
    if (!svc || !svc.active) throw bad('Onbekende behandeling');
    let staffList = activeStaff();
    if (staff_id) staffList = staffList.filter((s) => s.id === Number(staff_id));
    const slots = onlineSlots(getBusy, getSettings(db), { date, service: svc, staffList, now: now() });
    res.json({ date, slots });
  });

  /** Welke dagen hebben nog plek? (voor het kalendertje) */
  pub.get('/days', (req, res) => {
    const { from, service_id, staff_id } = req.query;
    const days = Math.min(Number(req.query.days) || 42, 92);
    if (!isValidDate(from)) throw bad('Ongeldige datum');
    const svc = service(service_id);
    if (!svc || !svc.active) throw bad('Onbekende behandeling');
    let staffList = activeStaff();
    if (staff_id) staffList = staffList.filter((s) => s.id === Number(staff_id));
    const settings = getSettings(db);
    const n = now();
    const available = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(from, i);
      if (onlineSlots(getBusy, settings, { date: d, service: svc, staffList, now: n }).length) available.push(d);
    }
    res.json({ available });
  });

  pub.post('/bookings', (req, res) => {
    const b = req.body || {};
    const first_name = str(b.first_name, 80);
    const last_name = str(b.last_name, 80);
    const email = str(b.email, 160).toLowerCase();
    const phone = str(b.phone, 40);
    const notes = str(b.notes, 1000);
    if (!first_name) throw bad('Vul je voornaam in');
    if (!isEmail(email)) throw bad('Vul een geldig e-mailadres in');
    if (phone.replace(/\D/g, '').length < 8) throw bad('Vul een geldig telefoonnummer in');
    if (!isValidDate(b.date) || !isTime(b.time)) throw bad('Kies een datum en tijd');
    const svc = service(b.service_id);
    if (!svc || !svc.active) throw bad('Onbekende behandeling');

    const result = tx(db, () => {
      // Opnieuw controleren binnen de transactie: is het slot nog vrij?
      let staffList = activeStaff();
      if (b.staff_id) staffList = staffList.filter((s) => s.id === Number(b.staff_id));
      const slots = onlineSlots(getBusy, getSettings(db), { date: b.date, service: svc, staffList, now: now() });
      const slot = slots.find((s) => s.time === b.time);
      if (!slot) throw new HttpError(409, 'Dit tijdstip is helaas net bezet. Kies een ander moment.');

      // Geen voorkeur: kies de medewerker met de minste afspraken die dag
      let staffId = slot.staff_ids[0];
      if (!b.staff_id && slot.staff_ids.length > 1) {
        const count = db.prepare(
          "SELECT COUNT(*) AS n FROM appointments WHERE staff_id = ? AND date = ? AND status = 'booked'"
        );
        staffId = slot.staff_ids
          .map((id) => ({ id, n: count.get(id, b.date).n }))
          .sort((x, y) => x.n - y.n || x.id - y.id)[0].id;
      }

      const customerId = findOrCreateCustomer({ first_name, last_name, email, phone });
      const token = crypto.randomBytes(16).toString('base64url');
      const id = db
        .prepare(
          `INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, notes, source, token)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'online', ?)`
        )
        .run(customerId, staffId, svc.id, b.date, slot.minutes, slot.minutes + svc.duration_min, notes, token)
        .lastInsertRowid;
      return { id: Number(id), token };
    });

    const a = getAppt(result.id);
    res.status(201).json({
      token: result.token,
      appointment: publicAppt(a),
    });
  });

  const publicAppt = (a) => ({
    date: a.date,
    start: a.start,
    end: a.end,
    service_name: a.service_name,
    price_cents: a.price_cents,
    staff_name: a.staff_name,
    customer_name: a.customer_name,
    status: a.status,
  });

  const byToken = (token) => {
    const row = db.prepare('SELECT id FROM appointments WHERE token = ?').get(String(token));
    if (!row) throw new HttpError(404, 'Afspraak niet gevonden');
    return getAppt(row.id);
  };

  const canCancel = (a) => {
    const n = now();
    const s = getSettings(db);
    if (a.status !== 'booked') return false;
    if (a.date < n.date) return false;
    if (a.date === n.date && a.start_min - n.minutes < s.min_notice_min) return false;
    return true;
  };

  pub.get('/bookings/:token', (req, res) => {
    const a = byToken(req.params.token);
    res.json({ appointment: publicAppt(a), can_cancel: canCancel(a), phone: getSettings(db).phone });
  });

  pub.post('/bookings/:token/cancel', (req, res) => {
    const a = byToken(req.params.token);
    if (!canCancel(a)) throw bad('Deze afspraak kan niet meer online worden geannuleerd. Bel de salon.');
    db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(a.id);
    res.json({ ok: true });
  });

  app.use('/api', pub);

  // ---------- Admin: inloggen ----------
  app.post('/api/admin/login', (req, res) => {
    if (!auth.checkPassword(req.body?.password)) {
      return res.status(401).json({ error: 'Onjuist wachtwoord' });
    }
    auth.login(res, req.secure);
    res.json({ ok: true });
  });
  app.post('/api/admin/logout', (_req, res) => {
    auth.logout(res);
    res.json({ ok: true });
  });
  app.get('/api/admin/me', (req, res) => res.json({ logged_in: auth.isLoggedIn(req) }));

  // ---------- Admin API (ingelogd) ----------
  const adm = express.Router();
  adm.use(auth.require);

  adm.get('/bootstrap', (_req, res) => {
    res.json({
      settings: getSettings(db),
      today: now().date,
      staff: db.prepare('SELECT * FROM staff ORDER BY sort, id').all(),
      services: db.prepare('SELECT * FROM services ORDER BY sort, id').all(),
    });
  });

  adm.get('/calendar', (req, res) => {
    const { from } = req.query;
    const days = Math.min(Math.max(Number(req.query.days) || 1, 1), 31);
    if (!isValidDate(from)) throw bad('Ongeldige datum');
    const to = addDays(from, days - 1);
    const rows = db
      .prepare(`${APPT_SELECT} WHERE a.date BETWEEN ? AND ? AND a.status = 'booked' ORDER BY a.date, a.start_min`)
      .all(from, to);
    res.json({ from, to, appointments: rows.map(presentAppt) });
  });

  function readApptInput(b, existing) {
    const staff = staffMember(b.staff_id ?? existing?.staff_id);
    if (!staff) throw bad('Kies een medewerker');
    const svcId = 'service_id' in b ? b.service_id : existing?.service_id;
    const svc = svcId ? service(svcId) : null;
    if (svcId && !svc) throw bad('Onbekende behandeling');
    const date = b.date ?? existing?.date;
    if (!isValidDate(date)) throw bad('Ongeldige datum');
    const startStr = b.start ?? existing?.start;
    if (!isTime(startStr)) throw bad('Ongeldige begintijd');
    const start_min = toMin(startStr);
    let duration = Number(b.duration_min);
    if (!duration) {
      duration = existing && b.service_id === undefined
        ? existing.end_min - existing.start_min
        : svc?.duration_min;
    }
    if (!Number.isInteger(duration) || duration < 5 || duration > 720) throw bad('Ongeldige duur');
    const end_min = start_min + duration;
    if (end_min > 24 * 60) throw bad('Afspraak loopt over middernacht');
    return { staff, svc, date, start_min, end_min, notes: b.notes !== undefined ? str(b.notes, 1000) : existing?.notes ?? '' };
  }

  function checkConflict(staffId, date, start, end, excludeId, allow) {
    if (allow) return;
    const clash = busyFor(db, staffId, date, excludeId).find((x) => overlaps(start, end, x.start_min, x.end_min));
    if (clash) {
      const c = getAppt(clash.id);
      throw new HttpError(
        409,
        `Overlapt met ${c.customer_name || 'een afspraak'} (${c.start}–${c.end}). Toch opslaan?`
      );
    }
  }

  function customerFromBody(b) {
    if (b.customer_id) {
      const c = db.prepare('SELECT id FROM customers WHERE id = ?').get(Number(b.customer_id));
      if (!c) throw bad('Klant niet gevonden');
      return c.id;
    }
    if (b.customer) {
      const first_name = str(b.customer.first_name, 80);
      if (!first_name) throw bad('Vul de voornaam van de klant in');
      const email = str(b.customer.email, 160).toLowerCase();
      if (email && !isEmail(email)) throw bad('Ongeldig e-mailadres');
      return findOrCreateCustomer({
        first_name,
        last_name: str(b.customer.last_name, 80),
        email,
        phone: str(b.customer.phone, 40),
      });
    }
    return null; // afspraak zonder klant (bv. blokkade / pauze)
  }

  adm.post('/appointments', (req, res) => {
    const b = req.body || {};
    const id = tx(db, () => {
      const v = readApptInput(b);
      checkConflict(v.staff.id, v.date, v.start_min, v.end_min, null, b.allow_overlap);
      const customerId = customerFromBody(b);
      return db
        .prepare(
          `INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, notes, source, token)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'salon', ?)`
        )
        .run(customerId, v.staff.id, v.svc?.id ?? null, v.date, v.start_min, v.end_min, v.notes,
          crypto.randomBytes(16).toString('base64url')).lastInsertRowid;
    });
    res.status(201).json(getAppt(id));
  });

  adm.put('/appointments/:id', (req, res) => {
    const b = req.body || {};
    tx(db, () => {
      const existing = getAppt(req.params.id);
      if (!existing) throw new HttpError(404, 'Afspraak niet gevonden');
      const v = readApptInput(b, existing);
      checkConflict(v.staff.id, v.date, v.start_min, v.end_min, existing.id, b.allow_overlap);
      const customerId = b.customer_id !== undefined || b.customer ? customerFromBody(b) : existing.customer_id;
      db.prepare(
        `UPDATE appointments SET customer_id = ?, staff_id = ?, service_id = ?, date = ?, start_min = ?, end_min = ?, notes = ?
         WHERE id = ?`
      ).run(customerId, v.staff.id, v.svc?.id ?? null, v.date, v.start_min, v.end_min, v.notes, existing.id);
    });
    res.json(getAppt(req.params.id));
  });

  adm.delete('/appointments/:id', (req, res) => {
    const r = db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(Number(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Afspraak niet gevonden');
    res.json({ ok: true });
  });

  // Klanten
  adm.get('/customers', (req, res) => {
    const q = `%${str(req.query.q, 80)}%`;
    const rows = db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked') AS visits,
                (SELECT MAX(date) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked') AS last_visit
         FROM customers c
         WHERE (first_name || ' ' || last_name) LIKE ? OR email LIKE ? OR phone LIKE ?
         ORDER BY first_name, last_name LIMIT 50`
      )
      .all(q, q, q);
    res.json(rows);
  });

  adm.get('/customers/:id', (req, res) => {
    const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(req.params.id));
    if (!c) throw new HttpError(404, 'Klant niet gevonden');
    const history = db
      .prepare(`${APPT_SELECT} WHERE a.customer_id = ? ORDER BY a.date DESC, a.start_min DESC LIMIT 100`)
      .all(c.id)
      .map(presentAppt);
    res.json({ ...c, history });
  });

  adm.put('/customers/:id', (req, res) => {
    const b = req.body || {};
    const first_name = str(b.first_name, 80);
    if (!first_name) throw bad('Voornaam is verplicht');
    const email = str(b.email, 160).toLowerCase();
    if (email && !isEmail(email)) throw bad('Ongeldig e-mailadres');
    const r = db
      .prepare('UPDATE customers SET first_name = ?, last_name = ?, email = ?, phone = ?, notes = ? WHERE id = ?')
      .run(first_name, str(b.last_name, 80), email, str(b.phone, 40), str(b.notes, 2000), Number(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Klant niet gevonden');
    res.json({ ok: true });
  });

  // Behandelingen
  adm.post('/services', (req, res) => {
    const v = readService(req.body);
    const id = db
      .prepare('INSERT INTO services (name, category, duration_min, price_cents, description, active, sort) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(v.name, v.category, v.duration_min, v.price_cents, v.description, v.active, v.sort).lastInsertRowid;
    res.status(201).json(service(id));
  });
  adm.put('/services/:id', (req, res) => {
    const v = readService(req.body);
    const r = db
      .prepare('UPDATE services SET name = ?, category = ?, duration_min = ?, price_cents = ?, description = ?, active = ?, sort = ? WHERE id = ?')
      .run(v.name, v.category, v.duration_min, v.price_cents, v.description, v.active, v.sort, Number(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Behandeling niet gevonden');
    res.json(service(req.params.id));
  });

  function readService(b = {}) {
    const name = str(b.name, 120);
    if (!name) throw bad('Naam is verplicht');
    const duration_min = Number(b.duration_min);
    if (!Number.isInteger(duration_min) || duration_min < 5 || duration_min > 600) throw bad('Duur moet tussen 5 en 600 minuten zijn');
    const price_cents = Math.round(Number(b.price_cents));
    if (!Number.isFinite(price_cents) || price_cents < 0) throw bad('Ongeldige prijs');
    return {
      name,
      category: str(b.category, 60) || 'Overig',
      duration_min,
      price_cents,
      description: str(b.description, 500),
      active: b.active === false ? 0 : 1,
      sort: Number(b.sort) || 0,
    };
  }

  // Medewerkers
  adm.post('/staff', (req, res) => {
    const v = readStaff(req.body);
    const id = db
      .prepare('INSERT INTO staff (name, color, work_days, active, sort) VALUES (?, ?, ?, ?, ?)')
      .run(v.name, v.color, v.work_days, v.active, v.sort).lastInsertRowid;
    res.status(201).json(staffMember(id));
  });
  adm.put('/staff/:id', (req, res) => {
    const v = readStaff(req.body);
    const r = db
      .prepare('UPDATE staff SET name = ?, color = ?, work_days = ?, active = ?, sort = ? WHERE id = ?')
      .run(v.name, v.color, v.work_days, v.active, v.sort, Number(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Medewerker niet gevonden');
    res.json(staffMember(req.params.id));
  });

  function readStaff(b = {}) {
    const name = str(b.name, 80);
    if (!name) throw bad('Naam is verplicht');
    const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#7c6a5a';
    const days = Array.isArray(b.work_days) ? b.work_days : String(b.work_days ?? '').split(',');
    const work_days = [...new Set(days.map(Number).filter((d) => d >= 0 && d <= 6))].sort().join(',');
    return { name, color, work_days, active: b.active === false ? 0 : 1, sort: Number(b.sort) || 0 };
  }

  // Instellingen
  adm.put('/settings', (req, res) => {
    const b = req.body || {};
    const patch = {};
    for (const k of ['salon_name', 'address', 'phone']) if (k in b) patch[k] = str(b[k], 200);
    for (const k of ['slot_step_min', 'min_notice_min', 'max_days_ahead']) {
      if (k in b) {
        const n = Number(b[k]);
        if (!Number.isInteger(n) || n < 0 || n > 10000) throw bad(`Ongeldige waarde voor ${k}`);
        if (k === 'slot_step_min' && ![5, 10, 15, 20, 30, 60].includes(n)) throw bad('Stapgrootte moet 5, 10, 15, 20, 30 of 60 zijn');
        patch[k] = n;
      }
    }
    if (b.opening_hours) {
      const oh = {};
      for (let d = 0; d <= 6; d++) {
        const h = b.opening_hours[d];
        if (!h) { oh[d] = null; continue; }
        if (!isTime(h.open) || !isTime(h.close) || toMin(h.open) >= toMin(h.close)) {
          throw bad('Ongeldige openingstijden');
        }
        oh[d] = { open: h.open, close: h.close };
      }
      patch.opening_hours = oh;
    }
    setSettings(db, patch);
    res.json(getSettings(db));
  });

  app.use('/api/admin', adm);

  // ---------- Statische bestanden ----------
  app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));
  // Oude link-vorm blijft werken
  app.get('/afspraak/:token', (req, res) => res.redirect(`/afspraak.html?t=${encodeURIComponent(req.params.token)}`));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Niet gevonden' }));

  // Foutafhandeling
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ongeldige JSON' });
    console.error(err);
    res.status(500).json({ error: 'Er ging iets mis op de server' });
  });

  return app;
}

