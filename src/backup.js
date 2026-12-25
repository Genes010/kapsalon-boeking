// Back-ups per salon: elke nacht een kopie van de database, ingepakt (gzip) en versleuteld (AES-256-GCM),
// lokaal bewaard en, als dat is ingesteld, ook naar externe opslag (S3, Cloudflare R2, Backblaze B2).
//
// Omgevingsvariabelen:
//   BACKUP_KEY            wachtwoordzin om back-ups te versleutelen (bewaar hem ook ergens anders!)
//   BACKUP_HOUR           uur van de nachtelijke back-up (standaard 3)
//   BACKUP_KEEP_LOCAL     aantal lokale kopieën per salon (standaard 14)
//   BACKUP_KEEP_DAYS      dagen dat externe kopieën bewaard blijven (standaard 30; de eerste van elke maand 1 jaar)
//   BACKUP_S3_ENDPOINT    bv. https://<account>.r2.cloudflarestorage.com of https://s3.eu-central-003.backblazeb2.com
//   BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY, BACKUP_S3_SECRET_KEY, BACKUP_S3_REGION (R2: auto), BACKUP_S3_PREFIX
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { s3Client } from './s3.js';
import { nowLocal } from './availability.js';

const MAGIC = Buffer.from('KSB1');
const NAME_RE = /^[a-z0-9-]+-\d{8}-\d{6}(-[a-z]+)?\.db\.gz(\.enc)?$/;

export function backupConfig(env = process.env) {
  const s3 = env.BACKUP_S3_ENDPOINT && env.BACKUP_S3_BUCKET && env.BACKUP_S3_ACCESS_KEY && env.BACKUP_S3_SECRET_KEY
    ? { endpoint: env.BACKUP_S3_ENDPOINT, bucket: env.BACKUP_S3_BUCKET, accessKey: env.BACKUP_S3_ACCESS_KEY, secretKey: env.BACKUP_S3_SECRET_KEY, region: env.BACKUP_S3_REGION || 'auto' }
    : null;
  return {
    key: env.BACKUP_KEY ? crypto.scryptSync(String(env.BACKUP_KEY), 'kapsalon-backup-v1', 32) : null,
    hour: Math.min(Math.max(Number(env.BACKUP_HOUR ?? 3) || 0, 0), 23),
    keepLocal: Math.max(Number(env.BACKUP_KEEP_LOCAL) || 14, 2),
    keepDays: Math.max(Number(env.BACKUP_KEEP_DAYS) || 30, 2),
    prefix: String(env.BACKUP_S3_PREFIX || 'kapsalon').replace(/^\/+|\/+$/g, ''),
    s3,
  };
}

export function encrypt(buf, key) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, body, c.getAuthTag()]);
}
export function decrypt(buf, key) {
  if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error('Dit is geen versleutelde back-up');
  if (!key) throw new Error('Deze back-up is versleuteld; zet BACKUP_KEY om hem te openen');
  const iv = buf.subarray(4, 16);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(buf.subarray(buf.length - 16));
  try { return Buffer.concat([d.update(buf.subarray(16, buf.length - 16)), d.final()]); } catch { throw new Error('Back-up kan niet worden ontsleuteld (andere BACKUP_KEY?)'); }
}

/** Bestand (gzip, eventueel versleuteld) terug naar de bytes van de database */
export function unpack(buf, key) {
  const raw = buf.subarray(0, 4).equals(MAGIC) ? decrypt(buf, key) : buf;
  const db = zlib.gunzipSync(raw);
  if (db.subarray(0, 15).toString() !== 'SQLite format 3') throw new Error('Dit is geen database-back-up');
  return db;
}

