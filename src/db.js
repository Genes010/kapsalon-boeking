// Database openen met de ingebouwde SQLite van Node.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { migrate } from './schema.js';

export { getSettings, setSettings, tx } from './schema.js';
export { DEFAULT_SETTINGS } from './seed.js';

export function openDb(file = process.env.DB_PATH || './data/salon.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}
