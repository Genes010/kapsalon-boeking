// Proefperiode en abonnement: herinneringen aan de eigenaar 7 dagen en 1 dag voor het einde, en een mail als het
// voorbij is. Elk uur bekeken; per salon wordt bijgehouden welke mail al verstuurd is (kolom reminded).
import { accessOf } from './platform.js';

const fmt = (iso) => (iso ? iso.split('-').reverse().join('-') : '');

export function trialMailsDue(platform, today) {
  const out = [];
  for (const row of platform.list()) {
    if (row.status !== 'active' || !['trial', 'paid'].includes(row.plan)) continue;
    const a = accessOf(row, today);
    if (!a.ends) continue;
    const key = a.expired ? '0' : a.days_left <= 1 ? '1' : a.days_left <= 7 ? '7' : '';
    if (!key) continue;
    const sent = String(row.reminded || '').split(',').filter(Boolean);
    if (sent.includes(key) || (key === '7' && sent.includes('1'))) continue;
    out.push({ row, key, access: a });
  }
  return out;
}

/** Eigenaren van een salon (e-mailadressen) */
function ownersOf(platform, row) {
  const s = platform.get(row.slug);
  const list = s ? s.db.prepare("SELECT email FROM users WHERE role = 'eigenaar' AND active = 1 AND email <> ''").all().map((u) => u.email) : [];
  if (row.owner_email && !list.includes(row.owner_email)) list.push(row.owner_email);
  return list;
}

export async function sendTrialMails(platform, mailer, { today = new Date().toISOString().slice(0, 10), env = process.env, salonUrl = () => '' } = {}) {
  if (!mailer?.enabled) return 0;
  const hub = env.HUB_NAME || 'HaarHub';
  const contact = env.HUB_CONTACT_EMAIL ? ` of mail naar ${env.HUB_CONTACT_EMAIL}` : '';
  let n = 0;
  for (const { row, key, access } of trialMailsDue(platform, today)) {
    const trial = row.plan === 'trial';
    const what = trial ? 'proefperiode' : 'abonnement';
    const url = salonUrl(row);
    const subject = key === '0' ? `Je ${what} van ${hub} is afgelopen` : `Je ${what} van ${hub} loopt ${key === '1' ? 'morgen' : `over ${access.days_left} dagen`} af`;
    const body = key === '0'
      ? `Je ${what} voor ${row.name} is afgelopen op ${fmt(access.ends)}. Je agenda staat nu op slot en klanten kunnen niet meer online boeken. Je gegevens blijven gewoon bewaard.\n\nWil je ${hub} blijven gebruiken? Antwoord op deze mail${contact}, dan zetten we je salon weer aan.`
      : `Je ${what} voor ${row.name} loopt af op ${fmt(access.ends)}. Daarna gaat je agenda op slot en kunnen klanten niet meer online boeken. Je gegevens blijven bewaard.\n\nWil je ${hub} blijven gebruiken? Antwoord op deze mail${contact}, dan regelen we het.`;
    let ok = false;
    for (const to of ownersOf(platform, row)) ok = (await mailer.send({ to, subject, body, button: url ? { label: 'Naar je agenda', url: `${url}admin/` } : null })) || ok;
    if (ok) {
      const sent = new Set(String(row.reminded || '').split(',').filter(Boolean));
      sent.add(key);
      platform.db.prepare('UPDATE salons SET reminded = ? WHERE slug = ?').run([...sent].join(','), row.slug);
      n++;
    }
  }
  return n;
}

export function startTrialMails(platform, mailer, opts = {}) {
  if (!mailer?.enabled) return () => {};
  const tick = () => sendTrialMails(platform, mailer, opts).catch((e) => console.error(`Proefperiode-mails: ${e.message}`));
  const first = setTimeout(tick, 60_000);
  const t = setInterval(tick, 60 * 60_000);
  return () => { clearTimeout(first); clearInterval(t); };
}
