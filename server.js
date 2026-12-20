import fs from 'node:fs';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';
import { channelsFromEnv, startNotifier } from './src/notify.js';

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
const channels = channelsFromEnv();
const app = createApp(db, { password, secret, channels });
startNotifier(db, { before: app.locals.queueReminders });
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Kapsalon draait op http://localhost:${port}`);
  console.log(`Salon-agenda: http://localhost:${port}/admin${isProd ? '' : '  (wachtwoord: admin)'}`);
  console.log(`Berichten automatisch versturen: e-mail ${channels.email ? 'aan' : 'uit (SMTP_HOST, MAIL_FROM)'}, WhatsApp ${channels.whatsapp ? 'aan' : 'uit (WHATSAPP_TOKEN, WHATSAPP_PHONE_ID)'}`);
console.log(`Online betalen (Mollie): ${process.env.MOLLIE_API_KEY ? (process.env.MOLLIE_API_KEY.startsWith('test_') ? 'aan (testmodus)' : 'aan') : 'uit (MOLLIE_API_KEY)'}`);
});
