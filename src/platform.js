// Meerdere salons op één server. Elke salon heeft een eigen database (klanten, agenda, kassa, producten)
// en eigen accounts. Een kleine centrale database (platform.db) houdt bij welke salons er zijn
// en op welk adres ze bereikbaar zijn.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { openDb, getSettings, setSettings } from './db.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS salons (
  slug        TEXT PRIMARY KEY,               -- korte naam, ook het subdomein: anouk.jouwplatform.nl
  name        TEXT NOT NULL,
  domains     TEXT NOT NULL DEFAULT '',       -- eigen adressen, gescheiden door komma's (afspraak.salonanouk.nl)
  status      TEXT NOT NULL DEFAULT 'active', -- active | blocked
  db_file     TEXT NOT NULL,
  mollie_key  TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
`;

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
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
    if (r.status !== 'active') return { blocked: true, name: r.name };
    return { salon: get(r.slug) };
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

  function create({ slug, name, domains = '', owner_name = '' }) {
    slug = String(slug || '').trim().toLowerCase();
    const ds = validate({ slug, name, domains });
    const fileName = path.join(dir, 'salons', `${slug}.db`);
    if (fs.existsSync(fileName)) throw new Error('Er staat al een database met deze naam');
    const db = openDb(fileName);
    // Lege salon: voorbeeldproducten en -medewerkers eruit, wel de standaardbehandelingen als begin
    db.exec('DELETE FROM stock_moves; DELETE FROM products;');
    db.prepare('UPDATE staff SET active = 0').run();
    const first = String(owner_name || '').trim().split(/\s+/)[0];
    if (first) db.prepare("INSERT INTO staff (name, color, work_days, sort) VALUES (?, '#c0846b', '2,3,4,5,6', 0)").run(first);
    setSettings(db, { salon_name: String(name).trim(), address: '', phone: '', kvk_number: '', vat_number: '', logo: '' });
    pdb.prepare('INSERT INTO salons (slug, name, domains, db_file, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(slug, String(name).trim(), ds, fileName, stampNow());
    instances.set(slug, makeSalon({ row: row(slug), db }));
    return get(slug);
  }

  function update(slug, { name, domains, status, notes }) {
    const r = row(slug);
    if (!r) throw new Error('Salon niet gevonden');
    const next = { name: name ?? r.name, domains: domains ?? r.domains };
    const ds = validate({ ...next, slug }, r);
    const st = status ?? r.status;
    if (!['active', 'blocked'].includes(st)) throw new Error('Ongeldige status');
    pdb.prepare('UPDATE salons SET name = ?, domains = ?, status = ?, notes = ? WHERE slug = ?')
      .run(String(next.name).trim(), ds, st, notes ?? r.notes, slug);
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
    db: pdb, dir, list, row, get, resolve, create, update, validate, setMollieKey, reopen, rootDomain,
    openAll: () => list().map((r) => get(r.slug)),
  };
}
