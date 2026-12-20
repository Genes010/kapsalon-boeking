// In-browser versie van de API voor de demo op GitHub Pages.
// Volgt dezelfde regels als src/app.js; gegevens staan in localStorage.
import { DEFAULT_SETTINGS, SEED_SERVICES, SEED_STAFF } from './seed.js';
import { addDays, isValidDate, nowLocal, onlineSlots, overlaps, toHHMM, toMin, weekday } from './availability.js';

const KEY = 'kapsalon-demo-v2';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);
class Created { constructor(body) { this.body = body; } }
const created = (body) => new Created(body);
const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

// ---------- Opslag ----------
let db = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* opnieuw beginnen */ }
  const fresh = seed();
  localStorage.setItem(KEY, JSON.stringify(fresh));
  return fresh;
}
const save = () => localStorage.setItem(KEY, JSON.stringify(db));
const nextId = (table) => (db[table].reduce((m, r) => Math.max(m, r.id), 0) || 0) + 1;

function seed() {
  const d = {
    settings: structuredClone(DEFAULT_SETTINGS),
    staff: SEED_STAFF.map(([name, color, work_days, sort], i) => ({ id: i + 1, name, color, work_days, active: 1, sort })),
    services: SEED_SERVICES.map(([name, category, duration_min, price_cents, description, sort], i) => ({
      id: i + 1, name, category, duration_min, price_cents, description, active: 1, sort,
    })),
    customers: [],
    appointments: [],
  };
  // Voorbeeldklanten en afspraken voor de komende dagen, zodat de agenda niet leeg is
  const names = [
    ['Emma', 'Bakker', '0612000001'], ['Daan', 'Visser', '0612000002'], ['Sophie', 'Smit', '0612000003'],
    ['Lucas', 'Meijer', '0612000004'], ['Julia', 'de Boer', '0612000005'], ['Sem', 'Mulder', '0612000006'],
    ['Tess', 'de Groot', '0612000007'], ['Finn', 'Bos', '0612000008'], ['Zoë', 'Vos', '0612000009'],
    ['Noah', 'Peters', '0612000010'],
  ];
  d.customers = names.map(([first_name, last_name, phone], i) => ({
    id: i + 1, first_name, last_name, phone, email: `${first_name.toLowerCase().replace('ë', 'e')}@example.com`, notes: '', created_at: stamp(),
  }));
  let rnd = 7;
  const rand = (n) => { rnd = (rnd * 9301 + 49297) % 233280; return Math.floor((rnd / 233280) * n); };
  const today = nowLocal().date;
  let id = 1;
  for (let day = -6; day < 14; day++) {
    const date = addDays(today, day);
    const hours = d.settings.opening_hours[weekday(date)];
    if (!hours) continue;
    for (const st of d.staff) {
      if (!String(st.work_days).split(',').map(Number).includes(weekday(date))) continue;
      let t = toMin(hours.open) + 15 * rand(4);
      const close = toMin(hours.close);
      while (true) {
        const svc = d.services[rand(d.services.length)];
        if (t + svc.duration_min > close) break;
        d.appointments.push({
          id: id++, customer_id: 1 + rand(names.length), staff_id: st.id, service_id: svc.id, date,
          start_min: t, end_min: t + svc.duration_min, notes: '', source: rand(3) ? 'salon' : 'online',
          status: 'booked', token: token(), created_at: stamp(),
        });
        t += svc.duration_min + 15 * (1 + rand(8)); // ruimte ertussen
      }
    }
  }
  return d;
}

// ---------- Hulpfuncties ----------
const now = () => nowLocal();
const activeStaff = () => db.staff.filter((s) => s.active).sort((a, b) => a.sort - b.sort || a.id - b.id);
const activeServices = () => db.services.filter((s) => s.active).sort((a, b) => a.sort - b.sort || a.id - b.id);
const service = (id) => db.services.find((s) => s.id === Number(id));
const staffMember = (id) => db.staff.find((s) => s.id === Number(id));
const customer = (id) => db.customers.find((c) => c.id === Number(id));
const busy = (staffId, date, excludeId = null) =>
  db.appointments.filter((a) => a.staff_id === Number(staffId) && a.date === date && a.status === 'booked' && a.id !== excludeId);
