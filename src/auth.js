// Inlogcookie van de salonkant: ondertekend, met salon, account en wachtwoordversie.
// Account 0 = ingelogd met het oude gedeelde salonwachtwoord (alleen zolang er geen accounts zijn).
import crypto from 'node:crypto';

const COOKIE = 'salon_admin';
const MAX_AGE_S = 60 * 60 * 24 * 14; // 14 dagen ingelogd blijven

export function createAuth({ secret, cookie = COOKIE }) {
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const safeEqual = (a, b) => {
    const ba = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  };
  const readCookie = (req) => {
    for (const part of (req.headers.cookie || '').split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === cookie) { try { return decodeURIComponent(v.join('=')); } catch { return null; } }
    }
    return null;
  };
  return {
    safeEqual,
    /** { slug, uid, ver } of null */
    read(req) {
      const c = readCookie(req);
      if (!c) return null;
      const parts = c.split('.');
      if (parts.length !== 6 && parts.length !== 5) return null; // 5: cookies van vóór december 2026
      const sig = parts.pop();
      const [slug, uid, ver, exp] = parts;
      if (!safeEqual(sig, sign(parts.join('.')))) return null;
      if (Number(exp) <= Date.now() / 1000) return null;
      return { slug, uid: Number(uid), ver: Number(ver), exp: Number(exp), sig };
    },
    issue(res, { slug, uid, ver }, secure) {
      const exp = String(Math.floor(Date.now() / 1000) + MAX_AGE_S);
      // Met een willekeurig stukje: elke inlog is een eigen sessie, los uit te loggen
      const payload = `${slug}.${uid}.${ver}.${exp}.${crypto.randomBytes(9).toString('base64url')}`;
      res.setHeader('Set-Cookie',
        `${cookie}=${encodeURIComponent(`${payload}.${sign(payload)}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${secure ? '; Secure' : ''}`);
    },
    clear(res) {
      res.setHeader('Set-Cookie', `${cookie}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    },
  };
}

/** Eenvoudige rem op raden: na 10 fouten binnen 15 minuten even blokkeren */
export function createLimiter({ max = 10, windowMs = 15 * 60_000 } = {}) {
  const hits = new Map();
  const clean = (now) => { for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k); };
  return {
    blocked(key) {
      const now = Date.now();
      if (hits.size > 5000) clean(now);
      const h = hits.get(key);
      return !!h && now - h.start <= windowMs && h.n >= max;
    },
    fail(key) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || now - h.start > windowMs) hits.set(key, { start: now, n: 1 });
      else h.n++;
    },
    reset(key) { hits.delete(key); },
  };
}

/** Uitgelogde sessies per database: een gekopieerde cookie werkt na uitloggen niet meer */
export const sessions = {
  prepare: (db) => db.exec('CREATE TABLE IF NOT EXISTS revoked_sessions (sig TEXT PRIMARY KEY, exp INTEGER NOT NULL)'),
  isRevoked: (db, c) => !!db.prepare('SELECT 1 FROM revoked_sessions WHERE sig = ?').get(c.sig),
  revoke(db, c) {
    db.prepare('DELETE FROM revoked_sessions WHERE exp <= ?').run(Math.floor(Date.now() / 1000));
    db.prepare('INSERT OR IGNORE INTO revoked_sessions (sig, exp) VALUES (?, ?)').run(c.sig, c.exp);
  },
};
