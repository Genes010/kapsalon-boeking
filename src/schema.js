// Databaseschema, migraties en standaardgegevens.
// Geen Node-imports: dit bestand draait ook in de browser (demo met sql.js).
import { DEFAULT_SETTINGS, SEED_PRODUCTS, SEED_SERVICES, SEED_STAFF } from './seed.js';
import { shiftsFromWorkDays } from './roster.js';

const SCHEMA = `
-- Rooster: per medewerker, eenmalig of herhalend (zie src/roster.js)
CREATE TABLE IF NOT EXISTS shifts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id    INTEGER NOT NULL REFERENCES staff(id),
  start_date  TEXT NOT NULL,
  repeat      TEXT NOT NULL DEFAULT 'weekly',
  end_date    TEXT,
  times       TEXT NOT NULL,
  skip_dates  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shifts_staff ON shifts(staff_id);

-- Afwezigheden: staff_id leeg = hele bedrijf (bv. feestdag)
CREATE TABLE IF NOT EXISTS absences (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id    INTEGER REFERENCES staff(id),
  description TEXT NOT NULL,
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL,
  all_day     INTEGER NOT NULL DEFAULT 1,
  start_min   INTEGER NOT NULL DEFAULT 0,
  end_min     INTEGER NOT NULL DEFAULT 1440
);
CREATE INDEX IF NOT EXISTS idx_absences_dates ON absences(start_date, end_date);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  color     TEXT NOT NULL DEFAULT '#7c6a5a',
  work_days TEXT NOT NULL DEFAULT '2,3,4,5,6',
  active    INTEGER NOT NULL DEFAULT 1,
  sort      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS services (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'Overig',
  duration_min INTEGER NOT NULL,
  price_cents  INTEGER NOT NULL DEFAULT 0,
  description  TEXT NOT NULL DEFAULT '',
  active       INTEGER NOT NULL DEFAULT 1,
  sort         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS customers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name  TEXT NOT NULL DEFAULT '',
  email      TEXT NOT NULL DEFAULT '',
  phone      TEXT NOT NULL DEFAULT '',
  notes      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS appointments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  staff_id    INTEGER NOT NULL REFERENCES staff(id),
  service_id  INTEGER REFERENCES services(id) ON DELETE SET NULL,
  date        TEXT NOT NULL,          -- YYYY-MM-DD (lokale tijd salon)
  start_min   INTEGER NOT NULL,       -- minuten na middernacht
  end_min     INTEGER NOT NULL,
  notes       TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL DEFAULT 'salon',  -- 'salon' of 'online'
  status      TEXT NOT NULL DEFAULT 'booked', -- 'booked' of 'cancelled'
  token       TEXT UNIQUE,            -- voor klant: bekijken/annuleren via link
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_appt_staff_date ON appointments(staff_id, date);
CREATE INDEX IF NOT EXISTS idx_appt_date ON appointments(date);

-- ---------- Kassa ----------
CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Overig',
  price_cents INTEGER NOT NULL DEFAULT 0,
  vat_rate    INTEGER NOT NULL DEFAULT 21,
  stock       INTEGER NOT NULL DEFAULT 0,
  barcode     TEXT NOT NULL DEFAULT '',
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);

-- Voorraadmutaties: verkoop, creditbon, correctie, levering
CREATE TABLE IF NOT EXISTS stock_moves (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL DEFAULT '',
  sale_id    INTEGER REFERENCES sales(id),
  created_at TEXT NOT NULL
);

-- Een bon. Bonnen worden nooit gewijzigd of verwijderd: corrigeren gaat met een creditbon.
CREATE TABLE IF NOT EXISTS sales (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  number         TEXT NOT NULL UNIQUE,       -- doorlopend per jaar, bv. 2026-00001
  date           TEXT NOT NULL,              -- YYYY-MM-DD (lokaal)
  created_at     TEXT NOT NULL,              -- YYYY-MM-DD HH:MM:SS (lokaal)
  customer_id    INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
  subtotal_cents INTEGER NOT NULL,           -- na regelkorting, vóór bonkorting
  discount_cents INTEGER NOT NULL DEFAULT 0, -- korting op de hele bon
  total_cents    INTEGER NOT NULL,           -- incl. btw
  change_cents   INTEGER NOT NULL DEFAULT 0, -- wisselgeld teruggegeven
  credit_of      INTEGER REFERENCES sales(id), -- creditbon voor deze bon
  reason         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(date);

CREATE TABLE IF NOT EXISTS sale_lines (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id          INTEGER NOT NULL REFERENCES sales(id),
  kind             TEXT NOT NULL,           -- service, product, giftcard, custom
  ref_id           INTEGER,                 -- service- of product-id
  description      TEXT NOT NULL,
  qty              INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,        -- incl. btw
  discount_cents   INTEGER NOT NULL DEFAULT 0, -- regelkorting
  alloc_discount_cents INTEGER NOT NULL DEFAULT 0, -- aandeel bonkorting
  total_cents      INTEGER NOT NULL,        -- incl. btw, na alle korting
  vat_rate         INTEGER NOT NULL,
  staff_id         INTEGER REFERENCES staff(id),
  giftcard_id      INTEGER REFERENCES giftcards(id)
);
CREATE INDEX IF NOT EXISTS idx_lines_sale ON sale_lines(sale_id);

CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id      INTEGER NOT NULL REFERENCES sales(id),
  method       TEXT NOT NULL,               -- cash, pin, giftcard
  amount_cents INTEGER NOT NULL,            -- netto (contant: na wisselgeld)
  giftcard_id  INTEGER REFERENCES giftcards(id)
);
CREATE INDEX IF NOT EXISTS idx_payments_sale ON payments(sale_id);

CREATE TABLE IF NOT EXISTS giftcards (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  code          TEXT NOT NULL UNIQUE,
  initial_cents INTEGER NOT NULL,
  balance_cents INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  sale_id       INTEGER REFERENCES sales(id),
  active        INTEGER NOT NULL DEFAULT 1
);

-- Dagafsluiting (kassa opmaken)
-- Productimports: per import wat er veranderd is, zodat hij terug te draaien is
CREATE TABLE IF NOT EXISTS imports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT NOT NULL,
  source      TEXT NOT NULL DEFAULT 'excel',
  file_name   TEXT NOT NULL DEFAULT '',
  stock_mode  TEXT NOT NULL DEFAULT 'set',
  created     INTEGER NOT NULL DEFAULT 0,
  updated     INTEGER NOT NULL DEFAULT 0,
  undone_at   TEXT
);
CREATE TABLE IF NOT EXISTS import_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  import_id   INTEGER NOT NULL REFERENCES imports(id),
  product_id  INTEGER NOT NULL,
  action      TEXT NOT NULL,               -- new | update
  before      TEXT,                        -- productgegevens vóór de import (JSON)
  stock_delta INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_import_items ON import_items(import_id);

-- Klantgeschiedenis: wat er met een klant gebeurde, door wie en wanneer
CREATE TABLE IF NOT EXISTS events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id    INTEGER REFERENCES customers(id) ON DELETE CASCADE,
  appointment_id INTEGER,
  sale_id        INTEGER,
  kind           TEXT NOT NULL,
  text           TEXT NOT NULL,
  actor          TEXT NOT NULL DEFAULT '',   -- wie het deed (naam), of 'klant'
  source         TEXT NOT NULL DEFAULT 'salon', -- salon | online | import
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_customer ON events(customer_id, id);

CREATE TABLE IF NOT EXISTS customer_notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  author      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_customer ON customer_notes(customer_id);

-- Kleurrecepten per klant
CREATE TABLE IF NOT EXISTS color_recipes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,
  staff_id    INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  title       TEXT NOT NULL DEFAULT '',
  formula     TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recipes_customer ON color_recipes(customer_id);

-- Wachtlijst: klanten die online (of via de salon) wachten op een plek, met voorkeuren
CREATE TABLE IF NOT EXISTS waitlist (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id    INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  service_id     INTEGER NOT NULL REFERENCES services(id),
  staff_id       INTEGER REFERENCES staff(id),       -- leeg = geen voorkeur
  date_from      TEXT NOT NULL,
  date_to        TEXT NOT NULL,
  days           TEXT NOT NULL DEFAULT '0,1,2,3,4,5,6', -- weekdagen (0 = zondag)
  parts          TEXT NOT NULL DEFAULT 'morning,afternoon,evening',
  channel        TEXT NOT NULL DEFAULT 'email',      -- email | whatsapp | both
  notes          TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'waiting',    -- waiting | booked | removed
  token          TEXT NOT NULL UNIQUE,
  source         TEXT NOT NULL DEFAULT 'online',
  created_at     TEXT NOT NULL,
  created_by     TEXT NOT NULL DEFAULT '',
  last_offer_at  TEXT,
  appointment_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_waitlist_status ON waitlist(status, date_to);

-- Aangeboden plekken (zodat dezelfde plek niet twee keer wordt aangeboden)
CREATE TABLE IF NOT EXISTS waitlist_offers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  waitlist_id INTEGER NOT NULL REFERENCES waitlist(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,
  times       TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_offers_wl ON waitlist_offers(waitlist_id, date);

-- Berichten naar klanten (mail of WhatsApp). De server verstuurt 'pending'; 'manual' verstuurt de salon zelf.
CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
  waitlist_id INTEGER,
  kind        TEXT NOT NULL DEFAULT 'waitlist',
  channel     TEXT NOT NULL,                 -- email | whatsapp
  to_addr     TEXT NOT NULL,
  subject     TEXT NOT NULL DEFAULT '',
  body        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending', -- pending | sent | failed | manual | skipped
  error       TEXT NOT NULL DEFAULT '',
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  sent_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);

CREATE TABLE IF NOT EXISTS closings (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  date                TEXT NOT NULL UNIQUE,
  float_cents         INTEGER NOT NULL,     -- wisselgeld aan het begin van de dag
  expected_cash_cents INTEGER NOT NULL,     -- wisselgeld + contante ontvangsten
  counted_cash_cents  INTEGER NOT NULL,     -- geteld
  report_json         TEXT NOT NULL,        -- momentopname van het dagrapport
  notes               TEXT NOT NULL DEFAULT '',
  closed_at           TEXT NOT NULL
);

-- Geplande prijswijzigingen (bv. per 1 januari): gaan vanzelf in op de startdatum
CREATE TABLE IF NOT EXISTS price_changes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL DEFAULT 'service',   -- service | product
  ref_id      INTEGER NOT NULL,
  price_cents INTEGER NOT NULL,
  start_date  TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  applied_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_price_changes ON price_changes(applied_at, start_date);

-- Terugkerende pauzes per medewerker (blokkeren de agenda en online boeken)
CREATE TABLE IF NOT EXISTS breaks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id     INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  label        TEXT NOT NULL DEFAULT 'Pauze',
  start_date   TEXT NOT NULL,                     -- eerste dag; de weekdag volgt hieruit
  end_date     TEXT,                              -- leeg = geen einde
  start_min    INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  repeat       TEXT NOT NULL DEFAULT 'weekly',    -- none | weekly | biweekly | 4weekly
  skip_dates   TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL
);

-- Online betalingen (Mollie): aanbetalingen bij online boeken en betaalverzoeken per mail
CREATE TABLE IF NOT EXISTS invoices (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  number         TEXT NOT NULL UNIQUE,              -- F2026-0001; creditfactuur ook uit deze reeks
  date           TEXT NOT NULL,
  due_date       TEXT NOT NULL,
  customer_id    INTEGER REFERENCES customers(id),
  to_name        TEXT NOT NULL,
  to_company     TEXT NOT NULL DEFAULT '',
  to_address     TEXT NOT NULL DEFAULT '',
  to_email       TEXT NOT NULL DEFAULT '',
  to_extra       TEXT NOT NULL DEFAULT '',          -- bv. btw-nummer of kenmerk van de klant
  note           TEXT NOT NULL DEFAULT '',
  subtotal_cents INTEGER NOT NULL,
  total_cents    INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open',      -- draft (concept) | open | paid | credited
  paid_at        TEXT,
  paid_method    TEXT,                              -- bank | pin | cash | online | link
  pay_url        TEXT NOT NULL DEFAULT '',          -- eigen betaallink (bv. Rabo Smart Pay, Tikkie)
  credit_of      INTEGER REFERENCES invoices(id),
  token          TEXT NOT NULL UNIQUE,
  created_by     TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL,
  sent_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(date);
CREATE TABLE IF NOT EXISTS invoice_lines (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id       INTEGER NOT NULL REFERENCES invoices(id),
  kind             TEXT NOT NULL,                   -- service | product | custom
  ref_id           INTEGER,
  description      TEXT NOT NULL,
  qty              INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,                -- incl. btw
  discount_cents   INTEGER NOT NULL DEFAULT 0,
  total_cents      INTEGER NOT NULL,                -- incl. btw
  vat_rate         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invoice_lines ON invoice_lines(invoice_id);

CREATE TABLE IF NOT EXISTS online_payments (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  provider       TEXT NOT NULL DEFAULT 'mollie',
  provider_id    TEXT UNIQUE,
  kind           TEXT NOT NULL,                   -- deposit | request | invoice
  appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
  customer_id    INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  amount_cents   INTEGER NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'open',    -- open | paid | failed | expired | canceled (bij Mollie afgebroken) | revoked (door de salon ingetrokken)
  checkout_url   TEXT NOT NULL DEFAULT '',
  token          TEXT NOT NULL UNIQUE,
  created_at     TEXT NOT NULL,
  paid_at        TEXT,
  used_sale_id   INTEGER                          -- verrekend op deze bon
);
-- Eigen mailserver van de salon (één rij). Het wachtwoord staat versleuteld; zie src/own-mail.js
CREATE TABLE IF NOT EXISTS own_mail (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  enabled    INTEGER NOT NULL DEFAULT 0,      -- aan na een geslaagde test
  host       TEXT NOT NULL DEFAULT '',
  port       INTEGER NOT NULL DEFAULT 465,
  security   TEXT NOT NULL DEFAULT 'ssl',     -- ssl | starttls | none
  user       TEXT NOT NULL DEFAULT '',
  from_addr  TEXT NOT NULL DEFAULT '',
  pass_enc   TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT '',        -- '' | ok | fout
  error      TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL DEFAULT ''
);
-- Klantenstop: eenmalige link waarmee een nieuwe klant toch online kan boeken
CREATE TABLE IF NOT EXISTS vip_links (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  token          TEXT NOT NULL UNIQUE,
  note           TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL,
  created_by     TEXT NOT NULL DEFAULT '',
  expires        TEXT NOT NULL,                 -- datum (tot en met)
  used_at        TEXT,
  appointment_id INTEGER
);
-- Gescand met de telefoon, voor de kassa op een ander apparaat (bv. de Surface): die haalt ze op
-- Open bonnen: nog niet afgerekend, zichtbaar op alle apparaten van de salon (data = de bon als JSON)
-- Gemiste afspraken (te laat, no-show, te laat afgezegd, coulance) met de telling per klant
CREATE TABLE IF NOT EXISTS missed_appointments (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
  customer_id    INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  reason         TEXT NOT NULL,                    -- late | no_show | late_cancel | courtesy
  counts         INTEGER NOT NULL DEFAULT 1,       -- 0 bij overmacht/coulance
  strike         INTEGER NOT NULL DEFAULT 0,       -- hoeveelste keer binnen de periode
  date           TEXT NOT NULL,                    -- datum van de afspraak
  prev_status    TEXT NOT NULL DEFAULT 'booked',
  action         TEXT NOT NULL DEFAULT 'pending',  -- pending | warned | skipped | invoiced | logged | none
  amount_cents   INTEGER NOT NULL DEFAULT 0,
  invoice_id     INTEGER,
  actor          TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_missed_customer ON missed_appointments(customer_id, date);
CREATE TABLE IF NOT EXISTS open_tickets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  data        TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT NOT NULL DEFAULT '',
  device      TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS pos_scans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty         INTEGER NOT NULL DEFAULT 1,
  device      TEXT NOT NULL DEFAULT '',
  actor       TEXT NOT NULL DEFAULT '',
  claimed_by  TEXT,
  claimed_at  TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,              -- altijd in kleine letters
  role           TEXT NOT NULL DEFAULT 'medewerker', -- eigenaar | medewerker
  staff_id       INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  password_hash  TEXT NOT NULL DEFAULT '',          -- leeg = nog niet ingesteld (uitnodiging)
  pw_version     INTEGER NOT NULL DEFAULT 1,        -- omhoog bij nieuw wachtwoord: oude sessies vervallen
  active         INTEGER NOT NULL DEFAULT 1,
  invite_token   TEXT,                              -- link om (opnieuw) een wachtwoord te kiezen
  invite_expires TEXT,
  created_at     TEXT NOT NULL,
  last_login_at  TEXT
);
CREATE INDEX IF NOT EXISTS users_invite ON users(invite_token);

-- Uitgelogde sessies: hun cookie werkt niet meer, ook niet als iemand hem heeft gekopieerd
CREATE TABLE IF NOT EXISTS revoked_sessions (
  sig  TEXT PRIMARY KEY,
  exp  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        TEXT NOT NULL,
  user_id   INTEGER,
  actor     TEXT NOT NULL DEFAULT '',   -- naam van het account (of "salonwachtwoord")
  action    TEXT NOT NULL,              -- bv. 'Klant bekeken'
  detail    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at);

`;