const getBusy = (staffId, date) => busy(staffId, date);

function present(a) {
  if (!a) return null;
  const c = customer(a.customer_id), s = service(a.service_id), st = staffMember(a.staff_id);
  return {
    id: a.id, date: a.date, start: toHHMM(a.start_min), end: toHHMM(a.end_min), start_min: a.start_min, end_min: a.end_min,
    staff_id: a.staff_id, staff_name: st?.name, staff_color: st?.color,
    service_id: a.service_id, service_name: s?.name, price_cents: s?.price_cents,
    customer_id: c ? c.id : null, customer_name: c ? [c.first_name, c.last_name].filter(Boolean).join(' ') : '',
    email: c?.email, phone: c?.phone, notes: a.notes, source: a.source, status: a.status, created_at: a.created_at,
  };
}
const getAppt = (id) => present(db.appointments.find((a) => a.id === Number(id)));
const publicAppt = (a) => ({
  date: a.date, start: a.start, end: a.end, service_name: a.service_name, price_cents: a.price_cents,
  staff_name: a.staff_name, customer_name: a.customer_name, status: a.status,
});

function findOrCreateCustomer({ first_name, last_name, email, phone }) {
  let c = (email && db.customers.find((x) => x.email.toLowerCase() === email.toLowerCase())) ||
    (phone && db.customers.find((x) => x.phone === phone));
  if (c) {
    Object.assign(c, { first_name, last_name }, email ? { email } : {}, phone ? { phone } : {});
    return c.id;
  }
  c = { id: nextId('customers'), first_name, last_name, email, phone, notes: '', created_at: stamp() };
  db.customers.push(c);
  return c.id;
}

function staffFor(staff_id) {
  let list = activeStaff();
  if (staff_id) list = list.filter((s) => s.id === Number(staff_id));
  return list;
}

const canCancel = (a) => {
  const n = now();
  if (a.status !== 'booked' || a.date < n.date) return false;
  return !(a.date === n.date && a.start_min - n.minutes < db.settings.min_notice_min);
};

// ---------- Routes ----------
const routes = [];
const on = (method, pattern, fn) => routes.push({ method, re: new RegExp(`^${pattern}$`), fn });

on('GET', 'info', () => ({
  salon_name: db.settings.salon_name, address: db.settings.address, phone: db.settings.phone,
  opening_hours: db.settings.opening_hours, max_days_ahead: db.settings.max_days_ahead, today: now().date,
  services: activeServices().map(({ id, name, category, duration_min, price_cents, description }) => ({ id, name, category, duration_min, price_cents, description })),
  staff: activeStaff().map(({ id, name, color, work_days }) => ({ id, name, color, work_days })),
}));

on('GET', 'slots', ({ q }) => {
  const date = q.get('date');
  if (!isValidDate(date)) throw bad('Ongeldige datum');
  const svc = service(q.get('service_id'));
  if (!svc || !svc.active) throw bad('Onbekende behandeling');
  return { date, slots: onlineSlots(getBusy, db.settings, { date, service: svc, staffList: staffFor(q.get('staff_id')), now: now() }) };
});

on('GET', 'days', ({ q }) => {
  const from = q.get('from');
  if (!isValidDate(from)) throw bad('Ongeldige datum');
  const svc = service(q.get('service_id'));
  if (!svc || !svc.active) throw bad('Onbekende behandeling');
  const days = Math.min(Number(q.get('days')) || 42, 92);
  const staffList = staffFor(q.get('staff_id'));
  const n = now();
  const available = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    if (onlineSlots(getBusy, db.settings, { date: d, service: svc, staffList, now: n }).length) available.push(d);
  }
  return { available };
});

