// Meerdere salons op één server. Elke salon heeft een eigen database (klanten, agenda, kassa, producten)
// en eigen accounts. Een kleine centrale database (platform.db) houdt bij welke salons er zijn
// en op welk adres ze bereikbaar zijn.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { openDb, getSettings, setSettings } from './db.js';
import { shiftsFromWorkDays } from './roster.js';
import { SEED_STAFF } from './seed.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS salons (
  slug        TEXT PRIMARY KEY,               -- korte naam, ook het subdomein: anouk.jouwplatform.nl
  name        TEXT NOT NULL,
  domains     TEXT NOT NULL DEFAULT '',       -- eigen adressen, gescheiden door komma's (afspraak.salonanouk.nl)
  status      TEXT NOT NULL DEFAULT 'active', -- active | blocked | pending (zelf aangemeld, e-mail nog niet bevestigd)
  db_file     TEXT NOT NULL,
  mollie_key  TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
`;

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
// Abonnement per salon. free: geen einddatum (zelf aangemaakt in platformbeheer). trial: proefperiode tot trial_ends.
// paid: betaald tot paid_until. Na de einddatum is de salon "verlopen": gegevens blijven, de agenda gaat op slot.
const PLAN_COLUMNS = {
  plan: "TEXT NOT NULL DEFAULT 'free'", trial_ends: "TEXT NOT NULL DEFAULT ''", paid_until: "TEXT NOT NULL DEFAULT ''",
  owner_email: "TEXT NOT NULL DEFAULT ''", verified_at: "TEXT NOT NULL DEFAULT ''", reminded: "TEXT NOT NULL DEFAULT ''",
};
export const PLANS = ['free', 'trial', 'paid'];
const isoDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const addDaysIso = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Abonnement van een salon op een dag: { plan, ends, days_left, expired } */
export function accessOf(row, today = isoDay()) {
  const plan = PLANS.includes(row?.plan) ? row.plan : 'free';
  const ends = plan === 'trial' ? row.trial_ends || '' : plan === 'paid' ? row.paid_until || '' : '';
  if (!ends) return { plan, ends: '', days_left: null, expired: false };
  const days = Math.round((Date.parse(`${ends}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
  return { plan, ends, days_left: Math.max(days, 0), expired: days < 0 };
}

