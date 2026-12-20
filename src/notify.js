// Berichten versturen die de API heeft klaargezet (tabel messages, status 'pending'):
// e-mail via SMTP en WhatsApp via de WhatsApp Business Cloud API van Meta.
// Alleen op de server; zonder instellingen blijft alles 'handmatig' (de salon verstuurt zelf).
import nodemailer from 'nodemailer';
import { localStamp } from './checkout.js';

/** Welke kanalen zijn ingesteld (omgevingsvariabelen) */
export function channelsFromEnv(env = process.env) {
  return {
    email: !!(env.SMTP_HOST && env.MAIL_FROM),
    whatsapp: !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID),
  };
}

function mailer(env) {
  const port = Number(env.SMTP_PORT) || 587;
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS || '' } : undefined,
  });
}

async function sendWhatsApp(env, to, text, fetchFn) {
  // Een bericht dat de salon begint, moet een door Meta goedgekeurd sjabloon zijn.
  // WHATSAPP_TEMPLATE: naam van een sjabloon met één tekstvariabele {{1}}; daarin komt het hele bericht.
  const flat = text.replace(/\s*\n+\s*/g, ' ').slice(0, 1000);
  const msg = env.WHATSAPP_TEMPLATE
    ? { type: 'template', template: { name: env.WHATSAPP_TEMPLATE, language: { code: env.WHATSAPP_LANG || 'nl' }, components: [{ type: 'body', parameters: [{ type: 'text', text: flat }] }] } }
    : { type: 'text', text: { body: text } };
  const res = await fetchFn(`https://graph.facebook.com/v21.0/${env.WHATSAPP_PHONE_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, ...msg }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message || `WhatsApp gaf fout ${res.status}`);
  }
}

/**
 * Verstuur alles wat klaarstaat. Mislukt het, dan nog een paar keer opnieuw; daarna 'failed' (zichtbaar in de agenda).
 * @returns {Promise<number>} aantal verstuurd
 */
export async function sendPending(db, { env = process.env, fetchFn = fetch, transport = null, log = console } = {}) {
  const ch = channelsFromEnv(env);
  const rows = db.prepare("SELECT * FROM messages WHERE status = 'pending' AND attempts < 5 ORDER BY id LIMIT 20").all();
  let sent = 0;
  for (const m of rows) {
    try {
      if (!ch[m.channel]) throw new Error('Kanaal niet ingesteld');
      if (m.channel === 'email') {
        await (transport || (transport = mailer(env))).sendMail({ from: env.MAIL_FROM, to: m.to_addr, subject: m.subject, text: m.body });
      } else {
        await sendWhatsApp(env, m.to_addr, m.body, fetchFn);
      }
      db.prepare("UPDATE messages SET status = 'sent', sent_at = ?, attempts = attempts + 1, error = '' WHERE id = ?").run(localStamp(), m.id);
      sent++;
    } catch (e) {
      const attempts = m.attempts + 1;
      db.prepare('UPDATE messages SET attempts = ?, error = ?, status = ? WHERE id = ?').run(attempts, String(e.message).slice(0, 300), attempts >= 5 || !ch[m.channel] ? 'failed' : 'pending', m.id);
      log.error(`Bericht ${m.id} (${m.channel}) niet verstuurd: ${e.message}`);
    }
  }
  return sent;
}

/** Elke 20 seconden kijken of er iets te versturen is */
export function startNotifier(db, opts = {}) {
  let busy = false;
  let lastBefore = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      // Herinneringen klaarzetten (hooguit eens per 5 minuten), daarna alles versturen wat klaarstaat
      if (opts.before && Date.now() - lastBefore > 5 * 60_000) { lastBefore = Date.now(); opts.before(); }
      await sendPending(db, opts);
    } catch (e) { console.error(e); } finally { busy = false; }
  };
  const t = setInterval(tick, opts.intervalMs || 20_000);
  t.unref?.();
  tick();
  return () => clearInterval(t);
}