on('POST', 'bookings', ({ b }) => {
  const first_name = str(b.first_name, 80), last_name = str(b.last_name, 80);
  const email = str(b.email, 160).toLowerCase(), phone = str(b.phone, 40), notes = str(b.notes, 1000);
  if (!first_name) throw bad('Vul je voornaam in');
  if (!isEmail(email)) throw bad('Vul een geldig e-mailadres in');
  if (phone.replace(/\D/g, '').length < 8) throw bad('Vul een geldig telefoonnummer in');
  if (!isValidDate(b.date) || !isTime(b.time)) throw bad('Kies een datum en tijd');
  const svc = service(b.service_id);
  if (!svc || !svc.active) throw bad('Onbekende behandeling');
  const slots = onlineSlots(getBusy, db.settings, { date: b.date, service: svc, staffList: staffFor(b.staff_id), now: now() });
  const slot = slots.find((s) => s.time === b.time);
  if (!slot) throw new HttpError(409, 'Dit tijdstip is helaas net bezet. Kies een ander moment.');
  let staffId = slot.staff_ids[0];
  if (!b.staff_id && slot.staff_ids.length > 1) {
    const count = (id) => db.appointments.filter((a) => a.staff_id === id && a.date === b.date && a.status === 'booked').length;
    staffId = slot.staff_ids.map((id) => ({ id, n: count(id) })).sort((x, y) => x.n - y.n || x.id - y.id)[0].id;
  }
  const a = {
    id: nextId('appointments'), customer_id: findOrCreateCustomer({ first_name, last_name, email, phone }),
    staff_id: staffId, service_id: svc.id, date: b.date, start_min: slot.minutes, end_min: slot.minutes + svc.duration_min,
    notes, source: 'online', status: 'booked', token: token(), created_at: stamp(),
  };
  db.appointments.push(a);
  save();
  return created({ token: a.token, appointment: publicAppt(present(a)) });
});

const byToken = (t) => {
  const a = db.appointments.find((x) => x.token === t);
  if (!a) throw new HttpError(404, 'Afspraak niet gevonden');
  return present(a);
};
on('GET', 'bookings/([^/]+)', ({ m }) => {
  const a = byToken(decodeURIComponent(m[1]));
  return { appointment: publicAppt(a), can_cancel: canCancel(a), phone: db.settings.phone };
});
on('POST', 'bookings/([^/]+)/cancel', ({ m }) => {
  const a = byToken(decodeURIComponent(m[1]));
  if (!canCancel(a)) throw bad('Deze afspraak kan niet meer online worden geannuleerd. Bel de salon.');
  db.appointments.find((x) => x.id === a.id).status = 'cancelled';
  save();
  return { ok: true };
});

// Admin: in de demo is iedereen ingelogd
on('GET', 'admin/me', () => ({ logged_in: true }));
on('POST', 'admin/login', () => ({ ok: true }));
on('POST', 'admin/logout', () => ({ ok: true }));
on('GET', 'admin/bootstrap', () => ({
  settings: db.settings, today: now().date,
  staff: [...db.staff].sort((a, b) => a.sort - b.sort || a.id - b.id),
  services: [...db.services].sort((a, b) => a.sort - b.sort || a.id - b.id),
}));