const stampName = (date = new Date()) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TZ_SALON || 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).reduce((o, x) => ({ ...o, [x.type]: x.value }), {});
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
};
const whenOf = (name) => {
  const m = name.match(/-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` : '';
};

/**
 * @param platform  uit openPlatform (list, get, reopen)
 */
export function startBackups(platform, { env = process.env, dir = null, fetchFn = globalThis.fetch, now = () => nowLocal(), auto = true } = {}) {
  const cfg = backupConfig(env);
  const root = dir || path.join(platform.dir || './data', 'backups');
  const remote = cfg.s3 ? s3Client({ ...cfg.s3, fetchFn }) : null;
  const status = new Map(); // slug -> { last_ok, last_error, last_error_at, remote_ok }
  const localDir = (slug) => path.join(root, slug);
  const remoteKey = (slug, name) => `${cfg.prefix}/${slug}/${name}`;
  const busy = new Set();

  function localList(slug) {
    const d = localDir(slug);
    if (!fs.existsSync(d)) return [];
    return fs.readdirSync(d).filter((n) => NAME_RE.test(n)).sort().reverse()
      .map((name) => ({ name, size: fs.statSync(path.join(d, name)).size, at: whenOf(name), local: true, remote: false }));
  }

  /** Nu een back-up maken. kind: '' (gewoon) of 'voorterugzetten' */
  async function run(slug, kind = '') {
    const salon = platform.get(slug);
    if (!salon) throw new Error('Salon niet gevonden');
    if (busy.has(slug)) throw new Error('Er loopt al een back-up voor deze salon');
    busy.add(slug);
    const st = status.get(slug) || {};
    try {
      fs.mkdirSync(localDir(slug), { recursive: true });
      const tmp = path.join(localDir(slug), `.tmp-${process.pid}-${Date.now()}.db`);
      try {
        salon.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); // samenhangende kopie, ook terwijl de salon werkt
        let buf = zlib.gzipSync(fs.readFileSync(tmp), { level: 9 });
        if (cfg.key) buf = encrypt(buf, cfg.key);
        const name = `${slug}-${stampName()}${kind ? `-${kind}` : ''}.db.gz${cfg.key ? '.enc' : ''}`;
        fs.writeFileSync(path.join(localDir(slug), name), buf);
        // Oude lokale kopieën opruimen
        for (const old of localList(slug).slice(cfg.keepLocal)) fs.rmSync(path.join(localDir(slug), old.name), { force: true });
        let remoteOk = null;
        if (remote) {
          try {
            await remote.put(remoteKey(slug, name), buf);
            remoteOk = true;
            await pruneRemote(slug).catch(() => {});
          } catch (e) {
            remoteOk = false;
            st.last_error = `Kopie naar externe opslag mislukt: ${e.message}`;
            st.last_error_at = new Date().toISOString();
          }
        }
        st.last_ok = whenOf(name); // lokale tijd van de salon, zoals in de bestandsnaam
        st.last_name = name;
        st.remote_ok = remoteOk;
        if (remoteOk !== false) { st.last_error = ''; st.last_error_at = ''; }
        status.set(slug, st);
        return { name, size: buf.length, remote: remoteOk };
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    } catch (e) {
      st.last_error = e.message;
      st.last_error_at = new Date().toISOString();
      status.set(slug, st);
      throw e;
    } finally {
      busy.delete(slug);
    }
  }

  /** Externe kopieën: laatste keepDays dagen, en de eerste van elke maand een jaar lang */
  async function pruneRemote(slug) {
    const items = await remote.list(`${cfg.prefix}/${slug}/`);
    const today = new Date();
    const firstOfMonth = new Set();
    for (const it of items.sort((a, b) => (a.key < b.key ? -1 : 1))) {
      const at = whenOf(it.key);
      if (!at) continue;
      const age = (today - new Date(`${at.slice(0, 10)}T00:00:00Z`)) / 86_400_000;
      const month = at.slice(0, 7);
      const monthly = !firstOfMonth.has(month);
      if (monthly) firstOfMonth.add(month);
      if (age > cfg.keepDays && !(monthly && age <= 366)) await remote.del(it.key);
    }
  }

  async function list(slug) {
    const out = new Map(localList(slug).map((x) => [x.name, x]));
    let remoteError = '';
    if (remote) {
      try {
        for (const it of await remote.list(`${cfg.prefix}/${slug}/`)) {
          const name = it.key.split('/').pop();
          if (!NAME_RE.test(name)) continue;
          const x = out.get(name) || { name, size: it.size, at: whenOf(name), local: false };
          x.remote = true;
          out.set(name, x);
        }
      } catch (e) { remoteError = e.message; }
    }
    return { items: [...out.values()].sort((a, b) => (a.name < b.name ? 1 : -1)), remote_error: remoteError };
  }

  /** De bytes van een back-up (lokaal, anders extern), uitgepakt tot een databasebestand */
  async function read(slug, name) {
    if (!NAME_RE.test(name) || !name.startsWith(`${slug}-`)) throw new Error('Onbekende back-up');
    const file = path.join(localDir(slug), name);
    const buf = fs.existsSync(file) ? fs.readFileSync(file) : remote ? await remote.get(remoteKey(slug, name)) : null;
    if (!buf) throw new Error('Back-up niet gevonden');
    return unpack(buf, cfg.key);
  }

  /** Back-up terugzetten. Eerst wordt de huidige stand zelf nog bewaard. */
  async function restore(slug, { name = null, bytes = null } = {}) {
    const dbBytes = bytes ? unpack(bytes, cfg.key) : await read(slug, name);
    // Controleren of het een gezonde database is
    const check = path.join(localDir(slug), `.check-${Date.now()}.db`);
    fs.mkdirSync(localDir(slug), { recursive: true });
    fs.writeFileSync(check, dbBytes);
    try {
      const t = new DatabaseSync(check);
      const ok = t.prepare('PRAGMA integrity_check').get();
      const hasTables = t.prepare("SELECT 1 FROM sqlite_master WHERE name = 'appointments'").get();
      t.close();
      if (Object.values(ok || {})[0] !== 'ok' || !hasTables) throw new Error('De back-up is beschadigd of hoort niet bij deze app');
      const safety = await run(slug, 'voorterugzetten');
      platform.reopen(slug, (r) => {
        for (const ext of ['-wal', '-shm']) fs.rmSync(r.db_file + ext, { force: true });
        fs.copyFileSync(check, r.db_file);
      });
      return { ok: true, safety: safety.name };
    } finally {
      fs.rmSync(check, { force: true });
    }
  }

  /** Wat zit er in een back-up: aantallen, om de juiste te kiezen voor het terugzetten */
  async function peek(slug, name) {
    const dbBytes = await read(slug, name);
    const check = path.join(localDir(slug), `.peek-${Date.now()}.db`);
    fs.mkdirSync(localDir(slug), { recursive: true });
    fs.writeFileSync(check, dbBytes);
    try {
      const t = new DatabaseSync(check);
      const n = (sql) => { try { return t.prepare(sql).get().n; } catch { return null; } };
      const out = {
        accounts: n('SELECT COUNT(*) AS n FROM users WHERE active = 1'), customers: n('SELECT COUNT(*) AS n FROM customers'),
        appointments: n('SELECT COUNT(*) AS n FROM appointments'), services: n('SELECT COUNT(*) AS n FROM services WHERE archived = 0 OR archived IS NULL') ?? n('SELECT COUNT(*) AS n FROM services'),
        products: n('SELECT COUNT(*) AS n FROM products'), sales: n('SELECT COUNT(*) AS n FROM sales'),
      };
      t.close();
      return out;
    } finally { fs.rmSync(check, { force: true }); }
  }

  // Elke 10 minuten kijken: na BACKUP_HOUR nog geen back-up vandaag? Dan maken.
  const doneDay = new Map();
  async function tick() {
    const n = now();
    if (n.minutes < cfg.hour * 60) return;
    for (const r of platform.list()) {
      if (r.status !== 'active' || doneDay.get(r.slug) === n.date) continue;
      const today = n.date.replace(/-/g, '');
      if (localList(r.slug).some((x) => x.name.includes(`-${today}-`) && !x.name.includes('-voorterugzetten'))) { doneDay.set(r.slug, n.date); continue; }
      try { await run(r.slug); doneDay.set(r.slug, n.date); } catch (e) { console.error(`Back-up ${r.slug} mislukt: ${e.message}`); }
    }
  }
  let timer = null;
  if (auto) {
    timer = setInterval(() => tick().catch(() => {}), 10 * 60_000);
    timer.unref?.();
    setTimeout(() => tick().catch(() => {}), 30_000).unref?.();
  }

  return {
    run, list, read, restore, peek, tick,
    stop: () => timer && clearInterval(timer),
    status(slug) {
      const st = status.get(slug) || {};
      const last = localList(slug)[0];
      return {
        last_ok: st.last_ok || (last ? last.at : ''), last_name: st.last_name || last?.name || '',
        last_error: st.last_error || '', last_error_at: st.last_error_at || '', remote_ok: st.remote_ok ?? null,
        encrypted: !!cfg.key, remote: !!remote, remote_where: remote ? `${new URL(cfg.s3.endpoint).host}/${cfg.s3.bucket}` : '',
        hour: cfg.hour, keep_local: cfg.keepLocal, keep_days: cfg.keepDays,
      };
    },
    describe() {
      return `elke nacht om ${cfg.hour}:00, lokaal${remote ? ` en naar ${new URL(cfg.s3.endpoint).host}` : ' (geen externe opslag: zet BACKUP_S3_...)'}${cfg.key ? ', versleuteld' : ', NIET versleuteld (zet BACKUP_KEY)'}`;
    },
  };
}
