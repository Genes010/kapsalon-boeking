import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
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
`;

export const DEFAULT_SETTINGS = {
  salon_name: 'Kapsalon De Schaar',
  address: 'Dorpsstraat 1, 1234 AB Ergens',
  phone: '010-123 45 67',
  slot_step_min: 15,
  min_notice_min: 120,     // minimaal 2 uur van tevoren online boeken
  max_days_ahead: 60,
  // 0 = zondag ... 6 = zaterdag. null = gesloten
  opening_hours: {
    0: null,
    1: null,
    2: { open: '09:00', close: '18:00' },
    3: { open: '09:00', close: '18:00' },
    4: { open: '09:00', close: '21:00' },
    5: { open: '09:00', close: '18:00' },
    6: { open: '08:30', close: '16:00' },
  },
};

export function openDb(file = process.env.DB_PATH || './data/salon.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  seedIfEmpty(db);
  return db;
}

function seedIfEmpty(db) {
  const insSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, JSON.stringify(v));

  if (db.prepare('SELECT COUNT(*) AS n FROM staff').get().n === 0) {
    const ins = db.prepare('INSERT INTO staff (name, color, work_days, sort) VALUES (?, ?, ?, ?)');
    ins.run('Sanne', '#c0846b', '2,3,4,5,6', 1);
    ins.run('Mo', '#6b8fc0', '2,3,4,5', 2);
    ins.run('Lisa', '#8bb07a', '3,4,6', 3);
  }

  if (db.prepare('SELECT COUNT(*) AS n FROM services').get().n === 0) {
    const ins = db.prepare(
      'INSERT INTO services (name, category, duration_min, price_cents, description, sort) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const rows = [
      ['Knippen dames', 'Dames', 45, 4250, 'Wassen, knippen en föhnen', 1],
      ['Knippen + kleuren', 'Dames', 120, 9500, 'Uitgroei of volledig kleuren, inclusief knippen', 2],
      ['Highlights', 'Dames', 150, 11500, 'Folies of balayage', 3],
      ['Wassen en föhnen', 'Dames', 30, 2750, '', 4],
      ['Knippen heren', 'Heren', 30, 2900, 'Wassen, knippen en stylen', 5],
      ['Tondeuse', 'Heren', 15, 1750, 'Alles op één lengte', 6],
      ['Baard trimmen', 'Heren', 15, 1500, '', 7],
      ['Knippen kinderen (t/m 11 jaar)', 'Kinderen', 30, 1950, '', 8],
    ];
    for (const r of rows) ins.run(...r);
  }
}

export function getSettings(db) {
  const out = { ...DEFAULT_SETTINGS };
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
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