const hasColumn = (db, table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);

function addColumn(db, table, col, def) {
  if (!hasColumn(db, table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

export function migrate(db) {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  // Kolommen die later zijn toegevoegd aan bestaande tabellen
  addColumn(db, 'services', 'vat_rate', 'INTEGER NOT NULL DEFAULT 9');
  addColumn(db, 'services', 'staff_ids', "TEXT NOT NULL DEFAULT ''"); // leeg = iedereen; variaties volgen de groep
  addColumn(db, 'staff', 'slot_step_min', 'INTEGER'); // leeg = stapgrootte van de salon
  // Aanbetaling bij online boeken: '' (geen), 'open' (nog betalen vóór deposit_due), 'paid'
  addColumn(db, 'appointments', 'deposit_status', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'appointments', 'deposit_cents', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'appointments', 'deposit_due', 'TEXT');
  // Naam zoals ingevuld bij online boeken: die ziet de boeker terug, nooit de naam van de klantkaart
  addColumn(db, 'appointments', 'online_name', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'waitlist', 'online_contact', "TEXT NOT NULL DEFAULT ''"); // JSON: zelf ingevulde gegevens
  addColumn(db, 'online_payments', 'invoice_id', 'INTEGER REFERENCES invoices(id)');
  addColumn(db, 'online_payments', 'refunded_cents', 'INTEGER NOT NULL DEFAULT 0'); // via Mollie teruggestort
  addColumn(db, 'online_payments', 'refunded_at', 'TEXT');
  addColumn(db, 'appointments', 'sale_id', 'INTEGER REFERENCES sales(id)');
  // Pincontrole bij dagafsluiting: kassa versus pinautomaat
  addColumn(db, 'closings', 'expected_pin_cents', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'closings', 'counted_pin_cents', 'INTEGER');
  // Productgegevens voor import uit Excel
  addColumn(db, 'products', 'sku', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'products', 'size', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'products', 'purchase_price_cents', 'INTEGER');
  // Verbruik (verf, oxidant): niet te koop, voorraad in gram/ml, met een korte code voor het kleurrecept
  addColumn(db, 'products', 'consumable', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'products', 'code', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'products', 'pack_amount', 'INTEGER NOT NULL DEFAULT 0'); // inhoud per tube/fles
  addColumn(db, 'products', 'unit', "TEXT NOT NULL DEFAULT 'g'");
  // Kleurrecept: verf in vaste notering (mix), gelezen regels (JSON) en of het al van de voorraad is
  addColumn(db, 'customers', 'portal_token', 'TEXT'); // link naar Mijn afspraken
  addColumn(db, 'color_recipes', 'mix', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'color_recipes', 'mix_lines', "TEXT NOT NULL DEFAULT '[]'");
  addColumn(db, 'color_recipes', 'deducted_sale_id', 'INTEGER');
  addColumn(db, 'color_recipes', 'deducted_at', 'TEXT');
  addColumn(db, 'stock_moves', 'import_id', 'INTEGER');
  // Uitgebreide klantgegevens
  for (const c of ['address', 'postcode', 'city', 'birthday', 'photo']) addColumn(db, 'customers', c, "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'appointments', 'created_by', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'imports', 'kind', "TEXT NOT NULL DEFAULT 'products'");
  // Fooi (geen omzet, geen btw) en samen afrekenen
  addColumn(db, 'sales', 'tip_cents', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'sales', 'tip_staff_id', 'INTEGER');
  addColumn(db, 'sale_lines', 'appointment_id', 'INTEGER');
  // Terugkerende afspraken
  addColumn(db, 'appointments', 'series_id', 'INTEGER');
  // Inwerktijd: aanbrengtijd + inwerktijd (+ afrondtijd = rest van de duur). Tijdens de inwerktijd is de medewerker vrij.
  addColumn(db, 'services', 'apply_min', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'services', 'process_min', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'appointments', 'gap_start', 'INTEGER'); // minuten na de start
  addColumn(db, 'appointments', 'gap_min', 'INTEGER NOT NULL DEFAULT 0');
  // Variaties: een behandeling met variaties is een groep; de variaties zelf zijn de boekbare behandelingen.
  // name van een variatie = "<naam groep> · <variant_name>" (blijft bij hernoemen bijgewerkt).
  addColumn(db, 'services', 'parent_id', 'INTEGER REFERENCES services(id)');
  addColumn(db, 'services', 'variant_name', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'services', 'color', "TEXT NOT NULL DEFAULT ''"); // kleur in de agenda ('' = kleur van de medewerker)
  // Engelse naam en omschrijving (voor de Engelse versie van de site); bij een variatie: de naam van de variatie
  addColumn(db, 'services', 'name_en', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'services', 'description_en', "TEXT NOT NULL DEFAULT ''");
  // Zwarte lijst: geen online afspraken of wachtlijst meer
  addColumn(db, 'customers', 'blocked', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'customers', 'blocked_reason', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'customers', 'no_mailing', 'INTEGER NOT NULL DEFAULT 0'); // wil geen mailings
  // Berichten bij een afspraak en verstuurde herinneringen
  addColumn(db, 'messages', 'appointment_id', 'INTEGER');
  addColumn(db, 'appointments', 'reminded_email_at', 'TEXT');
  addColumn(db, 'appointments', 'reminded_wa_at', 'TEXT');
  addColumn(db, 'customers', 'rebook_weeks', 'INTEGER');
  // Verwijderd maar al gebruikt: blijft voor de geschiedenis, niet meer in de lijsten
  addColumn(db, 'services', 'archived', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'products', 'archived', 'INTEGER NOT NULL DEFAULT 0');
  seedIfEmpty(db);
  backfillCustomerHistory(db);
}

/** Eenmalig: oude notities naar het notitieblok, en geschiedenis opbouwen uit bestaande afspraken en bonnen */
function backfillCustomerHistory(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'history_backfilled'").get()) return;
  const fmt = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const insNote = db.prepare('INSERT INTO customer_notes (customer_id, text, author, created_at) VALUES (?, ?, ?, ?)');
  for (const c of db.prepare("SELECT id, notes, created_at FROM customers WHERE notes <> ''").all()) insNote.run(c.id, c.notes, '', c.created_at);
  const ev = db.prepare('INSERT INTO events (customer_id, appointment_id, sale_id, kind, text, actor, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const a of db.prepare('SELECT * FROM appointments WHERE customer_id IS NOT NULL ORDER BY id').all()) {
    const online = a.source === 'online';
    ev.run(a.customer_id, a.id, null, online ? 'appt_online' : 'appt_created',
      `${online ? 'Online afspraak' : 'Afspraak'} gemaakt voor ${fmt(a.date)} om ${hhmm(a.start_min)}`, online ? 'klant' : '', a.source, a.created_at);
  }
  for (const x of db.prepare('SELECT * FROM sales WHERE customer_id IS NOT NULL ORDER BY id').all()) {
    ev.run(x.customer_id, x.appointment_id, x.id, x.credit_of ? 'credit' : 'sale', `${x.credit_of ? 'Creditbon' : 'Verkoop'} met nummer ${x.number} aangemaakt`, '', 'salon', x.created_at);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('history_backfilled', 'true')").run();
}

function seedIfEmpty(db) {
  // Voorbeeldgegevens alleen in een gloednieuwe database. Een salon die later (bewust) leeg is, blijft leeg,
  // ook na een herstart. Bestaande databases van vóór deze regel krijgen de markering zonder opnieuw te vullen.
  const fresh = db.prepare('SELECT COUNT(*) AS n FROM settings').get().n === 0;
  const insSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, JSON.stringify(v));
  const seeded = db.prepare("SELECT 1 FROM settings WHERE key = 'sample_seeded'").get();
  if (!seeded) db.prepare("INSERT INTO settings (key, value) VALUES ('sample_seeded', 'true')").run();
  if (seeded || !fresh) { migrateRoster(db); return; }

  if (db.prepare('SELECT COUNT(*) AS n FROM staff').get().n === 0) {
    const ins = db.prepare('INSERT INTO staff (name, color, work_days, sort) VALUES (?, ?, ?, ?)');
    for (const r of SEED_STAFF) ins.run(...r);
  }
  if (db.prepare('SELECT COUNT(*) AS n FROM services').get().n === 0) {
    const ins = db.prepare(
      'INSERT INTO services (name, category, duration_min, price_cents, description, sort) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const r of SEED_SERVICES) ins.run(...r);
    // Engelse namen voor de voorbeeldbehandelingen
    const enNames = { 'Knippen dames': ['Women\'s haircut', 'Wash, cut and blow-dry'], 'Knippen + kleuren': ['Cut + colour', 'Regrowth or full colour, including haircut'],
      Highlights: ['Highlights', 'Foils or balayage'], 'Wassen en föhnen': ['Wash and blow-dry', ''], 'Knippen heren': ['Men\'s haircut', 'Wash, cut and style'],
      Tondeuse: ['Clipper cut', 'All one length'], 'Baard trimmen': ['Beard trim', ''], 'Knippen kinderen (t/m 11 jaar)': ['Children\'s haircut (up to 11)', ''] };
    for (const [nl, [en, d]] of Object.entries(enNames)) db.prepare('UPDATE services SET name_en = ?, description_en = ? WHERE name = ?').run(en, d, nl);
    // Voorbeeld inwerktijd bij de kleurbehandelingen: in de tussentijd kan een andere klant
    db.prepare("UPDATE services SET apply_min = 30, process_min = 45 WHERE name = 'Knippen + kleuren'").run();
    db.prepare("UPDATE services SET apply_min = 45, process_min = 45 WHERE name = 'Highlights'").run();
    // Voorbeeldkleuren in de agenda
    for (const [n, c] of [['Knippen dames', '#e8a0bf'], ['Knippen + kleuren', '#b58cdb'], ['Highlights', '#f2c14e'], ['Wassen en föhnen', '#7fc8e8'],
      ['Knippen heren', '#5b9bd5'], ['Tondeuse', '#4fb3a9'], ['Baard trimmen', '#8a9a5b'], ['Knippen kinderen (t/m 11 jaar)', '#f4a261']]) {
      db.prepare('UPDATE services SET color = ? WHERE name = ?').run(c, n);
    }
    // Voorbeeld van een behandeling met variaties
    const g = Number(db.prepare("INSERT INTO services (name, category, duration_min, price_cents, description, sort, color) VALUES ('Uitgroei kleuren', 'Dames', 120, 0, 'Uitgroei bijkleuren, wassen en stylen', 2, '#c77dba')").run().lastInsertRowid);
    const insV = db.prepare(`INSERT INTO services (name, category, duration_min, price_cents, description, sort, parent_id, variant_name, apply_min, process_min)
      VALUES (?, 'Dames', ?, ?, '', ?, ?, ?, ?, ?)`);
    [['Kort haar', 120, 7800, 30, 45], ['Lang of dik haar', 135, 8900, 35, 45], ['Zonder föhnen', 105, 7200, 30, 45]]
      .forEach(([v, d, p, a, pr], i) => insV.run(`Uitgroei kleuren · ${v}`, d, p, i, g, v, a, pr));
    db.prepare("UPDATE services SET name_en = 'Regrowth colour', description_en = 'Colour the regrowth, wash and style' WHERE id = ?").run(g);
    for (const [nl, en] of [['Kort haar', 'Short hair'], ['Lang of dik haar', 'Long or thick hair'], ['Zonder föhnen', 'Without blow-dry']]) db.prepare('UPDATE services SET name_en = ? WHERE parent_id = ? AND variant_name = ?').run(en, g, nl);
  }
  if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n === 0) {
    const ins = db.prepare(
      'INSERT INTO products (sku, name, category, size, purchase_price_cents, price_cents, vat_rate, stock, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const r of SEED_PRODUCTS) ins.run(...r);
    // Voorbeeld: verf en oxidant als verbruik (voorraad in gram/ml)
    const insV = db.prepare("INSERT INTO products (sku, name, category, size, purchase_price_cents, price_cents, vat_rate, stock, sort, active, consumable, code, pack_amount, unit) VALUES (?, ?, 'Kleuring', ?, ?, 0, 21, ?, ?, 1, 1, ?, ?, ?)");
    [['KL-616', 'Kleurcrème 6.16', '60 g', 690, 6 * 60, '6.16', 60, 'g'], ['KL-619', 'Kleurcrème 6.19', '60 g', 690, 4 * 60 + 20, '6.19', 60, 'g'],
      ['KL-710', 'Kleurcrème 7.1', '60 g', 690, 5 * 60, '7.1', 60, 'g'], ['KL-700', 'Kleurcrème 7.0', '60 g', 690, 8 * 60, '7.0', 60, 'g'],
      ['KL-830', 'Kleurcrème 8.3', '60 g', 690, 60 + 15, '8.3', 60, 'g'],
      ['OX-6', 'Oxidant 6% (20 vol)', '1000 ml', 950, 3 * 1000 + 400, 'OX6', 1000, 'ml'], ['OX-9', 'Oxidant 9% (30 vol)', '1000 ml', 950, 2 * 1000, 'OX9', 1000, 'ml']]
      .forEach(([sku, n, size, buy, stock, code, pack, unit], i) => insV.run(sku, n, size, buy, stock, 100 + i, code, pack, unit));
  }
  migrateRoster(db);
}

/** Eenmalig: werkdagen per medewerker omzetten naar een wekelijks rooster met de openingstijden */
function migrateRoster(db) {
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roster_migrated'").get()) {
    const settings = getSettings(db);
    const staff = db.prepare('SELECT id, work_days FROM staff').all();
    if (db.prepare('SELECT COUNT(*) AS n FROM shifts').get().n === 0) {
      const ins = db.prepare('INSERT INTO shifts (staff_id, start_date, repeat, end_date, times) VALUES (?, ?, ?, ?, ?)');
      for (const s of shiftsFromWorkDays(staff, settings.opening_hours)) ins.run(s.staff_id, s.start_date, s.repeat, s.end_date, s.times);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roster_migrated', 'true')").run();
  }
}

export function getSettings(db) {
  const out = structuredClone(DEFAULT_SETTINGS);
  for (const { key, value } of db.prepare('SELECT key, value FROM settings').all()) {
    out[key] = JSON.parse(value);
  }
  return out;
}

export function setSettings(db, patch) {
  const up = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  for (const [k, v] of Object.entries(patch)) {
    if (k in DEFAULT_SETTINGS) up.run(k, JSON.stringify(v));
  }
}

/** Voer fn uit binnen een transactie. */
const txDepth = new WeakMap();
export function tx(db, fn) {
  // Genest (een functie met eigen tx binnen een andere): gewoon meedoen met de buitenste transactie
  if (txDepth.get(db)) {
    txDepth.set(db, txDepth.get(db) + 1);
    try { return fn(); } finally { txDepth.set(db, txDepth.get(db) - 1); }
  }
  db.exec('BEGIN IMMEDIATE');
  txDepth.set(db, 1);
  try {
    const r = fn();
    txDepth.set(db, 0);
    db.exec('COMMIT');
    return r;
  } catch (e) {
    txDepth.set(db, 0);
    db.exec('ROLLBACK');
    throw e;
  }
}
