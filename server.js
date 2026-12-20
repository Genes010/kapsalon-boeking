import fs from 'node:fs';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';

// .env inlezen als die er is (zonder extra pakket)
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

const isProd = process.env.NODE_ENV === 'production';
const password = process.env.ADMIN_PASSWORD || (isProd ? null : 'admin');
const secret = process.env.SESSION_SECRET || (isProd ? null : 'dev-secret');
if (!password || !secret) {
  console.error('Zet ADMIN_PASSWORD en SESSION_SECRET in productie.');
  process.exit(1);
}

const db = openDb();
const app = createApp(db, { password, secret });
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Kapsalon draait op http://localhost:${port}`);
  console.log(`Salon-agenda: http://localhost:${port}/admin${isProd ? '' : '  (wachtwoord: admin)'}`);
});
