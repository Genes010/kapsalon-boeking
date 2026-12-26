// Alle API-logica, los van Express. Gebruikt door de server (src/app.js)
// en door de demo in de browser (demo/demo-api.js), met dezelfde database-opzet.
// Geen Node-imports hier.
import { getSettings, setSettings, tx } from './schema.js';
import {
  addDays, busyFor, breakOn, isValidDate, nowLocal, onlineSlots, overlaps, toHHMM, toMin, clashWith, serviceGap, freeSlots,
} from './availability.js';
import {
  VAT_RATES, computeSale, localStamp, randomCode, randomToken, settle, vatBreakdown,
} from './checkout.js';
import { parseMix } from './verf.js';
import {
  REPEATS, cleanTimes, dayFor, dutchHolidays, shiftsFromWorkDays, loadRoster, mergeRanges, minutesOf, occursOn, parseTimes, skipList,
} from './roster.js';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = (what) => new HttpError(404, `${what} niet gevonden`);
class Created { constructor(body) { this.body = body; } }
const created = (body) => new Created(body);

const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isEmail = (s) => /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/.test(s);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const MAX_ONLINE_PER_DAY = 8; // online afspraken per klant per 24 uur (rem op misbruik)
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const int = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const isCents = (n) => Number.isInteger(n) && Math.abs(n) <= 100_000_00;

/**
 * @param db   database met prepare().get/all/run en exec (node:sqlite of sql.js-adapter)
 * @param opts.now  () => {date, minutes}  (voor tests)
 * @param opts.stamp () => 'YYYY-MM-DD HH:MM:SS'
 */
// Wijzigingenteller per salon-database (blijft bij een nieuwe API voor dezelfde database), plus een id per serverstart
const CHANGES = new WeakMap();
// Inlogcodes voor bekende klanten op de boekingspagina (per salon, in het geheugen: ze gelden 15 minuten)
const LOGIN_CODES = new WeakMap();
const BOOT_ID = Date.now().toString(36);

