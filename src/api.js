// Alle API-logica, los van Express. Gebruikt door de server (src/app.js)
// en door de demo in de browser (demo/demo-api.js), met dezelfde database-opzet.
// Geen Node-imports hier.
import { getSettings, setSettings, tx } from './schema.js';
import {
  addDays, busyFor, isValidDate, nowLocal, onlineSlots, overlaps, toHHMM, toMin,
} from './availability.js';
import {
  VAT_RATES, computeSale, localStamp, randomCode, randomToken, settle, vatBreakdown,
} from './checkout.js';
import {
  REPEATS, cleanTimes, dayFor, dutchHolidays, shiftsFromWorkDays, loadRoster, mergeRanges, minutesOf, occursOn, parseTimes, skipList,
} from './roster.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = (what) => new HttpError(404, `${what} niet gevonden`);
class Created { constructor(body) { this.body = body; } }
const created = (body) => new Created(body);

const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const int = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const isCents = (n) => Number.isInteger(n) && Math.abs(n) <= 100_000_00;

/**
 * @param db   database met prepare().get/all/run en exec (node:sqlite of sql.js-adapter)
 * @param opts.now  () => {date, minutes}  (voor tests)
 * @param opts.stamp () => 'YYYY-MM-DD HH:MM:SS'
 */
