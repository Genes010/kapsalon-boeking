// Wachtwoorden veilig opslaan met scrypt (ingebouwd in Node). Alleen op de server.
import crypto from 'node:crypto';

const N = 16384, R = 8, P = 1, LEN = 32;

export const passwords = {
  hash(pw) {
    const salt = crypto.randomBytes(16);
    const h = crypto.scryptSync(String(pw), salt, LEN, { N, r: R, p: P });
    return `scrypt$${N}$${salt.toString('base64')}$${h.toString('base64')}`;
  },
  verify(pw, stored) {
    const [kind, n, salt, hash] = String(stored || '').split('$');
    // Zonder geldige hash toch rekenen, zodat een fout altijd even lang duurt
    const s = kind === 'scrypt' ? Buffer.from(salt, 'base64') : Buffer.alloc(16);
    const want = kind === 'scrypt' ? Buffer.from(hash, 'base64') : Buffer.alloc(LEN);
    const got = crypto.scryptSync(String(pw), s, LEN, { N: Number(n) || N, r: R, p: P });
    return kind === 'scrypt' && want.length === got.length && crypto.timingSafeEqual(want, got);
  },
};
