// Berichten versturen die de API heeft klaargezet (tabel messages, status 'pending'):
// e-mail via SMTP en WhatsApp via de WhatsApp Business Cloud API van Meta.
// Alleen op de server; zonder instellingen blijft alles 'handmatig' (de salon verstuurt zelf).
import nodemailer from 'nodemailer';
import { ownMailConfig, transportFor, setOwnMailStatus, friendlyError } from './own-mail.js';
import { localStamp } from './checkout.js';
import { getSettings } from './schema.js';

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

/** Afzender met de naam van de salon ervoor, als MAIL_FROM alleen een adres is */
export function fromFor(mailFrom, salonName) {
  const addr = String(mailFrom || '').trim();
  if (!addr || /</.test(addr) || !salonName) return addr;
  return `"${String(salonName).replace(/["\\\r\n]/g, '')}" <${addr}>`;
}

const escHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * E-mail als HTML met het logo van de salon bovenaan (als bijlage met cid, dat tonen ook Gmail en Outlook),
 * links klikbaar, en de gewone tekst ernaast voor mailprogramma's zonder HTML.
 */
export function mailParts(body, settings) {
  const html = escHtml(body)
    .replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" style="color:#a0624a">${u}</a>`)
    .replace(/\n/g, '<br>');
  const logo = settings.logo && /^data:image\//.test(settings.logo) ? settings.logo : '';
  const head = logo
    ? `<img src="cid:logo@salon" alt="${escHtml(settings.salon_name)}" style="max-width:240px;max-height:80px;display:block;margin:0 0 20px">`
    : `<div style="font-size:20px;font-weight:700;margin:0 0 20px">${escHtml(settings.salon_name)}</div>`;
  const foot = [settings.salon_name, settings.address, settings.phone].filter(Boolean).map(escHtml).join(' · ');
  return {
    text: body,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f2ee;font-family:Arial,Helvetica,sans-serif;color:#2b2420">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:28px 28px 20px">${head}<div style="font-size:15px;line-height:1.55">${html}</div>
<div style="border-top:1px solid #eee;margin-top:24px;padding-top:12px;font-size:12px;color:#8a7f78">${foot}</div></div></body></html>`,
    attachments: logo ? [{ filename: 'logo.png', path: logo, cid: 'logo@salon' }] : [],
  };
}

/**
 * Verstuur alles wat klaarstaat. Mislukt het, dan nog een paar keer opnieuw; daarna 'failed' (zichtbaar in de agenda).
 * @returns {Promise<number>} aantal verstuurd
 */
export async function sendPending(db, { env = process.env, fetchFn = fetch, transport = null, sealer = null, ownTransport = null, log = console } = {}) {
  const ch = channelsFromEnv(env);
  const own = sealer ? ownMailConfig(db, sealer) : null;
  let ownBroken = false;
  const rows = db.prepare("SELECT * FROM messages WHERE status = 'pending' AND attempts < 5 ORDER BY id LIMIT 20").all();
  let sent = 0;
  for (const m of rows) {
    try {
      if (!ch[m.channel] && !(m.channel === 'email' && own)) throw new Error('Kanaal niet ingesteld');
      if (m.channel === 'email') {
        const st = getSettings(db);
        const content = { to: m.to_addr, subject: m.subject, ...mailParts(m.body, st) };
        let viaOwn = false;
        if (own && !ownBroken) {
          // Eigen mailserver van de salon; lukt dat niet, dan via het platform (de salon ziet een melding)
          try {
            await (ownTransport || (ownTransport = transportFor(own))).sendMail({
              from: fromFor(own.from_addr, st.salon_name),
              replyTo: st.salon_email && st.salon_email !== own.from_addr ? st.salon_email : undefined, ...content,
            });
            viaOwn = true;
          } catch (e) {
            ownBroken = true;
            setOwnMailStatus(db, 'fout', friendlyError(e));
            log.error(`Eigen mailserver werkt niet (${own.host}): ${e.message}`);
            if (!ch.email) throw e;
          }
        }
        if (!viaOwn) {
          await (transport || (transport = mailer(env))).sendMail({
            from: fromFor(env.MAIL_FROM, st.salon_name), replyTo: st.salon_email || undefined, ...content,
          });
        }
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
  // Weer gelukt na een fout: melding weg
  if (own && !ownBroken && sent) {
    const r = db.prepare('SELECT status FROM own_mail WHERE id = 1').get();
    if (r && r.status !== 'ok') setOwnMailStatus(db, 'ok');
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