const RESERVED = new Set(['www', 'platform', 'admin', 'api', 'mail', 'beheer', 'app', 'static']);
const cleanHost = (h) => String(h || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
const splitDomains = (s) => String(s || '').split(/[\s,]+/).map(cleanHost).filter(Boolean);
const stampNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/**
 * @param opts.dir        map voor platform.db en de salondatabases
 * @param opts.legacyDb   bestaande database van één salon; wordt de eerste salon
 * @param opts.domain     hoofddomein (PLATFORM_DOMAIN): salons op <slug>.<domein>
 * @param opts.makeSalon  ({ row, db }) => salon-object (api, mollie, ...)
 */
export function openPlatform({ dir = './data', legacyDb = null, domain = '', makeSalon, file = null } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const pdb = new DatabaseSync(file || path.join(dir, 'platform.db'));
  if (!file || file !== ':memory:') pdb.exec('PRAGMA journal_mode = WAL;');
  pdb.exec(SCHEMA);
  const have = new Set(pdb.prepare('PRAGMA table_info(salons)').all().map((c) => c.name));
  for (const [col, def] of Object.entries(PLAN_COLUMNS)) if (!have.has(col)) pdb.exec(`ALTER TABLE salons ADD COLUMN ${col} ${def}`);
  const instances = new Map();
  const rootDomain = cleanHost(domain);

  // Eerste start na de overstap: de bestaande salon wordt salon "salon"
  if (!pdb.prepare('SELECT 1 FROM salons LIMIT 1').get()) {
    const fileName = legacyDb || path.join(dir, 'salon.db');
    const db = openDb(fileName);
    pdb.prepare('INSERT INTO salons (slug, name, db_file, created_at) VALUES (?, ?, ?, ?)')
      .run('salon', getSettings(db).salon_name || 'Salon', fileName, stampNow());
    instances.set('salon', makeSalon({ row: row('salon'), db }));
  }

  function row(slug) { return pdb.prepare('SELECT * FROM salons WHERE slug = ?').get(slug); }
  const list = () => pdb.prepare('SELECT * FROM salons ORDER BY created_at, slug').all();

  /** De salon (geopend) bij deze slug */
  function get(slug) {
    if (instances.has(slug)) return instances.get(slug);
    const r = row(slug);
    if (!r) return null;
    const inst = makeSalon({ row: r, db: openDb(r.db_file) });
    instances.set(slug, inst);
    return inst;
  }

  /** Welke salon hoort bij dit adres? { salon } of { blocked } of null */
  function resolve(host) {
    const h = cleanHost(host);
    const rows = list();
    let r = rows.find((x) => splitDomains(x.domains).includes(h));
    if (!r && rootDomain && h.endsWith(`.${rootDomain}`)) r = rows.find((x) => x.slug === h.slice(0, -rootDomain.length - 1));
    if (!r && h.endsWith('.localhost')) r = rows.find((x) => x.slug === h.split('.')[0]);
    // Eén salon: elk adres hoort bij die salon (zoals vóór meerdere salons)
    if (!r && rows.length === 1) r = rows[0];
    if (!r) return null;
    if (r.status === 'pending') return { blocked: true, pending: true, name: r.name };
    if (r.status !== 'active') return { blocked: true, name: r.name };
    return { salon: get(r.slug), access: accessOf(r) };
  }

  function validate({ slug, name, domains }, existing = null) {
    if (!existing) {
      if (!SLUG_RE.test(slug || '')) throw new Error('Korte naam: alleen kleine letters, cijfers en streepjes (2–40 tekens)');
      if (RESERVED.has(slug)) throw new Error('Deze korte naam is gereserveerd');
      if (row(slug)) throw new Error('Deze korte naam is al in gebruik');
    }
    if (!String(name || '').trim()) throw new Error('Vul de naam van de salon in');
    const ds = splitDomains(domains);
    for (const d of ds) {
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) throw new Error(`Ongeldig adres: ${d}`);
      const other = list().find((x) => x.slug !== (existing?.slug ?? slug) && splitDomains(x.domains).includes(d));
      if (other) throw new Error(`${d} hoort al bij ${other.name}`);
    }
    return ds.join(', ');
  }

  function create({ slug, name, domains = '', owner_name = '', status = 'active', plan = 'free', trial_ends = '', owner_email = '' }) {
    slug = String(slug || '').trim().toLowerCase();
    const ds = validate({ slug, name, domains });
    const fileName = path.join(dir, 'salons', `${slug}.db`);
    if (fs.existsSync(fileName)) throw new Error('Er staat al een database met deze naam');
    const db = openDb(fileName);
    // Lege salon: geen voorbeeldbehandelingen, -producten of -medewerkers. Alleen de eigenaar als medewerker,
    // met een rooster volgens de openingstijden (aan te passen bij Rooster).
    db.exec('DELETE FROM stock_moves; DELETE FROM products; DELETE FROM shifts; DELETE FROM services WHERE parent_id IS NOT NULL; DELETE FROM services; DELETE FROM staff;');
    setSettings(db, { service_categories: [] });
    const first = String(owner_name || '').trim().split(/\s+/)[0];
    if (first) {
      const id = Number(db.prepare("INSERT INTO staff (name, color, work_days, sort) VALUES (?, '#c0846b', '2,3,4,5,6', 0)").run(first).lastInsertRowid);
      const ins = db.prepare('INSERT INTO shifts (staff_id, start_date, repeat, end_date, times) VALUES (?, ?, ?, ?, ?)');
      for (const x of shiftsFromWorkDays([{ id, work_days: '2,3,4,5,6' }], getSettings(db).opening_hours, stampNow().slice(0, 10))) ins.run(x.staff_id, x.start_date, x.repeat, x.end_date, x.times);
    }
    setSettings(db, { salon_name: String(name).trim(), address: '', phone: '', kvk_number: '', vat_number: '', logo: '' });
    pdb.prepare('INSERT INTO salons (slug, name, domains, db_file, created_at, status, plan, trial_ends, owner_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(slug, String(name).trim(), ds, fileName, stampNow(), status, PLANS.includes(plan) ? plan : 'free', trial_ends, String(owner_email || '').toLowerCase());
    instances.set(slug, makeSalon({ row: row(slug), db }));
    return get(slug);
  }

  /**
   * Voorbeeldgegevens uit een salon halen (behandelingen, producten, voorbeeldmedewerkers). Alleen zolang er nog
   * geen klanten, afspraken of bonnen zijn, zodat er nooit echte gegevens verloren gaan.
   */
  function clearSample(slug, { all = false } = {}) {
    const s = get(slug);
    if (!s) throw new Error('Salon niet gevonden');
    const db = s.db;
    const n = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    const data = { customers: n('customers'), appointments: n('appointments'), sales: n('sales') };
    if (!all && (data.customers || data.appointments || data.sales)) {
      const e = new Error(`Deze salon heeft al ${data.customers} klanten, ${data.appointments} afspraken en ${data.sales} bonnen. Wil je die ook wissen (bijvoorbeeld testgegevens), kies dan "Alles wissen".`);
      e.code = 'has_data'; e.data = data;
      throw e;
    }
    const sample = new Set(SEED_STAFF.map((x) => x[0]));
    const linked = new Set(db.prepare('SELECT staff_id FROM users WHERE staff_id IS NOT NULL').all().map((x) => x.staff_id));
    const drop = db.prepare('SELECT id, name, active FROM staff').all().filter((x) => !linked.has(x.id) && (sample.has(x.name) || !x.active)).map((x) => x.id);
    const out = { services: n('services'), products: n('products'), staff: drop.length, ...(all ? data : {}) };
    // Alles wissen: ook klanten, afspraken, bonnen, berichten enz. Accounts, instellingen, rooster en logboek blijven.
    const ALL = ['missed_appointments', 'open_tickets', 'vip_links', 'online_payments', 'invoice_lines', 'invoices', 'closings', 'messages', 'waitlist_offers',
      'color_recipes', 'customer_notes', 'events', 'giftcards', 'payments', 'sale_lines', 'sales', 'appointments', 'customers', 'imports'];
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    try {
      if (all) for (const t of ALL) db.exec(`DELETE FROM ${t}`);
      db.exec(`DELETE FROM pos_scans; DELETE FROM stock_moves; DELETE FROM import_items; DELETE FROM price_changes; DELETE FROM waitlist;
        DELETE FROM products; DELETE FROM services WHERE parent_id IS NOT NULL; DELETE FROM services;`);
      for (const id of drop) {
        for (const t of ['shifts', 'absences', 'breaks']) db.prepare(`DELETE FROM ${t} WHERE staff_id = ?`).run(id);
        db.prepare('DELETE FROM staff WHERE id = ?').run(id);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
    setSettings(db, { service_categories: [] });
    return out;
  }

  function update(slug, { name, domains, status, notes, plan, trial_ends, paid_until, verified_at, reminded }) {
    const r = row(slug);
    if (!r) throw new Error('Salon niet gevonden');
    const next = { name: name ?? r.name, domains: domains ?? r.domains };
    const ds = validate({ ...next, slug }, r);
    const st = status ?? r.status;
    if (!['active', 'blocked', 'pending'].includes(st)) throw new Error('Ongeldige status');
    const pl = plan ?? r.plan;
    if (!PLANS.includes(pl)) throw new Error('Ongeldig abonnement');
    const day = (v, old, label) => {
      if (v === undefined || v === null) return old;
      const t = String(v).trim();
      if (t && !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error(`${label}: ongeldige datum`);
      return t;
    };
    const te = day(trial_ends, r.trial_ends, 'Proefperiode tot');
    const pu = day(paid_until, r.paid_until, 'Betaald tot');
    if (pl === 'trial' && !te && st !== 'pending') throw new Error('Vul in tot wanneer de proefperiode loopt');
    if (pl === 'paid' && !pu && st !== 'pending') throw new Error('Vul in tot wanneer er betaald is');
    // Nieuwe einddatum: herinneringen opnieuw sturen
    const rem = reminded ?? (te !== r.trial_ends || pu !== r.paid_until || pl !== r.plan ? '' : r.reminded);
    pdb.prepare('UPDATE salons SET name = ?, domains = ?, status = ?, notes = ?, plan = ?, trial_ends = ?, paid_until = ?, verified_at = ?, reminded = ? WHERE slug = ?')
      .run(String(next.name).trim(), ds, st, notes ?? r.notes, pl, te, pu, verified_at ?? r.verified_at, rem, slug);
    return row(slug);
  }

  function setMollieKey(slug, key) {
    pdb.prepare('UPDATE salons SET mollie_key = ? WHERE slug = ?').run(String(key || ''), slug);
    const inst = instances.get(slug);
    if (inst) inst.setMollieKey(String(key || ''));
  }

  /** Database van een salon vervangen (na terugzetten van een back-up) */
  function reopen(slug, between = null) {
    const inst = instances.get(slug);
    if (inst) { inst.stop?.(); try { inst.db.close(); } catch { /* al dicht */ } instances.delete(slug); }
    try { between?.(row(slug)); } finally { get(slug); }
    return get(slug);
  }

  return {
    db: pdb, dir, list, row, get, resolve, create, update, clearSample, validate, setMollieKey, reopen, rootDomain,
    openAll: () => list().map((r) => get(r.slug)),
  };
}