export function createApi(db, { now = () => nowLocal(), stamp = () => localStamp(), channels = {}, demo = false, passwords = null } = {}) {
  const routes = [];
  let reqBase = ''; // adres van de site (voor links in berichten), per verzoek gezet
  let knownBase = '';
  const on = (method, pattern, fn, { admin = false } = {}) =>
    routes.push({ method, re: new RegExp(`^${pattern}$`), fn, admin });

  // ---------- Hulpfuncties ----------
  /** Categorieën in de volgorde uit de instellingen, aangevuld met categorieën die behandelingen nog hebben */
  function categoryList() {
    const stored = getSettings(db).service_categories || [];
    const used = db.prepare('SELECT category FROM services WHERE parent_id IS NULL GROUP BY category ORDER BY MIN(sort), MIN(id)').all().map((r) => r.category);
    return [...new Set([...stored, ...used])];
  }
  /** Behandelingen sorteren: eerst op de volgorde van de categorie, dan op hun eigen volgorde */
  function byCategory(list) {
    const cats = categoryList();
    const ci = (c) => { const i = cats.indexOf(c); return i === -1 ? 999 : i; };
    return [...list].sort((a, b) => ci(a.category) - ci(b.category) || a.sort - b.sort || a.id - b.id);
  }
  const validStep = (n) => Number.isInteger(n) && n >= 5 && n <= 120 && n % 5 === 0;
  const activeStaff = () => db.prepare('SELECT * FROM staff WHERE active = 1 ORDER BY sort, id').all();
  const activeServices = () => db.prepare('SELECT * FROM services WHERE active = 1 ORDER BY sort, id').all();
  const variantsOf = (id) => db.prepare('SELECT * FROM services WHERE parent_id = ? ORDER BY sort, id').all(Number(id));
  const isGroup = (id) => !!db.prepare('SELECT 1 FROM services WHERE parent_id = ? LIMIT 1').get(Number(id));
  /** Online boekbaar: actief, geen groep met variaties, en bij een variatie ook de groep actief. */
  const bookable = (svc) => !!svc && !!svc.active && !isGroup(svc.id) && (!svc.parent_id || !!service(svc.parent_id)?.active);
  /** Instellingen voor online tijden, met de kortste losse behandeling (voor de "dood gat"-regel). */
  const slotSettings = (st = getSettings(db)) => ({
    ...st,
    _shortest: db.prepare('SELECT MIN(duration_min) AS m FROM services WHERE active = 1 AND id NOT IN (SELECT parent_id FROM services WHERE parent_id IS NOT NULL)').get().m || 30,
  });
  /** Behandelingen voor de boekingssite: groepen met hun actieve variaties, en gewone behandelingen. */
  const publicServices = () => {
    const out = [];
    for (const s of byCategory(activeServices())) {
      if (s.parent_id) continue;
      const pick = (x) => { const { id, name, category, duration_min, price_cents, description, name_en, description_en } = x; return { id, name, category, duration_min, price_cents, description, name_en, description_en, staff_ids: svcStaffIds(x) }; };
      const vars = variantsOf(s.id);
      if (!vars.length) { out.push(pick(s)); continue; }
      const act = vars.filter((v) => v.active);
      if (!act.length) continue;
      out.push({
        ...pick(s), is_group: true,
        duration_min: Math.min(...act.map((v) => v.duration_min)), duration_max: Math.max(...act.map((v) => v.duration_min)),
        price_cents: Math.min(...act.map((v) => v.price_cents)), price_max: Math.max(...act.map((v) => v.price_cents)),
      });
      for (const v of act) out.push({ ...pick(v), category: s.category, parent_id: s.id, variant_name: v.variant_name || v.name });
    }
    return out;
  };
  const service = (id) => db.prepare('SELECT * FROM services WHERE id = ?').get(Number(id));
  const product = (id) => db.prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
  const staffMember = (id) => db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(id));
  const getBusy = (staffId, date) => busyFor(db, staffId, date);
  /** Werktijden uit het rooster voor een periode, in één keer geladen (voor online boeken) */
  const workGetter = (from, to) => {
    const { shifts, absences } = loadRoster(db, from, to);
    return (staffId, date) => dayFor(shifts, absences, staffId, date).work;
  };
  /** Wie doet deze behandeling? null = iedereen. Een variatie volgt de behandeling erboven. */
  const svcStaffIds = (svc) => {
    if (!svc) return null;
    const own = svc.parent_id ? service(svc.parent_id)?.staff_ids : svc.staff_ids;
    const ids = String(own || '').split(',').map(Number).filter(Boolean);
    return ids.length ? ids : null;
  };
  const staffFor = (staffId, svc = null) => {
    let list = activeStaff();
    if (staffId) list = list.filter((s) => s.id === Number(staffId));
    const ids = svcStaffIds(svc);
    if (ids) list = list.filter((s) => ids.includes(s.id));
    return list;
  };

  const APPT_SELECT = `
    SELECT a.*, c.first_name, c.last_name, c.email, c.phone, c.rebook_weeks, c.blocked AS customer_blocked, c.blocked_reason AS customer_blocked_reason,
           s.name AS service_name, s.price_cents, st.name AS staff_name, st.color AS staff_color,
           sa.number AS sale_number,
           ma.reason AS missed_reason, ma.strike AS missed_strike, ma.counts AS missed_counts, ma.action AS missed_action, ma.amount_cents AS missed_amount,
           mi.number AS missed_invoice_number, mi.status AS missed_invoice_status
    FROM appointments a
    LEFT JOIN customers c ON c.id = a.customer_id
    LEFT JOIN services s ON s.id = a.service_id
    LEFT JOIN staff st ON st.id = a.staff_id
    LEFT JOIN sales sa ON sa.id = a.sale_id
    LEFT JOIN missed_appointments ma ON ma.appointment_id = a.id
    LEFT JOIN invoices mi ON mi.id = ma.invoice_id`;

  const presentAppt = (a) =>
    a && {
      id: a.id, date: a.date, start: toHHMM(a.start_min), end: toHHMM(a.end_min),
      start_min: a.start_min, end_min: a.end_min,
      staff_id: a.staff_id, staff_name: a.staff_name, staff_color: a.staff_color,
      service_id: a.service_id, service_name: a.service_name, price_cents: a.price_cents,
      customer_id: a.customer_id, customer_name: [a.first_name, a.last_name].filter(Boolean).join(' '),
      email: a.email, phone: a.phone, notes: a.notes, source: a.source, status: a.status,
      gap_start: a.gap_min ? a.gap_start : null, gap_min: a.gap_min || 0, online_name: a.online_name || '',
      customer_blocked: !!a.customer_blocked, customer_blocked_reason: a.customer_blocked_reason || '',
      created_at: a.created_at, created_by: a.created_by ?? '', series_id: a.series_id ?? null, rebook_weeks: a.rebook_weeks ?? null, sale_id: a.sale_id ?? null, sale_number: a.sale_number ?? null,
      deposit_status: a.deposit_status || '', deposit_cents: a.deposit_cents || 0, deposit_due: a.deposit_due || null,
      missed: a.missed_reason ? {
        reason: a.missed_reason, strike: a.missed_strike, counts: !!a.missed_counts, action: a.missed_action, amount_cents: a.missed_amount,
        invoice_number: a.missed_invoice_status && a.missed_invoice_status !== 'draft' ? a.missed_invoice_number : null,
      } : null,
    };

  const getAppt = (id) => presentAppt(db.prepare(`${APPT_SELECT} WHERE a.id = ?`).get(Number(id)));

  // ---------- Klantgeschiedenis ----------
  const dmy = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
  const euroTxt = (c) => `€ ${(c / 100).toFixed(2).replace('.', ',')}`;
  const apptWhen = (a) => `${dmy(a.date)} om ${toHHMM(a.start_min)}`;
  function logEvent({ customer_id, appointment_id = null, sale_id = null, kind, text, actor = '', source = 'salon' }) {
    if (!customer_id) return;
    db.prepare('INSERT INTO events (customer_id, appointment_id, sale_id, kind, text, actor, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(customer_id, appointment_id, sale_id, kind, text, actor, source, stamp());
  }

  /** Een plek is vrijgekomen (annuleren, verzetten): wachtlijst bekijken */
  function afterFreed(a) { return afterFreedImpl(a); }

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
      const after = db.prepare('SELECT * FROM customers WHERE id = ?').get(c.id);
      const changed = ['first_name', 'last_name', 'email', 'phone'].some((k) => after[k] !== c[k]);
      findOrCreateCustomer.last = { id: c.id, created: false, changed };
      return c.id;
    }
    const id = Number(
      db.prepare('INSERT INTO customers (first_name, last_name, email, phone, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(first_name, last_name, email, phone, stamp()).lastInsertRowid
    );
    findOrCreateCustomer.last = { id, created: true, changed: false };
    return id;
  }

  /**
   * Klant bij een online boeking of wachtlijst. Iedereen kan elk e-mailadres of telefoonnummer invullen, dus:
   * - alleen hetzelfde e-mailadres hoort bij een bestaande klant (daar gaat ook de bevestiging heen);
   * - de gegevens van een bestaande klant veranderen nooit;
   * - alleen hetzelfde telefoonnummer: een nieuwe klantkaart, met een opmerking voor de salon.
   * Geeft { id, created, warn }; warn is de opmerking voor de salon ('' als alles klopt).
   */
  function onlineCustomer({ first_name, last_name, email, phone }) {
    const digits = (p) => String(p || '').replace(/\D/g, '').slice(-9);
    const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const c = db.prepare('SELECT * FROM customers WHERE lower(email) = ? ORDER BY id DESC').get(email);
    if (c) {
      const diff = [];
      if (norm(`${first_name} ${last_name}`) !== norm(`${c.first_name} ${c.last_name}`)) diff.push(`naam ${`${first_name} ${last_name}`.trim()}`);
      if (digits(phone) !== digits(c.phone)) diff.push(`telefoon ${phone}`);
      return { id: c.id, created: false, warn: diff.length ? `Let op, online ingevuld en anders dan op de klantkaart: ${diff.join(', ')}. De klantkaart is niet aangepast.` : '' };
    }
    const d = digits(phone);
    const same = d.length >= 9 && db.prepare("SELECT phone FROM customers WHERE phone <> ''").all().some((x) => digits(x.phone) === d);
    const id = Number(
      db.prepare('INSERT INTO customers (first_name, last_name, email, phone, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(first_name, last_name, email, phone, stamp()).lastInsertRowid
    );
    return { id, created: true, warn: same ? `Let op: telefoonnummer ${phone} staat ook bij een andere klant, met een ander of geen e-mailadres. Is het dezelfde persoon? Controleer de klantkaart.` : '' };
  }

  /** Staat deze klant (zelfde e-mailadres of telefoonnummer) op de zwarte lijst? Dan niet online. */
  function refuseBlocked(email, phone) {
    const digits = String(phone || '').replace(/\D/g, '').slice(-9);
    const mail = String(email || '').toLowerCase();
    const hit = (mail && db.prepare('SELECT phone FROM customers WHERE blocked = 1 AND lower(email) = ?').get(mail))
      || (digits.length >= 9 && db.prepare('SELECT phone FROM customers WHERE blocked = 1').all().find((c) => String(c.phone).replace(/\D/g, '').slice(-9) === digits));
    if (hit) {
      const tel = getSettings(db).phone;
      throw new HttpError(403, `Online een afspraak maken is voor jou helaas niet mogelijk. Neem contact op met de salon${tel ? ` (${tel})` : ''}.`);
    }
  }

  // ---------- Klantenstop: nieuwe klanten tijdelijk niet online ----------
  /** De klantenstop als hij nu geldt (met einddatum: tot en met die dag), anders null */
  function intakeStop(s = getSettings(db)) {
    if (!s.intake_stop) return null;
    if (s.intake_stop_until && now().date > s.intake_stop_until) return null;
    const ids = String(s.intake_stop_services || '').split(',').map(Number).filter(Boolean);
    return { message: s.intake_stop_message || '', until: s.intake_stop_until || '', service_ids: ids };
  }
  /** Geldt de stop voor deze behandeling? (een variant hoort bij zijn hoofdbehandeling) */
  const stopFor = (stop, svc) => !!stop && (!stop.service_ids.length || stop.service_ids.includes(svc.id) || (svc.parent_id && stop.service_ids.includes(svc.parent_id)));
  /** Staat dit e-mailadres of telefoonnummer al in het klantenbestand? */
  function knownCustomer(email, phone) {
    const mail = String(email || '').toLowerCase();
    const digits = String(phone || '').replace(/\D/g, '').slice(-9);
    if (mail && db.prepare("SELECT 1 FROM customers WHERE lower(email) = ?").get(mail)) return true;
    return digits.length >= 9 && db.prepare("SELECT phone FROM customers WHERE phone <> ''").all().some((c) => String(c.phone).replace(/\D/g, '').slice(-9) === digits);
  }
  const vipLink = (token) => (token ? db.prepare('SELECT * FROM vip_links WHERE token = ? AND used_at IS NULL AND expires >= ?').get(String(token), now().date) : null);
  /** Weigeren als de klantenstop geldt en dit geen bekende klant is (en geen geldige VIP-link). Geeft de VIP-link terug als die gebruikt wordt. */
  function checkIntakeStop(svc, email, phone, vipToken) {
    const stop = intakeStop();
    if (!stopFor(stop, svc) || knownCustomer(email, phone)) return null;
    const vip = vipLink(vipToken);
    if (vip) return vip;
    throw new HttpError(403, stop.message || 'Op dit moment kunnen nieuwe klanten niet online boeken.', 'intake_stop');
  }

  // =====================================================================
  // Publiek
  // =====================================================================
  on('GET', 'vip/([\\w-]+)', ({ m }) => ({ valid: !!vipLink(m[1]) }));

  on('GET', 'info', () => {
    const s = getSettings(db);
    return {
      salon_name: s.salon_name, address: s.address, phone: s.phone, logo: s.logo || '', privacy_url: s.privacy_url || '', lookup_code: !!s.lookup_code,
      opening_hours: s.opening_hours, max_days_ahead: s.max_days_ahead, today: now().date, waitlist_enabled: !!s.waitlist_enabled,
      intake_stop: intakeStop(s),
      deposit: s.deposit_enabled && canPayOnline() ? { who: s.deposit_who, type: s.deposit_type, amount_cents: s.deposit_amount_cents, percent: s.deposit_percent, minutes: s.deposit_minutes, text: s.deposit_text } : null,
      services: publicServices(),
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
    if (svc && isGroup(svc.id)) throw bad('Kies een variant van deze behandeling');
    if (!bookable(svc)) throw bad('Onbekende behandeling');
    return svc;
  };

  /** Bij verzetten: de eigen afspraak telt niet als bezet */
  const busyMoving = (moveToken) => {
    const row = moveToken ? db.prepare('SELECT id FROM appointments WHERE token = ?').get(String(moveToken)) : null;
    return row ? (staffId, date) => busyFor(db, staffId, date, row.id) : getBusy;
  };
  on('GET', 'slots', ({ q }) => {
    const date = q.get('date');
    if (!isValidDate(date)) throw bad('Ongeldige datum');
    const svc = svcFromQuery(q.get('service_id'));
    const slots = onlineSlots(busyMoving(q.get('move')), slotSettings(), { date, service: svc, staffList: staffFor(q.get('staff_id'), svc), now: now(), getWork: workGetter(date, date) });
    return { date, slots };
  });

  on('GET', 'days', ({ q }) => {
    const from = q.get('from');
    if (!isValidDate(from)) throw bad('Ongeldige datum');
    const svc = svcFromQuery(q.get('service_id'));
    const days = Math.min(Number(q.get('days')) || 42, 92);
    const staffList = staffFor(q.get('staff_id'), svc);
    const settings = getSettings(db);
    const n = now();
    const available = [];
    const getWork = workGetter(from, addDays(from, days - 1));
    const busy = busyMoving(q.get('move'));
    for (let i = 0; i < days; i++) {
      const d = addDays(from, i);
      if (onlineSlots(busy, slotSettings(settings), { date: d, service: svc, staffList, now: n, getWork }).length) available.push(d);
    }
    return { available };
  });

  const publicAppt = (a) => ({
    date: a.date, start: a.start, end: a.end, service_name: a.service_name, price_cents: a.price_cents,
    staff_name: a.staff_name, customer_name: a.online_name || a.customer_name, status: a.status,
    deposit_status: a.deposit_status || '', deposit_cents: a.deposit_cents || 0, deposit_due: a.deposit_due || null,
    pay_token: a.deposit_status === 'open' ? (db.prepare("SELECT token FROM online_payments WHERE appointment_id = ? AND kind = 'deposit' AND status IN ('open', 'failed', 'canceled') ORDER BY id DESC").get(a.id)?.token || null) : null,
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
    refuseBlocked(email, phone);
    const vip = checkIntakeStop(svc, email, phone, b.vip);

    const result = tx(db, () => {
      // Opnieuw controleren binnen de transactie: is het slot nog vrij?
      const slots = onlineSlots(getBusy, slotSettings(), { date: b.date, service: svc, staffList: staffFor(b.staff_id, svc), now: now(), getWork: workGetter(b.date, b.date) });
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
      const fc = onlineCustomer({ first_name, last_name, email, phone });
      const customerId = fc.id;
      const today = db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE customer_id = ? AND source = 'online' AND created_at >= ?").get(customerId, stampPlus(-1440)).n;
      if (today >= MAX_ONLINE_PER_DAY) throw new HttpError(429, 'Er zijn met dit e-mailadres vandaag al veel afspraken gemaakt. Neem contact op met de salon.');
      const token = randomToken();
      const id = db.prepare(
        `INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, notes, source, token, created_at, gap_start, gap_min, online_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'online', ?, ?, ?, ?, ?)`
      ).run(customerId, staffId, svc.id, b.date, slot.minutes, slot.minutes + svc.duration_min, [notes, fc.warn].filter(Boolean).join('\n'), token, stamp(), serviceGap(svc)?.start ?? null, serviceGap(svc)?.min ?? 0, `${first_name} ${last_name}`.trim()).lastInsertRowid;
      if (fc.created) logEvent({ customer_id: customerId, kind: 'customer_created', text: 'Klant aangemaakt bij het maken van een online afspraak', actor: 'klant', source: 'online' });
      if (fc.warn) logEvent({ customer_id: customerId, appointment_id: Number(id), kind: 'appt_online', text: fc.warn, actor: 'systeem', source: 'online' });
      const st = db.prepare('SELECT name FROM staff WHERE id = ?').get(staffId);
      if (vip) {
        if (!db.prepare('UPDATE vip_links SET used_at = ?, appointment_id = ? WHERE id = ? AND used_at IS NULL').run(stamp(), Number(id), vip.id).changes) throw new HttpError(403, 'Deze link is al gebruikt', 'intake_stop');
        logEvent({ customer_id: customerId, appointment_id: Number(id), kind: 'appt_online', text: `Geboekt met een persoonlijke link (klantenstop)${vip.note ? `: ${vip.note}` : ''}`, actor: 'klant', source: 'online' });
      }
      logEvent({ customer_id: customerId, appointment_id: Number(id), kind: 'appt_online', text: `Online afspraak gemaakt voor ${dmy(b.date)} om ${b.time} (${svc.name}, bij ${st.name})`, actor: 'klant', source: 'online' });
      // Geboekt via de wachtlijst (link uit het bericht), of dezelfde behandeling: van de wachtlijst af
      const wl = (b.waitlist_token && db.prepare("SELECT id FROM waitlist WHERE token = ? AND status = 'waiting'").get(String(b.waitlist_token)))
        || db.prepare("SELECT id FROM waitlist WHERE customer_id = ? AND service_id = ? AND status = 'waiting'").get(customerId, svc.id);
      if (wl) {
        db.prepare("UPDATE waitlist SET status = 'booked', appointment_id = ? WHERE id = ?").run(Number(id), wl.id);
        logEvent({ customer_id: customerId, appointment_id: Number(id), kind: 'waitlist', text: 'Van de wachtlijst: plek geboekt', actor: 'klant', source: 'online' });
      }
      // Aanbetaling: alleen met Mollie (of in de demo), en naar keuze alleen voor nieuwe klanten
      const dep = depositFor(svc, customerId, Number(id));
      let payToken = null;
      if (dep) {
        const due = stampPlus(getSettings(db).deposit_minutes || 30);
        db.prepare("UPDATE appointments SET deposit_status = 'open', deposit_cents = ?, deposit_due = ? WHERE id = ?").run(dep, due, Number(id));
        payToken = createOnlinePayment({ kind: 'deposit', appointment_id: Number(id), customer_id: customerId, amount_cents: dep, description: `Aanbetaling ${svc.name} ${dmy(b.date)} ${b.time}` }).token;
        logEvent({ customer_id: customerId, appointment_id: Number(id), kind: 'payment', text: `Aanbetaling van ${euroTxt(dep)} gevraagd (betalen vóór ${due.slice(11, 16)})`, actor: 'klant', source: 'online' });
      }
      return { id: Number(id), token, payToken };
    });
    sendConfirm(result.id);
    const custId = getAppt(result.id).customer_id;
    return created({
      token: result.token, appointment: publicAppt(getAppt(result.id)), payment_url: result.payToken ? payUrl(result.payToken) : null,
      // Mijn afspraken: de link gaat per mail (anders kan iemand met andermans e-mailadres meekijken); in de demo meteen
      confirm_sent: !!channels.email && getSettings(db).confirm_email_enabled !== false,
      ...(demo ? { portal_url: portalUrl(custId) } : {}),
    });
  });

  const byToken = (token) => {
    const row = db.prepare('SELECT id FROM appointments WHERE token = ?').get(String(token));
    if (!row) throw notFound('Afspraak');
    return getAppt(row.id);
  };
  /** Minuten tot het begin van de afspraak */
  const minutesUntil = (a) => {
    const n = now();
    const days = Math.round((Date.UTC(...a.date.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0))) - Date.UTC(...n.date.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0)))) / 864e5);
    return days * 1440 + a.start_min - n.minutes;
  };
  const cancelHours = () => { const h = Number(getSettings(db).cancel_hours); return Number.isFinite(h) && h >= 0 ? h : 48; };
  /** Zelf annuleren of verzetten: tot cancel_hours uur van tevoren */
  const canCancel = (a) => a.status === 'booked' && !a.sale_id && minutesUntil(a) >= Math.max(cancelHours() * 60, 1);
  const canChange = (a) => canCancel(a) && !!a.service_id && bookable(service(a.service_id)) && !isGroup(a.service_id);
  const lateText = () => {
    const s = getSettings(db);
    return `Annuleren of verzetten kan online tot ${cancelHours()} uur van tevoren. Daarna graag even bellen${s.phone ? `: ${s.phone}` : ''}.`;
  };
  const manageInfo = (a) => ({
    can_cancel: canCancel(a), can_change: canChange(a),
    why_not: a.status !== 'booked' || a.sale_id ? '' : !canCancel(a) ? lateText()
      : !canChange(a) ? `Deze behandeling kun je niet online verzetten. Bel ons${getSettings(db).phone ? `: ${getSettings(db).phone}` : ''}.` : '',
    service_id: a.service_id, staff_id: a.staff_id,
  });

  on('GET', 'bookings/([^/]+)', ({ m }) => {
    const a = byToken(decodeURIComponent(m[1]));
    return { appointment: publicAppt(a), ...manageInfo(a), cancel_hours: cancelHours(), phone: getSettings(db).phone };
  });

  /** Klant verzet zelf de afspraak naar een andere vrije tijd */
  on('POST', 'bookings/([^/]+)/reschedule', ({ m, b }) => {
    const a = byToken(decodeURIComponent(m[1]));
    if (!canChange(a)) throw bad(manageInfo(a).why_not || 'Deze afspraak kan niet meer online worden verzet.');
    if (!isValidDate(b.date) || !isTime(b.time)) throw bad('Kies een datum en tijd');
    const svc = service(a.service_id);
    const id = tx(db, () => {
      const slots = onlineSlots((sid, d) => busyFor(db, sid, d, a.id), slotSettings(), { date: b.date, service: svc, staffList: staffFor(b.staff_id, svc), now: now(), getWork: workGetter(b.date, b.date) });
      const slot = slots.find((s) => s.time === b.time);
      if (!slot) throw new HttpError(409, 'Dit tijdstip is helaas net bezet. Kies een ander moment.');
      // Liefst bij dezelfde medewerker, anders wie die dag het minst druk is
      let staffId = slot.staff_ids.includes(a.staff_id) ? a.staff_id : slot.staff_ids[0];
      if (!slot.staff_ids.includes(a.staff_id) && slot.staff_ids.length > 1) {
        const count = db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE staff_id = ? AND date = ? AND status = 'booked'");
        staffId = slot.staff_ids.map((sid) => ({ sid, n: count.get(sid, b.date).n })).sort((x, y) => x.n - y.n || x.sid - y.sid)[0].sid;
      }
      const gap = serviceGap(svc);
      db.prepare(`UPDATE appointments SET date = ?, start_min = ?, end_min = ?, staff_id = ?, gap_start = ?, gap_min = ?, reminded_email_at = NULL, reminded_wa_at = NULL WHERE id = ?`)
        .run(b.date, slot.minutes, slot.minutes + svc.duration_min, staffId, gap?.start ?? null, gap?.min ?? 0, a.id);
      const moved = getAppt(a.id);
      logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'appt_moved', text: `Afspraak online verzet door de klant: van ${apptWhen(a)} naar ${apptWhen(moved)}${moved.staff_id !== a.staff_id ? ` (nu bij ${moved.staff_name})` : ''}`, actor: 'klant', source: 'online' });
      return a.id;
    });
    afterFreed(a);
    sendConfirm(id);
    return { appointment: publicAppt(getAppt(id)), ...manageInfo(getAppt(id)) };
  });

  // =====================================================================
  // Mijn afspraken: klant ziet en beheert de eigen afspraken via een persoonlijke link (per mail)
  // =====================================================================
  function portalToken(customerId) {
    const c = db.prepare('SELECT portal_token FROM customers WHERE id = ?').get(customerId);
    if (!c) return null;
    if (c.portal_token) return c.portal_token;
    let t;
    do t = randomToken() + randomToken(); while (db.prepare('SELECT 1 FROM customers WHERE portal_token = ?').get(t));
    db.prepare('UPDATE customers SET portal_token = ? WHERE id = ?').run(t, customerId);
    return t;
  }
  function unsubscribeUrl(customerId) {
    const t = customerId ? portalToken(customerId) : null;
    return t ? `${siteBase()}afmelden.html?k=${encodeURIComponent(t)}` : '';
  }
  const byPortalToken = (k) => (k && String(k).length >= 20 ? db.prepare('SELECT * FROM customers WHERE portal_token = ?').get(String(k)) : null);
  on('GET', 'unsubscribe/([^/]+)', ({ m }) => {
    const c = byPortalToken(decodeURIComponent(m[1]));
    if (!c) throw new HttpError(404, 'Deze afmeldlink klopt niet (meer). Neem contact op met de salon.');
    return { salon: getSettings(db).salon_name, first_name: c.first_name, subscribed: !c.no_mailing };
  });
  on('POST', 'unsubscribe/([^/]+)', ({ m, b }) => {
    const c = byPortalToken(decodeURIComponent(m[1]));
    if (!c) throw new HttpError(404, 'Deze afmeldlink klopt niet (meer). Neem contact op met de salon.');
    const off = b.subscribe ? 0 : 1;
    if (c.no_mailing !== off) {
      db.prepare('UPDATE customers SET no_mailing = ? WHERE id = ?').run(off, c.id);
      logEvent({ customer_id: c.id, kind: 'customer_updated', source: 'online', text: off ? 'Afgemeld voor mailings (via de link in de mail)' : 'Weer aangemeld voor mailings (via de link in de mail)' });
    }
    return { salon: getSettings(db).salon_name, first_name: c.first_name, subscribed: !off };
  });
  function portalUrl(customerId) {
    const t = customerId ? portalToken(customerId) : null;
    return t ? `${siteBase()}mijn-afspraken.html?k=${encodeURIComponent(t)}` : '';
  }
  /** Link naar Mijn afspraken mailen (alleen naar het e-mailadres dat bij ons bekend is) */
  on('POST', 'portal/login', ({ b }) => {
    const email = str(b.email, 160).toLowerCase();
    if (!isEmail(email)) throw bad('Vul een geldig e-mailadres in');
    const c = db.prepare('SELECT * FROM customers WHERE lower(email) = ? ORDER BY id DESC').get(email);
    const s = getSettings(db);
    if (demo) {
      if (!c) return { sent: false, demo: true, found: false };
      return { sent: false, demo: true, found: true, portal_url: portalUrl(c.id) };
    }
    if (!channels.email) return { sent: false, no_email: true, phone: s.phone };
    // Zelfde antwoord of het adres bekend is of niet; hooguit 3 mails per uur per klant
    if (c) {
      const recent = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE customer_id = ? AND kind = 'portal' AND created_at >= ?").get(c.id, stampPlus(-60)).n;
      if (recent < 3) {
        const vars = msgVars(c, null);
        queueMessage({ customer_id: c.id, kind: 'portal', channel: 'email', to: c.email, subject: fillVars(s.portal_subject, vars), body: fillVars(s.portal_template, vars) });
      }
    }
    return { sent: true };
  });
  const portalCustomer = (k) => {
    const c = k && k.length >= 20 ? db.prepare('SELECT * FROM customers WHERE portal_token = ?').get(String(k)) : null;
    if (!c) throw new HttpError(404, 'Deze link werkt niet (meer). Vraag een nieuwe link aan.');
    return c;
  };
  on('GET', 'portal/([^/]+)', ({ m }) => {
    const c = portalCustomer(decodeURIComponent(m[1]));
    const n = now();
    const s = getSettings(db);
    const rows = db.prepare(`${APPT_SELECT} WHERE a.customer_id = ? AND a.status = 'booked' AND (a.date > ? OR (a.date = ? AND a.end_min > ?)) ORDER BY a.date, a.start_min`)
      .all(c.id, n.date, n.date, n.minutes);
    const past = db.prepare(`${APPT_SELECT} WHERE a.customer_id = ? AND a.status = 'booked' AND (a.date < ? OR (a.date = ? AND a.end_min <= ?)) ORDER BY a.date DESC, a.start_min DESC LIMIT 5`)
      .all(c.id, n.date, n.date, n.minutes).map(presentAppt);
    return {
      first_name: c.first_name, cancel_hours: cancelHours(), phone: s.phone,
      upcoming: rows.map((r) => { const a = presentAppt(r); return { token: r.token, ...publicAppt(a), ...manageInfo(a) }; }),
      past: past.map((a) => ({ date: a.date, start: a.start, service_name: a.service_name, staff_name: a.staff_name })),
    };
  });

  /** Gegevens en laatste behandelingen van een klant, om online opnieuw te boeken */
  function customerHistory(customerId) {
    const c = db.prepare('SELECT first_name, last_name, email, phone FROM customers WHERE id = ?').get(customerId);
    if (!c) throw notFound('Klant');
    const today = now().date;
    const rows = db.prepare(`${APPT_SELECT} WHERE a.customer_id = ? AND a.status IN ('booked', 'no_show') AND a.service_id IS NOT NULL ORDER BY a.date DESC, a.start_min DESC LIMIT 50`).all(customerId).map(presentAppt);
    const booked = rows.filter((x) => x.status === 'booked');
    const pick = (x) => {
      const svc = service(x.service_id);
      if (!bookable(svc)) return null;
      const st = staffMember(x.staff_id);
      return { service_id: svc.id, service_name: svc.name, staff_id: st?.active ? st.id : null, staff_name: st?.name || '', date: x.date };
    };
    // Eerst wat geweest is (nieuwste eerst), daarna wat nog komt
    const ordered = [...booked.filter((x) => x.date <= today), ...booked.filter((x) => x.date > today)];
    const recent = [];
    for (const x of ordered) {
      if (recent.length >= 3) break;
      if (recent.some((r) => r.service_id === x.service_id)) continue;
      const r = pick(x);
      if (r) recent.push(r);
    }
    const upcoming = booked.filter((x) => x.date >= today).reverse()[0] || null;
    return {
      ...c,
      last: recent[0] || null,
      recent,
      upcoming: upcoming ? { date: upcoming.date, start: upcoming.start, service_name: upcoming.service_name } : null,
    };
  }

  /**
   * Terugkerende klant (link op dit apparaat bewaard). Een afspraaklink bewijst niet wie je bent: hij geeft
   * alleen de behandeling van die ene afspraak, nooit gegevens of andere afspraken van de klant.
   */
  on('GET', 'bookings/([^/]+)/last', ({ m }) => {
    const a = byToken(decodeURIComponent(m[1]));
    const svc = service(a.service_id);
    if (!a.customer_id || a.status === 'cancelled' || !bookable(svc)) return { last: null, recent: [] };
    const st = staffMember(a.staff_id);
    const last = { service_id: svc.id, service_name: svc.name, staff_id: st?.active ? st.id : null, staff_name: st?.name || '', date: a.date };
    return { last, recent: [last] };
  });

  /**
   * Bekende klant op de boekingspagina: eerst een code van 6 cijfers per mail, pas daarna tonen we naam en
   * behandelingen. Het antwoord is hetzelfde of het adres bekend is of niet, zodat niemand kan uitproberen wie
   * er klant is. Hooguit 3 codes per uur per adres en 30 per uur per salon; 5 pogingen per code; 15 minuten geldig.
   */
  const codes = () => { let m = LOGIN_CODES.get(db); if (!m) LOGIN_CODES.set(db, (m = { by: new Map(), sends: [] })); return m; };
  on('POST', 'customers/lookup', ({ b }) => {
    const email = str(b.email, 160).toLowerCase();
    if (!isEmail(email)) throw bad('Vul een geldig e-mailadres in');
    // Zonder code (instelling): de klant vult zelf alles in. We laten niet merken of het adres bekend is.
    if (!getSettings(db).lookup_code) return { no_code: true };
    if (!channels.email && !demo) return { no_email: true };
    const c = db.prepare('SELECT id, first_name, email FROM customers WHERE lower(email) = ? ORDER BY id DESC').get(email);
    const store = codes();
    const t = Date.now();
    store.sends = store.sends.filter((x) => x > t - 3600_000);
    const prev = store.by.get(email);
    const recent = (prev?.sent || []).filter((x) => x > t - 3600_000);
    if (recent.length >= 3) throw new HttpError(429, 'Je hebt al een paar codes gevraagd. Gebruik de laatste code uit je mail, of probeer het over een uur opnieuw.');
    if (store.sends.length >= 30) throw new HttpError(429, 'Er worden nu te veel codes gevraagd. Probeer het later opnieuw.');
    const code = String(globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
    recent.push(t);
    store.by.set(email, { code, customer_id: c?.id || null, expires: t + 15 * 60_000, tries: 0, sent: recent });
    if (c) {
      store.sends.push(t);
      if (!demo) {
        const salon = getSettings(db).salon_name;
        queueMessage({ customer_id: c.id, kind: 'login_code', channel: 'email', to: c.email, subject: `Je code voor ${salon}: ${code}`,
          body: `Hoi ${c.first_name},\n\nJe code om in te loggen bij ${salon} is:\n\n${code}\n\nDe code werkt 15 minuten. Heb je niet geprobeerd in te loggen? Dan kun je deze mail negeren.` });
      }
    }
    // In de demo gaat er geen mail weg: de code staat dan in het antwoord (alleen voor een bekend adres)
    return demo ? { sent: true, demo_code: c ? code : null } : { sent: true };
  });
  on('POST', 'customers/lookup/verify', ({ b }) => {
    const email = str(b.email, 160).toLowerCase();
    const code = String(b.code || '').replace(/\D/g, '');
    const store = codes();
    const e = store.by.get(email);
    if (!e || e.expires < Date.now() || e.tries >= 5) throw bad('Deze code is verlopen. Vraag een nieuwe code aan.');
    if (!e.customer_id || code !== e.code) {
      e.tries++;
      throw bad(e.tries >= 5 ? 'Te vaak een verkeerde code. Vraag een nieuwe code aan.' : 'Deze code klopt niet. Kijk nog even in je mail.');
    }
    store.by.delete(email);
    const { phone, ...h } = customerHistory(e.customer_id);
    return { found: true, ...h };
  });

  on('POST', 'bookings/([^/]+)/cancel', ({ m }) => {
    const a = byToken(decodeURIComponent(m[1]));
    if (!canCancel(a)) throw bad(a.status !== 'booked' ? 'Deze afspraak is al geannuleerd of voorbij.' : lateText());
    db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(a.id);
    logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'appt_cancelled', text: `Afspraak op ${apptWhen(a)} online geannuleerd door de klant`, actor: 'klant', source: 'online' });
    afterFreed(a);
    return { ok: true };
  });

  // =====================================================================
  // Admin: agenda, klanten, behandelingen, medewerkers, instellingen
  // =====================================================================
  const admin = (method, pattern, fn) => on(method, `admin/${pattern}`, fn, { admin: true });

  // ---------- Online betalen (Mollie): aanbetaling en betaalverzoek ----------
  // De API maakt alleen een betaling met een eigen link (betalen.html?t=...). Pas als de klant op betalen
  // klikt, maakt de server (app.js) de betaling bij Mollie aan. In de demo wordt het betalen nagebootst.
  const canPayOnline = () => !!channels.mollie || demo;
  const payUrl = (token) => `${siteBase()}betalen.html?t=${token}`;
  const stampPlus = (min) => {
    const n = now();
    const t = n.minutes + Number(min);
    const d = addDays(n.date, Math.floor(t / 1440));
    return `${d} ${toHHMM(((t % 1440) + 1440) % 1440)}:00`;
  };
  const onlinePayment = (id) => db.prepare('SELECT * FROM online_payments WHERE id = ?').get(Number(id));
  const paymentByToken = (token) => db.prepare('SELECT * FROM online_payments WHERE token = ?').get(String(token));
  function createOnlinePayment({ kind, appointment_id = null, customer_id = null, amount_cents, description, invoice_id = null, provider = 'mollie', checkout_url = '' }) {
    let token;
    do token = randomToken(); while (paymentByToken(token));
    const id = db.prepare('INSERT INTO online_payments (kind, appointment_id, customer_id, amount_cents, description, token, created_at, invoice_id, provider, checkout_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(kind, appointment_id, customer_id, amount_cents, str(description, 200), token, stamp(), invoice_id, provider, checkout_url).lastInsertRowid;
    return onlinePayment(id);
  }
  /** Hoeveel aanbetaling deze online boeking vraagt (0 = geen) */
  function depositFor(svc, customerId, apptId) {
    const s = getSettings(db);
    if (!s.deposit_enabled || !canPayOnline()) return 0;
    if (s.deposit_who !== 'all') {
      // Bekende klant: al eens geweest, of een andere afspraak die al vaststaat (aanbetaald of door de salon gemaakt)
      const before = db.prepare(`SELECT COUNT(*) AS n FROM appointments WHERE customer_id = ? AND id != ? AND status IN ('booked', 'no_show')
        AND (date < ? OR deposit_status IN ('', 'paid'))`).get(customerId, apptId, now().date).n;
      if (before) return 0;
    }
    const price = svc.price_cents || 0;
    const want = s.deposit_type === 'percent' ? Math.round((price * (s.deposit_percent || 25)) / 100) : (s.deposit_amount_cents || 1000);
    const amount = Math.min(want, price || want);
    return amount >= 100 ? amount : 0;
  }
  /** Niet op tijd betaald: de afspraak vervalt en de plek komt weer vrij */
  function expireDeposits() {
    const due = db.prepare("SELECT id FROM appointments WHERE deposit_status = 'open' AND status = 'booked' AND deposit_due < ?").all(stamp());
    for (const { id } of due) {
      const a = getAppt(id);
      tx(db, () => {
        db.prepare("UPDATE appointments SET status = 'cancelled', deposit_status = 'expired' WHERE id = ?").run(id);
        db.prepare("UPDATE online_payments SET status = 'expired' WHERE appointment_id = ? AND kind = 'deposit' AND status != 'paid'").run(id);
        logEvent({ customer_id: a.customer_id, appointment_id: id, kind: 'appt_cancelled', text: `Afspraak op ${apptWhen(a)} vervallen: de aanbetaling is niet op tijd betaald`, actor: 'systeem', source: 'online' });
      });
      afterFreed(a);
    }
  }
  /** Nieuwe status van een betaling verwerken (van Mollie, of nagebootst in de demo) */
  function applyPaymentStatus(p, status) {
    if (!p || p.status === 'paid' || p.status === 'revoked' || p.status === status) return p;
    const ok = ['open', 'pending', 'authorized', 'paid', 'failed', 'canceled', 'expired'].includes(status);
    if (!ok) return p;
    const st = status === 'pending' || status === 'authorized' ? 'open' : status;
    tx(db, () => {
      db.prepare('UPDATE online_payments SET status = ?, paid_at = ? WHERE id = ?').run(st, st === 'paid' ? stamp() : null, p.id);
      if (st !== 'paid') return;
      if (p.kind === 'invoice' && p.invoice_id) {
        const inv = invoiceRow(p.invoice_id);
        if (inv && inv.status === 'open') markInvoicePaid(inv, 'online', 'klant', now().date);
        return;
      }
      const what = p.kind === 'deposit' ? 'Aanbetaling' : `Betaalverzoek (${p.description})`;
      logEvent({ customer_id: p.customer_id, appointment_id: p.appointment_id, kind: 'payment', text: `${what} van ${euroTxt(p.amount_cents)} ${p.provider === 'link' ? 'betaald (via eigen betaallink, door de salon bevestigd)' : 'online betaald'}`, actor: 'klant', source: 'online' });
      if (p.kind === 'deposit' && p.appointment_id) {
        const a = getAppt(p.appointment_id);
        if (a && a.status === 'cancelled' && a.deposit_status === 'expired') {
          // Te laat betaald, de afspraak was al vervallen: alleen terugzetten als de plek nog vrij is
          const free = !clashWith(busyFor(db, a.staff_id, a.date, a.id), a.start_min, a.end_min, a.gap_min ? { start: a.gap_start, min: a.gap_min } : null);
          if (free) {
            db.prepare("UPDATE appointments SET status = 'booked', deposit_status = 'paid' WHERE id = ?").run(a.id);
            logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'appt_changed', text: 'Afspraak weer actief: de aanbetaling is (te laat) toch betaald', actor: 'systeem', source: 'online' });
          } else {
            logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'payment', text: `Let op: aanbetaling te laat betaald en de plek is weg. Stort ${euroTxt(p.amount_cents)} terug of plan een nieuwe afspraak.`, actor: 'systeem', source: 'online' });
          }
        } else if (a) db.prepare("UPDATE appointments SET deposit_status = 'paid' WHERE id = ?").run(a.id);
      }
    });
    return paymentByToken(p.token);
  }
  const publicPayment = (p) => {
    const a = p.appointment_id ? getAppt(p.appointment_id) : null;
    const s = getSettings(db);
    return {
      kind: p.kind, amount_cents: p.amount_cents, description: p.description, status: p.status,
      salon_name: s.salon_name, logo: s.logo || '', phone: s.phone, deposit_text: p.kind === 'deposit' ? s.deposit_text : '',
      appointment: a ? { ...publicAppt(a), token: db.prepare('SELECT token FROM appointments WHERE id = ?').get(a.id)?.token || null } : null,
      invoice_token: p.invoice_id ? invoiceRow(p.invoice_id)?.token || null : null,
      due: a && a.deposit_status === 'open' ? a.deposit_due : null,
      can_pay: canPayOnline() && ['open', 'failed', 'canceled'].includes(p.status) && !(a && a.status === 'cancelled' && p.kind === 'deposit' && a.deposit_status !== 'expired'),
      demo: demo && !channels.mollie,
    };
  };
  on('GET', 'pay/([\\w-]+)', ({ m }) => {
    const p = paymentByToken(m[1]);
    if (!p) throw notFound('Betaling');
    return publicPayment(p);
  });
  // Met Mollie handelt de server (app.js) dit af; hier alleen de demo
  on('POST', 'pay/([\\w-]+)/start', ({ m }) => {
    const p = paymentByToken(m[1]);
    if (!p) throw notFound('Betaling');
    if (!demo) throw bad('Online betalen is nog niet ingesteld. Neem contact op met de salon.');
    return { demo: true };
  });
  on('POST', 'pay/([\\w-]+)/demo', ({ m, b }) => {
    if (!demo) throw notFound('Betaling');
    const p = paymentByToken(m[1]);
    if (!p) throw notFound('Betaling');
    return publicPayment(applyPaymentStatus(p, b.status === 'paid' ? 'paid' : 'failed'));
  });

  /** Betaalverzoek sturen (per e-mail of WhatsApp) met een betaallink */
  admin('POST', 'payment-requests', ({ b, actor }) => {
    // Eigen betaallink (bv. gemaakt in de app van Rabo Smart Pay of Tikkie): die gaat zo in het bericht,
    // en de salon zet zelf op betaald. Anders maakt de site de betaling (Mollie).
    const own = str(b.link, 500);
    if (own && !/^https:\/\/\S+$/.test(own)) throw bad('De betaallink moet beginnen met https://');
    if (!own && !canPayOnline()) throw bad('Plak een betaallink (bijvoorbeeld uit Rabo Smart Pay of Tikkie), of koppel Mollie (zie Instellingen → Online betalen)');
    const c = customerRow(int(b.customer_id));
    if (!c) throw notFound('Klant');
    const amount = Math.round(Number(b.amount_cents));
    if (!Number.isInteger(amount) || amount < 100 || amount > 500_000) throw bad('Kies een bedrag tussen € 1 en € 5.000');
    const description = str(b.description, 200);
    if (!description) throw bad('Vul een omschrijving in');
    const ch = b.channel === 'whatsapp' ? 'whatsapp' : 'email';
    const to = addrFor(c, ch);
    if (!to) throw bad(ch === 'email' ? 'Van deze klant is geen e-mailadres bekend' : 'Van deze klant is geen mobiel nummer bekend');
    const p = createOnlinePayment({ kind: 'request', customer_id: c.id, amount_cents: amount, description, ...(own ? { provider: 'link', checkout_url: own } : {}) });
    const s = getSettings(db);
    const vars = msgVars(c, null, { bedrag: euroTxt(amount), omschrijving: description, link: own || payUrl(p.token) });
    const msg = queueMessage({ customer_id: c.id, kind: 'payment', channel: ch, to, subject: fillVars(s.payment_request_subject, vars), body: str(b.body, 5000) ? fillVars(String(b.body), vars) : fillVars(s.payment_request_template, vars) });
    logEvent({ customer_id: c.id, kind: 'payment', actor, text: `Betaalverzoek van ${euroTxt(amount)} (${description}) via ${chanNl(ch)} ${msg.status === 'pending' ? 'verstuurd' : 'klaargezet'}` });
    return created({ payment: p, message: msg, url: own || payUrl(p.token) });
  });
  /** Betaling via een eigen betaallink: de salon ziet in de bank-app dat er betaald is en zet hem hier op betaald */
  admin('POST', 'payments/(\\d+)/paid', ({ m, actor }) => {
    const p = onlinePayment(m[1]);
    if (!p) throw notFound('Betaling');
    if (p.provider !== 'link') throw bad('Een online betaling (Mollie) wordt vanzelf op betaald gezet');
    if (p.status === 'paid') throw bad('Deze betaling is al betaald');
    applyPaymentStatus(p, 'paid');
    return onlinePayment(p.id);
  });
  admin('GET', 'payments', ({ q }) => {
    const cid = int(q.get('customer_id'));
    const rows = db.prepare(`SELECT p.*, trim(c.first_name || ' ' || c.last_name) AS customer_name, s.number AS sale_number FROM online_payments p
      LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN sales s ON s.id = p.used_sale_id
      ${cid ? 'WHERE p.customer_id = ?' : ''} ORDER BY p.id DESC LIMIT 200`).all(...(cid ? [cid] : []));
    return rows.map((p) => ({ ...p, url: p.provider === 'link' ? p.checkout_url : payUrl(p.token) }));
  });
  admin('DELETE', 'payments/(\\d+)', ({ m, actor }) => {
    const p = onlinePayment(m[1]);
    if (!p) throw notFound('Betaling');
    if (p.status === 'paid') throw bad('Deze betaling is al betaald');
    db.prepare("UPDATE online_payments SET status = 'revoked' WHERE id = ?").run(p.id);
    logEvent({ customer_id: p.customer_id, kind: 'payment', actor, text: `Betaalverzoek van ${euroTxt(p.amount_cents)} ingetrokken` });
    return { ok: true };
  });

  // ---------- Prijswijzigingen op een datum ----------
  /** Geplande prijzen waarvan de datum is aangebroken doorvoeren (draait bij elke aanvraag; een snelle query) */
  function applyPriceChanges() {
    const today = now().date;
    const due = db.prepare('SELECT * FROM price_changes WHERE applied_at IS NULL AND start_date <= ? ORDER BY start_date, id').all(today);
    if (!due.length) return;
    tx(db, () => {
      for (const p of due) {
        const table = p.kind === 'product' ? 'products' : 'services';
        db.prepare(`UPDATE ${table} SET price_cents = ? WHERE id = ?`).run(p.price_cents, p.ref_id);
        db.prepare('UPDATE price_changes SET applied_at = ? WHERE id = ?').run(stamp(), p.id);
      }
    });
  }
  const pendingPrices = () => db.prepare('SELECT * FROM price_changes WHERE applied_at IS NULL ORDER BY start_date, id').all();

  /** Afronden op hele bedragen: 0 = op de cent, 50 = op 50 cent, 100 = op hele euro's */
  const roundTo = (cents, step) => (step ? Math.round(cents / step) * step : Math.round(cents));

  admin('GET', 'price-changes', () => ({
    pending: pendingPrices(),
    applied: db.prepare('SELECT * FROM price_changes WHERE applied_at IS NOT NULL ORDER BY applied_at DESC, id DESC LIMIT 200').all(),
  }));

  /**
   * Prijzen plannen. b: { start_date, kind: service|product|both, mode: percent|prices, percent, round (0|10|50|100),
   *   ids: [..] (leeg = alles), prices: { id: cents } (mode prices), dry_run }
   * Per behandeling (of product) en datum geldt één geplande prijs; een nieuwe vervangt de oude.
   */
  admin('POST', 'price-changes', ({ b, actor }) => {
    const today = now().date;
    const start = b.start_date || today;
    if (!isValidDate(start)) throw bad('Kies een geldige ingangsdatum');
    if (start < today) throw bad('De ingangsdatum kan niet in het verleden liggen');
    const kinds = b.kind === 'both' ? ['service', 'product'] : [b.kind === 'product' ? 'product' : 'service'];
    const step = [0, 10, 50, 100].includes(Number(b.round)) ? Number(b.round) : 0;
    const ids = Array.isArray(b.ids) && b.ids.length ? new Set(b.ids.map(Number)) : null;
    const out = [];
    for (const kind of kinds) {
      const rows = kind === 'product'
        ? db.prepare('SELECT id, name, price_cents FROM products WHERE active = 1 ORDER BY sort, id').all()
        : byCategory(db.prepare('SELECT s.id, s.name, s.price_cents, s.category, s.sort, (SELECT COUNT(*) FROM services c WHERE c.parent_id = s.id) AS groups FROM services s').all()).filter((s) => !s.groups);
      for (const r of rows) {
        if (b.mode !== 'prices' && ids && !ids.has(r.id) && kind === 'service') continue;
        let price;
        if (b.mode === 'prices') {
          const v = (b.prices || {})[kind === 'product' ? `p${r.id}` : r.id];
          if (v === undefined || v === '' || v === null) continue;
          price = Math.round(Number(v));
          if (!Number.isFinite(price) || price < 0) throw bad(`Ongeldige prijs voor ${r.name}`);
        } else {
          const pct = Number(b.percent);
          if (!Number.isFinite(pct) || pct < -50 || pct > 100 || pct === 0) throw bad('Kies een percentage tussen -50 en 100');
          price = roundTo((r.price_cents * (100 + pct)) / 100, step);
        }
        if (price === r.price_cents) continue;
        out.push({ kind, ref_id: r.id, name: r.name, old_cents: r.price_cents, price_cents: price });
      }
    }
    if (b.dry_run) return { start_date: start, changes: out };
    if (!out.length) throw bad('Er verandert geen enkele prijs');
    tx(db, () => {
      for (const c of out) {
        db.prepare('DELETE FROM price_changes WHERE applied_at IS NULL AND kind = ? AND ref_id = ? AND start_date = ?').run(c.kind, c.ref_id, start);
        db.prepare('INSERT INTO price_changes (kind, ref_id, price_cents, start_date, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(c.kind, c.ref_id, c.price_cents, start, b.mode === 'prices' ? '' : `${Number(b.percent) > 0 ? '+' : ''}${Number(b.percent)}%`, actor || '', stamp());
      }
    });
    applyPriceChanges();
    return created({ start_date: start, count: out.length });
  });
  admin('DELETE', 'price-changes/(\\d+)', ({ m }) => {
    const r = db.prepare('DELETE FROM price_changes WHERE id = ? AND applied_at IS NULL').run(Number(m[1]));
    if (!r.changes) throw notFound('Geplande prijs');
    return { ok: true };
  });
  admin('DELETE', 'price-changes', ({ q }) => {
    const date = q.get('start_date');
    if (!isValidDate(date)) throw bad('Kies een datum');
    return { ok: true, deleted: db.prepare('DELETE FROM price_changes WHERE applied_at IS NULL AND start_date = ?').run(date).changes };
  });

  admin('GET', 'bootstrap', ({ user }) => ({
    me: user ? { id: user.id, name: user.name, role: user.role, staff_id: user.staff_id } : { id: 0, name: '', role: 'eigenaar', staff_id: null },
    accounts: db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').get().n,
    price_changes: pendingPrices(),
    settings: getSettings(db),
    own_mail: (() => { try { const r = db.prepare('SELECT enabled, status, error FROM own_mail WHERE id = 1').get(); return r ? { enabled: !!r.enabled, status: r.status, error: r.error } : null; } catch { return null; } })(),
    channels: { email: !!channels.email, whatsapp: !!channels.whatsapp, mollie: !!channels.mollie, mollie_test: !!channels.mollie_test, demo },
    today: now().date,
    staff: db.prepare('SELECT * FROM staff ORDER BY sort, id').all(),
    services: byCategory(db.prepare('SELECT s.*, (SELECT COUNT(*) FROM services c WHERE c.parent_id = s.id) AS variant_count FROM services s ORDER BY s.sort, s.id').all()),
    categories: categoryList(),
    products: db.prepare('SELECT * FROM products ORDER BY sort, id').all(),
  }));

  // Klein en snel: de agenda vraagt dit elke paar seconden en laadt alleen opnieuw als het getal veranderd is
  admin('GET', 'changes', () => ({ v: `${BOOT_ID}.${CHANGES.get(db) || 0}` }));

  admin('GET', 'calendar', ({ q }) => {
    queueReminders();
    const from = q.get('from');
    const days = Math.min(Math.max(Number(q.get('days')) || 1, 1), 42); // maandweergave: 6 weken
    if (!isValidDate(from)) throw bad('Ongeldige datum');
    const to = addDays(from, days - 1);
    const rows = db.prepare(`${APPT_SELECT} WHERE a.date BETWEEN ? AND ? AND a.status IN ('booked', 'no_show') ORDER BY a.date, a.start_min`).all(from, to);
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
    const changes = `${BOOT_ID}.${CHANGES.get(db) || 0}`;
    const waitlist = {
      waiting: db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE status = 'waiting' AND date_to >= ?").get(now().date).n,
      manual: db.prepare("SELECT COUNT(*) AS n FROM messages WHERE status IN ('manual', 'failed')").get().n,
    };
    return { from, to, appointments: rows.map(presentAppt), roster, waitlist, breaks: breaksBetween(from, days), changes };
  });

  // ---------- Vrije tijden voor de salon (verplaatsen, eerstvolgende vrije tijd) ----------
  /** Zonder minimale voortijd of maximum vooruit; wel het rooster, pauzes en andere afspraken */
  function adminFree({ date, duration, gap, staffId, excludeId, getWork, svc = null, step = 15 }) {
    const n = now();
    if (date < n.date) return [];
    const earliest = date === n.date ? Math.ceil(n.minutes / step) * step : 0;
    const out = [];
    for (const s of staffFor(staffId, svc)) {
      const ranges = getWork(s.id, date);
      if (!ranges.length) continue;
      for (const t of freeSlots({ ranges, duration, step, busy: busyFor(db, s.id, date, excludeId), earliest, gap })) {
        out.push({ date, time: toHHMM(t), minutes: t, staff_id: s.id, staff_name: s.name });
      }
    }
    return out.sort((a, b) => a.minutes - b.minutes || a.staff_id - b.staff_id);
  }
  /** Duur en inwerktijd uit de behandeling, de afspraak die verplaatst wordt, of de query */
  function freeInput(q) {
    const ex = q.get('exclude_id') ? getAppt(Number(q.get('exclude_id'))) : null;
    const svc = q.get('service_id') ? service(q.get('service_id')) : (ex?.service_id ? service(ex.service_id) : null);
    const duration = Number(q.get('duration')) || (ex ? ex.end_min - ex.start_min : svc?.duration_min) || 30;
    let gap = null;
    if (q.get('gap_min') !== null && q.get('gap_min') !== '') gap = Number(q.get('gap_min')) ? { start: Number(q.get('gap_start')), min: Number(q.get('gap_min')) } : null;
    else if (ex) gap = ex.gap_min ? { start: ex.gap_start, min: ex.gap_min } : null;
    else if (svc) gap = serviceGap(svc);
    return { duration, gap, svc, excludeId: ex?.id ?? null, staffId: q.get('staff_id') ? Number(q.get('staff_id')) : null };
  }
  admin('GET', 'free', ({ q }) => {
    const date = q.get('date');
    if (!isValidDate(date)) throw bad('Kies een datum');
    const inp = freeInput(q);
    return { date, slots: adminFree({ date, ...inp, getWork: workGetter(date, date) }) };
  });
  admin('GET', 'next-free', ({ q }) => {
    const from = isValidDate(q.get('from')) && q.get('from') > now().date ? q.get('from') : now().date;
    const count = Math.min(Math.max(Number(q.get('count')) || 8, 1), 30);
    const inp = freeInput(q);
    const last = addDays(from, 90);
    const getWork = workGetter(from, last);
    const out = [];
    for (let d = from; d <= last && out.length < count; d = addDays(d, 1)) {
      // Per dag per medewerker alleen de eerste paar tijden, zodat je ook andere dagen ziet
      const day = adminFree({ date: d, ...inp, getWork });
      const perStaff = {};
      for (const x of day) {
        if ((perStaff[x.staff_id] = (perStaff[x.staff_id] || 0) + 1) > 3) continue;
        out.push(x);
        if (out.length >= count) break;
      }
    }
    return { slots: out };
  });

  // ---------- Terugkerende pauzes ----------
  const BREAK_REPEATS = ['none', 'weekly', 'biweekly', '4weekly'];
  function readBreak(b, ex = {}) {
    const staff = staffMember(b.staff_id ?? ex.staff_id);
    if (!staff) throw bad('Kies een medewerker');
    const start_date = b.start_date ?? ex.start_date;
    if (!isValidDate(start_date)) throw bad('Kies een geldige datum');
    const startStr = b.start ?? (ex.start_min != null ? toHHMM(ex.start_min) : null);
    if (!isTime(startStr)) throw bad('Kies een begintijd');
    const duration_min = Number(b.duration_min ?? ex.duration_min);
    if (!Number.isInteger(duration_min) || duration_min < 5 || duration_min > 480) throw bad('Duur moet tussen 5 en 480 minuten zijn');
    const repeat = BREAK_REPEATS.includes(b.repeat) ? b.repeat : (ex.repeat || 'weekly');
    const end_date = b.end_date === undefined ? (ex.end_date ?? null) : (b.end_date || null);
    if (end_date && (!isValidDate(end_date) || end_date < start_date)) throw bad('De einddatum ligt voor de begindatum');
    return { staff_id: staff.id, label: str(b.label ?? ex.label, 60) || 'Pauze', start_date, end_date, start_min: toMin(startStr), duration_min, repeat };
  }
  /** Pauzes per dag in een periode (voor agenda en rooster) */
  function breaksBetween(from, days) {
    const to = addDays(from, days - 1);
    const out = [];
    for (const br of db.prepare('SELECT * FROM breaks WHERE start_date <= ? AND (end_date IS NULL OR end_date >= ?)').all(to, from)) {
      for (let i = 0; i < days; i++) {
        const d = addDays(from, i);
        if (breakOn(br, d)) out.push({ ...br, date: d, end_min: br.start_min + br.duration_min, start: toHHMM(br.start_min), end: toHHMM(br.start_min + br.duration_min) });
      }
    }
    return out;
  }
  const getBreak = (id) => db.prepare('SELECT * FROM breaks WHERE id = ?').get(Number(id));
  const insBreak = (v, skip = '') => Number(db.prepare('INSERT INTO breaks (staff_id, label, start_date, end_date, start_min, duration_min, repeat, skip_dates, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(v.staff_id, v.label, v.start_date, v.end_date, v.start_min, v.duration_min, v.repeat, skip, stamp()).lastInsertRowid);

  admin('GET', 'breaks', () => db.prepare('SELECT b.*, s.name AS staff_name FROM breaks b JOIN staff s ON s.id = b.staff_id ORDER BY s.sort, b.start_min').all());
  admin('POST', 'breaks', ({ b }) => created(getBreak(insBreak(readBreak(b)))));

  /**
   * Pauze wijzigen. scope: all (de hele reeks), from (deze dag en de volgende), day (alleen deze dag).
   * b.date: de dag waarop in de agenda geklikt is (nodig voor from en day).
   */
  admin('PUT', 'breaks/(\\d+)', ({ b, m }) => {
    const ex = getBreak(m[1]);
    if (!ex) throw notFound('Pauze');
    const scope = ['from', 'day'].includes(b.scope) && ex.repeat !== 'none' ? b.scope : 'all';
    return tx(db, () => {
      if (scope === 'all') {
        const v = readBreak(b, ex);
        db.prepare('UPDATE breaks SET staff_id = ?, label = ?, start_date = ?, end_date = ?, start_min = ?, duration_min = ?, repeat = ? WHERE id = ?')
          .run(v.staff_id, v.label, v.start_date, v.end_date, v.start_min, v.duration_min, v.repeat, ex.id);
        return getBreak(ex.id);
      }
      if (!isValidDate(b.date) || !breakOn(ex, b.date)) throw bad('Kies een dag waarop deze pauze valt');
      if (scope === 'day') {
        db.prepare('UPDATE breaks SET skip_dates = ? WHERE id = ?').run([ex.skip_dates, b.date].filter(Boolean).join(','), ex.id);
        return getBreak(insBreak({ ...readBreak({ ...b, start_date: b.date, repeat: 'none', end_date: null }, ex) }));
      }
      // Vanaf deze dag: de oude reeks stopt de dag ervoor, een nieuwe begint op deze dag
      const v = readBreak({ ...b, start_date: b.date }, ex);
      if (b.date === ex.start_date) db.prepare('DELETE FROM breaks WHERE id = ?').run(ex.id);
      else db.prepare('UPDATE breaks SET end_date = ? WHERE id = ?').run(addDays(b.date, -1), ex.id);
      return getBreak(insBreak(v, ex.skip_dates.split(',').filter((d) => d > b.date).join(',')));
    });
  });
  /** Verwijderen: scope all (de hele reeks), from (vanaf deze dag), day (alleen deze dag overslaan) */
  admin('DELETE', 'breaks/(\\d+)', ({ q, m }) => {
    const ex = getBreak(m[1]);
    if (!ex) throw notFound('Pauze');
    const scope = q.get('scope') || 'all', date = q.get('date');
    if (scope === 'day' && isValidDate(date)) db.prepare('UPDATE breaks SET skip_dates = ? WHERE id = ?').run([ex.skip_dates, date].filter(Boolean).join(','), ex.id);
    else if (scope === 'from' && isValidDate(date) && date > ex.start_date) db.prepare('UPDATE breaks SET end_date = ? WHERE id = ?').run(addDays(date, -1), ex.id);
    else db.prepare('DELETE FROM breaks WHERE id = ?').run(ex.id);
    return { ok: true };
  });

  function readApptInput(b, existing) {
    const staff = staffMember(b.staff_id ?? existing?.staff_id);
    if (!staff) throw bad('Kies een medewerker');
    const svcId = 'service_id' in b ? b.service_id : existing?.service_id;
    const svc = svcId ? service(svcId) : null;
    if (svcId && !svc) throw bad('Onbekende behandeling');
    if (svc && svc.id !== existing?.service_id && isGroup(svc.id)) throw bad(`Kies een variant van ${svc.name}`);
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
    const gap = readGap(b, existing, svc, duration);
    return { staff, svc, date, start_min, end_min, gap, notes: b.notes !== undefined ? str(b.notes, 1000) : existing?.notes ?? '' };
  }

  /**
   * Inwerktijd van een afspraak: uit de body (gap_start/gap_min, gap_min 0 = geen), anders van de
   * behandeling (bij een nieuwe afspraak of een andere behandeling), anders de bestaande zolang die past.
   */
  function readGap(b, existing, svc, duration) {
    let gap;
    if (b.gap_min !== undefined) {
      const min = Number(b.gap_min) || 0;
      if (!min) return null;
      const start = Number(b.gap_start);
      if (!Number.isInteger(min) || min < 5 || !Number.isInteger(start) || start < 5) throw bad('Ongeldige inwerktijd');
      gap = { start, min };
      if (start + min > duration - 5) throw bad('De inwerktijd past niet in de duur van de afspraak (er moet ook tijd zijn om af te ronden)');
      return gap;
    }
    const svcChanged = !existing || (svc?.id ?? null) !== (existing.service_id ?? null);
    gap = svcChanged ? serviceGap(svc) : existing.gap_min ? { start: existing.gap_start, min: existing.gap_min } : null;
    if (gap && gap.start + gap.min >= duration) gap = null; // past niet meer (bv. ingekort)
    return gap;
  }

  function checkConflict(staffId, date, start, end, excludeId, allow, gap = null) {
    if (allow) return;
    const clash = clashWith(busyFor(db, staffId, date, excludeId), start, end, gap);
    if (clash?.brk) throw new HttpError(409, `Valt in de ${clash.label.toLowerCase()} (${toHHMM(clash.start_min)}–${toHHMM(clash.end_min)}). Toch opslaan?`);
    if (clash) {
      const c = getAppt(clash.id);
      throw new HttpError(409, `Overlapt met ${c.customer_name || 'een afspraak'} (${c.start}–${c.end}). Toch opslaan?`);
    }
  }

  function customerFromBody(b, actor = '') {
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
      const id = findOrCreateCustomer({ first_name, last_name: str(b.customer.last_name, 80), email, phone: str(b.customer.phone, 40) });
      const fc = findOrCreateCustomer.last;
      if (fc.created) logEvent({ customer_id: id, kind: 'customer_created', text: 'Klant aangemaakt bij het maken van een afspraak', actor });
      else if (fc.changed) logEvent({ customer_id: id, kind: 'customer_updated', text: 'Klantgegevens gewijzigd bij het maken van een afspraak', actor });
      return id;
    }
    return null; // afspraak zonder klant (bv. blokkade / pauze)
  }

  admin('POST', 'appointments', ({ b, actor }) => {
    const id = tx(db, () => {
      const v = readApptInput(b);
      checkConflict(v.staff.id, v.date, v.start_min, v.end_min, null, b.allow_overlap, v.gap);
      const customerId = customerFromBody(b, actor);
      const id = Number(db.prepare(
        `INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, notes, source, token, created_at, created_by, gap_start, gap_min)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'salon', ?, ?, ?, ?, ?)`
      ).run(customerId, v.staff.id, v.svc?.id ?? null, v.date, v.start_min, v.end_min, v.notes, randomToken(), stamp(), actor, v.gap?.start ?? null, v.gap?.min ?? 0).lastInsertRowid);
      logEvent({ customer_id: customerId, appointment_id: id, kind: 'appt_created', text: `Afspraak gemaakt voor ${dmy(v.date)} om ${toHHMM(v.start_min)}${v.svc ? ` (${v.svc.name}, bij ${v.staff.name})` : ` (bij ${v.staff.name})`}`, actor });
      const wlId = int(b.waitlist_id);
      if (wlId && db.prepare("UPDATE waitlist SET status = 'booked', appointment_id = ? WHERE id = ? AND status = 'waiting'").run(id, wlId).changes) {
        logEvent({ customer_id: customerId, appointment_id: id, kind: 'waitlist', text: 'Van de wachtlijst: afspraak gemaakt', actor });
      }
      return id;
    });
    if (b.send_confirm) sendConfirm(id);
    return created(getAppt(id));
  });

  admin('PUT', 'appointments/(\\d+)', ({ b, m, actor }) => {
    tx(db, () => {
      const existing = getAppt(m[1]);
      if (!existing) throw notFound('Afspraak');
      const v = readApptInput(b, existing);
      checkConflict(v.staff.id, v.date, v.start_min, v.end_min, existing.id, b.allow_overlap, v.gap);
      const customerId = b.customer_id !== undefined || b.customer ? customerFromBody(b, actor) : existing.customer_id;
      const parts = [];
      if (v.date !== existing.date || v.start_min !== existing.start_min) parts.push(`verplaatst naar ${dmy(v.date)} om ${toHHMM(v.start_min)}`);
      if (v.staff.id !== existing.staff_id) parts.push(`nu bij ${v.staff.name}`);
      if ((v.svc?.id ?? null) !== (existing.service_id ?? null)) parts.push(`behandeling: ${v.svc ? v.svc.name : 'geen'}`);
      else if (v.end_min - v.start_min !== existing.end_min - existing.start_min) parts.push(`duur ${v.end_min - v.start_min} min`);
      if (customerId && customerId !== existing.customer_id) {
        logEvent({ customer_id: customerId, appointment_id: existing.id, kind: 'appt_created', text: `Afspraak op ${dmy(v.date)} om ${toHHMM(v.start_min)} op naam van deze klant gezet`, actor });
      } else if (parts.length) {
        const moved = parts[0].startsWith('verplaatst');
        logEvent({ customer_id: customerId, appointment_id: existing.id, kind: moved ? 'appt_moved' : 'appt_changed', text: `Afspraak ${moved ? '' : `op ${apptWhen(existing)} gewijzigd: `}${parts.join(', ')}`, actor });
      }
      db.prepare(
        `UPDATE appointments SET customer_id = ?, staff_id = ?, service_id = ?, date = ?, start_min = ?, end_min = ?, notes = ?, gap_start = ?, gap_min = ?
         WHERE id = ?`
      ).run(customerId, v.staff.id, v.svc?.id ?? null, v.date, v.start_min, v.end_min, v.notes, v.gap?.start ?? null, v.gap?.min ?? 0, existing.id);
      if (v.date !== existing.date || v.start_min !== existing.start_min) {
        db.prepare('UPDATE appointments SET reminded_email_at = NULL, reminded_wa_at = NULL WHERE id = ?').run(existing.id);
      }
      const gapMore = (v.gap?.min || 0) > (existing.gap_min || 0);
      const freed = gapMore || v.date !== existing.date || v.staff.id !== existing.staff_id || v.start_min > existing.start_min || v.end_min < existing.end_min;
      if (freed && existing.status === 'booked') afterFreed(existing);
    });
    return getAppt(m[1]);
  });

  admin('DELETE', 'appointments/(\\d+)', ({ q, m, actor }) => {
    const a = getAppt(m[1]);
    if (!a) throw notFound('Afspraak');
    if (a.sale_id) throw bad('Deze afspraak is al afgerekend en kan niet geannuleerd worden');
    // following=1: deze en alle latere (open) afspraken van dezelfde reeks
    const list = q.get('following') === '1' && a.series_id
      ? db.prepare(`${APPT_SELECT} WHERE a.series_id = ? AND a.status = 'booked' AND a.sale_id IS NULL AND (a.date > ? OR (a.date = ? AND a.start_min >= ?)) ORDER BY a.date`).all(a.series_id, a.date, a.date, a.start_min).map(presentAppt)
      : [a];
    tx(db, () => {
      for (const x of list) db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(x.id);
      if (list.length > 1) logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'appt_cancelled', text: `${list.length} afspraken van de reeks geannuleerd (vanaf ${apptWhen(a)})`, actor });
      else logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'appt_cancelled', text: `Afspraak op ${apptWhen(a)} geannuleerd`, actor });
      for (const x of list) afterFreed(x);
    });
    return { ok: true, cancelled: list.length };
  });

  // ---------- Terugkerende afspraken ----------
  function readWeeks(v, allowEmpty = false) {
    if (allowEmpty && (v === null || v === '' || v === undefined || Number(v) === 0)) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 52) throw bad('Kies een tussenperiode van 1 tot 52 weken');
    return n;
  }

  /** Kan deze afspraak op die datum? Controleert rooster, afwezigheid en andere afspraken. */
  function checkRepeatDate(base, date, getRoster) {
    const st = staffMember(base.staff_id);
    if (!st || !st.active) return { ok: false, reason: 'Medewerker niet meer actief' };
    const { shifts, absences } = getRoster;
    const day = dayFor(shifts, absences, base.staff_id, date);
    const clash = clashWith(busyFor(db, base.staff_id, date), base.start_min, base.end_min, base.gap_min ? { start: base.gap_start, min: base.gap_min } : null);
    if (clash?.brk) return { ok: false, reason: `${clash.label} ${toHHMM(clash.start_min)}–${toHHMM(clash.end_min)}` };
    if (clash) {
      const c = getAppt(clash.id);
      return { ok: false, reason: `Bezet: ${c.customer_name || c.notes || 'blokkade'} ${c.start}–${c.end}` };
    }
    const inWork = day.work.some((r) => r.start_min <= base.start_min && r.end_min >= base.end_min);
    if (!inWork) {
      const abs = day.absences[0];
      return { ok: false, reason: abs ? `${st.name} afwezig: ${abs.description}` : `${st.name} werkt dan niet (rooster)` };
    }
    return { ok: true, reason: '' };
  }

  /**
   * Afspraak herhalen met een vaste tussenperiode.
   * b: { every_weeks, until (datum) of count, dry_run, dates (de gekozen datums), remember }
   */
  admin('POST', 'appointments/(\\d+)/repeat', ({ b, m, actor }) => {
    const base = getAppt(m[1]);
    if (!base) throw notFound('Afspraak');
    if (!base.customer_id) throw bad('Een blokkade kan niet herhaald worden');
    const weeks = readWeeks(b.every_weeks);
    let until = b.until;
    const count = b.count === undefined ? null : Number(b.count);
    if (count !== null && (!Number.isInteger(count) || count < 1 || count > 60)) throw bad('Ongeldig aantal');
    if (count === null && !isValidDate(until)) throw bad('Kies een einddatum');
    const cand = [];
    for (let i = 1; i <= 60; i++) {
      const d = addDays(base.date, i * 7 * weeks);
      if (count !== null ? i > count : d > until) break;
      cand.push(d);
    }
    if (!cand.length) throw bad('Geen datums tussen nu en de einddatum');
    if (count === null && addDays(base.date, 61 * 7 * weeks) <= until) throw bad('Maximaal 60 afspraken per keer');
    const roster = loadRoster(db, cand[0], cand[cand.length - 1]);
    const preview = cand.map((d) => ({ date: d, ...checkRepeatDate(base, d, roster) }));
    if (b.dry_run) return { every_weeks: weeks, start: base.start, end: base.end, dates: preview };

    const chosen = Array.isArray(b.dates) ? b.dates.filter((d) => cand.includes(d)) : preview.filter((p) => p.ok).map((p) => p.date);
    if (!chosen.length) throw bad('Kies minstens één datum');
    const ids = tx(db, () => {
      const seriesId = base.series_id || base.id;
      if (!base.series_id) db.prepare('UPDATE appointments SET series_id = ? WHERE id = ?').run(seriesId, base.id);
      const ins = db.prepare(
        `INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, notes, source, token, created_at, created_by, series_id, gap_start, gap_min)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'salon', ?, ?, ?, ?, ?, ?)`
      );
      const out = chosen.map((d) => Number(ins.run(base.customer_id, base.staff_id, base.service_id, d, base.start_min, base.end_min, base.notes, randomToken(), stamp(), actor, seriesId, base.gap_start, base.gap_min || 0).lastInsertRowid));
      if (b.remember !== false) db.prepare('UPDATE customers SET rebook_weeks = ? WHERE id = ?').run(weeks, base.customer_id);
      const what = `${base.service_name ? `${base.service_name}, ` : ''}bij ${base.staff_name}, ${base.start}`;
      logEvent({
        customer_id: base.customer_id, appointment_id: out[0], kind: 'appt_created', actor,
        text: out.length === 1
          ? `Volgende afspraak ingepland over ${weeks} ${weeks === 1 ? 'week' : 'weken'}: ${dmy(chosen[0])} om ${base.start} (${what})`
          : `Reeks van ${out.length} afspraken ingepland, elke ${weeks === 1 ? 'week' : `${weeks} weken`}, ${dmy(chosen[0])} t/m ${dmy(chosen[chosen.length - 1])} (${what})`,
      });
      return out;
    });
    return created({ created: ids.map(getAppt) });
  });

  /** No-show: klant is niet gekomen. Blijft in de agenda staan (doorgestreept) voor de administratie. */
  admin('POST', 'appointments/(\\d+)/no_show', ({ b, m, actor }) => {
    const a = getAppt(m[1]);
    if (!a) throw notFound('Afspraak');
    if (!a.customer_id) throw bad('Een blokkade kan geen no-show zijn');
    const on = b.no_show !== false;
    if (on) {
      if (a.status !== 'booked') throw bad('Alleen een geplande afspraak kan een no-show worden');
      const n = now();
      if (a.date > n.date || (a.date === n.date && a.start_min > n.minutes)) throw bad('Een afspraak kan pas een no-show zijn als hij begonnen is');
    } else if (a.status !== 'no_show') throw bad('Deze afspraak is geen no-show');
    db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(on ? 'no_show' : 'booked', a.id);
    logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: on ? 'no_show' : 'no_show_undo', text: on ? `No-show: niet gekomen op ${apptWhen(a)}` : `No-show van ${apptWhen(a)} ongedaan gemaakt`, actor });
    return getAppt(a.id);
  });

  // ---------- Gemiste afspraak / te laat ----------
  // Telt per klant binnen missed_window_months. 1e keer: waarschuwingsmail klaar (versturen of overslaan).
  // 2e keer of vaker: conceptfactuur voor het volledige bedrag (versturen of alleen loggen).
  const MISSED_REASONS = { late: 'Te laat gekomen', no_show: 'Niet gekomen (no-show)', late_cancel: 'Te laat afgezegd', courtesy: 'Overmacht / coulance' };
  const missedRow = (apptId) => db.prepare('SELECT * FROM missed_appointments WHERE appointment_id = ?').get(Number(apptId));
  const missedSettings = () => {
    const s = getSettings(db);
    const months = Number(s.missed_window_months) || 12, hours = Number(s.missed_cancel_hours) || 24;
    return { s, months, hours, periode: months === 12 ? '12 maanden' : `${months} maanden` };
  };
  /** Aantal keren dat telt sinds (datum min de periode); ook latere keren tellen mee als je iets van eerder vastlegt */
  function missedCount(customerId, date, excludeAppt = null) {
    const { months } = missedSettings();
    return db.prepare('SELECT COUNT(*) AS n FROM missed_appointments WHERE customer_id = ? AND counts = 1 AND date > ? AND appointment_id IS NOT ?')
      .get(customerId, addMonthsIso(date, -months), excludeAppt).n;
  }
  const apptAmount = (a) => (a.service_id ? (service(a.service_id)?.price_cents ?? a.price_cents ?? 0) : 0);
  /** Welke keuzes kunnen bij deze afspraak (en waarom niet) */
  function missedOptions(a) {
    const n = now();
    const { hours } = missedSettings();
    const started = a.date < n.date || (a.date === n.date && a.start_min <= n.minutes);
    const minsUntil = started ? 0 : (Date.parse(`${a.date}T00:00:00Z`) - Date.parse(`${n.date}T00:00:00Z`)) / 60000 + a.start_min - n.minutes;
    const shortNotice = started || minsUntil <= hours * 60;
    const ok = { late: false, no_show: false, late_cancel: false, courtesy: false };
    if (a.status === 'no_show' || (a.status === 'booked' && started)) ok.late = ok.no_show = true;
    if (a.status === 'cancelled' || (a.status === 'booked' && shortNotice)) ok.late_cancel = true;
    ok.courtesy = ok.late || ok.late_cancel;
    return { ok, started, short_notice: shortNotice };
  }
  function missedText(reason, a, hours) {
    const when = `${longNl(a.date)} om ${toHHMM(a.start_min)}`, what = a.service_name || 'je afspraak';
    return {
      late: { reden: 'te laat gekomen', zin: `Je kwam op ${when} zo laat binnen dat je afspraak voor ${what} niet meer door kon gaan.` },
      no_show: { reden: 'niet gekomen', zin: `We hadden je verwacht op ${when} voor ${what}, maar je bent niet gekomen.` },
      late_cancel: { reden: 'te laat afgezegd', zin: `Je hebt je afspraak van ${when} voor ${what} minder dan ${hours} uur van tevoren afgezegd.` },
      courtesy: { reden: 'overmacht', zin: '' },
    }[reason];
  }
  /** De mail die klaarstaat (waarschuwing of factuur), op basis van de sjablonen */
  function missedMail(row, a) {
    const { s, hours, periode } = missedSettings();
    const c = a.customer_id ? customerRow(a.customer_id) : null;
    const t = missedText(row.reason, a, hours);
    const inv = row.invoice_id ? invoiceRow(row.invoice_id) : null;
    const vars = msgVars(c, a, {
      reden: t.reden, reden_zin: t.zin, keer: row.strike, periode, termijn: hours, bedrag: euroTxt(inv ? inv.total_cents : row.amount_cents),
      ...(inv ? { nummer: inv.status === 'draft' ? '[factuurnummer]' : inv.number, link: inv.status === 'draft' ? '[link naar de factuur]' : invoiceUrl(inv), vervaldatum: dmy(inv.due_date) } : {}),
    });
    const kind = row.strike >= 2 ? 'invoice' : 'warn';
    return {
      kind, to: c?.email && isEmail(c.email) ? c.email : '', auto: !!channels.email,
      subject: fillVars(kind === 'invoice' ? s.missed_invoice_subject : s.missed_warn_subject, vars),
      body: fillVars(kind === 'invoice' ? s.missed_invoice_template : s.missed_warn_template, vars),
    };
  }
  function missedOut(a) {
    const row = missedRow(a.id);
    const { months, hours, periode } = missedSettings();
    const base = { appointment: getAppt(a.id), window_months: months, cancel_hours: hours, periode, reasons: MISSED_REASONS };
    if (!row) {
      const next = a.customer_id ? missedCount(a.customer_id, a.date) + 1 : 1;
      return { ...base, missed: null, options: missedOptions(a).ok, next_strike: next, amount_cents: apptAmount(a), email: !!(a.email && isEmail(a.email)) };
    }
    const inv = row.invoice_id ? invoiceRow(row.invoice_id) : null;
    return {
      ...base, missed: { ...row, label: MISSED_REASONS[row.reason] },
      invoice: inv ? invoiceOut(inv) : null,
      mail: row.counts && (row.action === 'pending' || row.action === 'skipped' || row.action === 'logged') ? missedMail(row, a) : null,
    };
  }
  admin('GET', 'appointments/(\\d+)/missed', ({ m }) => {
    const a = getAppt(m[1]);
    if (!a) throw notFound('Afspraak');
    return missedOut(a);
  });
  admin('POST', 'appointments/(\\d+)/missed', ({ m, b, actor }) => {
    const a = getAppt(m[1]);
    if (!a) throw notFound('Afspraak');
    if (!a.customer_id) throw bad('Een blokkade kan geen gemiste afspraak zijn');
    if (a.sale_id) throw bad('Deze afspraak is al afgerekend');
    if (missedRow(a.id)) throw bad('Deze afspraak is al als gemist vastgelegd');
    const reason = String(b.reason || '');
    if (!MISSED_REASONS[reason]) throw bad('Kies wat er gebeurd is');
    const opt = missedOptions(a);
    if (!opt.ok[reason]) {
      if (reason === 'late_cancel') throw bad(`Te laat afzeggen kan alleen binnen ${missedSettings().hours} uur voor de afspraak`);
      throw bad('Dit kan pas als de afspraak begonnen is');
    }
    tx(db, () => {
      const counts = reason === 'courtesy' ? 0 : 1;
      const strike = counts ? missedCount(a.customer_id, a.date) + 1 : 0;
      const amount = apptAmount(a);
      // Te laat / no-show blijft in de agenda (doorgestreept); afgezegd wordt geannuleerd en de plek komt vrij
      const newStatus = reason === 'late_cancel' || (reason === 'courtesy' && !opt.started && a.status === 'booked') ? 'cancelled' : (a.status === 'cancelled' ? 'cancelled' : 'no_show');
      db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(newStatus, a.id);
      let action = counts ? 'pending' : 'none', invoiceId = null;
      if (counts && strike >= 2 && amount > 0) {
        const svc = a.service_id ? service(a.service_id) : null;
        const reasonTxt = MISSED_REASONS[reason].toLowerCase();
        invoiceId = createInvoice({
          draft: true, customer_id: a.customer_id,
          note: `Gemiste afspraak (${reasonTxt}) op ${apptWhen(a)}. Dit is de ${strike}e keer binnen ${missedSettings().periode}.`,
          lines: [{ kind: 'custom', description: `Gemiste afspraak ${dmy(a.date)} ${toHHMM(a.start_min)}: ${a.service_name || 'afspraak'}`.slice(0, 120), qty: 1, unit_price_cents: amount, vat_rate: svc?.vat_rate ?? 21 }],
        }, true, actor);
      }
      db.prepare(`INSERT INTO missed_appointments (appointment_id, customer_id, reason, counts, strike, date, prev_status, action, amount_cents, invoice_id, actor, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(a.id, a.customer_id, reason, counts, strike, a.date, a.status, action, amount, invoiceId, actor || '', stamp());
      logEvent({
        customer_id: a.customer_id, appointment_id: a.id, kind: 'no_show', actor,
        text: `${MISSED_REASONS[reason]}: afspraak van ${apptWhen(a)}${counts ? ` (${strike}e keer binnen ${missedSettings().periode})` : ' (telt niet mee)'}`,
      });
      if (newStatus === 'cancelled' && a.status === 'booked') afterFreed(a);
    });
    return created(missedOut(getAppt(a.id)));
  });
  /** Afhandelen: send (mail of factuur versturen), skip (waarschuwing niet sturen), finalize (factuur zonder mail), log (geen factuur) */
  admin('POST', 'appointments/(\\d+)/missed/resolve', ({ m, b, actor }) => {
    const a = getAppt(m[1]);
    if (!a) throw notFound('Afspraak');
    const row = missedRow(a.id);
    if (!row) throw bad('Deze afspraak is niet als gemist vastgelegd');
    if (!row.counts) throw bad('Overmacht / coulance: er hoeft niets verstuurd te worden');
    const what = String(b.action || '');
    const c = customerRow(a.customer_id);
    const to = str(b.to, 200) || c?.email || '';
    const setAction = (x) => db.prepare('UPDATE missed_appointments SET action = ? WHERE id = ?').run(x, row.id);
    let message = null;
    tx(db, () => {
      if (row.strike < 2 || !row.invoice_id) {
        // Waarschuwing (of 2e keer zonder bedrag: dan ook alleen een mail)
        if (what === 'skip' || what === 'log') {
          setAction('skipped');
          logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'no_show', text: 'Waarschuwingsmail gemiste afspraak overgeslagen', actor });
          return;
        }
        if (what !== 'send') throw bad('Kies versturen of overslaan');
        if (!to || !isEmail(to)) throw bad('Van deze klant is geen e-mailadres bekend');
        const d = missedMail(row, a);
        const body = b.body !== undefined ? str(b.body, 5000) : d.body;
        if (!body) throw bad('Het bericht is leeg');
        message = queueMessage({ customer_id: a.customer_id, appointment_id: a.id, kind: 'missed', channel: 'email', to, subject: b.subject !== undefined ? str(b.subject, 200) : d.subject, body });
        setAction('warned');
        logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'no_show', text: `Waarschuwingsmail gemiste afspraak ${message.status === 'pending' ? 'verstuurd' : 'klaargezet om zelf te versturen'}`, actor });
        return;
      }
      let inv = invoiceRow(row.invoice_id);
      if (what === 'log') {
        if (inv.status !== 'draft') throw bad(`Factuur ${inv.number} is al definitief; maak zo nodig een creditfactuur`);
        deleteDraft(inv, actor);
        setAction('logged');
        logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'no_show', text: 'Gemiste afspraak alleen gelogd (coulance, geen factuur)', actor });
        return;
      }
      if (what !== 'send' && what !== 'finalize') throw bad('Kies factuur versturen of alleen loggen');
      if (what === 'send' && (!to || !isEmail(to))) throw bad('Van deze klant is geen e-mailadres bekend');
      if (inv.status === 'draft') { finalizeInvoice(inv.id, actor); inv = invoiceRow(inv.id); }
      setAction('invoiced');
      if (what === 'send') {
        const d = missedMail({ ...row, action: 'invoiced' }, a);
        const subject = b.subject !== undefined ? str(b.subject, 200) : d.subject;
        // Het concept had nog geen nummer en link: die staan als [factuurnummer] en [link naar de factuur] in de tekst
        const fill = (t) => String(t).replaceAll('[link naar de factuur]', invoiceUrl(inv)).replaceAll('{link}', invoiceUrl(inv)).replaceAll('[factuurnummer]', inv.number);
        const body = fill(b.body !== undefined ? String(b.body).slice(0, 5000) : d.body);
        if (!body.trim()) throw bad('Het bericht is leeg');
        message = mailInvoice(inv, to, fill(subject), body, actor, a.id);
      }
    });
    return { ...missedOut(getAppt(a.id)), message };
  });
  /** Ongedaan maken: afspraak terug naar hoe hij was; een concept gaat weg, een definitieve factuur niet */
  admin('DELETE', 'appointments/(\\d+)/missed', ({ m, actor }) => {
    const a = getAppt(m[1]);
    if (!a) throw notFound('Afspraak');
    const row = missedRow(a.id);
    if (!row) throw bad('Deze afspraak is niet als gemist vastgelegd');
    const inv = row.invoice_id ? invoiceRow(row.invoice_id) : null;
    if (inv && inv.status !== 'draft' && !db.prepare('SELECT 1 FROM invoices WHERE credit_of = ?').get(inv.id)) throw bad(`Er is al factuur ${inv.number} gemaakt. Maak eerst een creditfactuur; daarna kun je dit ongedaan maken.`);
    tx(db, () => {
      if (inv?.status === 'draft') deleteDraft(inv, actor);
      db.prepare('DELETE FROM missed_appointments WHERE id = ?').run(row.id);
      db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(row.prev_status, a.id);
      logEvent({ customer_id: a.customer_id, appointment_id: a.id, kind: 'no_show_undo', text: `${MISSED_REASONS[row.reason]} van ${apptWhen(a)} ongedaan gemaakt`, actor });
    });
    return missedOut(getAppt(a.id));
  });

  // Klanten
  const CUST_WHERE = "WHERE (first_name || ' ' || last_name) LIKE ? OR email LIKE ? OR phone LIKE ?";
  admin('GET', 'customers/count', ({ q }) => {
    const term = `%${str(q.get('q') || '', 80)}%`;
    return { total: db.prepare(`SELECT COUNT(*) AS n FROM customers ${CUST_WHERE}`).get(term, term, term).n };
  });
  admin('GET', 'customers', ({ q }) => {
    const term = `%${str(q.get('q') || '', 80)}%`;
    const limit = Math.min(Math.max(Math.floor(int(q.get("limit")) || 50), 1), 500);
    const offset = Math.max(Math.floor(int(q.get("offset")) || 0), 0);
    return db.prepare(
      `SELECT c.*,
         (SELECT COUNT(*) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked') AS visits,
         (SELECT MAX(date) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked') AS last_visit,
         (SELECT COUNT(*) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'no_show') AS no_shows
       FROM customers c
       ${CUST_WHERE}
       ORDER BY first_name COLLATE NOCASE, last_name COLLATE NOCASE, c.id LIMIT ? OFFSET ?`
    ).all(term, term, term, limit, offset);
  });

  const CUSTOMER_FIELDS = ['first_name', 'last_name', 'email', 'phone', 'address', 'postcode', 'city', 'birthday'];
  const FIELD_LABELS = { rebook_weeks: 'vaste tussenperiode', first_name: 'voornaam', last_name: 'achternaam', email: 'e-mail', phone: 'telefoon', address: 'adres', postcode: 'postcode', city: 'plaats', birthday: 'geboortedatum', photo: 'foto' };
  function readCustomer(b) {
    const v = {
      first_name: str(b.first_name, 80), last_name: str(b.last_name, 80), email: str(b.email, 160).toLowerCase(), phone: str(b.phone, 40),
      address: str(b.address, 160), postcode: str(b.postcode, 12).toUpperCase(), city: str(b.city, 80), birthday: str(b.birthday, 10),
    };
    if (!v.first_name) throw bad('Voornaam is verplicht');
    if (v.email && !isEmail(v.email)) throw bad('Ongeldig e-mailadres');
    if (v.birthday && !isValidDate(v.birthday)) throw bad('Ongeldige geboortedatum');
    return v;
  }
  const readPhoto = (p) => {
    if (p === undefined) return undefined;
    if (!p) return '';
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p) || p.length > 400000) throw bad('Ongeldige foto');
    return p;
  };
  const customerRow = (id) => db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(id));

  admin('POST', 'customers', ({ b, actor }) => {
    const v = readCustomer(b);
    const photo = readPhoto(b.photo) || '';
    const id = tx(db, () => {
      const id = Number(db.prepare(`INSERT INTO customers (${CUSTOMER_FIELDS.join(', ')}, photo, created_at) VALUES (${CUSTOMER_FIELDS.map(() => '?').join(', ')}, ?, ?)`)
        .run(...CUSTOMER_FIELDS.map((k) => v[k]), photo, stamp()).lastInsertRowid);
      logEvent({ customer_id: id, kind: 'customer_created', text: 'Klant aangemaakt', actor });
      return id;
    });
    return created(customerRow(id));
  });

  admin('GET', 'customers/(\\d+)', ({ m }) => {
    const c = customerRow(m[1]);
    if (!c) throw notFound('Klant');
    const appts = db.prepare(`${APPT_SELECT} WHERE a.customer_id = ? ORDER BY a.date DESC, a.start_min DESC LIMIT 300`).all(c.id)
      .map(presentAppt);
    const sales = db.prepare(`SELECT id, number, date, created_at, total_cents, tip_cents, credit_of, customer_id FROM sales
      WHERE customer_id = ? OR id IN (SELECT sale_id FROM appointments WHERE customer_id = ? AND sale_id IS NOT NULL)
         OR credit_of IN (SELECT sale_id FROM appointments WHERE customer_id = ? AND sale_id IS NOT NULL)
      ORDER BY id DESC LIMIT 300`).all(c.id, c.id, c.id).map((x) => ({ ...x, shared: x.customer_id !== c.id }));
    // Regels van deze klant: op een eigen bon (behalve regels voor de afspraak van een ander) of bij de eigen afspraak
    const lines = db.prepare(`SELECT l.*, s.number, s.date, st.name AS staff_name FROM sale_lines l JOIN sales s ON s.id = l.sale_id
      LEFT JOIN staff st ON st.id = l.staff_id LEFT JOIN appointments a ON a.id = l.appointment_id
      WHERE (s.customer_id = ? AND (a.customer_id IS NULL OR a.customer_id = ?)) OR a.customer_id = ?
      ORDER BY s.id DESC, l.id LIMIT 500`).all(c.id, c.id, c.id);
    const notes = db.prepare('SELECT * FROM customer_notes WHERE customer_id = ? ORDER BY id DESC').all(c.id);
    const recipes = db.prepare('SELECT r.*, st.name AS staff_name FROM color_recipes r LEFT JOIN staff st ON st.id = r.staff_id WHERE r.customer_id = ? ORDER BY r.date DESC, r.id DESC').all(c.id).map(presentRecipe);
    const events = db.prepare('SELECT * FROM events WHERE customer_id = ? ORDER BY created_at DESC, id DESC LIMIT 300').all(c.id);
    const count = (st) => appts.filter((a) => a.status === st).length;
    const stats = {
      appointments: appts.filter((a) => a.status !== 'cancelled').length,
      sales: sales.filter((x) => !x.credit_of).length,
      cancelled: count('cancelled'),
      no_shows: count('no_show'),
      revenue_cents: lines.reduce((n, l) => n + l.total_cents, 0),
    };
    return {
      ...c, stats, appointments: appts, sales, notes, recipes, events,
      missed: {
        count: missedCount(c.id, now().date), months: missedSettings().months,
        list: db.prepare('SELECT appointment_id, reason, counts, strike, date, action FROM missed_appointments WHERE customer_id = ? ORDER BY date DESC').all(c.id)
          .map((r) => ({ ...r, counts: !!r.counts, label: MISSED_REASONS[r.reason] })),
      },
      invoices: db.prepare('SELECT * FROM invoices WHERE customer_id = ? ORDER BY date DESC, id DESC').all(c.id).map((x) => presentInvoice(x, false)),
      products: lines.filter((l) => l.kind === 'product'),
      services: lines.filter((l) => l.kind === 'service'),
      // oud formaat (afspraakvenster)
      history: appts, spent_cents: stats.revenue_cents,
    };
  });

  admin('PUT', 'customers/(\\d+)', ({ b, m, actor }) => {
    const c = customerRow(m[1]);
    if (!c) throw notFound('Klant');
    // Alleen meegestuurde velden wijzigen (het afspraakvenster stuurt bv. geen adres mee)
    const v = { ...c, ...Object.fromEntries(Object.entries(readCustomer({ ...c, ...b })).filter(([k]) => k in b || k === 'first_name')) };
    const photo = readPhoto(b.photo);
    if (photo !== undefined) v.photo = photo;
    const changed = [...CUSTOMER_FIELDS, 'photo'].filter((k) => (v[k] ?? '') !== (c[k] ?? ''));
    const rebook = 'rebook_weeks' in b ? readWeeks(b.rebook_weeks, true) : c.rebook_weeks;
    if (rebook !== c.rebook_weeks) changed.push('rebook_weeks');
    const noMailing = 'no_mailing' in b ? (b.no_mailing ? 1 : 0) : c.no_mailing;
    if (noMailing !== c.no_mailing) db.prepare('UPDATE customers SET no_mailing = ? WHERE id = ?').run(noMailing, c.id);
    const blocked = 'blocked' in b ? (b.blocked ? 1 : 0) : c.blocked;
    const blockedReason = blocked ? ('blocked_reason' in b ? str(b.blocked_reason, 300) : c.blocked_reason) : '';
    tx(db, () => {
      if (blocked !== c.blocked || blockedReason !== c.blocked_reason) {
        db.prepare('UPDATE customers SET blocked = ?, blocked_reason = ? WHERE id = ?').run(blocked, blockedReason, c.id);
        if (blocked !== c.blocked) {
          logEvent({ customer_id: c.id, kind: 'customer_updated', actor,
            text: blocked ? `Op de zwarte lijst gezet${blockedReason ? `: ${blockedReason}` : ''} (kan niet meer online boeken)` : 'Van de zwarte lijst gehaald' });
        }
      }
      db.prepare('UPDATE customers SET rebook_weeks = ? WHERE id = ?').run(rebook, c.id);
      db.prepare(`UPDATE customers SET ${CUSTOMER_FIELDS.map((k) => `${k} = ?`).join(', ')}, photo = ? WHERE id = ?`)
        .run(...CUSTOMER_FIELDS.map((k) => v[k]), v.photo, c.id);
      // Oud notitieveld (afspraakvenster): als notitie bewaren
      if (b.notes !== undefined && str(b.notes, 2000) && str(b.notes, 2000) !== c.notes) {
        db.prepare('UPDATE customers SET notes = ? WHERE id = ?').run(str(b.notes, 2000), c.id);
        db.prepare('INSERT INTO customer_notes (customer_id, text, author, created_at) VALUES (?, ?, ?, ?)').run(c.id, str(b.notes, 2000), actor, stamp());
      }
      if (changed.length) logEvent({ customer_id: c.id, kind: 'customer_updated', text: `Klantgegevens gewijzigd: ${changed.map((k) => FIELD_LABELS[k]).join(', ')}`, actor });
    });
    return { ok: true };
  });

  /** Klant wissen: persoonsgegevens weg; afspraken en bonnen blijven (zonder naam) voor de boekhouding */
  function eraseCustomer(c) {
    tx(db, () => {
      for (const t of ['events', 'customer_notes', 'color_recipes']) db.prepare(`DELETE FROM ${t} WHERE customer_id = ?`).run(c.id);
      db.prepare("UPDATE appointments SET notes = '', online_name = '' WHERE customer_id = ?").run(c.id);
      // Facturen moeten bewaard blijven (met de naam erop, bewaarplicht), maar los van de klantkaart
      db.prepare('UPDATE invoices SET customer_id = NULL WHERE customer_id = ?').run(c.id);
      db.prepare('DELETE FROM customers WHERE id = ?').run(c.id);
    });
  }
  admin('DELETE', 'customers/(\\d+)', ({ m }) => {
    const c = customerRow(m[1]);
    if (!c) throw notFound('Klant');
    const n = db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE customer_id = ? AND status = 'booked' AND date >= ?").get(c.id, now().date).n;
    if (n) throw bad(`Deze klant heeft nog ${n} geplande afspra${n === 1 ? 'ak' : 'ken'}. Annuleer die eerst.`);
    eraseCustomer(c);
    return { ok: true, name: [c.first_name, c.last_name].filter(Boolean).join(' ') };
  });

  // Inzageverzoek (AVG): alles wat er van een klant is vastgelegd, als één bestand
  admin('GET', 'customers/(\\d+)/export', ({ m }) => {
    const c = customerRow(m[1]);
    if (!c) throw notFound('Klant');
    const hide = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !/token/.test(k)));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name)
      .filter((t) => t !== 'customers' && db.prepare(`PRAGMA table_info(${t})`).all().some((col) => col.name === 'customer_id'));
    const out = {
      export_van: getSettings(db).salon_name, gemaakt_op: stamp(),
      uitleg: 'Alle gegevens die de salon van deze klant heeft vastgelegd, per onderdeel. Bonnen en facturen worden 7 jaar bewaard (fiscale bewaarplicht).',
      klant: hide(c),
    };
    for (const t of tables) out[t] = db.prepare(`SELECT * FROM ${t} WHERE customer_id = ? ORDER BY id`).all(c.id).map(hide);
    if (out.sales?.length) {
      const ids = out.sales.map((x) => x.id);
      out.sale_lines = db.prepare(`SELECT * FROM sale_lines WHERE sale_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids);
    }
    if (out.appointments?.length) {
      const names = (sql) => Object.fromEntries(db.prepare(sql).all().map((r) => [r.id, r.name]));
      const svc = names('SELECT id, name FROM services');
      const stf = names('SELECT id, name FROM staff');
      out.appointments = out.appointments.map((a) => ({ ...a, behandeling: svc[a.service_id] || '', medewerker: stf[a.staff_id] || '' }));
    }
    return out;
  });

  // Notities
  admin('POST', 'customers/(\\d+)/notes', ({ b, m, actor }) => {
    const c = customerRow(m[1]);
    if (!c) throw notFound('Klant');
    const text = str(b.text, 4000);
    if (!text) throw bad('Schrijf eerst een notitie');
    const id = db.prepare('INSERT INTO customer_notes (customer_id, text, author, created_at) VALUES (?, ?, ?, ?)').run(c.id, text, actor, stamp()).lastInsertRowid;
    return created(db.prepare('SELECT * FROM customer_notes WHERE id = ?').get(id));
  });
  admin('PUT', 'notes/(\\d+)', ({ b, m }) => {
    const text = str(b.text, 4000);
    if (!text) throw bad('Schrijf eerst een notitie');
    if (!db.prepare('UPDATE customer_notes SET text = ? WHERE id = ?').run(text, Number(m[1])).changes) throw notFound('Notitie');
    return { ok: true };
  });
  admin('DELETE', 'notes/(\\d+)', ({ m }) => {
    if (!db.prepare('DELETE FROM customer_notes WHERE id = ?').run(Number(m[1])).changes) throw notFound('Notitie');
    return { ok: true };
  });

  // Kleurrecepten
  const recipeRow = (id) => db.prepare('SELECT * FROM color_recipes WHERE id = ?').get(Number(id));
  const recipeWho = (r) => { const c = customerRow(r.customer_id); return c ? `${c.first_name} ${c.last_name}`.trim() : ''; };
  /** Verbruik bijwerken: verschil tussen oude en nieuwe regels ({product_id, amount}) */
  function verfStock(oldLines, newLines, reason, saleId, ts) {
    const d = new Map();
    for (const l of oldLines) d.set(l.product_id, (d.get(l.product_id) || 0) + l.amount);
    for (const l of newLines) d.set(l.product_id, (d.get(l.product_id) || 0) - l.amount);
    for (const [pid, back] of d) {
      if (!back || !product(pid)) continue;
      db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(back, pid);
      insertMove.run(pid, back, reason, saleId, ts);
    }
  }
  function deductRecipe(r, saleId, ts) {
    const lines = JSON.parse(r.mix_lines || '[]');
    if (!lines.length || r.deducted_at) return;
    verfStock([], lines, `Kleurrecept ${recipeWho(r)}`, saleId, ts);
    db.prepare('UPDATE color_recipes SET deducted_sale_id = ?, deducted_at = ? WHERE id = ?').run(saleId, ts, r.id);
  }
  function presentRecipe(r) {
    const lines = JSON.parse(r.mix_lines || '[]');
    const sale = r.deducted_sale_id ? db.prepare('SELECT number FROM sales WHERE id = ?').get(r.deducted_sale_id) : null;
    return {
      ...r, mix_lines: lines.map((l) => { const p = product(l.product_id); return { ...l, name: p?.name || '?', code: p?.code || '', unit: p?.unit || 'g' }; }),
      deducted_sale_number: sale?.number || null,
    };
  }
  const verfProducts = () => db.prepare("SELECT id, name, code, unit, pack_amount FROM products WHERE consumable = 1 AND code != ''").all();
  function readRecipe(b) {
    const v = { date: b.date || now().date, staff_id: b.staff_id ? Number(b.staff_id) : null, title: str(b.title, 120), formula: str(b.formula, 4000), notes: str(b.notes, 2000), mix: str(b.mix, 1000) };
    if (!isValidDate(v.date)) throw bad('Ongeldige datum');
    if (!v.formula && !v.title && !v.mix) throw bad('Vul het recept in');
    const parsed = parseMix(v.mix, verfProducts());
    // Alles moet herkend zijn, tenzij bewust zonder afboeken (dan wordt er niets van de voorraad gehaald)
    if (parsed.errors && b.deduct !== false) throw bad(`Verf niet herkend: ${parsed.parts.filter((x) => x.error).map((x) => `${x.text} (${x.error})`).join(', ')}`);
    v.mix_lines = JSON.stringify(b.deduct === false ? [] : parsed.lines);
    if (v.staff_id && !staffMember(v.staff_id)) throw bad('Onbekende medewerker');
    return v;
  }
  admin('POST', 'customers/(\\d+)/recipes', ({ b, m, actor }) => {
    const c = customerRow(m[1]);
    if (!c) throw notFound('Klant');
    const v = readRecipe(b);
    const id = tx(db, () => {
      const id = Number(db.prepare('INSERT INTO color_recipes (customer_id, date, staff_id, title, formula, notes, mix, mix_lines, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(c.id, v.date, v.staff_id, v.title, v.formula, v.notes, v.mix, v.mix_lines, stamp()).lastInsertRowid);
      logEvent({ customer_id: c.id, kind: 'recipe', text: `Kleurrecept toegevoegd${v.title ? `: ${v.title}` : ''} (${dmy(v.date)})`, actor });
      // Al afgerekend op die dag? Dan meteen van de voorraad
      const sale = db.prepare('SELECT id FROM sales WHERE customer_id = ? AND date = ? AND credit_of IS NULL ORDER BY id DESC').get(c.id, v.date);
      if (sale) deductRecipe(recipeRow(id), sale.id, stamp());
      return id;
    });
    return created(presentRecipe(recipeRow(id)));
  });
  admin('PUT', 'recipes/(\\d+)', ({ b, m }) => {
    const r = recipeRow(m[1]);
    if (!r) throw notFound('Kleurrecept');
    const v = readRecipe(b);
    tx(db, () => {
      db.prepare('UPDATE color_recipes SET date = ?, staff_id = ?, title = ?, formula = ?, notes = ?, mix = ?, mix_lines = ? WHERE id = ?')
        .run(v.date, v.staff_id, v.title, v.formula, v.notes, v.mix, v.mix_lines, r.id);
      const ts = stamp();
      if (r.deducted_at) {
        // Al afgeboekt: alleen het verschil met wat er eerder af ging
        verfStock(JSON.parse(r.mix_lines || '[]'), JSON.parse(v.mix_lines), `Kleurrecept ${recipeWho(r)} aangepast`, r.deducted_sale_id, ts);
      } else {
        const sale = db.prepare('SELECT id FROM sales WHERE customer_id = ? AND date = ? AND credit_of IS NULL ORDER BY id DESC').get(r.customer_id, v.date);
        if (sale) deductRecipe(recipeRow(r.id), sale.id, ts);
      }
    });
    return presentRecipe(recipeRow(r.id));
  });
  admin('DELETE', 'recipes/(\\d+)', ({ m }) => {
    const r = recipeRow(m[1]);
    if (!r) throw notFound('Kleurrecept');
    tx(db, () => {
      // Verkeerd ingevoerd recept weg: wat het van de voorraad haalde komt terug
      if (r.deducted_at) verfStock(JSON.parse(r.mix_lines || '[]'), [], `Kleurrecept ${recipeWho(r)} verwijderd`, null, stamp());
      db.prepare('DELETE FROM color_recipes WHERE id = ?').run(r.id);
    });
    return { ok: true };
  });
  /** Voorbeeld voor het invulveld: wat de site van de notering begrijpt */
  admin('POST', 'recipes/parse', ({ b }) => parseMix(str(b.mix, 1000), verfProducts()));

  // WhatsApp: het bericht wordt in WhatsApp zelf verstuurd; hier alleen vastleggen dat het is klaargezet
  admin('POST', 'customers/(\\d+)/whatsapp', ({ b, m, actor }) => {
    const c = customerRow(m[1]);
    if (!c) throw notFound('Klant');
    const what = str(b.what, 120) || 'bericht';
    logEvent({ customer_id: c.id, appointment_id: b.appointment_id ? Number(b.appointment_id) : null, kind: 'whatsapp', text: `WhatsApp geopend: ${what}`, actor });
    return { ok: true };
  });

  // ---------- Klanten importeren ----------
  const digits = (p) => String(p || '').replace(/\D/g, '').replace(/^(00)?31/, '0');
  admin('POST', 'customers/import', ({ b, actor }) => {
    const rows = Array.isArray(b.rows) ? b.rows.filter(isObj) : [];
    if (!rows.length) throw bad('Geen klanten om te importeren');
    if (rows.length > 20000) throw bad('Maximaal 20.000 klanten per keer');
    const all = db.prepare('SELECT * FROM customers').all();
    const byEmail = new Map(all.filter((c) => c.email).map((c) => [c.email.toLowerCase(), c]));
    const byPhone = new Map(all.filter((c) => digits(c.phone).length >= 8).map((c) => [digits(c.phone), c]));
    const seen = new Map();
    const plan = rows.map((raw, i) => {
      const rowNo = Number(raw.row) || i + 1;
      const fail = (msg) => { throw bad(`Rij ${rowNo}: ${msg}`); };
      const r = {
        first_name: str(raw.first_name, 80), last_name: str(raw.last_name, 80), email: str(raw.email, 160).toLowerCase(), phone: str(raw.phone, 40),
        address: str(raw.address, 160), postcode: str(raw.postcode, 12).toUpperCase(), city: str(raw.city, 80), birthday: str(raw.birthday, 10),
        notes: str(raw.notes, 4000),
      };
      if (!r.first_name && !r.last_name) fail('naam ontbreekt');
      if (!r.first_name) { r.first_name = r.last_name; r.last_name = ''; }
      if (r.email && !isEmail(r.email)) fail(`ongeldig e-mailadres (${r.email})`);
      if (r.birthday && !isValidDate(r.birthday)) fail(`ongeldige geboortedatum (${r.birthday})`);
      const key = r.email ? `e:${r.email}` : digits(r.phone).length >= 8 ? `p:${digits(r.phone)}` : `n:${r.first_name} ${r.last_name}`.toLowerCase();
      if (seen.has(key)) fail(`staat dubbel in het bestand (ook rij ${seen.get(key)})`);
      seen.set(key, rowNo);
      const ex = (r.email && byEmail.get(r.email)) || (digits(r.phone).length >= 8 && byPhone.get(digits(r.phone))) || null;
      const name = `${r.first_name} ${r.last_name}`.trim();
      if (!ex) return { row: rowNo, action: 'new', name, v: r };
      // Lege cellen laten bestaande gegevens staan
      const v = Object.fromEntries(CUSTOMER_FIELDS.map((k) => [k, r[k] || ex[k]]));
      if (digits(r.phone) === digits(ex.phone)) v.phone = ex.phone; // zelfde nummer, andere schrijfwijze
      const changes = CUSTOMER_FIELDS.filter((k) => v[k] !== ex[k]).map((k) => FIELD_LABELS[k]);
      // Een notitie die de klant al heeft niet nog eens toevoegen (bv. hetzelfde bestand twee keer)
      const notes = r.notes && !db.prepare('SELECT 1 FROM customer_notes WHERE customer_id = ? AND text = ?').get(ex.id, r.notes) ? r.notes : '';
      if (notes) changes.push('notitie');
      return { row: rowNo, action: changes.length ? 'update' : 'same', customer_id: ex.id, name, v, notes, changes, before: ex };
    });
    const summary = {
      created: plan.filter((p) => p.action === 'new').length,
      updated: plan.filter((p) => p.action === 'update').length,
      unchanged: plan.filter((p) => p.action === 'same').length,
    };
    const out = plan.map(({ v, before, notes, ...p }) => p);
    if (b.dry_run) return { dry_run: true, summary, rows: out };
    const importId = tx(db, () => {
      const ts = stamp();
      const fileName = str(b.file_name, 200);
      const importId = Number(db.prepare("INSERT INTO imports (created_at, kind, source, file_name, stock_mode, created, updated) VALUES (?, 'customers', 'excel', ?, '', ?, ?)")
        .run(ts, fileName, summary.created, summary.updated).lastInsertRowid);
      const item = db.prepare('INSERT INTO import_items (import_id, product_id, action, before) VALUES (?, ?, ?, ?)');
      const note = db.prepare('INSERT INTO customer_notes (customer_id, text, author, created_at) VALUES (?, ?, ?, ?)');
      const via = `via import${fileName ? ` (${fileName})` : ''}`;
      for (const p of plan) {
        if (p.action === 'new') {
          const id = Number(db.prepare(`INSERT INTO customers (${CUSTOMER_FIELDS.join(', ')}, created_at) VALUES (${CUSTOMER_FIELDS.map(() => '?').join(', ')}, ?)`)
            .run(...CUSTOMER_FIELDS.map((k) => p.v[k]), ts).lastInsertRowid);
          const noteId = p.v.notes ? Number(note.run(id, p.v.notes, actor, ts).lastInsertRowid) : null;
          item.run(importId, id, 'new', JSON.stringify({ _note: noteId }));
          logEvent({ customer_id: id, kind: 'import', text: `Klant toegevoegd ${via}`, actor, source: 'import' });
        } else if (p.action === 'update') {
          db.prepare(`UPDATE customers SET ${CUSTOMER_FIELDS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...CUSTOMER_FIELDS.map((k) => p.v[k]), p.customer_id);
          const noteId = p.notes ? Number(note.run(p.customer_id, p.notes, actor, ts).lastInsertRowid) : null;
          item.run(importId, p.customer_id, 'update', JSON.stringify({ ...Object.fromEntries(CUSTOMER_FIELDS.map((k) => [k, p.before[k]])), _note: noteId }));
          logEvent({ customer_id: p.customer_id, kind: 'import', text: `Klantgegevens bijgewerkt ${via}: ${p.changes.join(', ')}`, actor, source: 'import' });
        }
      }
      return importId;
    });
    return { dry_run: false, summary, rows: out, import_id: importId };
  });

  // Behandelingen
  const vatRate = (v, fallback) => {
    const n = v === undefined ? fallback : Number(v);
    if (!VAT_RATES.includes(n)) throw bad(`Btw-tarief moet ${VAT_RATES.join(', ')} zijn`);
    return n;
  };

  function readService(b = {}, existing = null) {
    // Variatie: naam = "<groep> · <variatie>", categorie van de groep
    const parentId = existing ? existing.parent_id : int(b.parent_id);
    let parent = null, variant_name = '';
    if (parentId) {
      parent = service(parentId);
      if (!parent || parent.parent_id) throw bad('Onbekende behandeling voor deze variatie');
      variant_name = str(b.variant_name ?? b.name, 160);
      if (!variant_name) throw bad('Naam van de variatie is verplicht');
      b = { ...b, name: `${parent.name} · ${variant_name}`.slice(0, 200), category: parent.category };
    }
    const name = str(b.name, 200);
    if (!name) throw bad('Naam is verplicht');
    const duration_min = Number(b.duration_min);
    if (!Number.isInteger(duration_min) || duration_min < 5 || duration_min > 600) throw bad('Duur moet tussen 5 en 600 minuten zijn');
    const price_cents = Math.round(Number(b.price_cents));
    if (!Number.isFinite(price_cents) || price_cents < 0) throw bad('Ongeldige prijs');
    // Inwerktijd: aanbrengtijd + inwerktijd + afrondtijd = duur
    const process_min = Number(b.process_min) || 0;
    const apply_min = process_min ? Number(b.apply_min) || 0 : 0;
    if (process_min) {
      if (!Number.isInteger(process_min) || process_min < 5) throw bad('Inwerktijd moet minstens 5 minuten zijn');
      if (!Number.isInteger(apply_min) || apply_min < 5) throw bad('Aanbrengtijd moet minstens 5 minuten zijn');
      if (apply_min + process_min > duration_min - 5) throw bad('Aanbrengtijd plus inwerktijd moet korter zijn dan de duur (er moet ook afrondtijd overblijven)');
    }
    return {
      apply_min, process_min, parent_id: parent ? parent.id : null, variant_name,
      name, category: str(b.category, 60) || 'Overig', duration_min, price_cents,
      description: str(b.description, 500), active: b.active === false ? 0 : 1, sort: Number(b.sort) || 0,
      vat_rate: vatRate(b.vat_rate, 9),
      color: b.color === undefined ? (existing?.color || '') : readColor(b.color),
      name_en: b.name_en === undefined ? (existing?.name_en || '') : str(b.name_en, 200),
      description_en: b.description_en === undefined ? (existing?.description_en || '') : str(b.description_en, 500),
      staff_ids: parent || b.staff_ids === undefined ? (parent ? '' : existing?.staff_ids || '') : readStaffIds(b.staff_ids),
    };
  }
  function readStaffIds(v) {
    const all = new Set(db.prepare('SELECT id FROM staff').all().map((r) => r.id));
    const ids = [...new Set((Array.isArray(v) ? v : String(v || '').split(',')).map(Number).filter((n) => all.has(n)))];
    const active = activeStaff().map((x) => x.id);
    // Iedereen aangevinkt = geen beperking (nieuwe medewerkers doen dan ook mee)
    return ids.length && !active.every((id) => ids.includes(id)) ? ids.join(',') : '';
  }
  function readColor(c) {
    if (!c) return '';
    if (!/^#[0-9a-f]{6}$/i.test(String(c))) throw bad('Ongeldige kleur');
    return String(c).toLowerCase();
  }
  admin('POST', 'services', ({ b }) => {
    const v = readService(b);
    if (v.parent_id && !variantsOf(v.parent_id).length) {
      // Eerste variatie: wat de behandeling nu is, blijft bestaan als variatie "Standaard"
      const p = service(v.parent_id);
      db.prepare(`INSERT INTO services (name, category, duration_min, price_cents, description, active, sort, vat_rate, apply_min, process_min, parent_id, variant_name)
        VALUES (?, ?, ?, ?, '', 1, 0, ?, ?, ?, ?, 'Standaard')`).run(`${p.name} · Standaard`, p.category, p.duration_min, p.price_cents, p.vat_rate, p.apply_min, p.process_min, p.id);
    }
    if (v.parent_id && b.sort === undefined) v.sort = variantsOf(v.parent_id).length;
    const id = db.prepare('INSERT INTO services (name, category, duration_min, price_cents, description, active, sort, vat_rate, apply_min, process_min, parent_id, variant_name, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(v.name, v.category, v.duration_min, v.price_cents, v.description, v.active, v.sort, v.vat_rate, v.apply_min, v.process_min, v.parent_id, v.variant_name, v.color).lastInsertRowid;
    db.prepare('UPDATE services SET name_en = ?, description_en = ?, staff_ids = ? WHERE id = ?').run(v.name_en, v.description_en, v.staff_ids, id);
    return created(service(id));
  });
  admin('PUT', 'services/(\\d+)', ({ b, m }) => {
    const ex = service(m[1]);
    if (!ex) throw notFound('Behandeling');
    const v = readService(b, ex);
    if (b.sort === undefined) v.sort = ex.sort;
    tx(db, () => {
      db.prepare('UPDATE services SET name = ?, category = ?, duration_min = ?, price_cents = ?, description = ?, active = ?, sort = ?, vat_rate = ?, apply_min = ?, process_min = ?, variant_name = ?, color = ? WHERE id = ?')
        .run(v.name, v.category, v.duration_min, v.price_cents, v.description, v.active, v.sort, v.vat_rate, v.apply_min, v.process_min, v.variant_name, v.color, ex.id);
      db.prepare('UPDATE services SET name_en = ?, description_en = ?, staff_ids = ? WHERE id = ?').run(v.name_en, v.description_en, v.staff_ids, ex.id);
      // Groep hernoemd of andere categorie: variaties meenemen
      for (const c of variantsOf(ex.id)) {
        db.prepare('UPDATE services SET name = ?, category = ? WHERE id = ?').run(`${v.name} · ${c.variant_name}`.slice(0, 200), v.category, c.id);
      }
    });
    return service(m[1]);
  });

  /**
   * Volgorde van behandelingen (slepen in de lijst): ids in de nieuwe volgorde; een behandeling die naar
   * een andere categorie is gesleept krijgt die categorie (variaties gaan mee).
   * b: { ids: [..], category: { id: 'Categorie' } }
   */
  admin('PUT', 'services/order', ({ b }) => {
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(Boolean) : [];
    if (!ids.length) throw bad('Geen volgorde opgegeven');
    tx(db, () => {
      ids.forEach((id, i) => db.prepare('UPDATE services SET sort = ? WHERE id = ?').run(i, id));
      for (const [id, cat] of Object.entries(b.category || {})) {
        const name = str(cat, 60);
        if (!name) continue;
        db.prepare('UPDATE services SET category = ? WHERE id = ? OR parent_id = ?').run(name, Number(id), Number(id));
      }
    });
    return { ok: true };
  });

  /**
   * Categorieën: in deze volgorde op de boekingspagina en in de lijsten. Hernoemen past de behandelingen aan;
   * een categorie met behandelingen verwijderen kan alleen met een andere categorie om ze naartoe te verplaatsen.
   * b: { list: [{ name, from }], remove: [{ name, move_to }] }
   */
  admin('PUT', 'categories', ({ b, actor }) => {
    const list = (Array.isArray(b.list) ? b.list : []).filter(isObj).map((c) => ({ name: str(c.name, 60), from: str(c.from, 60), color: c.color === undefined ? undefined : readColor(c.color) }));
    if (!list.length) throw bad('Houd minstens één categorie over');
    if (list.some((c) => !c.name)) throw bad('Een categorie heeft een naam nodig');
    const names = list.map((c) => c.name.toLowerCase());
    if (new Set(names).size !== names.length) throw bad('Twee categorieën hebben dezelfde naam');
    tx(db, () => {
      for (const r of Array.isArray(b.remove) ? b.remove : []) {
        const from = str(r.name, 60);
        const n = db.prepare('SELECT COUNT(*) AS n FROM services WHERE category = ?').get(from).n;
        if (!n) continue;
        const to = list.find((c) => c.name === r.move_to || c.from === r.move_to);
        if (!to) throw bad(`Categorie "${from}" heeft nog ${n} behandeling${n === 1 ? '' : 'en'}: kies waar die naartoe gaan`);
        db.prepare('UPDATE services SET category = ? WHERE category = ?').run(`\u0000${to.from || to.name}`, from);
      }
      // Hernoemen via een tijdelijke naam, zodat twee categorieën van naam kunnen wisselen
      for (const c of list) if (c.from) db.prepare('UPDATE services SET category = ? WHERE category = ? OR category = ?').run(`\u0001${c.name}`, c.from, `\u0000${c.from}`);
      for (const c of list) db.prepare('UPDATE services SET category = ? WHERE category = ? OR category = ?').run(c.name, `\u0001${c.name}`, `\u0000${c.name}`);
      setSettings(db, { service_categories: list.map((c) => c.name) });
      // Eén kleur voor de hele categorie (variaties erven de kleur van hun behandeling)
      for (const c of list) if (c.color !== undefined) {
        db.prepare('UPDATE services SET color = ? WHERE category = ? AND parent_id IS NULL').run(c.color || '', c.name);
        db.prepare("UPDATE services SET color = '' WHERE parent_id IN (SELECT id FROM services WHERE category = ?)").run(c.name);
      }
    });
    return { categories: categoryList() };
  });

  /** Variatie verwijderen; is hij al gebruikt, dan alleen uitzetten (de geschiedenis blijft kloppen). */
  // Verwijderen (met variaties). Al gebruikt in afspraken, wachtlijst, bonnen of facturen: dan alleen uitzetten,
  // zodat de geschiedenis klopt.
  admin('DELETE', 'services/(\\d+)', ({ m }) => {
    const s = service(m[1]);
    if (!s) throw notFound('Behandeling');
    const ids = [s.id, ...db.prepare('SELECT id FROM services WHERE parent_id = ?').all(s.id).map((x) => x.id)];
    const q = ids.map(() => '?').join(',');
    const used = db.prepare(`SELECT 1 FROM appointments WHERE service_id IN (${q}) UNION SELECT 1 FROM waitlist WHERE service_id IN (${q})
      UNION SELECT 1 FROM sale_lines WHERE kind = 'service' AND ref_id IN (${q}) UNION SELECT 1 FROM invoice_lines WHERE kind = 'service' AND ref_id IN (${q}) LIMIT 1`)
      .get(...ids, ...ids, ...ids, ...ids);
    if (used) {
      db.prepare(`UPDATE services SET active = 0, archived = 1 WHERE id IN (${q})`).run(...ids);
      return { ok: true, deactivated: true, archived: true };
    }
    tx(db, () => {
      db.prepare(`DELETE FROM price_changes WHERE kind = 'service' AND ref_id IN (${q})`).run(...ids);
      db.prepare('DELETE FROM services WHERE parent_id = ?').run(s.id);
      db.prepare('DELETE FROM services WHERE id = ?').run(s.id);
    });
    return { ok: true, deleted: true };
  });

  // Medewerkers
  function readStaff(b = {}) {
    const name = str(b.name, 80);
    if (!name) throw bad('Naam is verplicht');
    const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#7c6a5a';
    const days = Array.isArray(b.work_days) ? b.work_days : String(b.work_days ?? '').split(',');
    const work_days = [...new Set(days.map(Number).filter((d) => d >= 0 && d <= 6))].sort().join(',');
    const step = b.slot_step_min === '' || b.slot_step_min == null ? null : Number(b.slot_step_min);
    if (step !== null && !validStep(step)) throw bad('Tijdstappen: kies 5 tot 120 minuten, in stappen van 5');
    return { name, color, work_days, active: b.active === false ? 0 : 1, sort: Number(b.sort) || 0, slot_step_min: step };
  }
  admin('POST', 'staff', ({ b }) => {
    const v = readStaff(b);
    const id = db.prepare('INSERT INTO staff (name, color, work_days, active, sort, slot_step_min) VALUES (?, ?, ?, ?, ?, ?)')
      .run(v.name, v.color, v.work_days, v.active, v.sort, v.slot_step_min).lastInsertRowid;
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
    if (b.slot_step_min === undefined) v.slot_step_min = staffMember(m[1])?.slot_step_min ?? null;
    if (b.sort === undefined) v.sort = staffMember(m[1])?.sort ?? 0;
    const r = db.prepare('UPDATE staff SET name = ?, color = ?, work_days = ?, active = ?, sort = ?, slot_step_min = ? WHERE id = ?')
      .run(v.name, v.color, v.work_days, v.active, v.sort, v.slot_step_min, Number(m[1]));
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
    return { from, to, dates, staff: out, shifts: shifts.map(presentShift), breaks: breaksBetween(from, days) };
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

  /**
   * Werktijden naar een andere dag en/of medewerker slepen. copy: kopiëren in plaats van verplaatsen.
   * scope bij een herhalende regel:
   *  'one'    alleen deze dag (wordt een losse dag op de nieuwe plek)
   *  'future' deze en volgende (de reeks gaat vanaf de nieuwe dag verder; bij kopiëren: een nieuwe reeks erbij)
   */
  admin('POST', 'shifts/(\\d+)/move', ({ b, m }) => {
    const s = shiftById(m[1]);
    if (!s) throw notFound('Roosterregel');
    const date = b.date || s.start_date;
    if (!isValidDate(date) || !occursOn(s, date)) throw bad('Deze roosterregel valt niet op die dag');
    const toDate = b.to_date;
    if (!isValidDate(toDate)) throw bad('Ongeldige datum');
    const st = staffMember(b.to_staff ?? s.staff_id);
    if (!st) throw bad('Onbekende medewerker');
    const copy = !!b.copy;
    if (!copy && toDate === date && st.id === s.staff_id) return presentShift(s);
    const recurring = s.repeat !== 'none';
    const scope = recurring && b.scope === 'future' ? 'future' : 'one';
    const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
    const shiftDays = dayNum(toDate) - dayNum(date);
    // Om terug te draaien: de roosterregel zoals hij was, en de regel die erbij kwam
    const before = db.prepare('SELECT * FROM shifts WHERE id = ?').get(s.id);
    const withUndo = (row, createdId) => ({ ...presentShift(row), undo: { created: createdId ?? null, original: before } });
    return tx(db, () => {
      if (scope === 'one') {
        if (!copy) {
          if (recurring) skipDate(s, date);
          else {
            db.prepare('UPDATE shifts SET staff_id = ?, start_date = ? WHERE id = ?').run(st.id, toDate, s.id);
            return withUndo(shiftById(s.id));
          }
        }
        const nid = insertShift(st.id, toDate, { times: s.times, repeat: 'none', end_date: null });
        return withUndo(shiftById(nid), nid);
      }
      // De reeks vanaf deze dag, verschoven naar de nieuwe dag
      let end = s.end_date ? addDays(s.end_date, shiftDays) : null;
      if (end && end < toDate) end = toDate;
      const skips = skipList(s).filter((d) => d > date).map((d) => addDays(d, shiftDays));
      if (!copy) {
        if (date <= s.start_date) db.prepare('DELETE FROM shifts WHERE id = ?').run(s.id);
        else db.prepare('UPDATE shifts SET end_date = ? WHERE id = ?').run(addDays(date, -1), s.id);
      }
      const id = insertShift(st.id, toDate, { times: s.times, repeat: s.repeat, end_date: end });
      if (skips.length) db.prepare('UPDATE shifts SET skip_dates = ? WHERE id = ?').run(skips.join(','), id);
      return withUndo(shiftById(id), id);
    });
  });
  /** Slepen terugdraaien: de nieuwe regel weg, de oude regel terug zoals hij was */
  admin('POST', 'shifts/undo-move', ({ b }) => {
    const o = b.original || {};
    if (!Number.isInteger(o.id) || !staffMember(o.staff_id) || !isValidDate(o.start_date) || !(o.repeat in REPEATS)
      || (o.end_date != null && !isValidDate(o.end_date)) || typeof o.times !== 'string' || typeof (o.skip_dates ?? '') !== 'string') throw bad('Kan dit niet terugdraaien');
    return tx(db, () => {
      if (Number.isInteger(b.created) && b.created !== o.id) db.prepare('DELETE FROM shifts WHERE id = ?').run(b.created);
      db.prepare(`INSERT INTO shifts (id, staff_id, start_date, repeat, end_date, times, skip_dates) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET staff_id = excluded.staff_id, start_date = excluded.start_date, repeat = excluded.repeat,
        end_date = excluded.end_date, times = excluded.times, skip_dates = excluded.skip_dates`)
        .run(o.id, o.staff_id, o.start_date, o.repeat, o.end_date ?? null, o.times, o.skip_dates ?? '');
      return { ok: true };
    });
  });

  admin('DELETE', 'shifts/(\\d+)', ({ q, m }) => {
    const s = shiftById(m[1]);
    if (!s) throw notFound('Roosterregel');
    const date = q.get('date') || s.start_date;
    if (!isValidDate(date)) throw bad('Ongeldige datum');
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
    if ('salon_email' in b) {
      patch.salon_email = str(b.salon_email, 200).toLowerCase();
      if (patch.salon_email && !isEmail(patch.salon_email)) throw bad('Vul een geldig e-mailadres van de salon in');
    }
    if ('retention_months' in b) {
      const n = Number(b.retention_months);
      if (!Number.isInteger(n) || n < 0 || n > 240 || (n > 0 && n < 6)) throw bad('Bewaartermijn: 0 (uit) of 6 tot 240 maanden');
      patch.retention_months = n;
    }
    if ('privacy_url' in b) {
      patch.privacy_url = str(b.privacy_url, 500);
      if (patch.privacy_url && !/^https?:\/\/\S+$/.test(patch.privacy_url)) throw bad('De link naar de privacyverklaring moet met https:// beginnen');
    }
    if ('whatsapp_template' in b) patch.whatsapp_template = String(b.whatsapp_template ?? '').replace(/\r\n/g, '\n').slice(0, 1000);
    if ('waitlist_template' in b) { patch.waitlist_template = str(b.waitlist_template, 1000); if (!patch.waitlist_template.includes('{link}')) throw bad('Zet {link} in het wachtlijstbericht, anders kan de klant niet boeken'); }
    if ('waitlist_subject' in b) patch.waitlist_subject = str(b.waitlist_subject, 200);
    for (const k of ['lookup_code', 'waitlist_enabled', 'waitlist_auto', 'reminders_manual', 'reminder_email_enabled', 'reminder_wa_enabled']) if (k in b) patch[k] = !!b[k];
    for (const k of ['missed_warn_subject', 'missed_invoice_subject', 'noshow_subject', 'reminder_email_subject', 'overview_subject', 'mailing_subject', 'confirm_subject', 'portal_subject', 'moved_subject']) if (k in b) patch[k] = str(b[k], 200);
    if ('confirm_email_enabled' in b) patch.confirm_email_enabled = !!b.confirm_email_enabled;
    if ('receipt_auto_email' in b) patch.receipt_auto_email = !!b.receipt_auto_email;
    if ('intake_stop' in b) patch.intake_stop = !!b.intake_stop;
    if ('intake_stop_until' in b) {
      patch.intake_stop_until = str(b.intake_stop_until, 10);
      if (patch.intake_stop_until && !isValidDate(patch.intake_stop_until)) throw bad('Ongeldige einddatum voor de klantenstop');
    }
    if ('intake_stop_services' in b) {
      const ids = (Array.isArray(b.intake_stop_services) ? b.intake_stop_services : String(b.intake_stop_services || '').split(',')).map(Number).filter((n) => Number.isInteger(n) && n > 0);
      patch.intake_stop_services = [...new Set(ids)].join(',');
    }
    if ('intake_stop_message' in b) patch.intake_stop_message = String(b.intake_stop_message ?? '').replace(/\r\n/g, '\n').trim().slice(0, 1000);
    if ('cancel_hours' in b) {
      const n = Number(b.cancel_hours);
      if (!Number.isInteger(n) || n < 0 || n > 336) throw bad('Annuleren: 0 tot 336 uur (2 weken) van tevoren');
      patch.cancel_hours = n;
    }
    for (const k of ['confirm_template', 'portal_template']) {
      if (!(k in b)) continue;
      patch[k] = String(b[k] ?? '').replace(/\r\n/g, '\n').slice(0, 5000);
      if (!patch[k].includes('{mijn_afspraken}')) throw bad('Zet {mijn_afspraken} in de mail, anders krijgt de klant de link niet');
    }
    for (const [k, lo, hi, msg] of [['missed_window_months', 1, 36, 'Periode voor gemiste afspraken: 1 tot 36 maanden'], ['missed_cancel_hours', 1, 168, 'Te laat afzeggen: 1 tot 168 uur van tevoren']]) {
      if (!(k in b)) continue;
      const n = Number(b[k]);
      if (!Number.isInteger(n) || n < lo || n > hi) throw bad(msg);
      patch[k] = n;
    }
    if ('missed_invoice_template' in b && !String(b.missed_invoice_template || '').includes('{link}')) throw bad('Zet {link} in de factuurmail voor een gemiste afspraak, anders kan de klant de factuur niet openen');
    for (const k of ['missed_warn_template', 'missed_invoice_template', 'noshow_template', 'reminder_email_template', 'delay_template', 'overview_template', 'mailing_template', 'moved_template']) {
      if (!(k in b)) continue;
      patch[k] = String(b[k] ?? '').replace(/\r\n/g, '\n').slice(0, 5000);
      if (!patch[k].trim()) throw bad('Een berichttekst mag niet leeg zijn');
    }
    if ('overview_template' in patch && !patch.overview_template.includes('{afspraken}')) throw bad('Zet {afspraken} in het afsprakenoverzicht');
    for (const k of ['reminder_email_days', 'reminder_wa_days']) {
      if (!(k in b)) continue;
      const n = Number(b[k]);
      if (!Number.isInteger(n) || n < 1 || n > 14) throw bad('Herinneringen kunnen 1 tot 14 dagen van tevoren');
      patch[k] = n;
    }
    if ('slot_mode' in b) {
      if (!['strak', 'slim', 'uit'].includes(b.slot_mode)) throw bad('Kies strak, slim of uit voor de online tijden');
      patch.slot_mode = b.slot_mode;
    }
    if ('slot_slim_min' in b) {
      const n = Number(b.slot_slim_min);
      if (!Number.isInteger(n) || n < 1 || n > 20) throw bad('Slim: aanvullen onder 1 tot 20 tijden');
      patch.slot_slim_min = n;
    }
    if ('slot_empty_day' in b) patch.slot_empty_day = !!b.slot_empty_day;
    if ('slot_afternoon' in b) {
      if (!isTime(String(b.slot_afternoon))) throw bad('Begin van de middag: vul een tijd in (bv. 13:00)');
      patch.slot_afternoon = String(b.slot_afternoon);
    }
    if ('slot_min_gap' in b) {
      const n = Number(b.slot_min_gap || 0);
      if (!Number.isInteger(n) || n < 0 || n > 240) throw bad('Kleinste gat: 0 tot 240 minuten');
      patch.slot_min_gap = n;
    }
    for (const k of ['slot_step_min', 'min_notice_min', 'max_days_ahead', 'cash_float_cents']) {
      if (!(k in b)) continue;
      const n = Number(b[k]);
      if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw bad(`Ongeldige waarde voor ${k}`);
      if (k === 'slot_step_min' && !validStep(n)) throw bad('Tijdstappen: kies 5 tot 120 minuten, in stappen van 5');
      patch[k] = n;
    }
    // Logo (data-URL van een verkleinde afbeelding) en online betalen
    if ('logo' in b) {
      const v = String(b.logo || '');
      if (v && !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v)) throw bad('Het logo moet een afbeelding zijn (PNG of JPG)');
      if (v.length > 400_000) throw bad('Het logo is te groot');
      patch.logo = v;
    }
    // Facturen
    if ('iban' in b) {
      const v = String(b.iban || '').replace(/\s+/g, '').toUpperCase();
      if (v && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v)) throw bad('Ongeldig IBAN');
      patch.iban = v;
    }
    for (const k of ['iban_name', 'invoice_subject']) if (k in b) patch[k] = str(b[k], 200);
    if ('invoice_footer' in b) patch.invoice_footer = String(b.invoice_footer || '').replace(/\r\n/g, '\n').slice(0, 1000);
    if ('invoice_template' in b) {
      patch.invoice_template = String(b.invoice_template || '').replace(/\r\n/g, '\n').slice(0, 5000);
      if (!patch.invoice_template.includes('{link}')) throw bad('Zet {link} in de factuurmail, anders kan de klant de factuur niet openen');
    }
    if ('invoice_due_days' in b) {
      const n = Number(b.invoice_due_days);
      if (!Number.isInteger(n) || n < 0 || n > 120) throw bad('Betaaltermijn: 0 tot 120 dagen');
      patch.invoice_due_days = n;
    }
    if ('agenda_color' in b) patch.agenda_color = b.agenda_color === 'staff' ? 'staff' : 'service';
    if ('bar_color' in b) {
      const v = String(b.bar_color || '').toLowerCase();
      if (v && !/^#[0-9a-f]{6}$/.test(v)) throw bad('Kies een geldige kleur voor de menubalk');
      patch.bar_color = v;
    }
    if ('deposit_enabled' in b) patch.deposit_enabled = !!b.deposit_enabled;
    if ('deposit_who' in b) patch.deposit_who = b.deposit_who === 'all' ? 'all' : 'new';
    if ('deposit_type' in b) patch.deposit_type = b.deposit_type === 'percent' ? 'percent' : 'fixed';
    if ('deposit_amount_cents' in b) {
      const n = Number(b.deposit_amount_cents);
      if (!Number.isInteger(n) || n < 100 || n > 100_000) throw bad('De aanbetaling moet tussen € 1 en € 1.000 zijn');
      patch.deposit_amount_cents = n;
    }
    if ('deposit_percent' in b) {
      const n = Number(b.deposit_percent);
      if (!Number.isFinite(n) || n < 5 || n > 100) throw bad('Het percentage voor de aanbetaling moet tussen 5 en 100 zijn');
      patch.deposit_percent = n;
    }
    if ('deposit_minutes' in b) {
      const n = Number(b.deposit_minutes);
      if (!Number.isInteger(n) || n < 10 || n > 120) throw bad('De tijd om te betalen moet tussen 10 en 120 minuten zijn');
      patch.deposit_minutes = n;
    }
    if ('deposit_text' in b) patch.deposit_text = str(b.deposit_text, 300);
    if ('payment_request_subject' in b) patch.payment_request_subject = str(b.payment_request_subject, 200);
    if ('payment_request_template' in b) {
      patch.payment_request_template = String(b.payment_request_template ?? '').replace(/\r\n/g, '\n').slice(0, 5000);
      if (!patch.payment_request_template.includes('{link}')) throw bad('Zet {link} in het betaalverzoek, anders kan de klant niet betalen');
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

  /** Verf/oxidant: code (voor het kleurrecept), inhoud per verpakking en eenheid */
  function readVerf(b, id = 0) {
    if (!b.consumable) return { consumable: 0, code: '', pack_amount: 0, unit: 'g' };
    const code = str(b.code, 20);
    if (!code) throw bad('Geef de verf een korte code, bijvoorbeeld 7.1 of OX6');
    if (/[\s+;]/.test(code)) throw bad('De code mag geen spaties, + of ; bevatten');
    if (/^\d+(?:[.,]\d+)?(g|gr|ml)$/i.test(code)) throw bad('Kies een code die niet op een hoeveelheid lijkt');
    const dup = db.prepare("SELECT name FROM products WHERE consumable = 1 AND lower(code) = lower(?) AND id != ?").get(code, id);
    if (dup) throw bad(`Code ${code} is al in gebruik bij ${dup.name}`);
    const pack = Number(b.pack_amount);
    if (!Number.isInteger(pack) || pack < 1 || pack > 100000) throw bad('Vul de inhoud per tube of fles in (bijvoorbeeld 60)');
    return { consumable: 1, code, pack_amount: pack, unit: b.unit === 'ml' ? 'ml' : 'g' };
  }
  const saveVerf = (id, f) => db.prepare('UPDATE products SET consumable = ?, code = ?, pack_amount = ?, unit = ? WHERE id = ?').run(f.consumable, f.code, f.pack_amount, f.unit, id);
  admin('GET', 'products', () => db.prepare('SELECT * FROM products ORDER BY sort, id').all());
  admin('POST', 'products', ({ b }) => {
    const v = readProduct({ ...b, price_cents: b.consumable ? 0 : b.price_cents });
    const f = readVerf(b);
    // Verf: beginvoorraad in tubes/flessen, opgeslagen in gram/ml
    let stock = Number.isInteger(Number(b.stock)) ? Number(b.stock) : 0;
    if (f.consumable) stock *= f.pack_amount;
    const id = tx(db, () => {
      const id = insertProduct(v, stock);
      saveVerf(id, f);
      if (stock) logMove(id, stock, 'Beginvoorraad', stamp());
      return id;
    });
    return created(product(id));
  });
  // Product verwijderen; al verkocht of op een factuur: alleen uitzetten (de verkoopgeschiedenis blijft kloppen)
  admin('DELETE', 'products/(\\d+)', ({ m }) => {
    const p = product(m[1]);
    if (!p) throw notFound('Product');
    const used = db.prepare("SELECT 1 FROM sale_lines WHERE kind = 'product' AND ref_id = ? UNION SELECT 1 FROM invoice_lines WHERE kind = 'product' AND ref_id = ? LIMIT 1").get(p.id, p.id);
    if (used) {
      db.prepare('UPDATE products SET active = 0, archived = 1 WHERE id = ?').run(p.id);
      return { ok: true, deactivated: true, archived: true };
    }
    tx(db, () => {
      db.prepare('DELETE FROM stock_moves WHERE product_id = ?').run(p.id);
      db.prepare('DELETE FROM import_items WHERE product_id = ?').run(p.id);
      db.prepare("DELETE FROM price_changes WHERE kind = 'product' AND ref_id = ?").run(p.id);
      db.prepare('DELETE FROM products WHERE id = ?').run(p.id);
    });
    return { ok: true, deleted: true };
  });

  admin('PUT', 'products/(\\d+)', ({ b, m }) => {
    const old = product(m[1]);
    if (!old) throw notFound('Product');
    const f = readVerf(b, old.id);
    if (f.consumable !== old.consumable && old.stock) throw bad('Zet de voorraad eerst op 0 voordat je wisselt tussen verkoop en verbruik (stuks en grammen tellen anders)');
    const v = readProduct({ ...b, price_cents: f.consumable ? 0 : b.price_cents });
    tx(db, () => { updateProduct(old.id, v); saveVerf(old.id, f); });
    return product(old.id);
  });

  /** Barcode koppelen aan een bestaand product (vanuit de scanner); verder verandert er niets */
  admin('POST', 'products/(\\d+)/barcode', ({ b, m }) => {
    const p = product(m[1]);
    if (!p) throw notFound('Product');
    const code = str(b.barcode, 60);
    if (!code) throw bad('Geen barcode');
    const other = db.prepare('SELECT id, name FROM products WHERE barcode = ? AND id <> ? AND active = 1').get(code, p.id);
    if (other) throw bad(`Deze barcode hoort al bij ${other.name}`);
    db.prepare('UPDATE products SET barcode = ? WHERE id = ?').run(code, p.id);
    return product(p.id);
  });

  // Import uit Excel: producten toevoegen of bijwerken. Met dry_run alleen een voorbeeld.
  admin('POST', 'products/import', ({ b }) => {
    const rows = Array.isArray(b.rows) ? b.rows.filter(isObj) : [];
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
  // ---------- Behandelingen importeren ----------
  const SVC_KEYS = ['name', 'category', 'duration_min', 'price_cents', 'description', 'vat_rate', 'process_min', 'apply_min', 'active', 'variant_name'];
  const svcUsed = (id) => db.prepare(`SELECT (SELECT COUNT(*) FROM appointments WHERE service_id = ?) + (SELECT COUNT(*) FROM waitlist WHERE service_id = ?)
    + (SELECT COUNT(*) FROM sale_lines WHERE kind = 'service' AND ref_id = ?) + (SELECT COUNT(*) FROM invoice_lines WHERE kind = 'service' AND ref_id = ?) AS n`).get(id, id, id, id).n;
  /**
   * rows: [{row, name, variant, category, duration_min, price_cents, vat_rate, description, process_min, active}]
   * Bestaande behandelingen worden herkend aan de naam (en variatie); lege velden laten bestaande waarden staan.
   */
  admin('POST', 'services/import', ({ b }) => {
    const rows = Array.isArray(b.rows) ? b.rows.filter(isObj) : [];
    if (!rows.length) throw bad('Geen behandelingen om te importeren');
    if (rows.length > 2000) throw bad('Maximaal 2000 behandelingen per keer');
    const lc = (x) => String(x || '').trim().toLowerCase();
    const tops = db.prepare('SELECT * FROM services WHERE parent_id IS NULL AND archived = 0').all();
    const topBy = new Map(tops.map((t) => [lc(t.name), t]));
    const norm = rows.map((raw, i) => {
      const rowNo = Number(raw.row) || i + 1;
      const fail = (msg) => { throw bad(`Rij ${rowNo}: ${msg}`); };
      const name = str(raw.name, 160), variant = str(raw.variant, 120);
      if (!name) fail('naam ontbreekt');
      const duration = Math.round(Number(raw.duration_min));
      if (!Number.isInteger(duration) || duration < 5 || duration > 600) fail('duur moet tussen 5 en 600 minuten zijn');
      const price = Math.round(Number(raw.price_cents));
      if (!Number.isFinite(price) || price < 0) fail('ongeldige prijs');
      const process = Number(raw.process_min) || 0;
      const applyIn = Math.round(Number(raw.apply_min) || 0);
      return {
        apply_in: applyIn >= 5 && applyIn + process <= duration - 5 ? applyIn : 0,
        row: rowNo, name, variant, category: str(raw.category, 60), duration_min: duration, price_cents: price,
        vat_rate: raw.vat_rate === null || raw.vat_rate === undefined || raw.vat_rate === '' ? null : vatRate(raw.vat_rate, 9),
        description: str(raw.description, 500), process_min: process >= 5 && process <= duration - 10 ? process : 0,
        active: raw.active === null || raw.active === undefined ? null : raw.active ? 1 : 0,
      };
    });
    // Groeperen: behandelingen met variaties
    const groups = new Map();
    for (const r of norm) {
      const k = lc(r.name);
      if (!groups.has(k)) groups.set(k, { name: r.name, rows: [] });
      groups.get(k).rows.push(r);
    }
    // Aanbrengtijd: uit het bestand, anders zelf indelen (max 15 min, de rest is afronden)
    const applyFor = (r) => (r.process_min ? r.apply_in || Math.min(15, Math.max(5, Math.floor((r.duration_min - r.process_min - 5) / 2 / 5) * 5)) : 0);
    const plan = []; // {row, action, label, kind:'top'|'variant', ...}
    const diff = (ex, v) => SVC_KEYS.filter((k) => v[k] !== undefined && v[k] !== ex[k]);
    const LABEL = { name: 'naam', category: 'categorie', duration_min: 'duur', price_cents: 'prijs', description: 'omschrijving', vat_rate: 'btw', process_min: 'inwerktijd', active: 'online', apply_min: 'aanbrengtijd' };
    const merge = (ex, r) => {
      const v = {};
      if (r.category) v.category = r.category;
      v.duration_min = r.duration_min; v.price_cents = r.price_cents;
      if (r.description) v.description = r.description;
      if (r.vat_rate !== null) v.vat_rate = r.vat_rate;
      if (r.active !== null) v.active = r.active;
      if (r.process_min) { v.process_min = r.process_min; v.apply_min = applyFor(r); }
      return v;
    };
    for (const g of groups.values()) {
      const ex = topBy.get(lc(g.name));
      const plain = g.rows.filter((r) => !r.variant), vars = g.rows.filter((r) => r.variant);
      if (plain.length && vars.length) throw bad(`Rij ${plain[0].row}: "${g.name}" staat er zowel met als zonder variatie in`);
      if (!vars.length) {
        const r = plain[0];
        if (!ex) { plan.push({ row: r.row, action: 'new', label: r.name, kind: 'top', r }); continue; }
        if (variantsOf(ex.id).length) { plan.push({ row: r.row, action: 'same', label: r.name, changes: [], note: 'heeft variaties: niet aangepast' }); continue; }
        const v = merge(ex, r);
        const ch = diff(ex, v);
        plan.push({ row: r.row, action: ch.length ? 'update' : 'same', label: r.name, kind: 'top', id: ex.id, v, before: ex, changes: ch.map((k) => LABEL[k] || k) });
        continue;
      }
      // Groep met variaties
      const exVars = ex ? variantsOf(ex.id) : [];
      const minDur = Math.min(...vars.map((r) => r.duration_min)), minPrice = Math.min(...vars.map((r) => r.price_cents));
      if (!ex) plan.push({ row: vars[0].row, action: 'new', label: g.name, kind: 'group', r: { ...vars[0], variant: '', duration_min: minDur, price_cents: minPrice }, group: true });
      for (const r of vars) {
        const ev = exVars.find((x) => lc(x.variant_name) === lc(r.variant));
        const label = `${g.name} · ${r.variant}`;
        if (!ev) { plan.push({ row: r.row, action: 'new', label, kind: 'variant', r, parentName: g.name }); continue; }
        const v = merge(ev, r); delete v.category;
        const ch = diff(ev, v);
        plan.push({ row: r.row, action: ch.length ? 'update' : 'same', label, kind: 'variant', id: ev.id, v, before: ev, changes: ch.map((k) => LABEL[k] || k) });
      }
    }
    const summary = {
      created: plan.filter((p) => p.action === 'new' && p.kind !== 'group').length,
      updated: plan.filter((p) => p.action === 'update').length,
      unchanged: plan.filter((p) => p.action === 'same').length,
    };
    const out = plan.filter((p) => p.kind !== 'group').map((p) => ({ row: p.row, action: p.action, name: p.label, changes: p.changes || [], note: p.note || '' }));
    if (b.dry_run) return { dry_run: true, summary, rows: out };
    const importId = tx(db, () => {
      const ts = stamp();
      const importId = Number(db.prepare("INSERT INTO imports (created_at, kind, source, file_name, stock_mode, created, updated) VALUES (?, 'services', 'excel', ?, '', ?, ?)")
        .run(ts, str(b.file_name, 200), summary.created, summary.updated).lastInsertRowid);
      const item = db.prepare('INSERT INTO import_items (import_id, product_id, action, before) VALUES (?, ?, ?, ?)');
      const parentIds = new Map();
      const sortIn = (cat) => (db.prepare('SELECT MAX(sort) AS m FROM services WHERE parent_id IS NULL AND category = ?').get(cat).m ?? -1) + 1;
      const ins = (r, parentId, parent) => {
        const cat = parent ? parent.category : r.category || 'Overig';
        const name = parent ? `${parent.name} · ${r.variant}`.slice(0, 200) : r.name;
        const apply = r.process_min ? applyFor(r) : 0;
        const sort = parent ? variantsOf(parentId).length : sortIn(cat);
        return Number(db.prepare(`INSERT INTO services (name, category, duration_min, price_cents, description, active, sort, vat_rate, apply_min, process_min, parent_id, variant_name)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(name, cat, r.duration_min, r.price_cents, r.description, r.active === 0 ? 0 : 1, sort, r.vat_rate ?? 9,
          apply, r.process_min || 0, parentId || null, parent ? r.variant : '').lastInsertRowid);
      };
      for (const p of plan) {
        if (p.action === 'new' && p.kind !== 'variant') {
          const id = ins(p.r, null, null);
          if (p.group) parentIds.set(lc(p.r.name), id);
          item.run(importId, id, 'new', null);
        } else if (p.action === 'new') {
          const pid = parentIds.get(lc(p.parentName)) || topBy.get(lc(p.parentName))?.id;
          const id = ins(p.r, pid, service(pid));
          item.run(importId, id, 'new', null);
        } else if (p.action === 'update') {
          const keys = Object.keys(p.v);
          db.prepare(`UPDATE services SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => p.v[k]), p.id);
          if (p.v.category && p.kind === 'top') db.prepare('UPDATE services SET category = ? WHERE parent_id = ?').run(p.v.category, p.id);
          item.run(importId, p.id, 'update', JSON.stringify(Object.fromEntries(SVC_KEYS.map((k) => [k, p.before[k]]))));
        }
      }
      // Nieuwe categorieën achteraan in de volgorde zetten
      const cats = getSettings(db).service_categories || [];
      const add = [...new Set(plan.filter((p) => p.action === 'new' && p.kind !== 'variant').map((p) => p.r.category || 'Overig'))].filter((c) => !cats.includes(c));
      if (add.length && cats.length) setSettings(db, { service_categories: [...cats, ...add] });
      return importId;
    });
    return { dry_run: false, summary, rows: out, import_id: importId };
  });
  function undoServiceImport(imp) {
    const items = db.prepare('SELECT * FROM import_items WHERE import_id = ? ORDER BY id DESC').all(imp.id);
    const ts = stamp();
    const kept = [];
    let removed = 0, restored = 0;
    tx(db, () => {
      for (const it of items) {
        const s = service(it.product_id);
        if (!s) continue;
        if (it.action === 'new') {
          const kids = variantsOf(s.id);
          if (!svcUsed(s.id) && !kids.length) {
            db.prepare('DELETE FROM price_changes WHERE kind = ? AND ref_id = ?').run('service', s.id);
            db.prepare('DELETE FROM services WHERE id = ?').run(s.id);
            removed++;
          } else { db.prepare('UPDATE services SET active = 0, archived = 1 WHERE id = ?').run(s.id); kept.push(s.name); }
          continue;
        }
        const before = JSON.parse(it.before || '{}');
        const keys = SVC_KEYS.filter((k) => before[k] !== undefined);
        db.prepare(`UPDATE services SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => before[k]), s.id);
        if (!s.parent_id && before.category) db.prepare('UPDATE services SET category = ? WHERE parent_id = ?').run(before.category, s.id);
        restored++;
      }
      db.prepare('UPDATE imports SET undone_at = ? WHERE id = ?').run(ts, imp.id);
    });
    return { removed, restored, kept };
  }

  function undoCustomerImport(imp) {
    const items = db.prepare('SELECT * FROM import_items WHERE import_id = ?').all(imp.id);
    const later = db.prepare(`SELECT i.created_at, i.file_name FROM imports i JOIN import_items it ON it.import_id = i.id
      WHERE i.id > ? AND i.kind = 'customers' AND i.undone_at IS NULL AND it.product_id IN (SELECT product_id FROM import_items WHERE import_id = ?) ORDER BY i.id DESC LIMIT 1`).get(imp.id, imp.id);
    if (later) throw bad(`Draai eerst de latere import van ${later.created_at.slice(0, 16)}${later.file_name ? ` (${later.file_name})` : ''} terug: die raakte dezelfde klanten.`);
    const ts = stamp();
    const kept = [];
    let removed = 0, restored = 0;
    tx(db, () => {
      for (const it of items) {
        const c = customerRow(it.product_id);
        if (!c) continue;
        const before = JSON.parse(it.before || '{}');
        if (before._note) db.prepare('DELETE FROM customer_notes WHERE id = ?').run(before._note);
        if (it.action === 'new') {
          const used = db.prepare('SELECT COUNT(*) AS n FROM appointments WHERE customer_id = ?').get(c.id).n
            + db.prepare('SELECT COUNT(*) AS n FROM sales WHERE customer_id = ?').get(c.id).n
            + db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE customer_id = ?').get(c.id).n;
          if (used) { kept.push(`${c.first_name} ${c.last_name}`.trim()); continue; }
          for (const t of ['events', 'customer_notes', 'color_recipes']) db.prepare(`DELETE FROM ${t} WHERE customer_id = ?`).run(c.id);
          db.prepare('DELETE FROM customers WHERE id = ?').run(c.id);
          removed++;
        } else {
          db.prepare(`UPDATE customers SET ${CUSTOMER_FIELDS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...CUSTOMER_FIELDS.map((k) => before[k] ?? c[k]), c.id);
          logEvent({ customer_id: c.id, kind: 'import', text: 'Import teruggedraaid: oude klantgegevens hersteld', source: 'import' });
          restored++;
        }
      }
      db.prepare('UPDATE imports SET undone_at = ? WHERE id = ?').run(ts, imp.id);
    });
    return { removed, restored, kept };
  }
  const presentImport = (r) => ({ ...r, undone: !!r.undone_at });
  admin('GET', 'imports', ({ q }) => db.prepare('SELECT * FROM imports WHERE kind = ? ORDER BY id DESC LIMIT 50').all(['customers', 'services'].includes(q.get('kind')) ? q.get('kind') : 'products').map(presentImport));
  /**
   * Een import terugdraaien: nieuwe producten weg, bestaande producten terug naar hoe ze waren,
   * voorraad min wat de import erbij deed. Wat sindsdien verkocht of aangepast is, blijft kloppen:
   * een verkocht nieuw product blijft bestaan (uit de kassa), alleen de voorraad van de import gaat eraf.
   */
  admin('POST', 'imports/(\\d+)/undo', ({ m }) => {
    const imp = db.prepare('SELECT * FROM imports WHERE id = ?').get(Number(m[1]));
    if (!imp) throw notFound('Import');
    if (imp.undone_at) throw bad('Deze import is al teruggedraaid');
    if (imp.kind === 'customers') return undoCustomerImport(imp);
    if (imp.kind === 'services') return undoServiceImport(imp);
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
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > (p.consumable ? 10000000 : 10000)) throw bad('Ongeldig aantal');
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
  // Wachtlijst: klanten wachten op een plek; bij een vrijgekomen plek die past krijgen ze bericht
  // =====================================================================
  const DAG = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
  const MAAND = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  const longNl = (d) => `${DAG[weekdayOf(d)]} ${Number(d.slice(8, 10))} ${MAAND[Number(d.slice(5, 7)) - 1]}`;
  const weekdayOf = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
  const PARTS = { morning: [0, 720], afternoon: [720, 1020], evening: [1020, 1440] };
  const PART_NL = { morning: 'ochtend', afternoon: 'middag', evening: 'avond' };
  const CHANNELS = ['email', 'whatsapp', 'both'];

  /** Telefoonnummer → internationaal zonder + (06... → 316...) */
  const intlPhone = (p) => {
    let d = String(p || '').replace(/[^\d+]/g, '');
    if (d.startsWith('+')) d = d.slice(1);
    else if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = `31${d.slice(1)}`;
    return d.length >= 10 ? d : '';
  };

  const WL_SELECT = `
    SELECT w.*, c.first_name, c.last_name, c.email, c.phone, s.name AS service_name, s.duration_min, st.name AS staff_name
    FROM waitlist w JOIN customers c ON c.id = w.customer_id JOIN services s ON s.id = w.service_id LEFT JOIN staff st ON st.id = w.staff_id`;

  const prefsText = (w) => {
    const days = w.days.split(',').map(Number);
    const dayTxt = days.length === 7 ? 'elke dag' : [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => DAG[d].slice(0, 2)).join(', ');
    const parts = w.parts.split(',');
    const partTxt = parts.length === 3 ? 'hele dag' : parts.map((p) => PART_NL[p]).join(', ');
    if (w.date_from === w.date_to) return `${DAG[weekdayOf(w.date_from)]} ${dmy(w.date_from)}, ${partTxt}`;
    return `${dmy(w.date_from)} t/m ${dmy(w.date_to)}, ${dayTxt}, ${partTxt}`;
  };

  /** Vrije plekken die passen bij de voorkeuren. Alleen die medewerker (staffId) en dat tijdvak (win) als opgegeven. */
  function wlMatches(w, { from = null, to = null, limitDays = 3, staffId = null, win = null } = {}) {
    const settings = getSettings(db);
    const n = now();
    const svc = service(w.service_id);
    if (!bookable(svc)) return [];
    const start = [w.date_from, from, n.date].filter(Boolean).sort().pop();
    const end = [w.date_to, to, addDays(n.date, settings.max_days_ahead)].filter(Boolean).sort()[0];
    if (start > end) return [];
    const days = new Set(w.days.split(',').map(Number));
    const parts = w.parts.split(',').map((p) => PARTS[p]).filter(Boolean);
    let staffList = staffFor(w.staff_id, svc);
    if (staffId) staffList = staffList.filter((s) => s.id === staffId);
    const getWork = workGetter(start, end);
    const out = [];
    for (let d = start; d <= end && out.length < limitDays; d = addDays(d, 1)) {
      if (!days.has(weekdayOf(d))) continue;
      const slots = onlineSlots(getBusy, slotSettings(settings), { date: d, service: svc, staffList, now: n, getWork })
        .filter((s) => parts.some(([a, b]) => s.minutes >= a && s.minutes < b))
        .filter((s) => !win || (s.minutes < win.end && s.minutes + svc.duration_min > win.start));
      if (slots.length) out.push({ date: d, times: slots.map((s) => s.time) });
    }
    return out;
  }

  const timesTxt = (times) => (times.length > 6 ? `${times.slice(0, 6).join(', ')} en later` : times.join(', '));

  function fillTemplate(tpl, w, match) {
    const s = getSettings(db);
    const link = `${reqBase || ''}?wl=${encodeURIComponent(w.token)}&date=${match.date}`;
    const vals = {
      voornaam: w.first_name, naam: `${w.first_name} ${w.last_name}`.trim(), salon: s.salon_name, behandeling: w.service_name,
      datum: longNl(match.date), tijden: timesTxt(match.times), medewerker: w.staff_name || 'een van onze medewerkers', link,
    };
    return tpl.replace(/\{(\w+)\}/g, (all, k) => (k in vals ? vals[k] : all));
  }

  /** Bericht(en) klaarzetten voor een aangeboden plek. Kanaal ingesteld op de server: automatisch, anders handmatig. */
  function queueOffer(w, match, actor = '') {
    const s = getSettings(db);
    const ts = stamp();
    db.prepare('INSERT INTO waitlist_offers (waitlist_id, date, times, created_at) VALUES (?, ?, ?, ?)').run(w.id, match.date, match.times.join(','), ts);
    db.prepare('UPDATE waitlist SET last_offer_at = ? WHERE id = ?').run(ts, w.id);
    const body = fillTemplate(s.waitlist_template, w, match);
    const subject = fillTemplate(s.waitlist_subject, w, match);
    const chans = w.channel === 'both' ? ['email', 'whatsapp'] : [w.channel];
    const ins = db.prepare('INSERT INTO messages (customer_id, waitlist_id, kind, channel, to_addr, subject, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    let n = 0;
    for (const ch of chans) {
      const to = ch === 'email' ? w.email : intlPhone(w.phone);
      if (!to) continue;
      const auto = s.waitlist_auto && channels[ch];
      ins.run(w.customer_id, w.id, 'waitlist', ch, to, subject, body, auto ? 'pending' : 'manual', ts);
      n++;
    }
    logEvent({ customer_id: w.customer_id, kind: 'waitlist', actor, text: `Wachtlijst: plek aangeboden op ${dmy(match.date)} (${timesTxt(match.times)})${n ? ` via ${chans.map((c) => (c === 'email' ? 'e-mail' : 'WhatsApp')).join(' en ')}` : ' (geen e-mail of mobiel nummer bekend)'}` });
    return n;
  }

  /** Een plek is vrijgekomen: wachtenden met een passende voorkeur een bericht sturen */
  function afterFreedImpl(a) {
    const s = getSettings(db);
    if (!s.waitlist_enabled || !a || !a.date) return 0;
    const n = now();
    if (a.date < n.date) return 0;
    const list = db.prepare(`${WL_SELECT} WHERE w.status = 'waiting' AND w.date_from <= ? AND w.date_to >= ? AND (w.staff_id IS NULL OR w.staff_id = ?) ORDER BY w.id`)
      .all(a.date, a.date, a.staff_id);
    let sent = 0;
    for (const w of list) {
      const [m] = wlMatches(w, { from: a.date, to: a.date, staffId: a.staff_id, win: { start: a.start_min, end: a.end_min } });
      if (!m) continue;
      // Dezelfde plek niet nog eens aanbieden
      if (db.prepare('SELECT 1 FROM waitlist_offers WHERE waitlist_id = ? AND date = ? AND times = ?').get(w.id, m.date, m.times.join(','))) continue;
      queueOffer(w, m);
      sent++;
    }
    return sent;
  }

  const presentWl = (w, withMatches = false) => ({
    id: w.id, status: w.date_to < now().date && w.status === 'waiting' ? 'expired' : w.status,
    customer_id: w.customer_id, customer_name: `${w.first_name} ${w.last_name}`.trim(), email: w.email, phone: w.phone,
    service_id: w.service_id, service_name: w.service_name, staff_id: w.staff_id, staff_name: w.staff_name,
    date_from: w.date_from, date_to: w.date_to, days: w.days.split(',').map(Number), parts: w.parts.split(','),
    channel: w.channel, notes: w.notes, source: w.source, created_at: w.created_at, created_by: w.created_by,
    last_offer_at: w.last_offer_at, appointment_id: w.appointment_id, prefs: prefsText(w),
    ...(withMatches ? { matches: w.status === 'waiting' ? wlMatches(w, { limitDays: 4 }) : [] } : {}),
  });

  function readWaitlist(b) {
    const n = now();
    const s = getSettings(db);
    const svc = service(b.service_id);
    if (!bookable(svc)) throw bad(svc && isGroup(svc.id) ? 'Kies een variant van de behandeling' : 'Kies een behandeling');
    const staffId = int(b.staff_id);
    if (staffId && !staffMember(staffId)?.active) throw bad('Onbekende medewerker');
    const from = b.date_from || n.date;
    const to = b.date_to;
    if (!isValidDate(from) || !isValidDate(to)) throw bad('Kies een periode');
    if (to < from) throw bad('De einddatum ligt voor de begindatum');
    if (to < n.date) throw bad('Kies een periode in de toekomst');
    const last = addDays(n.date, s.max_days_ahead);
    if (from > last) throw bad(`Je kunt maximaal ${s.max_days_ahead} dagen vooruit op de wachtlijst`);
    const days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number))].filter((d) => d >= 0 && d <= 6).sort();
    if (!days.length) throw bad('Kies minstens één dag');
    const parts = [...new Set(Array.isArray(b.parts) ? b.parts : [])].filter((p) => p in PARTS);
    if (!parts.length) throw bad('Kies minstens één dagdeel');
    const channel = CHANNELS.includes(b.channel) ? b.channel : 'email';
    return { service_id: svc.id, staff_id: staffId, date_from: from < n.date ? n.date : from, date_to: to > last ? last : to, days: days.join(','), parts: parts.join(','), channel, notes: str(b.notes, 500) };
  }

  function insertWaitlist(customerId, v, source, actor) {
    const token = randomToken();
    const id = Number(db.prepare(
      `INSERT INTO waitlist (customer_id, service_id, staff_id, date_from, date_to, days, parts, channel, notes, token, source, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(customerId, v.service_id, v.staff_id, v.date_from, v.date_to, v.days, v.parts, v.channel, v.notes, token, source, stamp(), actor).lastInsertRowid);
    const w = db.prepare(`${WL_SELECT} WHERE w.id = ?`).get(id);
    logEvent({ customer_id: customerId, kind: 'waitlist', actor: source === 'online' ? 'klant' : actor, source, text: `${source === 'online' ? 'Online op' : 'Op'} de wachtlijst gezet voor ${w.service_name}${w.staff_name ? ` bij ${w.staff_name}` : ''}: ${prefsText(w)}` });
    return w;
  }

  // ---------- Publiek ----------
  const publicWl = (w) => ({ ...presentWl(w), customer_id: undefined, email: undefined, phone: undefined, customer_name: undefined });
  on('POST', 'waitlist', ({ b }) => {
    if (!getSettings(db).waitlist_enabled) throw bad('De wachtlijst staat uit');
    const first_name = str(b.first_name, 80);
    const last_name = str(b.last_name, 80);
    const email = str(b.email, 160).toLowerCase();
    const phone = str(b.phone, 40);
    if (!first_name) throw bad('Vul je voornaam in');
    if (!isEmail(email)) throw bad('Vul een geldig e-mailadres in');
    if (phone.replace(/\D/g, '').length < 8) throw bad('Vul een geldig telefoonnummer in');
    const v = readWaitlist(b);
    if (v.channel !== 'email' && !intlPhone(phone)) throw bad('Vul een mobiel nummer in voor WhatsApp');
    refuseBlocked(email, phone);
    { const ws = service(v.service_id); if (ws) checkIntakeStop(ws, email, phone, b.vip); }
    const w = tx(db, () => {
      const fc = onlineCustomer({ first_name, last_name, email, phone });
      const customerId = fc.id;
      v.notes = [v.notes, fc.warn].filter(Boolean).join('\n');
      if (fc.created) logEvent({ customer_id: customerId, kind: 'customer_created', text: 'Klant aangemaakt bij aanmelden voor de wachtlijst', actor: 'klant', source: 'online' });
      const dup = db.prepare("SELECT id FROM waitlist WHERE customer_id = ? AND service_id = ? AND status = 'waiting' AND date_to >= ?").get(customerId, v.service_id, now().date);
      if (dup) db.prepare("UPDATE waitlist SET status = 'removed' WHERE id = ?").run(dup.id); // nieuwe voorkeuren vervangen de oude
      const row = insertWaitlist(customerId, v, 'online', '');
      db.prepare('UPDATE waitlist SET online_contact = ? WHERE id = ?').run(JSON.stringify({ first_name, last_name, email, phone }), row.id);
      return row;
    });
    return created({ token: w.token, waitlist: publicWl(w), matches: wlMatches(w, { limitDays: 3 }) });
  });

  const wlByToken = (token) => {
    const w = db.prepare(`${WL_SELECT} WHERE w.token = ?`).get(String(token));
    if (!w) throw notFound('Aanmelding');
    return w;
  };
  on('GET', 'waitlist/([^/]+)', ({ m }) => {
    const w = wlByToken(decodeURIComponent(m[1]));
    // Zelf aangemeld: alleen teruggeven wat er toen is ingevuld. Door de salon aangemeld: de link is alleen naar de klant gemaild.
    let me = { first_name: w.first_name, last_name: w.last_name, email: w.email, phone: w.phone };
    if (w.source === 'online') { try { me = JSON.parse(w.online_contact); } catch { me = {}; } }
    return { waitlist: publicWl(w), first_name: me.first_name || '', last_name: me.last_name || '', email: me.email || '', phone: me.phone || '', phone_salon: getSettings(db).phone };
  });
  on('POST', 'waitlist/([^/]+)/cancel', ({ m }) => {
    const w = wlByToken(decodeURIComponent(m[1]));
    if (w.status !== 'waiting') return { ok: true };
    db.prepare("UPDATE waitlist SET status = 'removed' WHERE id = ?").run(w.id);
    logEvent({ customer_id: w.customer_id, kind: 'waitlist', text: 'Online van de wachtlijst gehaald door de klant', actor: 'klant', source: 'online' });
    return { ok: true };
  });

  // ---------- Salon ----------
  admin('GET', 'waitlist', ({ q }) => {
    const all = q.get('status') === 'all';
    const rows = db.prepare(`${WL_SELECT} ${all ? '' : "WHERE w.status = 'waiting' AND w.date_to >= ?"} ORDER BY w.id ${all ? 'DESC LIMIT 200' : ''}`).all(...(all ? [] : [now().date]));
    return rows.map((w) => presentWl(w, !all));
  });

  admin('POST', 'waitlist', ({ b, actor }) => {
    const v = readWaitlist(b);
    const w = tx(db, () => {
      const customerId = customerFromBody(b, actor);
      if (!customerId) throw bad('Kies een klant');
      return insertWaitlist(customerId, v, 'salon', actor);
    });
    return created(presentWl(w, true));
  });

  admin('PUT', 'waitlist/(\\d+)', ({ b, m, actor }) => {
    const w = db.prepare(`${WL_SELECT} WHERE w.id = ?`).get(Number(m[1]));
    if (!w) throw notFound('Aanmelding');
    if (!['waiting', 'removed', 'booked'].includes(b.status)) throw bad('Ongeldige status');
    db.prepare('UPDATE waitlist SET status = ? WHERE id = ?').run(b.status, w.id);
    const txt = { waiting: 'Weer op de wachtlijst gezet', removed: 'Van de wachtlijst gehaald', booked: 'Wachtlijst: afspraak gemaakt' }[b.status];
    if (b.status !== w.status) logEvent({ customer_id: w.customer_id, kind: 'waitlist', text: txt, actor });
    return presentWl(db.prepare(`${WL_SELECT} WHERE w.id = ?`).get(w.id), true);
  });

  /** Handmatig een plek aanbieden (de eerste passende dag, of de gekozen dag) */
  admin('POST', 'waitlist/(\\d+)/offer', ({ b, m, actor }) => {
    const w = db.prepare(`${WL_SELECT} WHERE w.id = ?`).get(Number(m[1]));
    if (!w) throw notFound('Aanmelding');
    const date = isValidDate(b.date) ? b.date : null;
    const [match] = wlMatches(w, date ? { from: date, to: date } : { limitDays: 1 });
    if (!match) throw bad('Er is nu geen vrije plek die past bij de voorkeuren');
    const n = tx(db, () => queueOffer(w, match, actor));
    if (!n) throw bad('Geen e-mailadres of mobiel nummer bekend voor deze klant');
    return { ok: true, date: match.date, times: match.times };
  });

  admin('GET', 'messages', ({ q }) => {
    const st = q.get('status');
    const rows = db.prepare(
      `SELECT m.*, trim(c.first_name || ' ' || c.last_name) AS customer_name FROM messages m LEFT JOIN customers c ON c.id = m.customer_id
       WHERE m.kind != 'account' ${st ? 'AND m.status = ?' : ''} ORDER BY m.id DESC LIMIT 200`
    ).all(...(st ? [st] : []));
    return rows;
  });

  /** Handmatig verstuurd (via WhatsApp of het eigen mailprogramma), of overslaan */
  admin('POST', 'messages/(\\d+)/(sent|skip|retry)', ({ m, actor }) => {
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(m[1]));
    if (!msg) throw notFound('Bericht');
    if (m[2] === 'retry') {
      if (!channels[msg.channel]) throw bad('Automatisch versturen is niet ingesteld voor dit kanaal');
      db.prepare("UPDATE messages SET status = 'pending', attempts = 0, error = '' WHERE id = ?").run(msg.id);
    } else {
      db.prepare('UPDATE messages SET status = ?, sent_at = ? WHERE id = ?').run(m[2] === 'sent' ? 'sent' : 'skipped', m[2] === 'sent' ? stamp() : null, msg.id);
      if (m[2] === 'sent') logEvent({ customer_id: msg.customer_id, appointment_id: msg.appointment_id, kind: msg.kind === 'waitlist' ? 'waitlist' : 'whatsapp', text: `${KIND_LABEL[msg.kind] || 'Bericht'}: zelf verstuurd via ${msg.channel === 'email' ? 'e-mail' : 'WhatsApp'}`, actor });
    }
    return db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id);
  });

  // =====================================================================
  // Berichten aan klanten: no-show, herinneringen, uitloop, afsprakenoverzicht, mailing
  // Alles gaat via de tabel messages: automatisch (server met SMTP / WhatsApp API) of
  // 'manual': de salon verstuurt het zelf met één klik (WhatsApp of het eigen mailprogramma).
  // =====================================================================
  const KIND_LABEL = {
    confirm: 'Bevestiging', portal: 'Mijn afspraken', moved: 'Afspraak verplaatst', waitlist: 'Wachtlijst', noshow: 'No-show', missed: 'Gemiste afspraak', reminder: 'Herinnering', delay: 'Uitloop', overview: 'Afsprakenoverzicht', mailing: 'Mailing', message: 'Bericht', payment: 'Betaalverzoek', invoice: 'Factuur',
  };
  const chanNl = (ch) => (ch === 'email' ? 'e-mail' : 'WhatsApp');
  const siteBase = () => reqBase || getSettings(db).site_url || '';
  const fillVars = (tpl, vars) => String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  const apptRow = (id) => db.prepare(`${APPT_SELECT} WHERE a.id = ?`).get(Number(id));

  /** Waarden voor {voornaam}, {datum} enz. */
  function msgVars(c, a, extra = {}) {
    const s = getSettings(db);
    const base = siteBase();
    return {
      voornaam: c?.first_name || '', achternaam: c?.last_name || '', naam: [c?.first_name, c?.last_name].filter(Boolean).join(' '),
      salon: s.salon_name, telefoon: s.phone, boeken: base || s.salon_name,
      datum: a ? longNl(a.date) : '', tijd: a ? toHHMM(a.start_min) : '',
      behandeling: a?.service_name || 'je afspraak', medewerker: a?.staff_name || '',
      link: a?.token && base ? `${base}afspraak.html?t=${encodeURIComponent(a.token)}` : base,
      mijn_afspraken: c?.id ? portalUrl(c.id) : base, annuleren_uren: cancelHours(),
      ...extra,
    };
  }
  /** Bevestiging per mail met de link naar Mijn afspraken (alleen als er automatisch gemaild kan worden) */
  function sendConfirm(apptId) {
    const s = getSettings(db);
    if (!channels.email || s.confirm_email_enabled === false) return null;
    const a = apptRow(apptId);
    const c = a?.customer_id ? customerRow(a.customer_id) : null;
    if (!c?.email || !isEmail(c.email)) return null;
    const vars = msgVars(c, a);
    return queueMessage({ customer_id: c.id, appointment_id: a.id, kind: 'confirm', channel: 'email', to: c.email, subject: fillVars(s.confirm_subject, vars), body: fillVars(s.confirm_template, vars) });
  }

  /** Bericht in de wachtrij: automatisch als het kanaal is ingesteld (en auto), anders klaar om zelf te sturen */
  function queueMessage({ customer_id = null, appointment_id = null, waitlist_id = null, kind, channel, to, subject = '', body, auto = true }) {
    const status = auto && channels[channel] ? 'pending' : 'manual';
    const id = Number(db.prepare(
      'INSERT INTO messages (customer_id, appointment_id, waitlist_id, kind, channel, to_addr, subject, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(customer_id, appointment_id, waitlist_id, kind, channel, to, subject, body, status, stamp()).lastInsertRowid);
    return db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  }
  const addrFor = (c, ch) => (ch === 'email' ? (c?.email || '') : intlPhone(c?.phone));

  /** Afspraken van een klant vanaf vandaag, als lijst voor in een bericht */
  function upcomingOf(customerId) {
    const n = now();
    return db.prepare(`${APPT_SELECT} WHERE a.customer_id = ? AND a.status = 'booked' AND (a.date > ? OR (a.date = ? AND a.start_min >= ?)) ORDER BY a.date, a.start_min`)
      .all(customerId, n.date, n.date, n.minutes);
  }
  const apptLine = (a) => `- ${longNl(a.date)} om ${toHHMM(a.start_min)}: ${a.service_name || 'afspraak'}${a.staff_name ? ` bij ${a.staff_name}` : ''}`;

  /**
   * Een bericht opstellen (nog niet versturen).
   * kind: noshow | overview | reminder | delay | message
   */
  function composeMessage({ kind, appointment_id, customer_id, channel, minutes, old_date, old_start }) {
    const s = getSettings(db);
    const a = appointment_id ? apptRow(appointment_id) : null;
    if (appointment_id && !a) throw notFound('Afspraak');
    const cid = a?.customer_id ?? int(customer_id);
    const c = cid ? customerRow(cid) : null;
    if (!c) throw bad('Deze afspraak heeft geen klant');
    let ch = channel === 'email' || channel === 'whatsapp' ? channel : null;
    let subject = '', body = '';
    if (kind === 'noshow') {
      if (!a) throw bad('Kies een afspraak');
      ch ||= 'email';
      subject = fillVars(s.noshow_subject, msgVars(c, a));
      body = fillVars(s.noshow_template, msgVars(c, a));
    } else if (kind === 'overview') {
      const list = upcomingOf(c.id);
      if (!list.length) throw bad('Deze klant heeft geen afspraken meer staan');
      ch ||= c.email ? 'email' : 'whatsapp';
      const vars = msgVars(c, list[0], { afspraken: list.map(apptLine).join('\n'), aantal: list.length });
      subject = fillVars(s.overview_subject, vars);
      body = fillVars(s.overview_template, vars);
    } else if (kind === 'reminder') {
      if (!a) throw bad('Kies een afspraak');
      ch ||= 'whatsapp';
      subject = fillVars(s.reminder_email_subject, msgVars(c, a));
      body = fillVars(ch === 'email' ? s.reminder_email_template : s.whatsapp_template, msgVars(c, a));
    } else if (kind === 'moved') {
      // Verplaatst in de agenda: de salon ziet de mail eerst en kiest zelf of hij weggaat
      if (!a) throw bad('Kies een afspraak');
      ch ||= c.email ? 'email' : 'whatsapp';
      const vars = msgVars(c, a, {
        oude_datum: isValidDate(old_date) ? longNl(old_date) : '', oude_tijd: isTime(old_start) ? old_start : '',
      });
      subject = fillVars(s.moved_subject, vars);
      body = fillVars(s.moved_template, vars);
    } else if (kind === 'delay') {
      if (!a) throw bad('Kies een afspraak');
      const min = Number(minutes) || 15;
      ch ||= 'whatsapp';
      body = fillVars(s.delay_template, msgVars(c, a, { minuten: min, nieuwe_tijd: toHHMM(Math.min(a.start_min + min, 1439)) }));
      subject = `Je afspraak bij ${s.salon_name} begint later`;
    } else throw bad('Onbekend soort bericht');
    return { kind, channel: ch, to: addrFor(c, ch), subject, body, customer_id: c.id, appointment_id: a?.id ?? null, auto: !!channels[ch] };
  }

  admin('GET', 'messages/compose', ({ q }) => composeMessage(Object.fromEntries(q)));

  /** Bericht versturen (of klaarzetten); body en subject mogen aangepast zijn */
  admin('POST', 'messages/compose', ({ b, actor }) => {
    const d = composeMessage(b);
    const body = b.body !== undefined ? str(b.body, 5000) : d.body;
    const subject = b.subject !== undefined ? str(b.subject, 200) : d.subject;
    if (!body) throw bad('Het bericht is leeg');
    if (!d.to) throw bad(d.channel === 'email' ? 'Van deze klant is geen e-mailadres bekend' : 'Van deze klant is geen mobiel nummer bekend');
    const msg = queueMessage({ ...d, subject, body });
    logEvent({
      customer_id: d.customer_id, appointment_id: d.appointment_id, kind: d.kind === 'noshow' ? 'no_show' : 'whatsapp', actor,
      text: `${KIND_LABEL[d.kind]}: bericht via ${chanNl(d.channel)} ${msg.status === 'pending' ? 'verstuurd' : 'klaargezet om zelf te versturen'}`,
    });
    return created(msg);
  });

  /**
   * Uitloop: iedereen met een afspraak later op de dag (bij één medewerker of iedereen) een bericht.
   * b: { date, staff_id (leeg = iedereen), from: 'HH:MM', minutes, body (sjabloon, optioneel), dry_run }
   */
  admin('POST', 'messages/delay', ({ b, actor }) => {
    const n = now();
    const date = b.date || n.date;
    if (!isValidDate(date)) throw bad('Ongeldige datum');
    const minutes = Number(b.minutes);
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240) throw bad('Kies een uitloop van 5 tot 240 minuten');
    const from = isTime(b.from) ? toMin(b.from) : (date === n.date ? n.minutes : 0);
    const staffId = int(b.staff_id);
    const tpl = b.body !== undefined && str(b.body, 2000) ? str(b.body, 2000) : getSettings(db).delay_template;
    const rows = db.prepare(`${APPT_SELECT} WHERE a.date = ? AND a.status = 'booked' AND a.customer_id IS NOT NULL AND a.start_min >= ? ${staffId ? 'AND a.staff_id = ?' : ''} ORDER BY a.start_min`)
      .all(...[date, from, ...(staffId ? [staffId] : [])]);
    const list = rows.map((a) => {
      const c = customerRow(a.customer_id);
      const to = intlPhone(c.phone);
      return {
        appointment_id: a.id, customer_id: c.id, name: [c.first_name, c.last_name].filter(Boolean).join(' '), staff_name: a.staff_name,
        time: toHHMM(a.start_min), new_time: toHHMM(Math.min(a.start_min + minutes, 1439)), to,
        body: fillVars(tpl, msgVars(c, a, { minuten: minutes, nieuwe_tijd: toHHMM(Math.min(a.start_min + minutes, 1439)) })),
      };
    });
    if (b.dry_run) return { minutes, auto: !!channels.whatsapp, list };
    const chosen = Array.isArray(b.appointment_ids) ? list.filter((x) => b.appointment_ids.includes(x.appointment_id)) : list;
    const out = tx(db, () => chosen.filter((x) => x.to).map((x) => {
      const msg = queueMessage({ customer_id: x.customer_id, appointment_id: x.appointment_id, kind: 'delay', channel: 'whatsapp', to: x.to, body: x.body });
      logEvent({ customer_id: x.customer_id, appointment_id: x.appointment_id, kind: 'whatsapp', actor, text: `Uitloop gemeld (${minutes} min later, rond ${x.new_time}) via WhatsApp${msg.status === 'pending' ? '' : ' (klaargezet)'}` });
      return { ...msg, customer_name: x.name };
    }));
    return created({ messages: out, skipped: chosen.filter((x) => !x.to).map((x) => x.name) });
  });

  /**
   * Herinneringen klaarzetten: e-mail X dagen en WhatsApp Y dagen voor de afspraak.
   * Draait bij het openen van de agenda en op de server elke paar minuten. Elke afspraak krijgt
   * per kanaal maar één herinnering; bij verplaatsen opnieuw.
   */
  function queueReminders() {
    housekeeping();
    const s = getSettings(db);
    const n = now();
    let count = 0;
    const kinds = [
      ['email', s.reminder_email_enabled, s.reminder_email_days, 'reminded_email_at'],
      ['whatsapp', s.reminder_wa_enabled, s.reminder_wa_days, 'reminded_wa_at'],
    ];
    for (const [ch, on, days, col] of kinds) {
      if (!on) continue;
      const auto = !!channels[ch];
      if (!auto && !s.reminders_manual) continue;
      const until = addDays(n.date, Math.max(0, Number(days) || 0));
      const rows = db.prepare(`${APPT_SELECT} WHERE a.status = 'booked' AND a.customer_id IS NOT NULL AND a.${col} IS NULL
        AND a.date <= ? AND (a.date > ? OR (a.date = ? AND a.start_min > ?)) ORDER BY a.date, a.start_min LIMIT 200`).all(until, n.date, n.date, n.minutes);
      for (const a of rows) {
        const c = customerRow(a.customer_id);
        const to = addrFor(c, ch);
        if (!to || c.blocked) { db.prepare(`UPDATE appointments SET ${col} = ? WHERE id = ?`).run('-', a.id); continue; }
        // Net (vandaag) geboekt voor vandaag: geen herinnering nodig
        if (a.date === n.date && String(a.created_at).slice(0, 10) === n.date) { db.prepare(`UPDATE appointments SET ${col} = ? WHERE id = ?`).run('-', a.id); continue; }
        const vars = msgVars(c, a);
        queueMessage({
          customer_id: c.id, appointment_id: a.id, kind: 'reminder', channel: ch, to,
          subject: ch === 'email' ? fillVars(s.reminder_email_subject, vars) : '',
          body: fillVars(ch === 'email' ? s.reminder_email_template : s.whatsapp_template, vars),
        });
        db.prepare(`UPDATE appointments SET ${col} = ? WHERE id = ?`).run(stamp(), a.id);
        count++;
      }
    }
    return count;
  }
  admin('POST', 'messages/reminders', () => ({ queued: queueReminders() }));

  // ---------- Mailing ----------
  /**
   * Klanten selecteren voor een mailing.
   * f: { last: 'any'|'before'|'within'|'never', weeks, min_visits, no_upcoming, service_id }
   */
  function mailingSelect(f = {}) {
    const n = now();
    const weeks = Math.max(1, Math.min(520, Number(f.weeks) || 8));
    const cutoff = addDays(n.date, -7 * weeks);
    const minVisits = Math.max(0, Number(f.min_visits) || 0);
    const svcId = int(f.service_id);
    const rows = db.prepare(`SELECT c.id, c.first_name, c.last_name, c.email, c.no_mailing, c.blocked,
        (SELECT MAX(date) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked' AND a.date <= ?) AS last_visit,
        (SELECT COUNT(*) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked' AND a.date <= ?) AS visits,
        (SELECT COUNT(*) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'booked' AND a.date > ?) AS upcoming
        ${svcId ? ', (SELECT COUNT(*) FROM appointments a JOIN services s ON s.id = a.service_id WHERE a.customer_id = c.id AND a.status = \'booked\' AND (s.id = ? OR s.parent_id = ?)) AS had' : ''}
      FROM customers c ORDER BY c.first_name COLLATE NOCASE, c.last_name COLLATE NOCASE`).all(...[n.date, n.date, n.date, ...(svcId ? [svcId, svcId] : [])]);
    const out = rows.filter((c) => {
      if (f.last === 'before' && !(c.last_visit && c.last_visit < cutoff)) return false;
      if (f.last === 'within' && !(c.last_visit && c.last_visit >= cutoff)) return false;
      if (f.last === 'never' && c.last_visit) return false;
      if (c.visits < minVisits) return false;
      if (f.no_upcoming && c.upcoming) return false;
      if (svcId && !c.had) return false;
      return true;
    });
    const ok = out.filter((c) => c.email && !c.no_mailing && !c.blocked);
    return {
      total: out.length, with_email: ok.length, without_email: out.filter((c) => !c.email).length,
      opted_out: out.filter((c) => c.email && (c.no_mailing || c.blocked)).length, customers: ok,
    };
  }
  admin('POST', 'mailing/preview', ({ b }) => {
    const r = mailingSelect(b.filter || {});
    return { ...r, customers: r.customers.slice(0, 500).map(({ id, first_name, last_name, email, last_visit, visits }) => ({ id, name: [first_name, last_name].filter(Boolean).join(' '), email, last_visit, visits })) };
  });
  admin('POST', 'mailing/send', ({ b, actor }) => {
    const subject = str(b.subject, 200);
    const body = str(b.body, 10000);
    if (!subject || !body) throw bad('Vul een onderwerp en een tekst in');
    const r = mailingSelect(b.filter || {});
    if (!r.customers.length) throw bad('Er zijn geen klanten (met e-mailadres) in deze selectie');
    if (r.customers.length > 2000) throw bad('Maximaal 2000 klanten per mailing');
    // Elke mailing krijgt een afmeldlink (verplicht bij reclame per e-mail)
    const withOptOut = body.includes('{afmelden}') ? body : `${body}\n\n—\nGeen mailings meer ontvangen? Meld je hier af: {afmelden}`;
    const out = tx(db, () => r.customers.map((c) => {
      const vars = msgVars(c, null, { afmelden: unsubscribeUrl(c.id) });
      const msg = queueMessage({ customer_id: c.id, kind: 'mailing', channel: 'email', to: c.email, subject: fillVars(subject, vars), body: fillVars(withOptOut, vars) });
      logEvent({ customer_id: c.id, kind: 'customer_updated', actor, text: `Mailing "${subject}" ${msg.status === 'pending' ? 'verstuurd' : 'klaargezet'} per e-mail` });
      return msg;
    }));
    return created({ queued: out.length, auto: !!channels.email, ids: out.map((m) => m.id) });
  });


  // =====================================================================
  // Facturen (los van de kassabonnen): voor een klant of een bedrijf, met betaaltermijn
  // =====================================================================
  const invoiceRow = (id) => db.prepare('SELECT * FROM invoices WHERE id = ?').get(Number(id));
  function nextInvoiceNumber(date) {
    const year = date.slice(0, 4);
    // Op nummer sorteren: een concept dat later definitief wordt, krijgt een hoger id dan facturen die al bestonden
    const last = db.prepare('SELECT number FROM invoices WHERE number LIKE ? ORDER BY number DESC LIMIT 1').get(`F${year}-%`);
    const n = last ? Number(last.number.split('-')[1]) + 1 : 1;
    return `F${year}-${String(n).padStart(4, '0')}`;
  }
  function presentInvoice(inv, withLines = true) {
    if (!inv) return null;
    const lines = withLines ? db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY id').all(inv.id) : null;
    const credit = db.prepare('SELECT id, number FROM invoices WHERE credit_of = ?').get(inv.id);
    const orig = inv.credit_of ? db.prepare('SELECT number FROM invoices WHERE id = ?').get(inv.credit_of) : null;
    const today = now().date;
    return {
      ...inv,
      overdue: inv.status === 'open' && inv.total_cents > 0 && inv.due_date < today,
      credited_by: credit?.number || null, credit_of_number: orig?.number || null,
      ...(withLines ? { lines, vat: vatBreakdown(lines) } : {}),
    };
  }
  /** Gegevens die op de factuur komen (ook voor de klant via de link) */
  function invoiceView(inv) {
    const s = getSettings(db);
    const p = presentInvoice(inv);
    const pay = db.prepare("SELECT * FROM online_payments WHERE invoice_id = ? AND kind = 'invoice' ORDER BY id DESC").get(inv.id);
    return {
      invoice: p,
      salon: { name: s.salon_name, address: s.address, phone: s.phone, kvk_number: s.kvk_number, vat_number: s.vat_number, iban: s.iban, iban_name: s.iban_name || s.salon_name, logo: s.logo || '', footer: s.invoice_footer || '' },
      can_pay_online: p.status === 'open' && p.total_cents > 0 && canPayOnline(),
      pay_token: pay && pay.status !== 'paid' ? pay.token : null,
    };
  }
  /** Met draft mogen naam en regels nog leeg zijn (concept) */
  function readInvoice(b, draft = false) {
    const raw = Array.isArray(b.lines) ? b.lines : [];
    if (!raw.length && !draft) throw bad('Zet minstens één regel op de factuur');
    const lines = (raw.length ? readLines(raw) : []).map((l) => {
      if (l.kind === 'giftcard') throw bad('Een cadeaubon verkoop je in de kassa');
      return l;
    });
    const calc = computeSale(lines, 0);
    const date = b.date || now().date;
    if (!isValidDate(date)) throw bad('Ongeldige factuurdatum');
    const days = b.due_days === undefined ? getSettings(db).invoice_due_days : Number(b.due_days);
    if (!Number.isInteger(days) || days < 0 || days > 120) throw bad('Betaaltermijn: 0 tot 120 dagen');
    const customerId = int(b.customer_id);
    const c = customerId ? customerRow(customerId) : null;
    if (customerId && !c) throw notFound('Klant');
    const to_name = str(b.to_name, 200) || (c ? [c.first_name, c.last_name].filter(Boolean).join(' ') : '');
    if (!to_name && !draft) throw bad('Vul in aan wie de factuur is');
    const to_email = str(b.to_email, 200) || c?.email || '';
    if (to_email && !isEmail(to_email)) throw bad('Ongeldig e-mailadres');
    const addr = c ? [c.address, [c.postcode, c.city].filter(Boolean).join(' ')].filter(Boolean).join('\n') : '';
    const pay_url = str(b.pay_url, 500);
    if (pay_url && !/^https:\/\/\S+$/.test(pay_url)) throw bad('De betaallink moet beginnen met https://');
    return {
      calc, date, due_date: addDays(date, days), customer_id: c?.id ?? null, to_name, to_email,
      to_company: str(b.to_company, 200), to_address: b.to_address !== undefined ? String(b.to_address || '').replace(/\r\n/g, '\n').slice(0, 400) : addr,
      to_extra: str(b.to_extra, 200), note: String(b.note || '').replace(/\r\n/g, '\n').slice(0, 1000), pay_url,
    };
  }
  const insInvLine = db.prepare('INSERT INTO invoice_lines (invoice_id, kind, ref_id, description, qty, unit_price_cents, discount_cents, total_cents, vat_rate) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');

  admin('GET', 'invoices', ({ q }) => {
    const where = [], args = [];
    const st = q.get('status');
    if (st === 'open') where.push("status = 'open' AND total_cents > 0");
    else if (st === 'paid') where.push("status = 'paid'");
    else if (st === 'draft') where.push("status = 'draft'");
    const cid = int(q.get('customer_id'));
    if (cid) { where.push('customer_id = ?'); args.push(cid); }
    const term = (q.get('q') || '').trim();
    if (term) { where.push('(number LIKE ? OR to_name LIKE ? OR to_company LIKE ?)'); args.push(`%${term}%`, `%${term}%`, `%${term}%`); }
    const rows = db.prepare(`SELECT * FROM invoices ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY date DESC, id DESC LIMIT 300`).all(...args);
    const list = rows.map((r) => presentInvoice(r, false));
    const open = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS t FROM invoices WHERE status = 'open' AND total_cents > 0").get();
    const drafts = db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE status = 'draft'").get().n;
    return { invoices: list, open_count: open.n, open_cents: open.t, overdue_count: list.filter((x) => x.overdue).length, draft_count: drafts };
  });
  admin('GET', 'invoices/(\\d+)', ({ m }) => {
    const inv = invoiceRow(m[1]);
    if (!inv) throw notFound('Factuur');
    return invoiceOut(inv);
  });
  const invoiceUrl = (inv) => `${siteBase()}factuur.html?t=${inv.token}`;
  /** Voorraad bijwerken voor de productregels van een factuur: alleen het verschil tussen oud en nieuw */
  function invoiceStock(oldLines, newLines, label, ts) {
    const qty = new Map();
    for (const l of oldLines) if (l.kind === 'product') qty.set(l.ref_id, (qty.get(l.ref_id) || 0) + l.qty);
    for (const l of newLines) if (l.kind === 'product') qty.set(l.ref_id, (qty.get(l.ref_id) || 0) - l.qty);
    for (const [pid, back] of qty) {
      if (!back) continue;
      db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(back, pid);
      insertMove.run(pid, back, label, null, ts);
    }
  }
  const invLines = (id) => db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY id').all(id);
  function writeInvLines(iid, lines) {
    db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(iid);
    for (const l of lines) insInvLine.run(iid, l.kind, l.ref_id, l.description, l.qty, l.unit_price_cents, l.discount_cents, l.total_cents, l.vat_rate);
  }
  function finalizeInvoice(iid, actor) {
    const inv = invoiceRow(iid);
    db.prepare("UPDATE invoices SET number = ?, status = 'open', created_at = ? WHERE id = ?").run(nextInvoiceNumber(inv.date), stamp(), iid);
    const done = invoiceRow(iid);
    logEvent({ customer_id: done.customer_id, kind: 'invoice', text: `Factuur ${done.number} van ${euroTxt(done.total_cents)} gemaakt`, actor });
  }
  const invoiceOut = (inv) => ({ ...invoiceView(inv), url: inv.status === 'draft' ? '' : invoiceUrl(inv) });
  /** Nieuwe factuur; met draft: true wordt het een concept (producten gaan wel meteen van de voorraad) */
  admin('POST', 'invoices', ({ b, actor }) => created(invoiceOut(invoiceRow(createInvoice(b, b.draft === true, actor)))));
  function createInvoice(b, draft, actor) {
    const v = readInvoice(b, draft);
    const id = tx(db, () => {
      const ts = stamp();
      let token;
      do token = randomToken(); while (db.prepare('SELECT 1 FROM invoices WHERE token = ?').get(token));
      const iid = Number(db.prepare(`INSERT INTO invoices (number, date, due_date, customer_id, to_name, to_company, to_address, to_email, to_extra, note, subtotal_cents, total_cents, pay_url, status, token, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`).run(`CONCEPT-${token}`, v.date, v.due_date, v.customer_id, v.to_name, v.to_company, v.to_address, v.to_email, v.to_extra, v.note,
        v.calc.subtotal_cents, v.calc.total_cents, v.pay_url, token, actor || '', ts).lastInsertRowid);
      db.prepare('UPDATE invoices SET number = ? WHERE id = ?').run(`CONCEPT-${iid}`, iid);
      writeInvLines(iid, v.calc.lines);
      if (draft) {
        invoiceStock([], v.calc.lines, `Conceptfactuur${v.to_name ? ` voor ${v.to_name}` : ''}`, ts);
        logEvent({ customer_id: v.customer_id, kind: 'invoice', text: `Conceptfactuur van ${euroTxt(v.calc.total_cents)} opgeslagen`, actor });
      } else {
        finalizeInvoice(iid, actor);
        invoiceStock([], v.calc.lines, `Factuur ${invoiceRow(iid).number}`, ts);
      }
      return iid;
    });
    return id;
  }
  const draftRow = (id) => {
    const inv = invoiceRow(id);
    if (!inv) throw notFound('Factuur');
    if (inv.status !== 'draft') throw bad('Alleen een concept kun je nog wijzigen; een definitieve factuur corrigeer je met een creditfactuur');
    return inv;
  };
  function updateDraft(inv, b, draft = true) {
    const v = readInvoice(b, draft);
    const ts = stamp();
    invoiceStock(invLines(inv.id), v.calc.lines, `Conceptfactuur${v.to_name ? ` voor ${v.to_name}` : ''} aangepast`, ts);
    db.prepare(`UPDATE invoices SET date = ?, due_date = ?, customer_id = ?, to_name = ?, to_company = ?, to_address = ?, to_email = ?, to_extra = ?, note = ?,
      subtotal_cents = ?, total_cents = ?, pay_url = ? WHERE id = ?`).run(v.date, v.due_date, v.customer_id, v.to_name, v.to_company, v.to_address, v.to_email, v.to_extra, v.note,
      v.calc.subtotal_cents, v.calc.total_cents, v.pay_url, inv.id);
    writeInvLines(inv.id, v.calc.lines);
  }
  /** Concept bijwerken (de voorraad schuift mee met wat er op het concept staat) */
  admin('PUT', 'invoices/(\\d+)', ({ m, b }) => {
    const inv = draftRow(m[1]);
    tx(db, () => updateDraft(inv, b, true));
    return invoiceOut(invoiceRow(inv.id));
  });
  /** Concept definitief maken: krijgt nu pas een factuurnummer. Met regels in de body wordt het concept eerst bijgewerkt */
  admin('POST', 'invoices/(\\d+)/finalize', ({ m, b, actor }) => {
    const inv = draftRow(m[1]);
    tx(db, () => {
      if (b && Array.isArray(b.lines)) updateDraft(inv, b, false);
      if (!invLines(inv.id).length) throw bad('Zet minstens één regel op de factuur');
      if (!invoiceRow(inv.id).to_name) throw bad('Vul in aan wie de factuur is');
      finalizeInvoice(inv.id, actor);
    });
    return invoiceOut(invoiceRow(inv.id));
  });
  /** Concept weggooien: de producten gaan terug op voorraad */
  admin('DELETE', 'invoices/(\\d+)', ({ m, actor }) => {
    const inv = draftRow(m[1]);
    tx(db, () => deleteDraft(inv, actor));
    return { ok: true };
  });
  function deleteDraft(inv, actor) {
    {
      db.prepare('UPDATE missed_appointments SET invoice_id = NULL WHERE invoice_id = ?').run(inv.id);
      invoiceStock(invLines(inv.id), [], `Conceptfactuur${inv.to_name ? ` voor ${inv.to_name}` : ''} verwijderd`, stamp());
      db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(inv.id);
      db.prepare('DELETE FROM invoices WHERE id = ?').run(inv.id);
      logEvent({ customer_id: inv.customer_id, kind: 'invoice', text: `Conceptfactuur van ${euroTxt(inv.total_cents)} verwijderd`, actor });
    }
  }
  function markInvoicePaid(inv, method, actor, date) {
    db.prepare("UPDATE invoices SET status = 'paid', paid_at = ?, paid_method = ? WHERE id = ?").run(date || now().date, method, inv.id);
    const how = { bank: 'per bank', pin: 'met pin', cash: 'contant', online: 'online', link: 'via de betaallink' }[method] || '';
    logEvent({ customer_id: inv.customer_id, kind: 'invoice', text: `Factuur ${inv.number} betaald ${how}`.trim(), actor });
  }
  admin('POST', 'invoices/(\\d+)/paid', ({ m, b, actor }) => {
    const inv = invoiceRow(m[1]);
    if (!inv) throw notFound('Factuur');
    if (inv.status !== 'open') throw bad('Deze factuur staat niet open');
    const method = ['bank', 'pin', 'cash', 'online', 'link'].includes(b.method) ? b.method : 'bank';
    const date = b.date && isValidDate(b.date) ? b.date : now().date;
    markInvoicePaid(inv, method, actor, date);
    return presentInvoice(invoiceRow(inv.id));
  });
  admin('POST', 'invoices/(\\d+)/unpaid', ({ m, actor }) => {
    const inv = invoiceRow(m[1]);
    if (!inv) throw notFound('Factuur');
    if (inv.status !== 'paid') throw bad('Deze factuur is niet betaald');
    if (inv.paid_method === 'online') throw bad('Online betaald: terugstorten gaat via Mollie');
    db.prepare("UPDATE invoices SET status = 'open', paid_at = NULL, paid_method = NULL WHERE id = ?").run(inv.id);
    logEvent({ customer_id: inv.customer_id, kind: 'invoice', text: `Factuur ${inv.number} weer op open gezet`, actor });
    return presentInvoice(invoiceRow(inv.id));
  });
  /** Creditfactuur: een factuur wordt nooit gewijzigd of verwijderd */
  admin('POST', 'invoices/(\\d+)/credit', ({ m, b, actor }) => {
    const inv = invoiceRow(m[1]);
    if (!inv) throw notFound('Factuur');
    if (inv.status === 'draft') throw bad('Een concept kun je gewoon verwijderen');
    if (inv.credit_of) throw bad('Dit is al een creditfactuur');
    if (inv.status === 'credited') throw bad('Deze factuur is al gecrediteerd');
    const reason = str(b.reason, 300);
    const id = tx(db, () => {
      const ts = stamp();
      const date = ts.slice(0, 10);
      let token;
      do token = randomToken(); while (db.prepare('SELECT 1 FROM invoices WHERE token = ?').get(token));
      const cid = Number(db.prepare(`INSERT INTO invoices (number, date, due_date, customer_id, to_name, to_company, to_address, to_email, to_extra, note, subtotal_cents, total_cents, status, credit_of, token, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?)`).run(nextInvoiceNumber(date), date, date, inv.customer_id, inv.to_name, inv.to_company, inv.to_address, inv.to_email, inv.to_extra,
        reason ? `Creditfactuur voor ${inv.number}: ${reason}` : `Creditfactuur voor ${inv.number}`, -inv.subtotal_cents, -inv.total_cents, inv.id, token, actor || '', ts).lastInsertRowid);
      for (const l of db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ?').all(inv.id)) {
        insInvLine.run(cid, l.kind, l.ref_id, l.description, -l.qty, l.unit_price_cents, -l.discount_cents, -l.total_cents, l.vat_rate);
        if (l.kind === 'product') {
          db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(l.qty, l.ref_id);
          insertMove.run(l.ref_id, l.qty, `Creditfactuur voor ${inv.number}`, null, ts);
        }
      }
      // Nog niet betaald: dan is er niets meer te betalen. Wel betaald: terugbetalen doe je zelf (bank of Mollie)
      db.prepare("UPDATE invoices SET status = 'credited' WHERE id = ?").run(inv.id);
      db.prepare("UPDATE online_payments SET status = 'revoked' WHERE invoice_id = ? AND status != 'paid'").run(inv.id);
      logEvent({ customer_id: inv.customer_id, kind: 'invoice', text: `Factuur ${inv.number} gecrediteerd${reason ? ` (${reason})` : ''}`, actor });
      return cid;
    });
    return created(presentInvoice(invoiceRow(id)));
  });
  /** Factuur sturen per e-mail (met de link naar de factuur, en een betaallink als dat kan) */
  admin('POST', 'invoices/(\\d+)/send', ({ m, b, actor }) => {
    const inv = invoiceRow(m[1]);
    if (!inv) throw notFound('Factuur');
    if (inv.status === 'draft') throw bad('Maak het concept eerst definitief');
    const to = str(b.to, 200) || inv.to_email;
    if (!to || !isEmail(to)) throw bad('Vul een e-mailadres in');
    const s = getSettings(db);
    const c = inv.customer_id ? customerRow(inv.customer_id) : { first_name: inv.to_name.split(' ')[0], last_name: '' };
    const vars = msgVars(c, null, { nummer: inv.number, bedrag: euroTxt(inv.total_cents), link: invoiceUrl(inv), vervaldatum: dmy(inv.due_date), omschrijving: `factuur ${inv.number}` });
    return { message: mailInvoice(inv, to, fillVars(s.invoice_subject, vars), str(b.body, 5000) ? String(b.body) : fillVars(s.invoice_template, vars), actor) };
  });
  function mailInvoice(inv, to, subject, body, actor, appointment_id = null) {
    const msg = queueMessage({ customer_id: inv.customer_id, appointment_id, kind: 'invoice', channel: 'email', to, subject, body });
    db.prepare('UPDATE invoices SET sent_at = ? WHERE id = ?').run(stamp(), inv.id);
    logEvent({ customer_id: inv.customer_id, kind: 'invoice', text: `Factuur ${inv.number} ${msg.status === 'pending' ? 'gemaild' : 'klaargezet om te mailen'} naar ${to}`, actor });
    return msg;
  }
  // Klant bekijkt de factuur via de link (en kan, met Mollie, meteen betalen)
  on('GET', 'invoice/([\\w-]+)', ({ m }) => {
    const inv = db.prepare('SELECT * FROM invoices WHERE token = ?').get(String(m[1]));
    if (!inv || inv.status === 'draft') throw notFound('Factuur');
    return invoiceView(inv);
  });
  on('POST', 'invoice/([\\w-]+)/pay', ({ m }) => {
    const inv = db.prepare('SELECT * FROM invoices WHERE token = ?').get(String(m[1]));
    if (!inv || inv.status === 'draft') throw notFound('Factuur');
    if (inv.status !== 'open' || inv.total_cents <= 0) throw bad('Deze factuur staat niet meer open');
    if (!canPayOnline()) throw bad('Online betalen is niet ingesteld');
    let p = db.prepare("SELECT * FROM online_payments WHERE invoice_id = ? AND kind = 'invoice' AND status IN ('open', 'failed', 'canceled') ORDER BY id DESC").get(inv.id);
    if (!p || p.amount_cents !== inv.total_cents) p = createOnlinePayment({ kind: 'invoice', customer_id: inv.customer_id, amount_cents: inv.total_cents, description: `Factuur ${inv.number}`, invoice_id: inv.id });
    return { pay_token: p.token };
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
      `SELECT s.*, c.first_name, c.last_name, c.email, c.phone, o.number AS credit_of_number, (SELECT name FROM staff WHERE id = s.tip_staff_id) AS tip_staff_name,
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
      if (!isObj(l)) throw bad('Ongeldige regel');
      const qty = Number(l.qty ?? 1);
      if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw bad('Ongeldig aantal');
      const discount_cents = Number(l.discount_cents || 0);
      if (!isCents(discount_cents) || discount_cents < 0) throw bad('Ongeldige korting');
      const staff_id = int(l.staff_id);
      if (staff_id && !staffMember(staff_id)) throw bad('Onbekende medewerker');
      const appointment_id = int(l.appointment_id);
      let unit = l.unit_price_cents === undefined ? null : Number(l.unit_price_cents);
      if (unit !== null && (!isCents(unit) || unit < 0)) throw bad('Ongeldige prijs');

      if (l.kind === 'service') {
        const s = service(l.ref_id);
        if (!s) throw bad('Onbekende behandeling');
        return { kind: 'service', ref_id: s.id, description: s.name, qty, unit_price_cents: unit ?? s.price_cents, discount_cents, vat_rate: s.vat_rate, staff_id, appointment_id };
      }
      if (l.kind === 'product') {
        const p = product(l.ref_id);
        if (!p) throw bad('Onbekend product');
        if (p.consumable) throw bad(`${p.name} is verbruik (gaat via het kleurrecept van de voorraad) en kun je niet verkopen`);
        return { kind: 'product', ref_id: p.id, description: p.size ? `${p.name} ${p.size}` : p.name, qty, unit_price_cents: unit ?? p.price_cents, discount_cents, vat_rate: p.vat_rate, staff_id, appointment_id };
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
        return { kind: 'custom', ref_id: null, description, qty, unit_price_cents: unit, discount_cents, vat_rate: vatRate(l.vat_rate, 21), staff_id, appointment_id };
      }
      throw bad('Onbekend soort regel');
    });
  }

  const insertLine = db.prepare(
    `INSERT INTO sale_lines (sale_id, kind, ref_id, description, qty, unit_price_cents, discount_cents, alloc_discount_cents, total_cents, vat_rate, staff_id, giftcard_id, appointment_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertPayment = db.prepare('INSERT INTO payments (sale_id, method, amount_cents, giftcard_id) VALUES (?, ?, ?, ?)');
  const insertMove = db.prepare('INSERT INTO stock_moves (product_id, delta, reason, sale_id, created_at) VALUES (?, ?, ?, ?, ?)');

  admin('POST', 'sales', ({ b, actor }) => {
    const lines = readLines(b.lines);
    const saleDiscount = Number(b.discount_cents || 0);
    if (!isCents(saleDiscount) || saleDiscount < 0) throw bad('Ongeldige korting');
    const calc = computeSale(lines, saleDiscount);
    // Fooi: komt bovenop het totaal, telt niet als omzet en heeft geen btw
    const tip = Number(b.tip_cents || 0);
    if (!isCents(tip) || tip < 0) throw bad('Ongeldige fooi');
    if (tip && calc.total_cents < 0) throw bad('Fooi kan niet op een terugbetaling');
    const tipStaff = int(b.tip_staff_id);
    if (tipStaff && !staffMember(tipStaff)) throw bad('Onbekende medewerker');

    const payIn = Array.isArray(b.payments) ? b.payments : [];
    for (const p of payIn) {
      if (!['cash', 'pin', 'giftcard', 'online'].includes(p.method)) throw bad('Onbekende betaalwijze');
      if (!isCents(Number(p.amount_cents)) || Number(p.amount_cents) < 0) throw bad('Ongeldig bedrag');
    }
    let settled;
    try {
      settled = settle(calc.total_cents + tip, payIn.map((p) => ({ method: p.method, amount_cents: Number(p.amount_cents), code: p.code, payment_id: p.payment_id })));
    } catch (e) {
      throw bad(e.message);
    }

    const customerId = int(b.customer_id);
    if (customerId && !db.prepare('SELECT id FROM customers WHERE id = ?').get(customerId)) throw notFound('Klant');
    // Eén of meer afspraken op deze bon (bv. twee klanten die samen komen)
    const apptIds = [...new Set([b.appointment_id, ...(Array.isArray(b.appointment_ids) ? b.appointment_ids : []), ...lines.map((l) => l.appointment_id)]
      .map(int).filter(Boolean))];
    if (apptIds.length > 20) throw bad('Te veel afspraken op één bon');
    const apptId = apptIds[0] ?? null;

    const id = tx(db, () => {
      const ts = stamp();
      const date = ts.slice(0, 10);
      const appts = apptIds.map((aid) => {
        const a = getAppt(aid);
        if (!a) throw notFound('Afspraak');
        if (a.sale_id) throw bad(`De afspraak van ${a.customer_name || 'deze klant'} (${a.start}) is al afgerekend`);
        return a;
      });
      // Regels van een andere klant krijgen diens voornaam erbij
      for (const l of calc.lines) {
        const a = l.appointment_id && appts.find((x) => x.id === l.appointment_id);
        if (a && a.customer_id && a.customer_id !== customerId && apptIds.length > 1) l.description = `${l.description} (${a.customer_name.split(' ')[0]})`.slice(0, 120);
      }
      // Cadeaubonnen waarmee betaald wordt: saldo controleren
      const giftPays = settled.payments.filter((p) => p.method === 'giftcard').map((p) => {
        const g = giftcardByCode(p.code);
        if (!g || !g.active) throw bad(`Cadeaubon ${p.code || ''} niet gevonden`);
        if (g.balance_cents < p.amount_cents) throw bad(`Saldo cadeaubon ${g.code} is te laag (${(g.balance_cents / 100).toFixed(2)})`);
        return { p, g };
      });
      // Online vooraf betaald (aanbetaling of betaalverzoek): moet betaald en nog niet verrekend zijn
      const onlinePays = settled.payments.filter((p) => p.method === 'online').map((p) => {
        const op = onlinePayment(p.payment_id);
        if (!op || op.status !== 'paid') throw bad('Deze online betaling is (nog) niet betaald');
        if (op.used_sale_id) throw bad('Deze online betaling is al verrekend op een andere bon');
        if (p.amount_cents !== op.amount_cents) throw bad('Een online betaling verreken je in één keer, voor het hele bedrag');
        return op;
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
        `INSERT INTO sales (number, date, created_at, customer_id, appointment_id, subtotal_cents, discount_cents, total_cents, change_cents, tip_cents, tip_staff_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(nextNumber(date), date, ts, customerId, apptId, calc.subtotal_cents, calc.discount_cents, calc.total_cents, settled.change_cents, tip, tip ? tipStaff : null).lastInsertRowid);
      const saleNo = db.prepare('SELECT number FROM sales WHERE id = ?').get(saleId).number;
      logEvent({ customer_id: customerId, appointment_id: apptId, sale_id: saleId, kind: 'sale', text: `Verkoop met nummer ${saleNo} aangemaakt (${euroTxt(calc.total_cents)})${appts.length > 1 ? ` voor ${appts.length} afspraken` : ''}`, actor });
      // Andere klanten op dezelfde bon: ook in hun geschiedenis
      for (const cid of new Set(appts.map((a) => a.customer_id).filter((x) => x && x !== customerId))) {
        const payer = customerId ? customerRow(customerId) : null;
        logEvent({ customer_id: cid, sale_id: saleId, kind: 'sale', text: `Afgerekend op bon ${saleNo}${payer ? `, samen met ${payer.first_name} ${payer.last_name}`.trimEnd() : ''}`, actor });
      }

      for (const l of calc.lines) {
        let giftId = null;
        if (l.kind === 'giftcard') {
          let code;
          do code = randomCode(); while (giftcardByCode(code));
          giftId = Number(db.prepare('INSERT INTO giftcards (code, initial_cents, balance_cents, created_at, sale_id) VALUES (?, ?, ?, ?, ?)')
            .run(code, l.total_cents, l.total_cents, ts, saleId).lastInsertRowid);
        }
        insertLine.run(saleId, l.kind, l.ref_id, l.description, l.qty, l.unit_price_cents, l.discount_cents, l.alloc_discount_cents, l.total_cents, l.vat_rate, l.staff_id, giftId, l.appointment_id ?? null);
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
      for (const a of appts) db.prepare('UPDATE appointments SET sale_id = ? WHERE id = ?').run(saleId, a.id);
      // Kleurrecepten van de klant(en) op deze bon: de gebruikte verf gaat nu van de voorraad
      // (recepten van vandaag of de twee weken ervoor die nog niet zijn afgeboekt)
      if (calc.total_cents >= 0) {
        for (const cid of new Set([customerId, ...appts.map((a) => a.customer_id)].filter(Boolean))) {
          for (const r of db.prepare("SELECT * FROM color_recipes WHERE customer_id = ? AND deducted_at IS NULL AND mix_lines != '[]' AND date BETWEEN ? AND ?").all(cid, addDays(date, -14), date)) {
            deductRecipe(r, saleId, ts);
          }
        }
      }
      for (const op of onlinePays) db.prepare('UPDATE online_payments SET used_sale_id = ? WHERE id = ?').run(saleId, op.id);
      // De open bon is afgerekend: weg uit de open bonnen (ook op de andere apparaten)
      if (int(b.open_ticket_id)) db.prepare('DELETE FROM open_tickets WHERE id = ?').run(int(b.open_ticket_id));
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

  // ---------- Scannen met de telefoon (barcode) ----------
  /** Product bij een barcode; null als onbekend. Verf en ander verbruik niet (dat verkoop je niet). */
  const productByBarcode = (code) => {
    const c = str(code, 60);
    return c ? db.prepare('SELECT * FROM products WHERE barcode = ? AND active = 1 AND consumable = 0 ORDER BY id LIMIT 1').get(c) || null : null;
  };
  admin('GET', 'pos/barcode', ({ q }) => {
    const p = productByBarcode(q.get('code'));
    return { product: p };
  });
  /** Telefoon: gescand product naar de kassa sturen (die het ophaalt) */
  admin('POST', 'pos/scans', ({ b, actor }) => {
    const p = b.product_id ? db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(Number(b.product_id)) : productByBarcode(b.barcode);
    if (!p) throw notFound('Product met deze barcode');
    const qty = Math.min(Math.max(int(b.qty) || 1, 1), 99);
    const id = Number(db.prepare('INSERT INTO pos_scans (at, product_id, qty, device, actor) VALUES (?, ?, ?, ?, ?)')
      .run(stamp(), p.id, qty, str(b.device, 40), str(actor, 60)).lastInsertRowid);
    return created({ id, product: p, qty, tills: activeTills(str(b.device, 40)).length });
  });
  // ---------- Open bonnen: een bon die nog niet is afgerekend, gedeeld tussen apparaten ----------
  const presentOpen = (r) => ({ id: r.id, version: r.version, updated_at: r.updated_at, updated_by: r.updated_by, device: r.device, data: JSON.parse(r.data) });
  const openData = (d) => {
    if (!d || typeof d !== 'object' || !Array.isArray(d.lines)) throw bad('Ongeldige bon');
    const json = JSON.stringify(d);
    if (json.length > 200000) throw bad('Bon is te groot');
    return json;
  };
  admin('GET', 'pos/open', () => {
    db.prepare('DELETE FROM open_tickets WHERE updated_at < ?').run(addDays(now().date, -14));
    return db.prepare('SELECT * FROM open_tickets ORDER BY id').all().map(presentOpen);
  });
  admin('POST', 'pos/open', ({ b, actor }) => {
    const id = Number(db.prepare('INSERT INTO open_tickets (data, version, updated_at, updated_by, device) VALUES (?, 1, ?, ?, ?)')
      .run(openData(b.data), stamp(), str(actor, 60), str(b.device, 40)).lastInsertRowid);
    return created(presentOpen(db.prepare('SELECT * FROM open_tickets WHERE id = ?').get(id)));
  });
  /** Bijwerken; was de bon intussen op een ander apparaat gewijzigd, dan 409 (code stale): haal hem dan opnieuw op */
  admin('PUT', 'pos/open/(\\d+)', ({ b, m, actor }) => {
    const cur = db.prepare('SELECT * FROM open_tickets WHERE id = ?').get(Number(m[1]));
    if (!cur) throw notFound('Open bon');
    if (int(b.version) !== cur.version) {
      throw new HttpError(409, 'Deze bon is net op een ander apparaat gewijzigd', 'stale');
    }
    db.prepare('UPDATE open_tickets SET data = ?, version = version + 1, updated_at = ?, updated_by = ?, device = ? WHERE id = ?')
      .run(openData(b.data), stamp(), str(actor, 60), str(b.device, 40), cur.id);
    return presentOpen(db.prepare('SELECT * FROM open_tickets WHERE id = ?').get(cur.id));
  });
  admin('DELETE', 'pos/open/(\\d+)', ({ m }) => {
    db.prepare('DELETE FROM open_tickets WHERE id = ?').run(Number(m[1]));
    return { ok: true };
  });

  /** Kassa's die nu openstaan (ze halen elke paar seconden scans op); alleen in het geheugen */
  const tills = new Map();
  const activeTills = (except) => {
    const t = Date.now();
    for (const [d, v] of tills) if (t - v.at > 12000) tills.delete(d);
    return [...tills].filter(([d]) => d !== except).map(([, v]) => ({ label: v.label }));
  };
  admin('GET', 'pos/tills', ({ q }) => activeTills(str(q.get('device'), 40)));
  /** Kassa: scans van andere apparaten ophalen (elke scan komt maar op één kassa) */
  admin('POST', 'pos/scans/claim', ({ b }) => {
    const device = str(b.device, 40);
    if (!device) throw bad('Geen apparaat');
    tills.set(device, { at: Date.now(), label: str(b.label, 40) });
    const today = now().date;
    return tx(db, () => {
      db.prepare('DELETE FROM pos_scans WHERE at < ?').run(addDays(today, -2));
      const rows = db.prepare('SELECT * FROM pos_scans WHERE claimed_by IS NULL AND device != ? AND at >= ? ORDER BY id').all(device, today);
      const mark = db.prepare('UPDATE pos_scans SET claimed_by = ?, claimed_at = ? WHERE id = ? AND claimed_by IS NULL');
      return rows.filter((r) => mark.run(device, stamp(), r.id).changes).map((r) => ({ id: r.id, product_id: r.product_id, qty: r.qty, actor: r.actor }));
    });
  });

  // ---------- Klantenstop: persoonlijke links (eenmalig) ----------
  const vipUrl = (token) => `${siteBase()}?vip=${token}`;
  const presentVip = (v) => ({ id: v.id, note: v.note, created_at: v.created_at, created_by: v.created_by, expires: v.expires, used_at: v.used_at, url: vipUrl(v.token),
    appointment: v.appointment_id ? getAppt(v.appointment_id) : null });
  admin('GET', 'vip-links', () => db.prepare('SELECT * FROM vip_links WHERE used_at IS NULL AND expires >= ? OR used_at >= ? ORDER BY id DESC LIMIT 50')
    .all(now().date, `${addDays(now().date, -30)}`).map(presentVip));
  admin('POST', 'vip-links', ({ b, actor }) => {
    const days = Number(b.days ?? 14);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw bad('Geldig: 1 tot 90 dagen');
    const token = randomToken();
    const id = db.prepare('INSERT INTO vip_links (token, note, created_at, created_by, expires) VALUES (?, ?, ?, ?, ?)')
      .run(token, str(b.note, 120), stamp(), actor || '', addDays(now().date, days)).lastInsertRowid;
    return created(presentVip(db.prepare('SELECT * FROM vip_links WHERE id = ?').get(id)));
  });
  admin('DELETE', 'vip-links/(\\d+)', ({ m }) => {
    db.prepare('DELETE FROM vip_links WHERE id = ? AND used_at IS NULL').run(Number(m[1]));
    return { ok: true };
  });

  // ---------- Volgende afspraak plannen (vanuit de kassa) ----------
  /** Vaste tussenperiode en voorkeursdag/-tijd van een klant, uit de vorige afspraken */
  admin('GET', 'plan-info', ({ q }) => {
    const c = db.prepare('SELECT id, rebook_weeks FROM customers WHERE id = ?').get(Number(q.get('customer_id')));
    if (!c) throw notFound('Klant');
    const rows = db.prepare(`SELECT date, start_min FROM appointments WHERE customer_id = ? AND status = 'booked' AND date <= ?
      ORDER BY date DESC, start_min LIMIT 12`).all(c.id, addDays(now().date, 60));
    const dates = [...new Set(rows.map((r) => r.date))];
    const past = dates.filter((d) => d <= now().date);
    let interval = null;
    if (past.length >= 2) {
      const days = (Date.parse(past[0]) - Date.parse(past[1])) / 86400000;
      const w = Math.round(days / 7);
      if (w >= 2 && w <= 26) interval = w;
    }
    // Voorkeursdag: de weekdag die het vaakst voorkomt (minstens 2 keer), met de gebruikelijke begintijd
    const byDay = {};
    for (const r of rows.slice(0, 8)) (byDay[new Date(`${r.date}T12:00:00Z`).getUTCDay()] ||= []).push(r.start_min);
    const best = Object.entries(byDay).sort((a, b) => b[1].length - a[1].length)[0];
    let pref = null;
    if (best && best[1].length >= 2) {
      const times = best[1].slice().sort((a, b) => a - b);
      pref = { weekday: Number(best[0]), start_min: times[Math.floor(times.length / 2)], count: times.length };
    }
    return { rebook_weeks: c.rebook_weeks || null, interval_weeks: interval, pref };
  });
  /** Handige tijden (zoals de strakke agenda online) voor een vervolgafspraak in een week */
  admin('GET', 'plan-slots', ({ q }) => {
    const from = q.get('from');
    if (!isValidDate(from)) throw bad('Ongeldige datum');
    const days = Math.min(Math.max(Number(q.get('days')) || 7, 1), 14);
    const duration = Number(q.get('duration'));
    if (!Number.isInteger(duration) || duration < 5 || duration > 720) throw bad('Ongeldige duur');
    const gapMin = Number(q.get('gap_min')) || 0;
    const pseudo = { duration_min: duration, apply_min: gapMin ? Number(q.get('gap_start')) || 0 : 0, process_min: gapMin };
    const svc = q.get('service_id') ? service(q.get('service_id')) : null;
    let staffList = staffFor(q.get('staff_id'), svc);
    if (!staffList.length) staffList = staffFor(q.get('staff_id'));
    const st = slotSettings();
    const settings = { ...st, min_notice_min: 0, max_days_ahead: 3650, slot_mode: st.slot_mode === 'uit' ? 'strak' : st.slot_mode };
    const getWork = workGetter(from, addDays(from, days - 1));
    const out = [];
    for (let i = 0; i < days; i++) {
      const date = addDays(from, i);
      for (const s of onlineSlots(getBusy, settings, { date, service: pseudo, staffList, now: now(), getWork })) out.push({ date, ...s });
    }
    return { slots: out, mode: settings.slot_mode };
  });
  admin('POST', 'customers/(\\d+)/rebook', ({ b, m }) => {
    const w = Number(b.weeks);
    if (!Number.isInteger(w) || w < 1 || w > 52) throw bad('Ongeldig aantal weken');
    if (!db.prepare('UPDATE customers SET rebook_weeks = ? WHERE id = ?').run(w, Number(m[1])).changes) throw notFound('Klant');
    return { rebook_weeks: w };
  });

  /** Bon mailen naar de klant (de tekst maakt de kassa, net als bij printen) */
  admin('POST', 'sales/(\\d+)/email', ({ b, m, actor }) => {
    const s = getSale(m[1]);
    if (!s) throw notFound('Bon');
    if (!channels.email) throw bad('E-mail versturen is niet ingesteld. Gebruik Mailen om de bon vanuit je eigen mailprogramma te sturen.');
    const to = str(b.to, 160).toLowerCase() || s.email || '';
    if (!isEmail(to)) throw bad('Geen (geldig) e-mailadres voor deze bon');
    const body = str(b.body, 20000);
    if (!body.includes(s.number)) throw bad('Ongeldige bon');
    const msg = queueMessage({ customer_id: s.customer_id || null, kind: 'receipt', channel: 'email', to, subject: str(b.subject, 200) || `Bon ${s.number}`, body });
    if (s.customer_id) logEvent({ customer_id: s.customer_id, kind: 'customer_updated', actor, text: `Bon ${s.number} gemaild naar ${to}` });
    return created({ sent_to: to, status: msg.status });
  });

  // Creditbon: de hele bon terugdraaien (geld terug op dezelfde manier, voorraad terug)
  admin('POST', 'sales/(\\d+)/credit', ({ b, m, actor }) => {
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
        `INSERT INTO sales (number, date, created_at, customer_id, appointment_id, subtotal_cents, discount_cents, total_cents, change_cents, credit_of, reason, tip_cents, tip_staff_id)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 0, ?, ?, ?, ?)`
      ).run(nextNumber(date), date, ts, s.customer_id, -s.subtotal_cents, -s.discount_cents, -s.total_cents, s.id, reason, -(s.tip_cents || 0), s.tip_staff_id).lastInsertRowid);
      logEvent({ customer_id: s.customer_id, sale_id: creditId, kind: 'credit', text: `Creditbon ${db.prepare('SELECT number FROM sales WHERE id = ?').get(creditId).number} gemaakt voor bon ${s.number}: ${reason}`, actor });
      for (const l of s.lines) {
        insertLine.run(creditId, l.kind, l.ref_id, l.description, -l.qty, l.unit_price_cents, -l.discount_cents, -l.alloc_discount_cents, -l.total_cents, l.vat_rate, l.staff_id, l.giftcard_id, l.appointment_id ?? null);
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
      db.prepare('UPDATE appointments SET sale_id = NULL WHERE sale_id = ?').run(s.id);
      // Online vooraf betaald: weer vrij om op een nieuwe bon te verrekenen (terugstorten gaat via Mollie zelf)
      db.prepare('UPDATE online_payments SET used_sale_id = NULL WHERE used_sale_id = ?').run(s.id);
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
    const methods = { cash: 0, pin: 0, giftcard: 0, online: 0 };
    for (const p of payments) methods[p.method] = (methods[p.method] || 0) + p.amount_cents;
    const staff = {};
    for (const l of lines.filter((x) => x.kind !== 'giftcard')) {
      const k = l.staff_name || 'Geen medewerker';
      staff[k] = (staff[k] || 0) + l.total_cents;
    }
    // Fooi: zit in de betalingen (kas en pin), maar is geen omzet
    const tips = {};
    for (const x of sales.filter((y) => y.tip_cents)) {
      const k = (x.tip_staff_id && staffMember(x.tip_staff_id)?.name) || 'Hele salon';
      tips[k] = (tips[k] || 0) + x.tip_cents;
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
      tips_cents: sum(sales, (s) => s.tip_cents || 0),
      tips: Object.entries(tips).filter(([, cents]) => cents !== 0).map(([name, cents]) => ({ name, cents })),
      received_cents: sum(sales, (s) => s.total_cents + (s.tip_cents || 0)),
      payments: methods,
      vat: vatBreakdown(lines),
      staff: Object.entries(staff).filter(([, cents]) => cents !== 0).map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents),
      float_cents: float,
      expected_cash_cents: float + methods.cash,
      closing: closing ? { ...closing, report: JSON.parse(closing.report_json), report_json: undefined } : null,
      sales_after_closing: closing ? sales.filter((s) => s.created_at > closing.closed_at).length : 0,
    };
  }

  /**
   * Export voor de boekhouder: alle bonnen in een periode, met regels, btw per tarief, betalingen per dag
   * en dagafsluitingen. De beheerpagina maakt hier een Excel-bestand van.
   */
  admin('GET', 'export', ({ q }) => {
    const from = q.get('from'), to = q.get('to');
    if (!isValidDate(from) || !isValidDate(to) || from > to) throw bad('Kies een geldige periode');
    const sales = db.prepare(`SELECT s.*, trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')) AS customer_name, o.number AS credit_of_number
      FROM sales s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN sales o ON o.id = s.credit_of
      WHERE s.date BETWEEN ? AND ? ORDER BY s.date, s.id`).all(from, to);
    const ids = sales.map((x) => x.id);
    const inIds = ids.length ? `(${ids.join(',')})` : '(NULL)';
    const lines = db.prepare(`SELECT l.*, st.name AS staff_name FROM sale_lines l LEFT JOIN staff st ON st.id = l.staff_id WHERE l.sale_id IN ${inIds} ORDER BY l.sale_id, l.id`).all();
    const pays = db.prepare(`SELECT * FROM payments WHERE sale_id IN ${inIds}`).all();
    const linesOf = new Map(), paysOf = new Map();
    for (const l of lines) (linesOf.get(l.sale_id) || linesOf.set(l.sale_id, []).get(l.sale_id)).push(l);
    for (const p of pays) (paysOf.get(p.sale_id) || paysOf.set(p.sale_id, []).get(p.sale_id)).push(p);
    const METHOD = { cash: 'contant', pin: 'pin', giftcard: 'cadeaubon', online: 'online (aanbetaling)' };
    const outSales = sales.map((x) => {
      const vat = vatBreakdown(linesOf.get(x.id) || []);
      const pm = {};
      for (const p of paysOf.get(x.id) || []) pm[p.method] = (pm[p.method] || 0) + p.amount_cents;
      return {
        number: x.number, date: x.date, time: x.created_at.slice(11, 16), customer: x.customer_name || '',
        total_cents: x.total_cents, discount_cents: x.discount_cents, tip_cents: x.tip_cents || 0,
        net_cents: vat.reduce((t, v) => t + v.net_cents, 0), vat, payments: pm,
        giftcards_sold_cents: (linesOf.get(x.id) || []).filter((l) => l.kind === 'giftcard').reduce((t, l) => t + l.total_cents, 0),
        credit_of: x.credit_of_number || '', reason: x.reason || '',
      };
    });
    const KIND = { service: 'behandeling', product: 'product', giftcard: 'cadeaubon', custom: 'overig' };
    const numberOf = new Map(sales.map((x) => [x.id, x]));
    const outLines = lines.map((l) => ({
      number: numberOf.get(l.sale_id).number, date: numberOf.get(l.sale_id).date, kind: KIND[l.kind] || l.kind, description: l.description,
      qty: l.qty, unit_price_cents: l.unit_price_cents, discount_cents: l.discount_cents + l.alloc_discount_cents, total_cents: l.total_cents,
      vat_rate: l.kind === 'giftcard' ? null : l.vat_rate, staff: l.staff_name || '',
    }));
    // Per dag: omzet, btw per tarief en betalingen per betaalwijze
    const days = new Map();
    for (const x of outSales) {
      const d = days.get(x.date) || { date: x.date, count: 0, total_cents: 0, tip_cents: 0, giftcards_sold_cents: 0, vat: {}, payments: {} };
      d.count += 1; d.total_cents += x.total_cents; d.tip_cents += x.tip_cents; d.giftcards_sold_cents += x.giftcards_sold_cents;
      for (const v of x.vat) { const t = d.vat[v.rate] || (d.vat[v.rate] = { net_cents: 0, vat_cents: 0, gross_cents: 0 }); t.net_cents += v.net_cents; t.vat_cents += v.vat_cents; t.gross_cents += v.gross_cents; }
      for (const [m, c] of Object.entries(x.payments)) d.payments[m] = (d.payments[m] || 0) + c;
      days.set(x.date, d);
    }
    return {
      from, to, salon: getSettings(db).salon_name, methods: METHOD,
      sales: outSales, lines: outLines, days: [...days.values()],
      vat: vatBreakdown(lines),
      closings: db.prepare('SELECT date, float_cents, expected_cash_cents, counted_cash_cents, expected_pin_cents, counted_pin_cents, notes FROM closings WHERE date BETWEEN ? AND ? ORDER BY date').all(from, to),
      // Facturen (los van de kassa): per factuur totaal, btw en of hij betaald is
      invoices: db.prepare("SELECT * FROM invoices WHERE date BETWEEN ? AND ? AND status != 'draft' ORDER BY date, id").all(from, to).map((inv) => {
        const vat = vatBreakdown(db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ?').all(inv.id));
        return {
          number: inv.number, date: inv.date, due_date: inv.due_date, customer: inv.to_company ? `${inv.to_company} (${inv.to_name})` : inv.to_name,
          total_cents: inv.total_cents, net_cents: inv.total_cents - vat.reduce((s, v) => s + v.vat_cents, 0), vat,
          status: inv.status, paid_at: inv.paid_at, paid_method: inv.paid_method, credit_of: inv.credit_of ? invoiceRow(inv.credit_of)?.number : '',
        };
      }),
    };
  });

  // ---------- Rapportage ----------
  /** Omzet en btw per document (bon of factuur), zonder verkochte cadeaubonnen (dat is vooruitbetaling) */
  function revenueDocs(from, to) {
    const docs = [];
    const sales = db.prepare('SELECT id, date, total_cents, tip_cents FROM sales WHERE date BETWEEN ? AND ?').all(from, to);
    const lineQ = db.prepare('SELECT kind, total_cents, vat_rate FROM sale_lines WHERE sale_id = ?');
    for (const s of sales) {
      const lines = lineQ.all(s.id);
      docs.push({ kind: 'sale', date: s.date, vat: vatBreakdown(lines), tip_cents: s.tip_cents || 0,
        giftcards_cents: lines.filter((l) => l.kind === 'giftcard').reduce((t, l) => t + l.total_cents, 0) });
    }
    const invQ = db.prepare('SELECT kind, total_cents, vat_rate FROM invoice_lines WHERE invoice_id = ?');
    for (const inv of db.prepare("SELECT id, date FROM invoices WHERE date BETWEEN ? AND ? AND status != 'draft'").all(from, to)) {
      docs.push({ kind: 'invoice', date: inv.date, vat: vatBreakdown(invQ.all(inv.id)), tip_cents: 0, giftcards_cents: 0 });
    }
    return docs;
  }
  const QUARTER = (d) => `${d.slice(0, 4)}-K${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;

  admin('GET', 'reports/revenue', ({ q }) => {
    const group = ['month', 'quarter', 'year'].includes(q.get('group')) ? q.get('group') : 'month';
    const year = Number(q.get('year')) || Number(now().date.slice(0, 4));
    const firstSale = db.prepare("SELECT MIN(d) AS d FROM (SELECT MIN(date) AS d FROM sales UNION SELECT MIN(date) FROM invoices WHERE status != 'draft')").get().d;
    const firstYear = firstSale ? Number(firstSale.slice(0, 4)) : year;
    const thisYear = Number(now().date.slice(0, 4));
    const from = group === 'year' ? `${Math.min(firstYear, thisYear)}-01-01` : `${year}-01-01`;
    const to = group === 'year' ? `${thisYear}-12-31` : `${year}-12-31`;
    const keys = group === 'month' ? Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
      : group === 'quarter' ? [1, 2, 3, 4].map((k) => `${year}-K${k}`)
      : Array.from({ length: thisYear - Math.min(firstYear, thisYear) + 1 }, (_, i) => String(Math.min(firstYear, thisYear) + i));
    const keyOf = (d) => (group === 'month' ? d.slice(0, 7) : group === 'quarter' ? QUARTER(d) : d.slice(0, 4));
    const blank = (key) => ({ key, sales: 0, invoices: 0, gross_cents: 0, net_cents: 0, vat_cents: 0, invoice_cents: 0, tip_cents: 0, giftcards_cents: 0, vat: {} });
    const rows = new Map(keys.map((k) => [k, blank(k)]));
    const total = blank('totaal');
    for (const doc of revenueDocs(from, to)) {
      for (const r of [rows.get(keyOf(doc.date)), total]) {
        if (!r) continue;
        r[doc.kind === 'sale' ? 'sales' : 'invoices'] += 1;
        r.tip_cents += doc.tip_cents;
        r.giftcards_cents += doc.giftcards_cents;
        for (const v of doc.vat) {
          r.gross_cents += v.gross_cents; r.net_cents += v.net_cents; r.vat_cents += v.vat_cents;
          if (doc.kind === 'invoice') r.invoice_cents += v.gross_cents;
          const t = r.vat[v.rate] || (r.vat[v.rate] = { net_cents: 0, vat_cents: 0, gross_cents: 0 });
          t.net_cents += v.net_cents; t.vat_cents += v.vat_cents; t.gross_cents += v.gross_cents;
        }
      }
    }
    const rates = [...new Set([...rows.values(), total].flatMap((r) => Object.keys(r.vat).map(Number)))].sort((a, b) => a - b);
    return { group, year, years: Array.from({ length: thisYear - Math.min(firstYear, thisYear) + 1 }, (_, i) => Math.min(firstYear, thisYear) + i).reverse(), rates, rows: [...rows.values()], total };
  });

  admin('GET', 'reports/insights', ({ q }) => {
    const from = q.get('from'), to = q.get('to');
    if (!isValidDate(from) || !isValidDate(to) || from > to) throw bad('Kies een geldige periode');
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
    if (days > 3700) throw bad('Kies een periode van hoogstens 10 jaar');
    // Afspraken met een klant (blokkades tellen niet mee)
    const appts = db.prepare(`SELECT a.*, s.name AS service_name, s.parent_id, p.name AS parent_name, st.name AS staff_name FROM appointments a
      LEFT JOIN services s ON s.id = a.service_id LEFT JOIN services p ON p.id = s.parent_id LEFT JOIN staff st ON st.id = a.staff_id
      WHERE a.date BETWEEN ? AND ? AND a.customer_id IS NOT NULL AND a.status IN ('booked', 'no_show', 'cancelled')`).all(from, to);
    const done = appts.filter((a) => a.status !== 'cancelled');
    const top = (map, n = 10) => [...map.values()].sort((a, b) => b.count - a.count || b.cents - a.cents).slice(0, n);
    const bump = (map, key, label, count = 1, cents = 0) => { const r = map.get(key) || map.set(key, { label, count: 0, cents: 0 }).get(key); r.count += count; r.cents += cents; };

    const booked = new Map();
    for (const a of done) if (a.service_id) bump(booked, a.parent_id || a.service_id, a.parent_name || a.service_name);
    // Drukte: per weekdag en uur (begintijd), en per weekdag
    const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const a of done) heat[new Date(`${a.date}T12:00:00Z`).getUTCDay()][Math.floor(a.start_min / 60)] += 1;
    const byDay = heat.map((h) => h.reduce((t, n) => t + n, 0));
    const dates = new Map();
    for (const a of done) dates.set(a.date, (dates.get(a.date) || 0) + 1);
    const busiestDate = [...dates.entries()].sort((a, b) => b[1] - a[1])[0] || null;

    // Verkoop (kassa en facturen)
    const lines = [
      ...db.prepare(`SELECT l.kind, l.ref_id, l.description, l.qty, l.total_cents, l.staff_id, s.customer_id, s.id AS doc FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE s.date BETWEEN ? AND ?`).all(from, to),
      ...db.prepare(`SELECT l.kind, l.ref_id, l.description, l.qty, l.total_cents, NULL AS staff_id, i.customer_id, -i.id AS doc FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.date BETWEEN ? AND ? AND i.status != 'draft'`).all(from, to),
    ].filter((l) => l.kind !== 'giftcard');
    const svcName = new Map(db.prepare('SELECT s.id, coalesce(p.id, s.id) AS top_id, coalesce(p.name, s.name) AS top_name FROM services s LEFT JOIN services p ON p.id = s.parent_id').all().map((r) => [r.id, r]));
    const svcRev = new Map(), prods = new Map(), staffRev = new Map(), custRev = new Map();
    for (const l of lines) {
      if (l.kind === 'service') {
        const s = svcName.get(l.ref_id);
        bump(svcRev, s?.top_id ?? `d:${l.description}`, s?.top_name ?? l.description, l.qty, l.total_cents);
      }
      if (l.kind === 'product') bump(prods, l.ref_id ?? `d:${l.description}`, l.description, l.qty, l.total_cents);
      if (l.staff_id) bump(staffRev, l.staff_id, '', 0, l.total_cents);
      if (l.customer_id) bump(custRev, l.customer_id, '', 0, l.total_cents);
    }
    const staffNames = new Map(db.prepare('SELECT id, name FROM staff').all().map((s) => [s.id, s.name]));
    const revenue = lines.reduce((t, l) => t + l.total_cents, 0);
    const docs = new Set(lines.map((l) => l.doc)).size;
    const custIds = [...custRev.keys()];
    const custNames = new Map(custIds.length ? db.prepare(`SELECT id, trim(first_name || ' ' || last_name) AS name FROM customers WHERE id IN (${custIds.join(',')})`).all().map((c) => [c.id, c.name]) : []);
    // Klanten: uniek in de periode, nieuw (eerste afspraak ooit in deze periode)
    const visitors = new Set(done.map((a) => a.customer_id));
    const firstVisit = db.prepare("SELECT customer_id, MIN(date) AS d FROM appointments WHERE customer_id IS NOT NULL AND status IN ('booked', 'no_show') GROUP BY customer_id").all();
    const newCust = firstVisit.filter((r) => r.d >= from && r.d <= to).length;

    return {
      from, to, days,
      appointments: {
        total: done.length, cancelled: appts.length - done.length, no_show: done.filter((a) => a.status === 'no_show').length,
        online: done.filter((a) => a.source === 'online').length,
        minutes: done.reduce((t, a) => t + (a.end_min - a.start_min), 0),
        per_staff: top(done.reduce((m, a) => (bump(m, a.staff_id, a.staff_name || ''), m), new Map()), 20),
      },
      customers: { unique: visitors.size, new: newCust, returning: Math.max(0, visitors.size - newCust), paying: custRev.size },
      revenue: {
        total_cents: revenue, docs, avg_doc_cents: docs ? Math.round(revenue / docs) : 0,
        avg_customer_cents: custRev.size ? Math.round([...custRev.values()].reduce((t, r) => t + r.cents, 0) / custRev.size) : 0,
        services_cents: lines.filter((l) => l.kind === 'service').reduce((t, l) => t + l.total_cents, 0),
        products_cents: lines.filter((l) => l.kind === 'product').reduce((t, l) => t + l.total_cents, 0),
      },
      top_booked: top(booked),
      top_service_revenue: [...svcRev.values()].sort((a, b) => b.cents - a.cents).slice(0, 10),
      top_products: top(prods),
      staff_revenue: [...staffRev.entries()].map(([id, r]) => ({ label: staffNames.get(id) || '?', cents: r.cents })).sort((a, b) => b.cents - a.cents),
      top_customers: [...custRev.entries()].map(([id, r]) => ({ id, label: custNames.get(id) || '?', cents: r.cents })).sort((a, b) => b.cents - a.cents).slice(0, 10),
      heat, by_day: byDay,
      busiest_date: busiestDate ? { date: busiestDate[0], count: busiestDate[1] } : null,
    };
  });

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
  // Accounts: inloggen per medewerker, met rol eigenaar of medewerker
  // =====================================================================
  const ROLES = ['eigenaar', 'medewerker'];
  const userView = (u) => u && ({
    id: u.id, name: u.name, email: u.email, role: u.role, staff_id: u.staff_id, active: !!u.active,
    has_password: !!u.password_hash, invite_pending: !!u.invite_token && !u.password_hash,
    created_at: u.created_at, last_login_at: u.last_login_at,
  });
  const userById = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
  const activeOwners = (exceptId = 0) => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'eigenaar' AND active = 1 AND id != ?").get(Number(exceptId)).n;
  const laterStamp = (hours) => {
    const t = stamp();
    const total = toMin(t.slice(11, 16)) + hours * 60;
    return `${addDays(t.slice(0, 10), Math.floor(total / 1440))} ${toHHMM(total % 1440)}${t.slice(16)}`;
  };
  const checkPassword = (pw) => {
    if (typeof pw !== 'string' || pw.length < 8) throw bad('Kies een wachtwoord van minstens 8 tekens');
    if (pw.length > 200) throw bad('Dat wachtwoord is te lang');
  };
  const needHash = () => { if (!passwords) throw bad('Accounts werken alleen op de echte server'); };
  /** Nieuwe link om een wachtwoord te kiezen (uitnodiging of wachtwoord vergeten) */
  function newInvite(u, hours) {
    const token = randomToken(24);
    db.prepare('UPDATE users SET invite_token = ?, invite_expires = ? WHERE id = ?').run(token, laterStamp(hours), u.id);
    return `${reqBase || getSettings(db).site_url || '/'}admin/?invite=${encodeURIComponent(token)}`;
  }
  function mailAccount(u, subject, body) {
    if (!channels.email) return false;
    db.prepare("INSERT INTO messages (kind, channel, to_addr, subject, body, status, created_at) VALUES ('account', 'email', ?, ?, ?, 'pending', ?)")
      .run(u.email, subject, body, stamp());
    return true;
  }
  const inviteByToken = (token) => {
    const u = token ? db.prepare('SELECT * FROM users WHERE invite_token = ? AND active = 1').get(String(token)) : null;
    return u && u.invite_expires >= stamp() ? u : null;
  };
  function readUser(b, existing) {
    const name = str(b.name ?? existing?.name, 80);
    const email = str(b.email ?? existing?.email, 200).toLowerCase();
    const role = b.role ?? existing?.role ?? 'medewerker';
    const staffId = b.staff_id === undefined ? existing?.staff_id ?? null : int(b.staff_id);
    if (!name) throw bad('Vul een naam in');
    if (!isEmail(email)) throw bad('Vul een geldig e-mailadres in');
    if (!ROLES.includes(role)) throw bad('Kies eigenaar of medewerker');
    if (staffId !== null && !db.prepare('SELECT 1 FROM staff WHERE id = ?').get(staffId)) throw bad('Onbekende medewerker');
    const dup = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, existing?.id ?? 0);
    if (dup) throw bad('Er is al een account met dit e-mailadres');
    return { name, email, role, staff_id: staffId };
  }

  on('POST', 'auth/login', ({ b }) => {
    const email = str(b.email, 200).toLowerCase();
    const u = email ? db.prepare('SELECT * FROM users WHERE email = ?').get(email) : null;
    // Altijd een controle doen, ook zonder account: dan duurt een fout even lang
    const ok = !!passwords && passwords.verify(String(b.password || ''), u?.password_hash || '');
    if (!u || !ok || !u.active || !u.password_hash) throw new HttpError(401, 'E-mailadres of wachtwoord klopt niet');
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(stamp(), u.id);
    return { user: userView(u), pw_version: u.pw_version };
  });
  on('POST', 'auth/forgot', ({ b }) => {
    const email = str(b.email, 200).toLowerCase();
    const u = email ? db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(email) : null;
    if (u && channels.email) {
      const link = newInvite(u, 2);
      mailAccount(u, `Nieuw wachtwoord voor ${getSettings(db).salon_name}`,
        `Hoi ${u.name},\n\nJe hebt gevraagd om een nieuw wachtwoord. Kies het hier (de link werkt 2 uur):\n${link}\n\nHeb je dit niet zelf gevraagd? Dan kun je deze mail negeren.`);
    }
    // Nooit laten merken of een e-mailadres bekend is
    return { ok: true, email: !!channels.email };
  });
  on('GET', 'auth/invite/([^/]+)', ({ m }) => {
    const u = inviteByToken(m[1]);
    if (!u) throw new HttpError(404, 'Deze link is verlopen of al gebruikt. Vraag de eigenaar van de salon om een nieuwe.');
    return { name: u.name, email: u.email, salon: getSettings(db).salon_name, new_account: !u.password_hash };
  });
  on('POST', 'auth/invite/([^/]+)', ({ m, b }) => {
    needHash();
    const u = inviteByToken(m[1]);
    if (!u) throw new HttpError(404, 'Deze link is verlopen of al gebruikt. Vraag de eigenaar van de salon om een nieuwe.');
    checkPassword(b.password);
    db.prepare('UPDATE users SET password_hash = ?, pw_version = pw_version + 1, invite_token = NULL, invite_expires = NULL, last_login_at = ? WHERE id = ?')
      .run(passwords.hash(b.password), stamp(), u.id);
    const fresh = userById(u.id);
    return { user: userView(fresh), pw_version: fresh.pw_version };
  });

  admin('GET', 'users', () => ({
    users: db.prepare('SELECT * FROM users ORDER BY active DESC, role, name').all().map(userView),
    email: !!channels.email,
    accounts: !!passwords,
  }));
  admin('POST', 'users', ({ b }) => {
    const v = readUser(b);
    if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) v.role = 'eigenaar'; // het eerste account is altijd eigenaar
    const id = Number(db.prepare('INSERT INTO users (name, email, role, staff_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(v.name, v.email, v.role, v.staff_id, stamp()).lastInsertRowid);
    const u = userById(id);
    const link = newInvite(u, 24 * 7);
    const mailed = b.send !== false && mailAccount(u, `Je account voor ${getSettings(db).salon_name}`,
      `Hoi ${u.name},\n\nJe hebt een account gekregen voor de agenda van ${getSettings(db).salon_name}. Kies hier je wachtwoord (de link werkt 7 dagen):\n${link}\n\nDaarna log je in met dit e-mailadres.`);
    return created({ user: userView(userById(id)), link, mailed });
  });
  admin('PUT', 'users/(\\d+)', ({ m, b }) => {
    const u = userById(m[1]);
    if (!u) throw notFound('Account');
    const v = readUser(b, u);
    const active = b.active === undefined ? !!u.active : !!b.active;
    if (u.role === 'eigenaar' && u.active && (v.role !== 'eigenaar' || !active) && !activeOwners(u.id)) {
      throw bad('Er moet minstens één eigenaar overblijven');
    }
    // Uitzetten of ander e-mailadres: bestaande sessies vervallen
    const bump = (!active && u.active) || v.email !== u.email || v.role !== u.role ? 1 : 0;
    db.prepare('UPDATE users SET name = ?, email = ?, role = ?, staff_id = ?, active = ?, pw_version = pw_version + ? WHERE id = ?')
      .run(v.name, v.email, v.role, v.staff_id, active ? 1 : 0, bump, u.id);
    return userView(userById(u.id));
  });
  admin('POST', 'users/(\\d+)/invite', ({ m, b }) => {
    const u = userById(m[1]);
    if (!u || !u.active) throw notFound('Account');
    const link = newInvite(u, 24 * 7);
    const mailed = b.send !== false && mailAccount(u, `Wachtwoord kiezen voor ${getSettings(db).salon_name}`,
      `Hoi ${u.name},\n\nKies hier ${u.password_hash ? 'een nieuw' : 'je'} wachtwoord voor de agenda van ${getSettings(db).salon_name} (de link werkt 7 dagen):\n${link}`);
    return { link, mailed };
  });
  admin('DELETE', 'users/(\\d+)', ({ m }) => {
    const u = userById(m[1]);
    if (!u) throw notFound('Account');
    if (u.role === 'eigenaar' && u.active && !activeOwners(u.id)) throw bad('Er moet minstens één eigenaar overblijven');
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    return { ok: true };
  });
  admin('POST', 'account/password', ({ b, user }) => {
    needHash();
    const u = user?.id ? userById(user.id) : null;
    if (!u) throw bad('Je bent ingelogd met het oude salonwachtwoord. Maak eerst een account aan bij Instellingen → Accounts.');
    if (!passwords.verify(String(b.current || ''), u.password_hash)) throw bad('Je huidige wachtwoord klopt niet');
    checkPassword(b.password);
    db.prepare('UPDATE users SET password_hash = ?, pw_version = pw_version + 1 WHERE id = ?').run(passwords.hash(b.password), u.id);
    return { ok: true, pw_version: userById(u.id).pw_version };
  });

  // =====================================================================
  // AVG: logboek, bewaartermijn
  // =====================================================================
  function audit({ user = null, actor = '', action, detail = '' }) {
    db.prepare('INSERT INTO audit_log (at, user_id, actor, action, detail) VALUES (?, ?, ?, ?, ?)')
      .run(stamp(), user?.id || null, str(user?.name || actor || (user ? 'salonwachtwoord' : ''), 80) || 'salonwachtwoord', String(action).slice(0, 120), String(detail).slice(0, 300));
  }
  const custName = (id) => { const c = customerRow(id); return c ? `${[c.first_name, c.last_name].filter(Boolean).join(' ')} (klant ${c.id})` : `klant ${id}`; };
  /** Welke verzoeken in het logboek komen: [methode, pad, actie, detail(m, body, out)] */
  const AUDIT = [
    ['GET', /^admin\/customers\/(\d+)$/, 'Klant bekeken', (m) => custName(m[1])],
    ['GET', /^admin\/customers\/(\d+)\/export$/, 'Klantgegevens geëxporteerd (inzageverzoek)', (m) => custName(m[1])],
    ['PUT', /^admin\/customers\/(\d+)$/, 'Klantgegevens gewijzigd', (m) => custName(m[1])],
    ['DELETE', /^admin\/customers\/(\d+)$/, 'Klant verwijderd', (m, b, out) => `${out?.name || ''} (klant ${m[1]})`],
    ['POST', /^admin\/customers\/import$/, 'Klanten geïmporteerd', (m, b, out) => (out?.created !== undefined ? `${out.created} nieuw, ${out.updated ?? 0} bijgewerkt` : '')],
    ['POST', /^admin\/mailing\/send$/, 'Mailing verstuurd', (m, b, out) => `"${str(b.subject, 80)}" aan ${out?.queued ?? 0} klanten`],
    ['GET', /^admin\/export$/, 'Export voor de boekhouder', () => ''],
    ['PUT', /^admin\/settings$/, 'Instellingen gewijzigd', (m, b, out, before) => {
      const now = getSettings(db);
      const changed = Object.keys(now).filter((k) => !['site_url', 'housekeeping_date'].includes(k) && JSON.stringify(now[k]) !== JSON.stringify(before?.[k]));
      return changed.length ? changed.slice(0, 12).join(', ') + (changed.length > 12 ? ` en ${changed.length - 12} meer` : '') : 'niets veranderd';
    }],
    ['POST', /^admin\/users$/, 'Account aangemaakt', (m, b) => `${str(b.name, 60)} (${str(b.role || 'medewerker', 20)})`],
    ['PUT', /^admin\/users\/(\d+)$/, 'Account gewijzigd', (m, b, out) => `${out?.name || ''}${b.active === false ? ' (uitgezet)' : ''}`],
    ['POST', /^admin\/users\/(\d+)\/invite$/, 'Nieuwe link voor account', (m) => userById(m[1])?.name || ''],
    ['DELETE', /^admin\/users\/(\d+)$/, 'Account verwijderd', (m) => `account ${m[1]}`],
  ];
  admin('GET', 'audit', ({ q }) => {
    const term = str(q.get('q'), 80);
    const before = Number(q.get('before')) || 0;
    const where = [];
    const args = [];
    if (term) { where.push('(actor LIKE ? OR action LIKE ? OR detail LIKE ?)'); args.push(`%${term}%`, `%${term}%`, `%${term}%`); }
    if (before) { where.push('id < ?'); args.push(before); }
    const rows = db.prepare(`SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 101`).all(...args);
    return { rows: rows.slice(0, 100), more: rows.length > 100 };
  });

  /** Klanten die al minstens `months` maanden niet geweest zijn (en niets meer gepland hebben) */
  function retentionCandidates(months) {
    if (!(months > 0)) return [];
    const cut = addMonthsIso(now().date, -months);
    return db.prepare(`
      SELECT c.id, c.first_name, c.last_name FROM customers c
      WHERE c.blocked = 0 AND substr(c.created_at, 1, 10) < ?
        AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.customer_id = c.id AND (a.date >= ? OR (a.status = 'booked' AND a.date >= ?)))
        AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.customer_id = c.id AND substr(s.created_at, 1, 10) >= ?)
        AND NOT EXISTS (SELECT 1 FROM waitlist w WHERE w.customer_id = c.id AND w.status = 'waiting')`)
      .all(cut, cut, now().date, cut);
  }
  function addMonthsIso(date, n) {
    const [y, mo, d] = date.split('-').map(Number);
    const t = new Date(Date.UTC(y, mo - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
  }
  admin('GET', 'privacy/retention', ({ q }) => {
    const months = q.has('months') ? Number(q.get('months')) : Number(getSettings(db).retention_months) || 0;
    const list = retentionCandidates(months);
    return { months, count: list.length, sample: list.slice(0, 10).map((c) => [c.first_name, c.last_name].filter(Boolean).join(' ')) };
  });
  /** Eens per dag: bewaartermijn toepassen en oude logregels opruimen */
  function housekeeping(force = false) {
    const today = now().date;
    const s = getSettings(db);
    if (!force && s.housekeeping_date === today) return null;
    setSettings(db, { housekeeping_date: today });
    const list = retentionCandidates(Number(s.retention_months) || 0);
    let done = 0;
    for (const c of list) {
      // Eén klant die niet lukt mag de rest (en de herinneringen) niet tegenhouden
      try { eraseCustomer(c); done++; } catch (e) { console.error(`Klant ${c.id} anonimiseren lukt niet: ${e.message}`); }
    }
    if (done) audit({ actor: 'automatisch', action: 'Klanten geanonimiseerd (bewaartermijn)', detail: `${done} klant${done === 1 ? '' : 'en'}, langer dan ${s.retention_months} maanden niet geweest` });
    db.prepare('DELETE FROM audit_log WHERE at < ?').run(`${addMonthsIso(today, -24)} 00:00:00`);
    db.prepare("DELETE FROM messages WHERE kind = 'account' AND created_at < ?").run(`${addMonthsIso(today, -1)} 00:00:00`);
    return { anonymized: done };
  }

  // Wat alleen de eigenaar mag (medewerkers zien agenda, kassa, klanten, producten en rooster)
  const OWNER_ONLY = [
    [/^(POST|PUT|DELETE)$/, /^admin\/(staff|services|categories|price-changes|users)(\/.*)?$/],
    [/^PUT$/, /^admin\/settings$/],
    [/^GET$/, /^admin\/(users|reports\/.*|export|audit|privacy\/.*|customers\/\d+\/export)$/],
    [/^POST$/, /^admin\/(mailing\/send|customers\/import)$/],
    [/^DELETE$/, /^admin\/customers\/\d+$/],
  ];
  const ownerOnly = (method, path) => OWNER_ONLY.some(([mm, pp]) => mm.test(method) && pp.test(path));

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
    const res = handleRoute(method, path, q, body, ctx);
    // Iets gewijzigd (ook door een klant via een link): open agenda's halen dat binnen een paar seconden op
    if (method !== 'GET' && res.status < 400) CHANGES.set(db, (CHANGES.get(db) || 0) + 1);
    return res;
  }

  function handleRoute(method, path, q, body, ctx) {
    let matchedPath = false;
    // Kapot geknipte link (bv. een half %-teken): gewoon "niet gevonden", geen serverfout
    try { decodeURIComponent(path); } catch { return { status: 404, body: { error: 'Deze link klopt niet. Kopieer hem opnieuw uit de mail.' } }; }
    for (const r of routes) {
      const m = path.match(r.re);
      if (!m) continue;
      matchedPath = true;
      if (r.method !== method) continue;
      if (r.admin && !ctx.admin) return { status: 401, body: { error: 'Niet ingelogd' } };
      if (r.admin && ctx.user?.role === 'medewerker' && ownerOnly(method, path)) {
        return { status: 403, body: { error: 'Dit kan alleen de eigenaar van de salon' } };
      }
      reqBase = ctx.base || '';
      if (reqBase && reqBase !== knownBase) {
        knownBase = reqBase;
        if (getSettings(db).site_url !== reqBase) setSettings(db, { site_url: reqBase });
      }
      try {
        applyPriceChanges();
        expireDeposits();
        const b = body && typeof body === 'object' ? body : {};
        const before = method === 'PUT' && path === 'admin/settings' ? { ...getSettings(db) } : null;
        const out = r.fn({ q, b, m, actor: str(ctx.actor, 60) || str(ctx.user?.name, 60), user: ctx.user || null });
        const res = out instanceof Created ? { status: 201, body: out.body } : { status: 200, body: out };
        if (r.admin && ctx.user) {
          const a = AUDIT.find(([mm, re]) => mm === method && re.test(path));
          if (a) audit({ user: ctx.user, action: a[2], detail: a[3](path.match(a[1]), b, res.body, before) });
        }
        return res;
      } catch (e) {
        if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.code ? { code: e.code } : {}) } };
        throw e;
      }
    }
    return { status: matchedPath ? 405 : 404, body: { error: 'Niet gevonden' } };
  }

  return {
    handle, queueReminders,
    // Voor de server (app.js): sessie bij een cookie opzoeken
    audit: (entry) => audit(entry),
    housekeeping: (force) => housekeeping(force),
    accounts: {
      count: () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      session(id, version) {
        const u = userById(id);
        return u && u.active && u.password_hash && u.pw_version === Number(version) ? userView(u) : null;
      },
      byId: (id) => userView(userById(id)),
    },
    // Voor de server (app.js): betalingen bij Mollie aanmaken en bijwerken
    payments: {
      byToken: paymentByToken,
      byProviderId: (id) => db.prepare('SELECT * FROM online_payments WHERE provider_id = ?').get(String(id)),
      publicView: (p) => publicPayment(p),
      setProvider: (p, providerId, url) => db.prepare('UPDATE online_payments SET provider_id = ?, checkout_url = ? WHERE id = ?').run(providerId, url, p.id),
      applyStatus: (p, status) => applyPaymentStatus(p, status),
      /** Betaalde aanbetaling bij een afspraak die (nog) terug kan via Mollie */
      depositOf: (apptId) => db.prepare("SELECT * FROM online_payments WHERE appointment_id = ? AND kind = 'deposit' AND status = 'paid' ORDER BY id DESC").get(Number(apptId)) || null,
      refundCheck: (p, cents) => {
        if (!p || p.status !== 'paid') throw bad('Er is geen betaalde aanbetaling');
        if (p.provider !== 'mollie' || !p.provider_id) throw bad('Deze aanbetaling is via je eigen betaallink betaald: stort hem zelf terug via je bank');
        if (p.used_sale_id) throw bad('Deze aanbetaling is al verrekend op een bon. Doe een retour in de kassa.');
        const left = p.amount_cents - (p.refunded_cents || 0);
        if (left <= 0) throw bad('Deze aanbetaling is al teruggestort');
        const amount = cents === undefined || cents === null || cents === '' ? left : Math.round(Number(cents));
        if (!Number.isInteger(amount) || amount < 1 || amount > left) throw bad(`Je kunt maximaal ${euroTxt(left)} terugstorten`);
        return amount;
      },
      markRefunded: (p, cents, actor, user) => tx(db, () => {
        const total = (p.refunded_cents || 0) + cents;
        db.prepare('UPDATE online_payments SET refunded_cents = ?, refunded_at = ? WHERE id = ?').run(total, stamp(), p.id);
        if (p.appointment_id && total >= p.amount_cents) db.prepare("UPDATE appointments SET deposit_status = 'refunded' WHERE id = ?").run(p.appointment_id);
        logEvent({ customer_id: p.customer_id, appointment_id: p.appointment_id, kind: 'payment', text: `Aanbetaling: ${euroTxt(cents)} teruggestort via Mollie`, actor: actor || 'salon' });
        if (user) audit({ user, action: 'Aanbetaling teruggestort', detail: `${euroTxt(cents)} (afspraak ${p.appointment_id || '-'})` });
        return { refunded_cents: total, amount_cents: p.amount_cents };
      }),
      expire: () => expireDeposits(),
    },
  };
}
