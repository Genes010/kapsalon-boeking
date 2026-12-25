// Mails van het platform zelf (HaarHub): e-mailadres bevestigen bij aanmelden, proefperiode.
// In de huisstijl van het platform, met het logo uit brand/logo-mail.png. Gaat via de SMTP van de server.
import nodemailer from 'nodemailer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGO = path.join(ROOT, 'brand', 'logo-mail.png');
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** HTML en tekst van een platformmail. button: { label, url } */
export function platformMailParts({ hubName = 'HaarHub', body, button = null, footer = '' }) {
  const paras = String(body).split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const btn = button ? `<p style="margin:22px 0"><a href="${esc(button.url)}" style="display:inline-block;background:#5D60A8;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">${esc(button.label)}</a></p>
<p style="margin:0 0 14px;font-size:13px;color:#6b6d85">Werkt de knop niet? Kopieer dan deze link:<br><a href="${esc(button.url)}" style="color:#5D60A8;word-break:break-all">${esc(button.url)}</a></p>` : '';
  const hasLogo = fs.existsSync(LOGO);
  const head = hasLogo
    ? `<img src="cid:logo@hub" alt="${esc(hubName)}" style="height:40px;display:block;margin:0 0 22px">`
    : `<div style="font-size:20px;font-weight:700;color:#33354D;margin:0 0 22px">${esc(hubName)}</div>`;
  return {
    text: `${body}${button ? `\n\n${button.label}: ${button.url}` : ''}\n\n${footer || hubName}`,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#F3F4F9;font-family:Arial,Helvetica,sans-serif;color:#33354D">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:28px 28px 18px">${head}<div style="font-size:15px;line-height:1.55">${paras}${btn}</div>
<div style="border-top:1px solid #e6e7f0;margin-top:22px;padding-top:12px;font-size:12px;color:#8a8ca3">${esc(footer || hubName)}</div></div></body></html>`,
    attachments: hasLogo ? [{ filename: 'logo.png', path: LOGO, cid: 'logo@hub' }] : [],
  };
}

/**
 * @returns {{ enabled: boolean, send: (m: { to, subject, body, button? }) => Promise<boolean> }}
 */
export function createPlatformMailer({ env = process.env, transport = null, log = console } = {}) {
  const enabled = !!(transport || (env.SMTP_HOST && env.MAIL_FROM));
  const hubName = env.HUB_NAME || 'HaarHub';
  let t = transport;
  const from = () => {
    const addr = String(env.MAIL_FROM || '').trim();
    return /</.test(addr) ? addr : `"${hubName.replace(/["\\\r\n]/g, '')}" <${addr}>`;
  };
  return {
    enabled,
    async send({ to, subject, body, button = null }) {
      if (!enabled) return false;
      if (!t) {
        const port = Number(env.SMTP_PORT) || 587;
        t = nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465,
          auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS || '' } : undefined });
      }
      try {
        await t.sendMail({ from: from(), to, subject, replyTo: env.HUB_CONTACT_EMAIL || undefined,
          ...platformMailParts({ hubName, body, button, footer: `${hubName}${env.PLATFORM_DOMAIN ? ` · ${env.PLATFORM_DOMAIN}` : ''}` }) });
        return true;
      } catch (e) {
        log.error(`Platformmail aan ${to} niet verstuurd: ${e.message}`);
        return false;
      }
    },
  };
}