on('GET', 'admin/calendar', ({ q }) => {
  const from = q.get('from');
  if (!isValidDate(from)) throw bad('Ongeldige datum');
  const days = Math.min(Math.max(Number(q.get('days')) || 1, 1), 31);
  const to = addDays(from, days - 1);
  const list = db.appointments
    .filter((a) => a.date >= from && a.date <= to && a.status === 'booked')
    .sort((a, b) => a.date.localeCompare(b.date) || a.start_min - b.start_min)
    .map(present);
  return { from, to, appointments: list };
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
  if (!duration) duration = existing && b.service_id === undefined ? existing.end_min - existing.start_min : svc?.duration_min;
  if (!Number.isInteger(duration) || duration < 5 || duration > 720) throw bad('Ongeldige duur');
  const end_min = start_min + duration;
  if (end_min > 24 * 60) throw bad('Afspraak loopt over middernacht');
  return { staff, svc, date, start_min, end_min, notes: b.notes !== undefined ? str(b.notes, 1000) : existing?.notes ?? '' };
}

function checkConflict(staffId, date, start, end, excludeId, allow) {
  if (allow) return;
  const clash = busy(staffId, date, excludeId).find((x) => overlaps(start, end, x.start_min, x.end_min));
  if (clash) {
    const c = present(clash);
    throw new HttpError(409, `Overlapt met ${c.customer_name || 'een afspraak'} (${c.start}–${c.end}). Toch opslaan?`);
  }
}

function customerFromBody(b) {
  if (b.customer_id) {
    if (!customer(b.customer_id)) throw bad('Klant niet gevonden');
    return Number(b.customer_id);
  }
  if (b.customer) {
    const first_name = str(b.customer.first_name, 80);
    if (!first_name) throw bad('Vul de voornaam van de klant in');
    const email = str(b.customer.email, 160).toLowerCase();
    if (email && !isEmail(email)) throw bad('Ongeldig e-mailadres');
    return findOrCreateCustomer({ first_name, last_name: str(b.customer.last_name, 80), email, phone: str(b.customer.phone, 40) });
  }
  return null;
}

on('POST', 'admin/appointments', ({ b }) => {
  const v = readApptInput(b);
  checkConflict(v.staff.id, v.date, v.start_min, v.end_min, null, b.allow_overlap);
  const a = {
    id: nextId('appointments'), customer_id: customerFromBody(b), staff_id: v.staff.id, service_id: v.svc?.id ?? null,
    date: v.date, start_min: v.start_min, end_min: v.end_min, notes: v.notes, source: 'salon', status: 'booked',
    token: token(), created_at: stamp(),
  };
  db.appointments.push(a);
  save();
  return created(present(a));
});

on('PUT', 'admin/appointments/(\\d+)', ({ b, m }) => {
  const row = db.appointments.find((a) => a.id === Number(m[1]));
  if (!row) throw new HttpError(404, 'Afspraak niet gevonden');
  const existing = present(row);
  const v = readApptInput(b, existing);
  checkConflict(v.staff.id, v.date, v.start_min, v.end_min, row.id, b.allow_overlap);
  const customerId = b.customer_id !== undefined || b.customer ? customerFromBody(b) : row.customer_id;
  Object.assign(row, { customer_id: customerId, staff_id: v.staff.id, service_id: v.svc?.id ?? null, date: v.date, start_min: v.start_min, end_min: v.end_min, notes: v.notes });
  save();
  return present(row);
});

on('DELETE', 'admin/appointments/(\\d+)', ({ m }) => {
  const row = db.appointments.find((a) => a.id === Number(m[1]));
  if (!row) throw new HttpError(404, 'Afspraak niet gevonden');
  row.status = 'cancelled';
  save();
  return { ok: true };
});

on('GET', 'admin/customers', ({ q }) => {
  const term = str(q.get('q') || '', 80).toLowerCase();
  return db.customers
    .filter((c) => !term || `${c.first_name} ${c.last_name}`.toLowerCase().includes(term) || c.email.toLowerCase().includes(term) || c.phone.includes(term))
    .map((c) => {
      const mine = db.appointments.filter((a) => a.customer_id === c.id && a.status === 'booked');
      return { ...c, visits: mine.length, last_visit: mine.map((a) => a.date).sort().pop() || null };
    })
    .sort((a, b) => `${a.first_name} ${a.last_name}`.localeCompare(`${b.first_name} ${b.last_name}`))
    .slice(0, 50);
});

on('GET', 'admin/customers/(\\d+)', ({ m }) => {
  const c = customer(m[1]);
  if (!c) throw new HttpError(404, 'Klant niet gevonden');
  const history = db.appointments
    .filter((a) => a.customer_id === c.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.start_min - a.start_min)
    .slice(0, 100)
    .map(present);
  return { ...c, history };
});

on('PUT', 'admin/customers/(\\d+)', ({ b, m }) => {
  const c = customer(m[1]);
  if (!c) throw new HttpError(404, 'Klant niet gevonden');
  const first_name = str(b.first_name, 80);
  if (!first_name) throw bad('Voornaam is verplicht');
  const email = str(b.email, 160).toLowerCase();
  if (email && !isEmail(email)) throw bad('Ongeldig e-mailadres');
  Object.assign(c, { first_name, last_name: str(b.last_name, 80), email, phone: str(b.phone, 40), notes: str(b.notes, 2000) });
  save();
  return { ok: true };
});

function readService(b = {}) {
  const name = str(b.name, 120);
  if (!name) throw bad('Naam is verplicht');
  const duration_min = Number(b.duration_min);
  if (!Number.isInteger(duration_min) || duration_min < 5 || duration_min > 600) throw bad('Duur moet tussen 5 en 600 minuten zijn');
  const price_cents = Math.round(Number(b.price_cents));
  if (!Number.isFinite(price_cents) || price_cents < 0) throw bad('Ongeldige prijs');
  return { name, category: str(b.category, 60) || 'Overig', duration_min, price_cents, description: str(b.description, 500), active: b.active === false ? 0 : 1, sort: Number(b.sort) || 0 };
}
on('POST', 'admin/services', ({ b }) => {
  const s = { id: nextId('services'), ...readService(b) };
  db.services.push(s);
  save();
  return created(s);
});
on('PUT', 'admin/services/(\\d+)', ({ b, m }) => {
  const s = service(m[1]);
  if (!s) throw new HttpError(404, 'Behandeling niet gevonden');
  Object.assign(s, readService(b));
  save();
  return s;
});

function readStaff(b = {}) {
  const name = str(b.name, 80);
  if (!name) throw bad('Naam is verplicht');
  const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#7c6a5a';
  const days = Array.isArray(b.work_days) ? b.work_days : String(b.work_days ?? '').split(',');
  const work_days = [...new Set(days.map(Number).filter((d) => d >= 0 && d <= 6))].sort().join(',');
  return { name, color, work_days, active: b.active === false ? 0 : 1, sort: Number(b.sort) || 0 };
}
on('POST', 'admin/staff', ({ b }) => {
  const s = { id: nextId('staff'), ...readStaff(b) };
  db.staff.push(s);
  save();
  return created(s);
});
on('PUT', 'admin/staff/(\\d+)', ({ b, m }) => {
  const s = staffMember(m[1]);
  if (!s) throw new HttpError(404, 'Medewerker niet gevonden');
  Object.assign(s, readStaff(b));
  save();
  return s;
});

on('PUT', 'admin/settings', ({ b }) => {
  const patch = {};
  for (const k of ['salon_name', 'address', 'phone']) if (k in b) patch[k] = str(b[k], 200);
  for (const k of ['slot_step_min', 'min_notice_min', 'max_days_ahead']) {
    if (!(k in b)) continue;
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < 0 || n > 10000) throw bad(`Ongeldige waarde voor ${k}`);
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
  Object.assign(db.settings, patch);
  save();
  return db.settings;
});

// ---------- Afhandeling ----------
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

window.__demoSetHandler(async (path, q, init) => {
  const method = (init.method || 'GET').toUpperCase();
  let b = {};
  try { b = init.body ? JSON.parse(init.body) : {}; } catch { return json(400, { error: 'Ongeldige JSON' }); }
  db = load(); // andere tabbladen kunnen gegevens gewijzigd hebben
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m || r.method !== method) continue;
    try {
      const out = r.fn({ q, b: b || {}, m });
      return out instanceof Created ? json(201, out.body) : json(200, out);
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'Er ging iets mis in de demo' });
    }
  }
  return json(404, { error: 'Niet gevonden' });
});
