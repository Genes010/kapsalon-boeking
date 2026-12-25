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
/** Tekst op de knop voor een link, op grond van waar hij naartoe gaat. null: geen knop (bv. afmelden). */
export function linkLabel(url) {
  const u = String(url);
  if (/afmelden\.html/.test(u)) return null;
  if (/\/admin\/\?invite=/.test(u)) return 'Wachtwoord kiezen';
  if (/afspraak\.html/.test(u)) return 'Afspraak bekijken of verzetten';
  if (/betalen\.html|mollie\.com|checkout/.test(u)) return 'Nu betalen';
  if (/factuur\.html/.test(u)) return 'Factuur bekijken';
  if (/mijn-afspraken\.html/.test(u)) return 'Mijn afspraken';
  if (/[?&]wl=/.test(u)) return 'Deze plek boeken';
  if (/[?&]vip=/.test(u)) return 'Afspraak maken';
  if (/\/api\/hub\/verify/.test(u)) return 'E-mailadres bevestigen';
  return 'Openen';
}

/** Korte weergave van een link midden in een zin: adres zonder de lange code erachter */
const shortUrl = (u) => { try { const x = new URL(u); return `${x.host}${x.pathname === '/' ? '' : x.pathname}`; } catch { return u; } };

/**
 * Tekst → HTML. Een link op een eigen regel wordt een knop (met de link klein eronder voor als de knop
 * niet werkt); een link midden in een zin wordt een korte, klikbare tekst. Afmeldlinks blijven klein.
 */
export function bodyHtml(body, color = '#5D60A8') {
  const URL_RE = /(https?:\/\/[^\s<]+)/g;
  const button = (url) => {
    const href = escHtml(url), label = linkLabel(url);
    if (!label) return `<a href="${href}" style="color:#8a8ca3;font-size:13px">Afmelden</a>`;
    return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:14px 0 4px"><tr><td style="border-radius:10px;background:${color}">`
        + `<a href="${href}" style="display:inline-block;padding:12px 22px;color:#fff;text-decoration:none;font-weight:700;border-radius:10px">${escHtml(label)}</a></td></tr></table>`
        + `<div style="font-size:12px;color:#8a8ca3;margin:0 0 10px">Werkt de knop niet? Kopieer deze link: <a href="${href}" style="color:#8a8ca3;word-break:break-all">${href}</a></div>`;
  };
  return String(body).split('\n').map((line) => {
    const only = line.trim().match(/^(https?:\/\/\S+)$/);
    if (only) return button(only[1]);
    // 'Boeken kan hier: <link>' aan het eind van een regel: tekst, dan de knop
    const tail = line.match(/^(.*\S:)\s+(https?:\/\/\S+)$/);
    if (tail && linkLabel(tail[2])) return `${escHtml(tail[1])}<br>${button(tail[2])}`;
    // Link midden in een zin: de zin zonder de lange link, met de knop eronder
    const urls = (line.match(URL_RE) || []).filter((u) => linkLabel(u));
    if (urls.length) {
      const text = line.replace(URL_RE, (u) => (linkLabel(u) ? 'de knop hieronder' : u)).replace(/\s+([.,;!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
      return `${text ? `${escHtml(text)}<br>` : ''}${urls.map(button).join('')}`;
    }
    return escHtml(line).replace(URL_RE, (u) => {
      const raw = u.replace(/&amp;/g, '&');
      return linkLabel(raw) === null
        ? `<a href="${u}" style="color:#8a8ca3">afmelden</a>`
        : `<a href="${u}" style="color:${color};font-weight:600">${escHtml(shortUrl(raw))}</a>`;
    }) + '<br>';
  }).join('').replace(/(<br>)+$/, '');
}

/** Kleur van knoppen in mails: de eigen kleur van de salon als die donker genoeg is voor witte tekst, anders paars */
export function mailColor(settings = {}) {
  const c = String(settings.bar_color || '');
  const m = c.match(/^#([0-9a-f]{6})$/i);
  if (m) {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    if (0.2126 * r + 0.7152 * g + 0.0722 * b < 0.3) return c;
  }
  return '#5D60A8';
}

export function mailParts(body, settings) {
  const color = mailColor(settings);
  const html = bodyHtml(body, color);
  const logo = settings.logo && /^data:image\//.test(settings.logo) ? settings.logo : '';
  const head = logo
    ? `<img src="cid:logo@salon" alt="${escHtml(settings.salon_name)}" style="max-width:240px;max-height:80px;display:block;margin:0 0 20px">`
    : `<div style="font-size:20px;font-weight:700;margin:0 0 20px">${escHtml(settings.salon_name)}</div>`;
  const foot = [settings.salon_name, settings.address, settings.phone].filter(Boolean).map(escHtml).join(' · ');
  return {
    text: body,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#F3F4F9;font-family:Arial,Helvetica,sans-serif;color:#33354D">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:28px 28px 20px">${head}<div style="font-size:15px;line-height:1.55">${html}</div>
<div style="border-top:1px solid #eee;margin-top:24px;padding-top:12px;font-size:12px;color:#8a8ca3">${foot}</div></div></body></html>`,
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
