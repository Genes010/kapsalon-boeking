// Gedeelde helpers voor klant- en salonpagina's
const DAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const DAYS_SHORT = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

const euro = (cents) =>
  new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format((cents || 0) / 100);

const duration = (min) => {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} uur${m ? ` ${m} min` : ''}` : `${m} min`;
};

const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtISO = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
const addDaysISO = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return fmtISO(d); };
const longDate = (s) => { const d = parseDate(s); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const toHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const initials = (name) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

// Basisadres van de app (map waar common.js staat), zodat de site ook in een submap werkt
const APP_BASE = new URL('.', document.currentScript.src).href;

async function api(path, opts = {}) {
  const res = await fetch(new URL(path.replace(/^\//, ''), APP_BASE), {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Fout ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function openingHoursText(oh) {
  // Groepeer opeenvolgende dagen met dezelfde tijden, maandag eerst
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order
    .map((d) => `${DAYS_SHORT[d]} ${oh[d] ? `${oh[d].open}–${oh[d].close}` : 'gesloten'}`)
    .join(' · ');
}
