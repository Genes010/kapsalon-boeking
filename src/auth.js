import crypto from 'node:crypto';

const COOKIE = 'salon_admin';
const MAX_AGE_S = 60 * 60 * 24 * 14; // 14 dagen ingelogd blijven

export function createAuth({ password, secret }) {
  const sign = (payload) =>
    crypto.createHmac('sha256', secret).update(payload).digest('base64url');

  const safeEqual = (a, b) => {
    const ba = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  };

  const readCookie = (req) => {
    const raw = req.headers.cookie || '';
    for (const part of raw.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === COOKIE) return decodeURIComponent(v.join('='));
    }
    return null;
  };

  const isLoggedIn = (req) => {
    const c = readCookie(req);
    if (!c) return false;
    const [exp, sig] = c.split('.');
    if (!exp || !sig || !safeEqual(sig, sign(exp))) return false;
    return Number(exp) > Date.now() / 1000;
  };

  return {
    checkPassword: (pw) => typeof pw === 'string' && safeEqual(pw, password),
    login(res, secure) {
      const exp = String(Math.floor(Date.now() / 1000) + MAX_AGE_S);
      const value = `${exp}.${sign(exp)}`;
      res.setHeader(
        'Set-Cookie',
        `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${secure ? '; Secure' : ''}`
      );
    },
    logout(res) {
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    },
    isLoggedIn,
    require: (req, res, next) =>
      isLoggedIn(req) ? next() : res.status(401).json({ error: 'Niet ingelogd' }),
  };
}
