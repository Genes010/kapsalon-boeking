import fs from 'node:fs';
import path from 'node:path';
import { buildApp, makeSalon } from './src/app.js';
import { channelsFromEnv, startNotifier } from './src/notify.js';
import { openPlatform } from './src/platform.js';
import { platformRoutes, salonRoutes } from './src/platform-routes.js';
import { startBackups } from './src/backup.js';
import { createHub } from './src/hub.js';
import { makeSealer, ownMailRoutes } from './src/own-mail.js';
import { createPlatformMailer } from './src/platform-mail.js';
import { startTrialMails } from './src/trial.js';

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
if (!secret) {
  console.error('Zet SESSION_SECRET in productie.');
  process.exit(1);
}

const channels = channelsFromEnv();
// Sleutel voor de wachtwoorden van eigen mailservers (los te zetten met MAIL_SECRET_KEY)
const sealer = makeSealer(process.env.MAIL_SECRET_KEY || secret);
const dataDir = path.dirname(process.env.DB_PATH || './data/salon.db');
const platform = openPlatform({
  dir: dataDir,
  legacyDb: process.env.DB_PATH || path.join(dataDir, 'salon.db'),
  domain: process.env.PLATFORM_DOMAIN || '',
  makeSalon: ({ row, db }) => {
    // Het oude salonwachtwoord (ADMIN_PASSWORD) geldt alleen voor de eerste salon, tot die accounts heeft
    const salon = makeSalon({
      slug: row.slug, db, channels,
      password: row.slug === 'salon' ? password : null,
    });
    salon.setMollieKey(row.mollie_key || (row.slug === 'salon' ? process.env.MOLLIE_API_KEY || '' : ''));
    salon.stop = startNotifier(db, { before: () => salon.api.queueReminders(), sealer });
    return salon;
  },
});
platform.openAll();
// Productie: er moet een manier zijn om binnen te komen
if (isProd && !process.env.ADMIN_PASSWORD && !process.env.PLATFORM_PASSWORD && !platform.get('salon')?.api.accounts.count()) {
  console.error('Zet ADMIN_PASSWORD (gedeeld salonwachtwoord, tot er accounts zijn) of PLATFORM_PASSWORD (platformbeheer).');
  process.exit(1);
}
const backups = startBackups(platform, { env: process.env });

const platformMailer = createPlatformMailer({ env: process.env });
const hub = createHub({ secret, platform, env: process.env, mailer: platformMailer });
startTrialMails(platform, platformMailer, {
  env: process.env,
  salonUrl: (row) => {
    const d = String(row.domains || '').split(/[\s,]+/).filter(Boolean)[0];
    return d ? `https://${d}/` : platform.rootDomain ? `https://${row.slug}.${platform.rootDomain}/` : '';
  },
});
const app = buildApp({
  resolve: (host) => platform.resolve(host),
  secret,
  extra: (a, helpers) => { hub.routes(a, helpers); platformRoutes(a, { ...helpers, platform, backups, env: process.env }); },
  salonExtra: (a, helpers) => { hub.salonRoutes(a, helpers); salonRoutes(a, { ...helpers, platform, backups }); ownMailRoutes(a, { ...helpers, sealer }); },
});
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  const salons = platform.list();
  console.log(`Kapsalon draait op http://localhost:${port} (${salons.length} salon${salons.length === 1 ? '' : 's'})`);
  console.log(`Salon-agenda: http://localhost:${port}/admin${isProd ? '' : '  (zonder accounts: wachtwoord admin)'}`);
  if (process.env.PLATFORM_PASSWORD) console.log(`Platformbeheer: http://localhost:${port}/platform/`);
  console.log(`Berichten automatisch versturen: e-mail ${channels.email ? 'aan' : 'uit (SMTP_HOST, MAIL_FROM)'}, WhatsApp ${channels.whatsapp ? 'aan' : 'uit (WHATSAPP_TOKEN, WHATSAPP_PHONE_ID)'}`);
  console.log(`Back-ups: ${backups.describe()}`);
});
