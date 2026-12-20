// Demo: draait de echte API (src/api.js) in de browser, met SQLite via sql.js.
// De database wordt na elke wijziging in localStorage bewaard.
import { createApi } from './api.js';
import { migrate } from './schema.js';
import { seedDemo } from './demo-seed.js';

const KEY = 'kapsalon-demo-v3';
const base = new URL('.', import.meta.url).href;

// Kleine adapter zodat sql.js dezelfde vorm heeft als node:sqlite
function wrap(sqlDb) {
  const clean = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
  return {
    raw: sqlDb,
    exec: (sql) => sqlDb.exec(sql),
    prepare: (sql) => ({
      all(...params) {
        const st = sqlDb.prepare(sql);
        st.bind(clean(params));
        const rows = [];
        while (st.step()) rows.push(st.getAsObject());
        st.free();
        return rows;
      },
      get(...params) {
        return this.all(...params)[0];
      },
      run(...params) {
        sqlDb.run(sql, clean(params));
        const changes = sqlDb.getRowsModified();
        const id = sqlDb.exec('SELECT last_insert_rowid()')[0].values[0][0];
        return { changes, lastInsertRowid: id };
      },
    }),
  };
}

const toB64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const SQL = await window.initSqlJs({ locateFile: (f) => base + f });

let db, api, loadedVersion;
function open() {
  const saved = localStorage.getItem(KEY);
  let sqlDb;
  try {
    sqlDb = saved ? new SQL.Database(fromB64(JSON.parse(saved).db)) : new SQL.Database();
  } catch {
    sqlDb = new SQL.Database();
  }
  db = wrap(sqlDb);
  migrate(db);
  if (!saved) {
    seedDemo(db);
    persist();
  }
  loadedVersion = saved ? JSON.parse(saved).v : loadedVersion;
  api = createApi(db, { demo: true });
}
function persist() {
  loadedVersion = Date.now();
  localStorage.setItem(KEY, JSON.stringify({ v: loadedVersion, db: toB64(db.raw.export()) }));
}
open();

window.__demoSetHandler(async (path, q, init) => {
  // Ander tabblad heeft iets gewijzigd? Opnieuw inladen.
  const saved = localStorage.getItem(KEY);
  if (!saved || JSON.parse(saved).v !== loadedVersion) open();

  const method = (init.method || 'GET').toUpperCase();
  let body = {};
  try { body = init.body ? JSON.parse(init.body) : {}; } catch { body = null; }
  let r;
  if (body === null) r = { status: 400, body: { error: 'Ongeldige JSON' } };
  else if (path === 'admin/me') r = { status: 200, body: { logged_in: true } };
  else if (path === 'admin/login' || path === 'admin/logout') r = { status: 200, body: { ok: true } };
  else {
    try {
      r = api.handle(method, path, q, body, { admin: true, base: new URL('..', import.meta.url).href, actor: (() => { try { return decodeURIComponent(init.headers?.['X-Actor'] || ''); } catch { return ''; } })() });
    } catch (e) {
      console.error(e);
      r = { status: 500, body: { error: 'Er ging iets mis in de demo' } };
    }
    if (method !== 'GET' && r.status < 400) persist();
  }
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
});