export function createApi(db, { now = () => nowLocal(), stamp = () => localStamp() } = {}) {
  const routes = [];
  const on = (method, pattern, fn, { admin = false } = {}) =>
    routes.push({ method, re: new RegExp(`^${pattern}$`), fn, admin });

  // ---------- Hulpfuncties ----------
  const activeStaff = () => db.prepare('SELECT * FROM staff WHERE active = 1 ORDER BY sort, id').all();
  const activeServices = () => db.prepare('SELECT * FROM services WHERE active = 1 ORDER BY sort, id').all();
  const service = (id) => db.prepare('SELECT * FROM services WHERE id = ?').get(Number(id));
  const product = (id) => db.prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
  const staffMember = (id) => db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(id));
  const getBusy = (staffId, date) => busyFor(db, staffId, date);
  /** Werktijden uit het rooster voor een periode, in één keer geladen (voor online boeken) */
  const workGetter = (from, to) => {
    const { shifts, absences } = loadRoster(db, from, to);
    return (staffId, date) => dayFor(shifts, absences, staffId, date).work;
  };
  const staffFor = (staffId) => {
    let list = activeStaff();
    if (staffId) list = list.filter((s) => s.id === Number(staffId));
    return list;
  };

  const APPT_SELECT = `
    SELECT a.*, c.first_name, c.last_name, c.email, c.phone,
           s.name AS service_name, s.price_cents, st.name AS staff_name, st.color AS staff_color,
           sa.number AS sale_number
    FROM appointments a
    LEFT JOIN customers c ON c.id = a.customer_id
    LEFT JOIN services s ON s.id = a.service_id
    LEFT JOIN staff st ON st.id = a.staff_id
    LEFT JOIN sales sa ON sa.id = a.sale_id`;

  const presentAppt = (a) =>
    a && {
      id: a.id, date: a.date, start: toHHMM(a.start_min), end: toHHMM(a.end_min),
      start_min: a.start_min, end_min: a.end_min,
      staff_id: a.staff_id, staff_name: a.staff_name, staff_color: a.staff_color,
      service_id: a.service_id, service_name: a.service_name, price_cents: a.price_cents,
      customer_id: a.customer_id, customer_name: [a.first_name, a.last_name].filter(Boolean).join(' '),
      email: a.email, phone: a.phone, notes: a.notes, source: a.source, status: a.status,
      created_at: a.created_at, sale_id: a.sale_id ?? null, sale_number: a.sale_number ?? null,
    };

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
      db.prepare('INSERT INTO customers (first_name, last_name, email, phone, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(first_name, last_name, email, phone, stamp()).lastInsertRowid
    );
  }

  // =====================================================================
  // Publiek
  // =====================================================================
  on('GET', 'info', () => {
    const s = getSettings(db);
    return {
      salon_name: s.salon_name, address: s.address, phone: s.phone,
      opening_hours: s.opening_hours, max_days_ahead: s.max_days_ahead, today: now().date,
      services: activeServices().map(({ id, name, category, duration_min, price_cents, description }) => ({
        id, name, category, duration_min, price_cents, description,
      })),
      staff: (() => {
        const today = now().date;
        const get = workGetter(today, addDays(today, 27));
        return activeStaff().map(({ id, name, color }) => {
          const wd = new Set();
          for (let i = 0; i < 28; i++) { const d = addDays(today, i); if (get(id, d).length) wd.add(new Date(`${d}T12:00:00Z`).getUTCDay()); }
          return { id, name, color, work_days: [...wd].sort().join(',') };
        });
      })(),
    };
  });

  const svcFromQuery = (id) => {
    const svc = service(id);
    if (!svc || !svc.active) throw bad('Onbekende behandeling');
    return svc;
  };

  on('GET', 'slots', ({ q }) => {
    const date = q.get('date');
    if (!isValidDate(date)) throw bad('Ongeldige datum');
    const svc = svcFromQuery(q.get('service_id'));
    const slots = onlineSlots(getBusy, getSettings(db), { date, service: svc, staffList: staffFor(q.get('staff_id')), now: now(), getWork: workGetter(date, date) });
    return { date, slots };
  });

  on('GET', 'days', ({ q }) => {
    const from = q.get('from');
    if (!isValidDate(from)) throw bad('Ongeldige datum');
    const svc = svcFromQuery(q.get('service_id'));
    const days = Math.min(Number(q.get('days')) || 42, 92);
    const staffList = staffFor(q.get('staff_id'));
    const settings = getSettings(db);
    const n = now();
    const available = [];
    const getWork = workGetter(from, addDays(from, days - 1));
    for (let i = 0; i < days; i++) {
      const d = addDays(from, i);
      if (onlineSlots(getBusy, settings, { date: d, service: svc, staffList, now: n, getWork }).length) available.push(d);
    }
    return { available };
  });

  const publicAppt = (a) => ({
    date: a.date, start: a.start, end: a.end, service_name: a.service_name, price_cents: a.price_cents,
    staff_name: a.staff_name, customer_name: a.customer_name, status: a.status,
  });

  on('POST', 'bookings', ({ b }) => {
    const first_name = str(b.first_name, 80);
    const last_name = str(b.last_name, 80);
    const email = str(b.email, 160).toLowerCase();
    const phone = str(b.phone, 40);
    const notes = str(b.notes, 1000);
    if (!first_name) throw bad('Vul je voornaam in');
    if (!isEmail(email)) throw bad('Vul een geldig e-mailadres in');
    if (phone.replace(/\D/g, '').length < 8) throw bad('Vul een geldig telefoonnummer in');
    if (!isValidDate(b.date) || !isTime(b.time)) throw bad('Kies een datum en tijd');
    const svc = svcFromQuery(b.service_id);

    const result = tx(db, () => {
      // Opnieuw controleren binnen de transactie: is het slot nog vrij?
      const slots = onlineSlots(getBusy, getSettings(db), { date: b.date, service: svc, staffList: staffFor(b.staff_id), now: now(), getWork: workGetter(b.date, b.date) });
      const slot = slots.find((s) => s.time === b.time);
      if (!slot) throw new HttpError(409, 'Dit tijdstip is helaas net bezet. Kies een ander moment.');

      // Geen voorkeur: kies de medewerker met de minste afspraken die dag
      let staffId = slot.staff_ids[0];
      if (!b.staff_id && slot.staff_ids.length > 1) {
        const count = db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE staff_id = ? AND date = ? AND status = 'booked'");
        staffId = slot.staff_ids
          .map((id) => ({ id, n: count.get(id, b.date).n }))
          .sort((x, y) => x.n - y.n || x.id - y.id)[0].id;
      }
      const customerId = findOrCreateCustomer({ first_name, last_name, email, phone });
      const token = randomToken();
      const id = db.prepare(
        `INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, notes, source, token, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'online', ?, ?)`
      ).run(customerId, staffId, svc.id, b.date, slot.minutes, slot.minutes + svc.duration_min, notes, token, stamp()).lastInsertRowid;
      return { id: Number(id), token };
    });
    return created({ token: result.token, appointment: publicAppt(getAppt(result.id)) });
  });

  const byToken = (token) => {
    const row = db.prepare('SELECT id FROM appointments WHERE token = ?').get(String(token));
    if (!row) throw notFound('Afspraak');
    return getAppt(row.id);
  };
  const canCancel = (a) => {
    const n = now();
    const s = getSettings(db);
    if (a.status !== 'booked' || a.sale_id) return false;
    if (a.date < n.date) return false;
    return !(a.date === n.date && a.start_min - n.minutes < s.min_notice_min);
  };

  on('GET', 'bookings/([^/]+)', ({ m }) => {
    const a = byToken(decodeURIComponent(m[1]));
    return { appointment: publicAppt(a), can_cancel: canCancel(a), phone: getSettings(db).phone };
  });

  on('POST', 'bookings/([^/]+)/cancel', ({ m }) => {
    const a = byToken(decodeURIComponent(m[1]));
    if (!canCancel(a)) throw bad('Deze afspraak kan niet meer online worden geannuleerd. Bel de salon.');
    db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(a.id);
    return { ok: true };
  });

  // =====================================================================
  // Admin: agenda, klanten, behandelingen, medewerkers, instellingen
  // =====================================================================
  const admin = (method, pattern, fn) => on(method, `admin/${pattern}`, fn, { admin: true });

  admin('GET', 'bootstrap', () => ({
    settings: getSettings(db),
    today: now().date,
    staff: db.prepare('SELECT * FROM staff ORDER BY sort, id').all(),
    services: db.prepare('SELECT * FROM services ORDER BY sort, id').all(),
    products: db.prepare('SELECT * FROM products ORDER BY sort, id').all(),
  }));

  admin('GET', 'calendar', ({ q }) => {
    const from = q.get('from');
    const days = Math.min(Math.max(Number(q.get('days')) || 1, 1), 31);
    if (!isValidDate(from)) throw bad('Ongeldige datum');
    const to = addDays(from, days - 1);
    const rows = db.prepare(`${APPT_SELECT} WHERE a.date BETWEEN ? AND ? AND a.status = 'booked' ORDER BY a.date, a.start_min`).all(from, to);
    // Rooster per dag per medewerker: werktijden (rooster min afwezigheid) en afwezigheden
    const { shifts, absences } = loadRoster(db, from, to);
    const roster = {};
    for (const st of db.prepare('SELECT id FROM staff').all()) {
      roster[st.id] = {};
      for (let i = 0; i < days; i++) {
        const d = addDays(from, i);
        const day = dayFor(shifts, absences, st.id, d);
        roster[st.id][d] = {
          scheduled: day.shifts.length > 0,
          work: day.work,
          absences: day.absences.map((a) => ({ id: a.id, description: a.description, all_day: a.all_day, company: a.staff_id === null, start_min: a.start_min, end_min: a.end_min })),
        };
      }
    }
    return { from, to, appointments: rows.map(presentAppt), roster };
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
      duration = existing && b.service_id === undefined ? existing.end_min - existing.start_min : svc?.duration_min;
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
      throw new HttpError(409, `Overlapt met ${c.customer_name || 'een afspraak'} (${c.start}–${c.end}). Toch opslaan?`);
    }
  }

  function customerFromBody(b) {
    if (b.customer_id) {
      const c = db.prepare('SELECT id FROM customers WHERE id = ?').get(Number(b.customer_id));
      if (!c) throw notFound('Klant');
      return c.id;
    }
    if (b.customer) {
      const first_name = str(b.customer.first_name, 80);
      if (!first_name) throw bad('Vul de voornaam van de klant in');
      const email = str(b.customer.email, 160).toLowerCase();
      if (email && !isEmail(email)) throw bad('Ongeldig e-mailadres');
      return findOrCreateCustomer({ first_name, last_name: str(b.customer.last_name, 80), email, phone: str(b.customer.phone, 40) });
    }
    return null; // afspraak zonder klant (bv. blokkade / pauze)
  }

  admin('POST', 'appointments', ({ b }) => {
    const id = tx(db, () => {
      const v = readApptInput(b);
      checkConflict(v.staff.id, v.date, v.start_min, v.end_min, null, b.allow_overlap);
      const customerId = customerFromBody(b);
      return db.prepare(
        `INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, notes, source, token, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'salon', ?, ?)`
      ).run(customerId, v.staff.id, v.svc?.id ?? null, v.date, v.start_min, v.end_min, v.notes, randomToken(), stamp()).lastInsertRowid;
    });
    return created(getAppt(id));
  });

  admin('PUT', 'appointments/(\\d+)', ({ b, m }) => {
    tx(db, () => {
      const existing = getAppt(m[1]);
      if (!existing) throw notFound('Afspraak');
      const v = readApptInput(b, existing);
      checkConflict(v.staff.id, v.date, v.start_min, v.end_min, existing.id, b.allow_overlap);
      const customerId = b.customer_id !== undefined || b.customer ? customerFromBody(b) : existing.customer_id;
      db.prepare(
        `UPDATE appointments SET customer_id = ?, staff_id = ?, service_id = ?, date = ?, start_min = ?, end_min = ?, notes = ?
         WHERE id = ?`
      ).run(customerId, v.staff.id, v.svc?.id ?? null, v.date, v.start_min, v.end_min, v.notes, existing.id);
    });
    return getAppt(m[1]);
  });

  admin('DELETE', 'appointments/(\\d+)', ({ m }) => {
    const a = getAppt(m[1]);
    if (!a) throw notFound('Afspraak');
    if (a.sale_id) throw bad('Deze afspraak is al afgerekend en kan niet geannuleerd worden');
    db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(a.id);
    return { ok: true };
  });

  // Klanten
  admin('GET', 'customers', ({ q }) => {
    const term = `%${str(q.get('q') || '', 80)}%`;
    return db.prepare(
      `SELECT c.*,
         (SELECT COUNT(*) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked') AS visits,
         (SELECT MAX(date) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked') AS last_visit
       FROM customers c
       WHERE (first_name || ' ' || last_name) LIKE ? OR email LIKE ? OR phone LIKE ?
       ORDER BY first_name, last_name LIMIT 50`
    ).all(term, term, term);
  });

  admin('GET', 'customers/(\\d+)', ({ m }) => {
    const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(m[1]));
    if (!c) throw notFound('Klant');
    const history = db.prepare(`${APPT_SELECT} WHERE a.customer_id = ? ORDER BY a.date DESC, a.start_min DESC LIMIT 100`).all(c.id).map(presentAppt);
    const sales = db.prepare('SELECT id, number, date, total_cents, credit_of FROM sales WHERE customer_id = ? ORDER BY id DESC LIMIT 100').all(c.id);
    const spent = sales.reduce((s, x) => s + x.total_cents, 0);
    return { ...c, history, sales, spent_cents: spent };
  });

  admin('PUT', 'customers/(\\d+)', ({ b, m }) => {
    const first_name = str(b.first_name, 80);
    if (!first_name) throw bad('Voornaam is verplicht');
    const email = str(b.email, 160).toLowerCase();
    if (email && !isEmail(email)) throw bad('Ongeldig e-mailadres');
    const r = db.prepare('UPDATE customers SET first_name = ?, last_name = ?, email = ?, phone = ?, notes = ? WHERE id = ?')
      .run(first_name, str(b.last_name, 80), email, str(b.phone, 40), str(b.notes, 2000), Number(m[1]));
    if (!r.changes) throw notFound('Klant');
    return { ok: true };
  });

  // Behandelingen
  const vatRate = (v, fallback) => {
    const n = v === undefined ? fallback : Number(v);
    if (!VAT_RATES.includes(n)) throw bad(`Btw-tarief moet ${VAT_RATES.join(', ')} zijn`);
    return n;
  };

  function readService(b = {}) {
    const name = str(b.name, 120);
    if (!name) throw bad('Naam is verplicht');
    const duration_min = Number(b.duration_min);
    if (!Number.isInteger(duration_min) || duration_min < 5 || duration_min > 600) throw bad('Duur moet tussen 5 en 600 minuten zijn');
    const price_cents = Math.round(Number(b.price_cents));
    if (!Number.isFinite(price_cents) || price_cents < 0) throw bad('Ongeldige prijs');
    return {
      name, category: str(b.category, 60) || 'Overig', duration_min, price_cents,
      description: str(b.description, 500), active: b.active === false ? 0 : 1, sort: Number(b.sort) || 0,
      vat_rate: vatRate(b.vat_rate, 9),
    };
  }
  admin('POST', 'services', ({ b }) => {
    const v = readService(b);
    const id = db.prepare('INSERT INTO services (name, category, duration_min, price_cents, description, active, sort, vat_rate) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(v.name, v.category, v.duration_min, v.price_cents, v.description, v.active, v.sort, v.vat_rate).lastInsertRowid;
    return created(service(id));
  });
  admin('PUT', 'services/(\\d+)', ({ b, m }) => {
    const v = readService(b);
    const r = db.prepare('UPDATE services SET name = ?, category = ?, duration_min = ?, price_cents = ?, description = ?, active = ?, sort = ?, vat_rate = ? WHERE id = ?')
      .run(v.name, v.category, v.duration_min, v.price_cents, v.description, v.active, v.sort, v.vat_rate, Number(m[1]));
    if (!r.changes) throw notFound('Behandeling');
    return service(m[1]);
  });

  // Medewerkers
  function readStaff(b = {}) {
    const name = str(b.name, 80);
    if (!name) throw bad('Naam is verplicht');
    const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#7c6a5a';
    const days = Array.isArray(b.work_days) ? b.work_days : String(b.work_days ?? '').split(',');
    const work_days = [...new Set(days.map(Number).filter((d) => d >= 0 && d <= 6))].sort().join(',');
    return { name, color, work_days, active: b.active === false ? 0 : 1, sort: Number(b.sort) || 0 };
  }
  admin('POST', 'staff', ({ b }) => {
    const v = readStaff(b);
    const id = db.prepare('INSERT INTO staff (name, color, work_days, active, sort) VALUES (?, ?, ?, ?, ?)')
      .run(v.name, v.color, v.work_days, v.active, v.sort).lastInsertRowid;
    // Werkdagen meegegeven? Dan meteen een wekelijks rooster met de openingstijden
    if (b.work_days !== undefined && v.work_days) {
      const ins = db.prepare('INSERT INTO shifts (staff_id, start_date, repeat, end_date, times) VALUES (?, ?, ?, ?, ?)');
      for (const x of shiftsFromWorkDays([{ id, work_days: v.work_days }], getSettings(db).opening_hours, now().date)) ins.run(x.staff_id, x.start_date, x.repeat, x.end_date, x.times);
    }
    return created(staffMember(id));
  });
  /**
   * Medewerker verwijderen. Zonder afspraken of bonnen: echt weg, met rooster en afwezigheden.
   * Wel historie: op inactief, rooster stopt vandaag, zodat agenda en bonnen blijven kloppen.
   */
  admin('DELETE', 'staff/(\\d+)', ({ m }) => {
    const st = staffMember(m[1]);
    if (!st) throw notFound('Medewerker');
    const today = now().date;
    const future = db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE staff_id = ? AND status = 'booked' AND date >= ? AND customer_id IS NOT NULL").get(st.id, today).n;
    if (future) throw bad(`${st.name} heeft nog ${future} afspra${future === 1 ? 'ak' : 'ken'} vanaf vandaag. Verzet of annuleer die eerst.`);
    const history = db.prepare('SELECT COUNT(*) AS n FROM appointments WHERE staff_id = ? AND (customer_id IS NOT NULL OR date < ?)').get(st.id, today).n
      + db.prepare('SELECT COUNT(*) AS n FROM sale_lines WHERE staff_id = ?').get(st.id).n;
    return tx(db, () => {
      if (!history) {
        db.prepare('DELETE FROM appointments WHERE staff_id = ?').run(st.id); // alleen toekomstige blokkades
        db.prepare('DELETE FROM shifts WHERE staff_id = ?').run(st.id);
        db.prepare('DELETE FROM absences WHERE staff_id = ?').run(st.id);
        db.prepare('DELETE FROM staff WHERE id = ?').run(st.id);
        return { deleted: true };
      }
      db.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(st.id);
      db.prepare('DELETE FROM shifts WHERE staff_id = ? AND start_date >= ?').run(st.id, today);
      db.prepare('UPDATE shifts SET end_date = ? WHERE staff_id = ? AND (end_date IS NULL OR end_date >= ?)').run(addDays(today, -1), st.id, today);
      db.prepare("DELETE FROM appointments WHERE staff_id = ? AND date >= ? AND customer_id IS NULL").run(st.id, today);
      return { deleted: false, deactivated: true };
    });
  });
  admin('PUT', 'staff/(\\d+)', ({ b, m }) => {
    const v = readStaff(b);
    if (b.work_days === undefined) v.work_days = staffMember(m[1])?.work_days ?? ''; // werkdagen staan nu in het rooster
    const r = db.prepare('UPDATE staff SET name = ?, color = ?, work_days = ?, active = ?, sort = ? WHERE id = ?')
      .run(v.name, v.color, v.work_days, v.active, v.sort, Number(m[1]));
    if (!r.changes) throw notFound('Medewerker');
    return staffMember(m[1]);
  });

  // ---------- Rooster ----------
  const shiftById = (id) => db.prepare('SELECT * FROM shifts WHERE id = ?').get(Number(id));
  const presentShift = (s) => ({ ...s, times: parseTimes(s.times) });
  const repeatOf = (r) => (r in REPEATS ? r : 'none');
  const tryClean = (times) => { try { return cleanTimes(times); } catch (e) { throw bad(e.message); } };
  function readShift(b, date) {
    const times = JSON.stringify(tryClean(b.times));
    const repeat = repeatOf(b.repeat);
    const end_date = repeat !== 'none' && b.end_date ? String(b.end_date) : null;
    if (end_date && (!isValidDate(end_date) || end_date < date)) throw bad('De einddatum moet op of na de begindatum liggen');
    return { times, repeat, end_date };
  }
  const insertShift = (staffId, date, v) =>
    db.prepare('INSERT INTO shifts (staff_id, start_date, repeat, end_date, times) VALUES (?, ?, ?, ?, ?)')
      .run(staffId, date, v.repeat, v.end_date, v.times).lastInsertRowid;
  const skipDate = (s, date) => db.prepare('UPDATE shifts SET skip_dates = ? WHERE id = ?').run([...new Set([...skipList(s), date])].sort().join(','), s.id);

  /** Weekoverzicht: per medewerker per dag de tijdblokken en afwezigheden, plus uren per medewerker */
  admin('GET', 'roster', ({ q }) => {
    const from = q.get('from');
    if (!isValidDate(from)) throw bad('Ongeldige datum');
    const days = Math.min(Math.max(Number(q.get('days')) || 7, 1), 42);
    const to = addDays(from, days - 1);
    const { shifts, absences } = loadRoster(db, from, to);
    const staff = db.prepare('SELECT id, name, color, active FROM staff ORDER BY sort, id').all();
    const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
    const out = staff.map((s) => {
      let planned = 0, worked = 0;
      const perDay = {};
      for (const d of dates) {
        const day = dayFor(shifts, absences, s.id, d);
        planned += minutesOf(mergeRanges(day.shifts));
        worked += minutesOf(day.work);
        perDay[d] = {
          shifts: day.shifts.map((x) => ({ ...x, start: toHHMM(x.start_min), end: toHHMM(x.end_min) })),
          absences: day.absences.map((x) => ({ ...x, start: toHHMM(x.start_min), end: x.end_min === 1440 ? '24:00' : toHHMM(x.end_min) })),
        };
      }
      return { ...s, planned_min: planned, work_min: worked, days: perDay };
    });
    return { from, to, dates, staff: out, shifts: shifts.map(presentShift) };
  });

  admin('POST', 'shifts', ({ b }) => {
    const st = staffMember(b.staff_id);
    if (!st) throw bad('Kies een medewerker');
    if (!isValidDate(b.date)) throw bad('Ongeldige datum');
    const id = insertShift(st.id, b.date, readShift(b, b.date));
    return created(presentShift(shiftById(id)));
  });

  /**
   * Roosterregel wijzigen vanaf een bepaalde dag. scope:
   *  'one'    alleen deze dag (de reeks slaat de dag over; er komt een losse regel voor in de plaats)
   *  'future' deze en volgende (de reeks stopt de dag ervoor; er begint een nieuwe reeks)
   */
  admin('PUT', 'shifts/(\\d+)', ({ b, m }) => {
    const s = shiftById(m[1]);
    if (!s) throw notFound('Roosterregel');
    const date = b.date || s.start_date;
    if (!isValidDate(date) || !occursOn(s, date)) throw bad('Deze roosterregel valt niet op die dag');
    const scope = s.repeat === 'none' ? 'future' : b.scope === 'one' ? 'one' : 'future';
    const v = readShift(scope === 'one' ? { ...b, repeat: 'none' } : b, date);
    return tx(db, () => {
      if (scope === 'one') {
        skipDate(s, date);
        return presentShift(shiftById(insertShift(s.staff_id, date, v)));
      }
      if (date === s.start_date) {
        db.prepare('UPDATE shifts SET repeat = ?, end_date = ?, times = ?, skip_dates = ? WHERE id = ?')
          .run(v.repeat, v.end_date, v.times, skipList(s).filter((d) => d > date && (!v.end_date || d <= v.end_date)).join(','), s.id);
        return presentShift(shiftById(s.id));
      }
      db.prepare('UPDATE shifts SET end_date = ? WHERE id = ?').run(addDays(date, -1), s.id);
      return presentShift(shiftById(insertShift(s.staff_id, date, v)));
    });
  });

  admin('DELETE', 'shifts/(\\d+)', ({ q, m }) => {
    const s = shiftById(m[1]);
    if (!s) throw notFound('Roosterregel');
    const date = q.get('date') || s.start_date;
    const scope = q.get('scope') === 'one' && s.repeat !== 'none' ? 'one' : 'future';
    if (scope === 'one') skipDate(s, date);
    else if (date <= s.start_date) db.prepare('DELETE FROM shifts WHERE id = ?').run(s.id);
    else db.prepare('UPDATE shifts SET end_date = ? WHERE id = ?').run(addDays(date, -1), s.id);
    return { ok: true };
  });

  // ---------- Afwezigheden ----------
  const absenceById = (id) => db.prepare('SELECT * FROM absences WHERE id = ?').get(Number(id));
  const presentAbsence = (a) => {
    const st = a.staff_id ? staffMember(a.staff_id) : null;
    return { ...a, all_day: !!a.all_day, start: toHHMM(a.start_min), end: a.end_min === 1440 ? '24:00' : toHHMM(a.end_min), staff_name: st ? st.name : null };
  };
  function readAbsence(b) {
    const description = str(b.description, 120);
    if (!description) throw bad('Omschrijving is verplicht');
    const start_date = b.start_date, end_date = b.end_date || b.start_date;
    if (!isValidDate(start_date) || !isValidDate(end_date)) throw bad('Ongeldige datum');
    const all_day = b.all_day === false ? 0 : 1;
    let start_min = 0, end_min = 1440;
    if (!all_day) {
      if (!isTime(b.start) || !isTime(b.end)) throw bad('Vul een begin- en eindtijd in');
      start_min = toMin(b.start); end_min = toMin(b.end);
    }
    if (end_date < start_date || (end_date === start_date && end_min <= start_min)) throw bad('Het einde moet na het begin liggen');
    let staff_id = null;
    if (b.staff_id) {
      const st = staffMember(b.staff_id);
      if (!st) throw bad('Onbekende medewerker');
      staff_id = st.id;
    }
    return { staff_id, description, start_date, end_date, all_day, start_min, end_min };
  }
  admin('GET', 'absences', ({ q }) => {
    const past = q.get('past') === '1';
    const today = now().date;
    const rows = past
      ? db.prepare('SELECT * FROM absences WHERE end_date < ? ORDER BY start_date DESC LIMIT 200').all(today)
      : db.prepare('SELECT * FROM absences WHERE end_date >= ? ORDER BY start_date, start_min').all(today);
    return rows.map(presentAbsence);
  });
  admin('POST', 'absences', ({ b }) => {
    const v = readAbsence(b);
    const id = db.prepare('INSERT INTO absences (staff_id, description, start_date, end_date, all_day, start_min, end_min) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(v.staff_id, v.description, v.start_date, v.end_date, v.all_day, v.start_min, v.end_min).lastInsertRowid;
    return created(presentAbsence(absenceById(id)));
  });
  admin('PUT', 'absences/(\\d+)', ({ b, m }) => {
    const v = readAbsence(b);
    const r = db.prepare('UPDATE absences SET staff_id = ?, description = ?, start_date = ?, end_date = ?, all_day = ?, start_min = ?, end_min = ? WHERE id = ?')
      .run(v.staff_id, v.description, v.start_date, v.end_date, v.all_day, v.start_min, v.end_min, Number(m[1]));
    if (!r.changes) throw notFound('Afwezigheid');
    return presentAbsence(absenceById(m[1]));
  });
  admin('DELETE', 'absences/(\\d+)', ({ m }) => {
    const r = db.prepare('DELETE FROM absences WHERE id = ?').run(Number(m[1]));
    if (!r.changes) throw notFound('Afwezigheid');
    return { ok: true };
  });
  /** Nederlandse feestdagen van een jaar toevoegen als afwezigheid voor het hele bedrijf */
  admin('POST', 'absences/holidays', ({ b }) => {
    const year = Number(b.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw bad('Ongeldig jaar');
    const include = new Set(Array.isArray(b.include) ? b.include : []);
    const list = dutchHolidays(year).filter((h) => !h.optional || include.has(h.name));
    let added = 0;
    for (const h of list) {
      const exists = db.prepare('SELECT 1 FROM absences WHERE staff_id IS NULL AND start_date = ? AND description = ?').get(h.date, h.name);
      if (exists) continue;
      db.prepare('INSERT INTO absences (staff_id, description, start_date, end_date, all_day, start_min, end_min) VALUES (NULL, ?, ?, ?, 1, 0, 1440)').run(h.name, h.date, h.date);
      added++;
    }
    return { added, holidays: list };
  });

  // Instellingen
  admin('PUT', 'settings', ({ b }) => {
    const patch = {};
    for (const k of ['salon_name', 'address', 'phone', 'kvk_number', 'vat_number', 'receipt_footer']) {
      if (k in b) patch[k] = str(b[k], 300);
    }
    for (const k of ['slot_step_min', 'min_notice_min', 'max_days_ahead', 'cash_float_cents']) {
      if (!(k in b)) continue;
      const n = Number(b[k]);
      if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw bad(`Ongeldige waarde voor ${k}`);
      if (k === 'slot_step_min' && ![5, 10, 15, 20, 30, 60].includes(n)) throw bad('Stapgrootte moet 5, 10, 15, 20, 30 of 60 zijn');
      patch[k] = n;
    }
    if (b.opening_hours) {
      const oh = {};
      for (let d = 0; d <= 6; d++) {
        const h = b.opening_hours[d];
        if (!h) { oh[d] = null; continue; }
        if (!isTime(h.open) || !isTime(h.close) || toMin(h.open) >= toMin(h.close)) throw bad('Ongeldige openingstijden');
        oh[d] = { open: h.open, close: h.close };
      }
      patch.opening_hours = oh;
    }
    setSettings(db, patch);
    return getSettings(db);
  });

  // =====================================================================
  // Kassa: producten, voorraad
  // =====================================================================
  function readProduct(b = {}) {
    const name = str(b.name, 120);
    if (!name) throw bad('Naam is verplicht');
    const price_cents = Math.round(Number(b.price_cents));
    if (!isCents(price_cents) || price_cents < 0) throw bad('Ongeldige verkoopprijs');
    let purchase = b.purchase_price_cents;
    if (purchase === '' || purchase === undefined) purchase = null;
    if (purchase !== null) {
      purchase = Math.round(Number(purchase));
      if (!isCents(purchase) || purchase < 0) throw bad('Ongeldige inkoopprijs');
    }
    return {
      sku: str(b.sku, 60), name, category: str(b.category, 60) || 'Overig', size: str(b.size, 40),
      purchase_price_cents: purchase, price_cents, vat_rate: vatRate(b.vat_rate, 21),
      barcode: str(b.barcode, 60), active: b.active === false ? 0 : 1, sort: Number(b.sort) || 0,
    };
  }
  const PRODUCT_COLS = ['sku', 'name', 'category', 'size', 'purchase_price_cents', 'price_cents', 'vat_rate', 'barcode', 'active', 'sort'];
  const insertProduct = (v, stock) => Number(db.prepare(
    `INSERT INTO products (${PRODUCT_COLS.join(', ')}, stock) VALUES (${PRODUCT_COLS.map(() => '?').join(', ')}, ?)`
  ).run(...PRODUCT_COLS.map((k) => v[k]), stock).lastInsertRowid);
  const updateProduct = (id, v) => db.prepare(
    `UPDATE products SET ${PRODUCT_COLS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`
  ).run(...PRODUCT_COLS.map((k) => v[k]), Number(id));
  const logMove = (productId, delta, reason, ts, importId = null) =>
    db.prepare('INSERT INTO stock_moves (product_id, delta, reason, created_at, import_id) VALUES (?, ?, ?, ?, ?)').run(productId, delta, reason, ts, importId);

  admin('GET', 'products', () => db.prepare('SELECT * FROM products ORDER BY sort, id').all());
  admin('POST', 'products', ({ b }) => {
    const v = readProduct(b);
    const stock = Number.isInteger(Number(b.stock)) ? Number(b.stock) : 0;
    const id = tx(db, () => {
      const id = insertProduct(v, stock);
      if (stock) logMove(id, stock, 'Beginvoorraad', stamp());
      return id;
    });
    return created(product(id));
  });
  admin('PUT', 'products/(\\d+)', ({ b, m }) => {
    const v = readProduct(b);
    const r = updateProduct(m[1], v);
    if (!r.changes) throw notFound('Product');
    return product(m[1]);
  });

  // Import uit Excel: producten toevoegen of bijwerken. Met dry_run alleen een voorbeeld.
  admin('POST', 'products/import', ({ b }) => {
    const rows = Array.isArray(b.rows) ? b.rows : [];
    if (!rows.length) throw bad('Geen producten om te importeren');
    if (rows.length > 5000) throw bad('Maximaal 5000 producten per keer');
    const mode = b.stock_mode === 'add' ? 'add' : 'set';
    const all = db.prepare('SELECT * FROM products').all();
    const low = (x) => String(x || '').trim().toLowerCase();
    const findExisting = (r) =>
      (r.sku && all.find((p) => p.sku && low(p.sku) === low(r.sku))) ||
      (r.barcode && all.find((p) => p.barcode && p.barcode === r.barcode)) ||
      (!r.sku && all.find((p) => low(p.name) === low(r.name) && low(p.size) === low(r.size))) ||
      null;

    const seen = new Map();
    const plan = rows.map((raw, i) => {
      const rowNo = Number(raw.row) || i + 1;
      const r = {
        sku: str(raw.sku, 60), barcode: str(raw.barcode, 60), name: str(raw.name, 120), category: str(raw.category, 60),
        size: str(raw.size, 40),
        purchase_price_cents: raw.purchase_price_cents ?? null, price_cents: raw.price_cents ?? null,
        vat_rate: raw.vat_rate ?? null, stock: raw.stock ?? null,
      };
      const fail = (msg) => { throw bad(`Rij ${rowNo}: ${msg}`); };
      if (!r.name) fail('productnaam ontbreekt');
      // Zonder verkoopprijs (bv. een pakbon): bestaande producten houden hun prijs,
      // nieuwe producten worden aangemaakt maar staan nog niet in de kassa.
      if (r.price_cents !== null && (!isCents(r.price_cents) || r.price_cents < 0)) fail('verkoopprijs ongeldig');
      if (r.purchase_price_cents !== null && (!isCents(r.purchase_price_cents) || r.purchase_price_cents < 0)) fail('inkoopprijs ongeldig');
      if (r.vat_rate !== null && !VAT_RATES.includes(r.vat_rate)) fail('btw moet 0, 9 of 21 zijn');
      if (r.stock !== null && (!Number.isInteger(r.stock) || Math.abs(r.stock) > 100000)) fail('voorraad ongeldig');
      const key = r.sku ? `sku:${low(r.sku)}` : `name:${low(r.name)}|${low(r.size)}`;
      if (seen.has(key)) fail(`staat dubbel in het bestand (ook rij ${seen.get(key)})`);
      seen.set(key, rowNo);

      const ex = findExisting(r);
      if (!ex) {
        const noPrice = r.price_cents === null;
        const v = { ...r, price_cents: r.price_cents ?? 0, category: r.category || 'Overig', vat_rate: r.vat_rate ?? 21, active: noPrice ? 0 : 1, sort: 0 };
        return { row: rowNo, action: 'new', name: r.name, v, stock_from: 0, stock_to: r.stock ?? 0, ...(noPrice ? { no_price: true } : {}) };
      }
      // Pakbon (foto): bij bestaande producten alleen de voorraad, de omschrijving op de bon is vaak anders
      if (b.source === 'foto') Object.assign(r, { sku: '', name: ex.name, category: '', size: '', purchase_price_cents: null, price_cents: null, vat_rate: null, barcode: '' });
      // Lege cellen laten bestaande gegevens staan
      const v = {
        sku: r.sku || ex.sku, name: r.name, category: r.category || ex.category, size: r.size || ex.size,
        purchase_price_cents: r.purchase_price_cents ?? ex.purchase_price_cents, price_cents: r.price_cents ?? ex.price_cents,
        vat_rate: r.vat_rate ?? ex.vat_rate, barcode: r.barcode || ex.barcode, active: ex.active, sort: ex.sort,
      };
      const labels = { sku: 'artikelnr', name: 'naam', category: 'lijn', size: 'inhoud', purchase_price_cents: 'inkoop', price_cents: 'verkoop', vat_rate: 'btw', barcode: 'barcode' };
      const changes = Object.keys(labels).filter((k) => (v[k] ?? null) !== (ex[k] ?? null)).map((k) => labels[k]);
      const stockTo = r.stock === null ? ex.stock : mode === 'add' ? ex.stock + r.stock : r.stock;
      if (stockTo !== ex.stock) changes.push('voorraad');
      return { row: rowNo, action: changes.length ? 'update' : 'same', product_id: ex.id, name: r.name, v, changes, stock_from: ex.stock, stock_to: stockTo };
    });

    const summary = {
      created: plan.filter((p) => p.action === 'new').length,
      updated: plan.filter((p) => p.action === 'update').length,
      unchanged: plan.filter((p) => p.action === 'same').length,
    };
    const out = plan.map(({ v, ...p }) => p);
    if (b.dry_run) return { dry_run: true, stock_mode: mode, summary, rows: out };

    const importId = tx(db, () => {
      const ts = stamp();
      const src = { excel: 'Excel', pdf: 'pdf', foto: 'pakbon' }[b.source] || 'Excel';
      const reason = mode === 'add' ? `Import ${src} (levering)` : `Import ${src} (telling)`;
      const importId = Number(db.prepare('INSERT INTO imports (created_at, source, file_name, stock_mode, created, updated) VALUES (?, ?, ?, ?, ?, ?)')
        .run(ts, ['excel', 'pdf', 'foto'].includes(b.source) ? b.source : 'excel', str(b.file_name, 200), mode, summary.created, summary.updated).lastInsertRowid);
      const item = db.prepare('INSERT INTO import_items (import_id, product_id, action, before, stock_delta) VALUES (?, ?, ?, ?, ?)');
      for (const p of plan) {
        if (p.action === 'new') {
          const id = insertProduct(p.v, p.stock_to);
          if (p.stock_to) logMove(id, p.stock_to, reason, ts, importId);
          item.run(importId, id, 'new', null, p.stock_to);
        } else if (p.action === 'update') {
          const ex = product(p.product_id);
          updateProduct(p.product_id, p.v);
          const delta = p.stock_to - p.stock_from;
          if (delta) {
            db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(p.stock_to, p.product_id);
            logMove(p.product_id, delta, reason, ts, importId);
          }
          item.run(importId, p.product_id, 'update', JSON.stringify(Object.fromEntries(PRODUCT_COLS.map((k) => [k, ex[k]]))), delta);
        }
      }
      return importId;
    });
    return { dry_run: false, stock_mode: mode, summary, rows: out, import_id: importId };
  });

  // Importgeschiedenis en terugdraaien
  const presentImport = (r) => ({ ...r, undone: !!r.undone_at });
  admin('GET', 'imports', () => db.prepare('SELECT * FROM imports ORDER BY id DESC LIMIT 50').all().map(presentImport));
  /**
   * Een import terugdraaien: nieuwe producten weg, bestaande producten terug naar hoe ze waren,
   * voorraad min wat de import erbij deed. Wat sindsdien verkocht of aangepast is, blijft kloppen:
   * een verkocht nieuw product blijft bestaan (uit de kassa), alleen de voorraad van de import gaat eraf.
   */
  admin('POST', 'imports/(\\d+)/undo', ({ m }) => {
    const imp = db.prepare('SELECT * FROM imports WHERE id = ?').get(Number(m[1]));
    if (!imp) throw notFound('Import');
    if (imp.undone_at) throw bad('Deze import is al teruggedraaid');
    const items = db.prepare('SELECT * FROM import_items WHERE import_id = ?').all(imp.id);
    // Een latere import die dezelfde producten raakte moet eerst terug, anders klopt het "voor" niet meer
    const later = db.prepare(`SELECT i.id, i.created_at, i.file_name FROM imports i JOIN import_items it ON it.import_id = i.id
      WHERE i.id > ? AND i.undone_at IS NULL AND it.product_id IN (SELECT product_id FROM import_items WHERE import_id = ?) ORDER BY i.id DESC LIMIT 1`).get(imp.id, imp.id);
    if (later) throw bad(`Draai eerst de latere import van ${later.created_at.slice(0, 16)}${later.file_name ? ` (${later.file_name})` : ''} terug: die raakte dezelfde producten.`);
    const ts = stamp();
    const kept = [];
    let removed = 0, restored = 0;
    tx(db, () => {
      for (const it of items) {
        const p = product(it.product_id);
        if (!p) continue;
        // Andere mutaties dan imports (en het terugdraaien daarvan): verkoop, telling, correctie
        const otherMoves = db.prepare('SELECT COUNT(*) AS n FROM stock_moves WHERE product_id = ? AND (import_id IS NULL OR (import_id != ? AND import_id NOT IN (SELECT id FROM imports WHERE undone_at IS NOT NULL)))').get(p.id, imp.id).n;
        const sold = db.prepare("SELECT COUNT(*) AS n FROM sale_lines WHERE kind = 'product' AND ref_id = ?").get(p.id).n;
        if (it.action === 'new') {
          if (!otherMoves && !sold) {
            db.prepare('DELETE FROM stock_moves WHERE product_id = ?').run(p.id);
            db.prepare('DELETE FROM products WHERE id = ?').run(p.id);
            removed++;
            continue;
          }
          // Al verkocht of geteld: laten staan, uit de kassa, voorraad van de import eraf
          db.prepare('UPDATE products SET active = 0, stock = stock - ? WHERE id = ?').run(it.stock_delta, p.id);
          if (it.stock_delta) logMove(p.id, -it.stock_delta, 'Import teruggedraaid', ts, imp.id);
          kept.push(p.name);
          continue;
        }
        const before = JSON.parse(it.before || '{}');
        updateProduct(p.id, { ...p, ...before });
        if (it.stock_delta) {
          db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(it.stock_delta, p.id);
          logMove(p.id, -it.stock_delta, 'Import teruggedraaid', ts, imp.id);
        }
        restored++;
      }
      db.prepare('UPDATE imports SET undone_at = ? WHERE id = ?').run(ts, imp.id);
    });
    return { removed, restored, kept };
  });

  admin('POST', 'products/(\\d+)/stock', ({ b, m }) => {
    const p = product(m[1]);
    if (!p) throw notFound('Product');
    const delta = Number(b.delta);
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 10000) throw bad('Ongeldig aantal');
    tx(db, () => {
      db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(delta, p.id);
      db.prepare('INSERT INTO stock_moves (product_id, delta, reason, created_at) VALUES (?, ?, ?, ?)')
        .run(p.id, delta, str(b.reason, 120) || (delta > 0 ? 'Levering' : 'Correctie'), stamp());
    });
    return product(p.id);
  });
  admin('GET', 'products/(\\d+)/moves', ({ m }) => db.prepare(
    `SELECT sm.*, s.number AS sale_number FROM stock_moves sm LEFT JOIN sales s ON s.id = sm.sale_id
     WHERE sm.product_id = ? ORDER BY sm.id DESC LIMIT 100`
  ).all(Number(m[1])));

  // =====================================================================
  // Kassa: cadeaubonnen
  // =====================================================================
  const giftcardByCode = (code) =>
    db.prepare('SELECT * FROM giftcards WHERE code = ?').get(String(code || '').trim().toUpperCase());

  admin('GET', 'giftcards', ({ q }) => {
    const term = `%${str(q.get('q') || '', 40).toUpperCase()}%`;
    return db.prepare(
      `SELECT g.*, s.number AS sale_number FROM giftcards g LEFT JOIN sales s ON s.id = g.sale_id
       WHERE g.code LIKE ? ORDER BY g.id DESC LIMIT 100`
    ).all(term);
  });
  admin('GET', 'giftcards/code/([^/]+)', ({ m }) => {
    const g = giftcardByCode(decodeURIComponent(m[1]));
    if (!g) throw notFound('Cadeaubon');
    return g;
  });

  // =====================================================================
  // Kassa: bonnen
  // =====================================================================
  function nextNumber(date) {
    const year = date.slice(0, 4);
    const last = db.prepare("SELECT number FROM sales WHERE number LIKE ? ORDER BY id DESC LIMIT 1").get(`${year}-%`);
    const n = last ? Number(last.number.split('-')[1]) + 1 : 1;
    return `${year}-${String(n).padStart(5, '0')}`;
  }

  function getSale(id) {
    const s = db.prepare(
      `SELECT s.*, c.first_name, c.last_name, c.email, c.phone, o.number AS credit_of_number,
              (SELECT number FROM sales x WHERE x.credit_of = s.id) AS credited_by_number,
              (SELECT id FROM sales x WHERE x.credit_of = s.id) AS credited_by
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN sales o ON o.id = s.credit_of
       WHERE s.id = ?`
    ).get(Number(id));
    if (!s) return null;
    const lines = db.prepare(
      `SELECT l.*, st.name AS staff_name, g.code AS giftcard_code
       FROM sale_lines l LEFT JOIN staff st ON st.id = l.staff_id LEFT JOIN giftcards g ON g.id = l.giftcard_id
       WHERE l.sale_id = ? ORDER BY l.id`
    ).all(s.id);
    const payments = db.prepare(
      `SELECT p.*, g.code AS giftcard_code, g.balance_cents AS giftcard_balance
       FROM payments p LEFT JOIN giftcards g ON g.id = p.giftcard_id WHERE p.sale_id = ? ORDER BY p.id`
    ).all(s.id);
    return {
      ...s,
      customer_name: [s.first_name, s.last_name].filter(Boolean).join(' '),
      lines, payments, vat: vatBreakdown(lines),
    };
  }

  function readLines(input) {
    if (!Array.isArray(input) || !input.length) throw bad('De bon is leeg');
    if (input.length > 100) throw bad('Te veel regels');
    return input.map((l) => {
      const qty = Number(l.qty ?? 1);
      if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw bad('Ongeldig aantal');
      const discount_cents = Number(l.discount_cents || 0);
      if (!isCents(discount_cents) || discount_cents < 0) throw bad('Ongeldige korting');
      const staff_id = int(l.staff_id);
      if (staff_id && !staffMember(staff_id)) throw bad('Onbekende medewerker');
      let unit = l.unit_price_cents === undefined ? null : Number(l.unit_price_cents);
      if (unit !== null && (!isCents(unit) || unit < 0)) throw bad('Ongeldige prijs');

      if (l.kind === 'service') {
        const s = service(l.ref_id);
        if (!s) throw bad('Onbekende behandeling');
        return { kind: 'service', ref_id: s.id, description: s.name, qty, unit_price_cents: unit ?? s.price_cents, discount_cents, vat_rate: s.vat_rate, staff_id };
      }
      if (l.kind === 'product') {
        const p = product(l.ref_id);
        if (!p) throw bad('Onbekend product');
        return { kind: 'product', ref_id: p.id, description: p.size ? `${p.name} ${p.size}` : p.name, qty, unit_price_cents: unit ?? p.price_cents, discount_cents, vat_rate: p.vat_rate, staff_id };
      }
      if (l.kind === 'giftcard') {
        if (!unit || unit < 500) throw bad('Een cadeaubon is minimaal € 5');
        if (qty !== 1) throw bad('Verkoop cadeaubonnen één per regel');
        return { kind: 'giftcard', ref_id: null, description: 'Cadeaubon', qty: 1, unit_price_cents: unit, discount_cents: 0, vat_rate: 0, staff_id };
      }
      if (l.kind === 'custom') {
        const description = str(l.description, 120);
        if (!description) throw bad('Omschrijving is verplicht');
        if (unit === null) throw bad('Prijs is verplicht');
        return { kind: 'custom', ref_id: null, description, qty, unit_price_cents: unit, discount_cents, vat_rate: vatRate(l.vat_rate, 21), staff_id };
      }
      throw bad('Onbekend soort regel');
    });
  }

  const insertLine = db.prepare(
    `INSERT INTO sale_lines (sale_id, kind, ref_id, description, qty, unit_price_cents, discount_cents, alloc_discount_cents, total_cents, vat_rate, staff_id, giftcard_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertPayment = db.prepare('INSERT INTO payments (sale_id, method, amount_cents, giftcard_id) VALUES (?, ?, ?, ?)');
  const insertMove = db.prepare('INSERT INTO stock_moves (product_id, delta, reason, sale_id, created_at) VALUES (?, ?, ?, ?, ?)');

  admin('POST', 'sales', ({ b }) => {
    const lines = readLines(b.lines);
    const saleDiscount = Number(b.discount_cents || 0);
    if (!isCents(saleDiscount) || saleDiscount < 0) throw bad('Ongeldige korting');
    const calc = computeSale(lines, saleDiscount);

    const payIn = Array.isArray(b.payments) ? b.payments : [];
    for (const p of payIn) {
      if (!['cash', 'pin', 'giftcard'].includes(p.method)) throw bad('Onbekende betaalwijze');
      if (!isCents(Number(p.amount_cents)) || Number(p.amount_cents) < 0) throw bad('Ongeldig bedrag');
    }
    let settled;
    try {
      settled = settle(calc.total_cents, payIn.map((p) => ({ method: p.method, amount_cents: Number(p.amount_cents), code: p.code })));
    } catch (e) {
      throw bad(e.message);
    }

    const customerId = int(b.customer_id);
    if (customerId && !db.prepare('SELECT id FROM customers WHERE id = ?').get(customerId)) throw notFound('Klant');
    const apptId = int(b.appointment_id);

    const id = tx(db, () => {
      const ts = stamp();
      const date = ts.slice(0, 10);
      if (apptId) {
        const a = db.prepare('SELECT id, sale_id FROM appointments WHERE id = ?').get(apptId);
        if (!a) throw notFound('Afspraak');
        if (a.sale_id) throw bad('Deze afspraak is al afgerekend');
      }
      // Cadeaubonnen waarmee betaald wordt: saldo controleren
      const giftPays = settled.payments.filter((p) => p.method === 'giftcard').map((p) => {
        const g = giftcardByCode(p.code);
        if (!g || !g.active) throw bad(`Cadeaubon ${p.code || ''} niet gevonden`);
        if (g.balance_cents < p.amount_cents) throw bad(`Saldo cadeaubon ${g.code} is te laag (${(g.balance_cents / 100).toFixed(2)})`);
        return { p, g };
      });
      // Voorraad: mag niet negatief worden
      for (const l of calc.lines.filter((x) => x.kind === 'product')) {
        const p = product(l.ref_id);
        const already = calc.lines.filter((x) => x.kind === 'product' && x.ref_id === l.ref_id).reduce((s, x) => s + x.qty, 0);
        if (p.stock < already && !b.allow_negative_stock) {
          throw new HttpError(409, `Nog maar ${p.stock} op voorraad van ${p.name}. Toch verkopen?`);
        }
      }

      const saleId = Number(db.prepare(
        `INSERT INTO sales (number, date, created_at, customer_id, appointment_id, subtotal_cents, discount_cents, total_cents, change_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(nextNumber(date), date, ts, customerId, apptId, calc.subtotal_cents, calc.discount_cents, calc.total_cents, settled.change_cents).lastInsertRowid);

      for (const l of calc.lines) {
        let giftId = null;
        if (l.kind === 'giftcard') {
          let code;
          do code = randomCode(); while (giftcardByCode(code));
          giftId = Number(db.prepare('INSERT INTO giftcards (code, initial_cents, balance_cents, created_at, sale_id) VALUES (?, ?, ?, ?, ?)')
            .run(code, l.total_cents, l.total_cents, ts, saleId).lastInsertRowid);
        }
        insertLine.run(saleId, l.kind, l.ref_id, l.description, l.qty, l.unit_price_cents, l.discount_cents, l.alloc_discount_cents, l.total_cents, l.vat_rate, l.staff_id, giftId);
        if (l.kind === 'product') {
          db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(l.qty, l.ref_id);
          insertMove.run(l.ref_id, -l.qty, 'Verkoop', saleId, ts);
        }
      }
      for (const p of settled.payments) {
        const gp = giftPays.find((x) => x.p === p);
        if (gp) db.prepare('UPDATE giftcards SET balance_cents = balance_cents - ? WHERE id = ?').run(p.amount_cents, gp.g.id);
        insertPayment.run(saleId, p.method, p.amount_cents, gp ? gp.g.id : null);
      }
      if (apptId) db.prepare('UPDATE appointments SET sale_id = ? WHERE id = ?').run(saleId, apptId);
      return saleId;
    });
    return created(getSale(id));
  });

  admin('GET', 'sales', ({ q }) => {
    const from = q.get('from') || now().date;
    const to = q.get('to') || from;
    if (!isValidDate(from) || !isValidDate(to)) throw bad('Ongeldige datum');
    return db.prepare(
      `SELECT s.id, s.number, s.date, s.created_at, s.total_cents, s.credit_of,
              (SELECT number FROM sales x WHERE x.credit_of = s.id) AS credited_by_number,
              trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')) AS customer_name,
              (SELECT group_concat(method, ',') FROM payments p WHERE p.sale_id = s.id) AS methods,
              (SELECT group_concat(description, ', ') FROM sale_lines l WHERE l.sale_id = s.id) AS items
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.date BETWEEN ? AND ? ORDER BY s.id DESC LIMIT 500`
    ).all(from, to);
  });

  admin('GET', 'sales/(\\d+)', ({ m }) => {
    const s = getSale(m[1]);
    if (!s) throw notFound('Bon');
    return { sale: s, settings: getSettings(db) };
  });

  // Creditbon: de hele bon terugdraaien (geld terug op dezelfde manier, voorraad terug)
  admin('POST', 'sales/(\\d+)/credit', ({ b, m }) => {
    const reason = str(b.reason, 200);
    if (!reason) throw bad('Geef een reden voor de creditbon');
    const id = tx(db, () => {
      const s = getSale(m[1]);
      if (!s) throw notFound('Bon');
      if (s.credit_of) throw bad('Een creditbon kan niet gecrediteerd worden');
      if (s.credited_by) throw bad(`Deze bon is al gecrediteerd (${s.credited_by_number})`);
      for (const l of s.lines.filter((x) => x.kind === 'giftcard')) {
        const g = db.prepare('SELECT * FROM giftcards WHERE id = ?').get(l.giftcard_id);
        if (g.balance_cents !== g.initial_cents) throw bad(`Cadeaubon ${g.code} is al (deels) gebruikt en kan niet worden teruggedraaid`);
      }
      const ts = stamp();
      const date = ts.slice(0, 10);
      const creditId = Number(db.prepare(
        `INSERT INTO sales (number, date, created_at, customer_id, appointment_id, subtotal_cents, discount_cents, total_cents, change_cents, credit_of, reason)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 0, ?, ?)`
      ).run(nextNumber(date), date, ts, s.customer_id, -s.subtotal_cents, -s.discount_cents, -s.total_cents, s.id, reason).lastInsertRowid);
      for (const l of s.lines) {
        insertLine.run(creditId, l.kind, l.ref_id, l.description, -l.qty, l.unit_price_cents, -l.discount_cents, -l.alloc_discount_cents, -l.total_cents, l.vat_rate, l.staff_id, l.giftcard_id);
        if (l.kind === 'product') {
          db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(l.qty, l.ref_id);
          insertMove.run(l.ref_id, l.qty, 'Creditbon', creditId, ts);
        }
        if (l.kind === 'giftcard') db.prepare('UPDATE giftcards SET balance_cents = 0, active = 0 WHERE id = ?').run(l.giftcard_id);
      }
      for (const p of s.payments) {
        if (p.method === 'giftcard') db.prepare('UPDATE giftcards SET balance_cents = balance_cents + ? WHERE id = ?').run(p.amount_cents, p.giftcard_id);
        insertPayment.run(creditId, p.method, -p.amount_cents, p.giftcard_id);
      }
      if (s.appointment_id) db.prepare('UPDATE appointments SET sale_id = NULL WHERE id = ? AND sale_id = ?').run(s.appointment_id, s.id);
      return creditId;
    });
    return created(getSale(id));
  });

  // =====================================================================
  // Kassa: dagrapport en dagafsluiting
  // =====================================================================
  function dayReport(date) {
    const sales = db.prepare('SELECT * FROM sales WHERE date = ? ORDER BY id').all(date);
    const ids = sales.map((s) => s.id);
    const lines = ids.length ? db.prepare(`SELECT l.*, st.name AS staff_name FROM sale_lines l LEFT JOIN staff st ON st.id = l.staff_id WHERE l.sale_id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
    const payments = ids.length ? db.prepare(`SELECT * FROM payments WHERE sale_id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
    const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
    const byKind = (k) => sum(lines.filter((l) => l.kind === k), (l) => l.total_cents);
    const methods = { cash: 0, pin: 0, giftcard: 0 };
    for (const p of payments) methods[p.method] = (methods[p.method] || 0) + p.amount_cents;
    const staff = {};
    for (const l of lines.filter((x) => x.kind !== 'giftcard')) {
      const k = l.staff_name || 'Geen medewerker';
      staff[k] = (staff[k] || 0) + l.total_cents;
    }
    const settings = getSettings(db);
    const closing = db.prepare('SELECT * FROM closings WHERE date = ?').get(date);
    const float = closing ? closing.float_cents : settings.cash_float_cents;
    return {
      date,
      count: sales.filter((s) => !s.credit_of).length,
      credits: sales.filter((s) => s.credit_of).length,
      total_cents: sum(sales, (s) => s.total_cents),
      services_cents: byKind('service'),
      products_cents: byKind('product'),
      custom_cents: byKind('custom'),
      giftcards_sold_cents: byKind('giftcard'),
      discount_cents: sum(sales, (s) => s.discount_cents),
      payments: methods,
      vat: vatBreakdown(lines),
      staff: Object.entries(staff).filter(([, cents]) => cents !== 0).map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents),
      float_cents: float,
      expected_cash_cents: float + methods.cash,
      closing: closing ? { ...closing, report: JSON.parse(closing.report_json), report_json: undefined } : null,
      sales_after_closing: closing ? sales.filter((s) => s.created_at > closing.closed_at).length : 0,
    };
  }

  admin('GET', 'report', ({ q }) => {
    const date = q.get('date') || now().date;
    if (!isValidDate(date)) throw bad('Ongeldige datum');
    return dayReport(date);
  });

  admin('POST', 'closings', ({ b }) => {
    const date = b.date;
    if (!isValidDate(date)) throw bad('Ongeldige datum');
    if (date > now().date) throw bad('Een dag in de toekomst kan nog niet afgesloten worden');
    const counted = Number(b.counted_cash_cents);
    if (!isCents(counted) || counted < 0) throw bad('Vul het getelde bedrag in');
    const countedPin = Number(b.counted_pin_cents);
    if (b.counted_pin_cents === undefined || b.counted_pin_cents === null || !isCents(countedPin)) {
      throw bad('Vul het totaal van de pinautomaat in');
    }
    const float = b.float_cents === undefined ? getSettings(db).cash_float_cents : Number(b.float_cents);
    if (!isCents(float) || float < 0) throw bad('Ongeldig wisselgeld');
    tx(db, () => {
      if (db.prepare('SELECT id FROM closings WHERE date = ?').get(date)) throw bad('Deze dag is al afgesloten');
      const r = dayReport(date);
      const expected = float + r.payments.cash;
      db.prepare(
        `INSERT INTO closings (date, float_cents, expected_cash_cents, counted_cash_cents, expected_pin_cents, counted_pin_cents, report_json, notes, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(date, float, expected, counted, r.payments.pin, countedPin, JSON.stringify({ ...r, closing: undefined }), str(b.notes, 1000), stamp());
    });
    return created(dayReport(date));
  });

  // =====================================================================
  // Afhandeling
  // =====================================================================
  /**
   * @param {string} method
   * @param {string} path   zonder /api/, bv. 'admin/sales'
   * @param {URLSearchParams} q
   * @param {object} body
   * @param {{admin:boolean}} ctx
   * @returns {{status:number, body:any}}
   */
  function handle(method, path, q, body, ctx = {}) {
    let matchedPath = false;
    for (const r of routes) {
      const m = path.match(r.re);
      if (!m) continue;
      matchedPath = true;
      if (r.method !== method) continue;
      if (r.admin && !ctx.admin) return { status: 401, body: { error: 'Niet ingelogd' } };
      try {
        const out = r.fn({ q, b: body && typeof body === 'object' ? body : {}, m });
        return out instanceof Created ? { status: 201, body: out.body } : { status: 200, body: out };
      } catch (e) {
        if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
        throw e;
      }
    }
    return { status: matchedPath ? 405 : 404, body: { error: 'Niet gevonden' } };
  }

  return { handle };
}
