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
    headers: { 'Content-Type': 'application/json', ...(localStorage.getItem('actor') ? { 'X-Actor': encodeURIComponent(localStorage.getItem('actor')) } : {}), ...(opts.headers || {}) },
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

// ---------- Wisknop (×) in zoekvelden ----------
// Elk <input class="search"> of <input data-clear> krijgt rechts een kruisje dat de invoer leegmaakt,
// ook velden die later door JavaScript worden toegevoegd.
function addClearButton(input) {
  if (input.dataset.clearReady) return;
  input.dataset.clearReady = '1';
  const cs = getComputedStyle(input);
  const wrap = document.createElement('span');
  wrap.className = 'clear-wrap';
  if (cs.maxWidth !== 'none') wrap.style.maxWidth = cs.maxWidth;
  input.style.maxWidth = 'none';
  // In een kolom (flex-direction: column) niet in de hoogte laten groeien, anders zakt het kruisje onder het veld
  const pcs = input.parentNode.nodeType === 1 ? getComputedStyle(input.parentNode) : null;
  if (pcs && pcs.display.includes('flex') && pcs.flexDirection.startsWith('column')) wrap.style.flex = 'none';
  // Verplaatsen in de pagina haalt de cursor uit het veld: daarna terugzetten, met de selectie
  const hadFocus = document.activeElement === input;
  let sel = null;
  try { sel = hadFocus ? [input.selectionStart, input.selectionEnd] : null; } catch {}
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  if (hadFocus) {
    input.focus({ preventScroll: true });
    try { if (sel) input.setSelectionRange(sel[0], sel[1]); } catch {}
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'clear-x';
  btn.setAttribute('aria-label', 'Wissen');
  btn.title = 'Wissen';
  btn.tabIndex = -1;
  btn.textContent = '×';
  wrap.appendChild(btn);
  const sync = () => wrap.classList.toggle('has-value', input.value !== '');
  input.addEventListener('input', sync);
  input.addEventListener('change', sync);
  input.addEventListener('focus', sync);
  btn.addEventListener('pointerdown', (e) => e.preventDefault()); // focus in het veld houden
  btn.addEventListener('click', () => {
    input.value = '';
    sync();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (document.contains(input)) input.focus();
  });
  sync();
}
(function watchSearchFields() {
  const SEL = 'input.search, input[data-clear]';
  const scan = (root) => root.querySelectorAll && root.querySelectorAll(SEL).forEach(addClearButton);
  const start = () => {
    scan(document);
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches(SEL)) addClearButton(n); scan(n); }
    }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

// ---------- Licht / donker ----------
(function () {
  const root = document.documentElement;
  const label = (b) => {
    const dark = root.dataset.theme === 'dark';
    b.textContent = dark ? '☀' : '☾';
    b.title = dark ? 'Lichte modus' : 'Donkere modus';
    b.setAttribute('aria-label', b.title);
  };
  const init = () => document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
    label(b);
    b.addEventListener('click', () => {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', root.dataset.theme); } catch {}
      document.querySelectorAll('[data-theme-toggle]').forEach(label);
    });
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

/** Naam of logo van de salon bovenaan de pagina's voor klanten */
function setSalonHeader(info) {
  const h = document.getElementById('salon-name');
  if (!h) return;
  h.textContent = info.salon_name;
  if (info.logo) h.innerHTML = `<img class="site-logo" src="${esc(info.logo)}" alt="${esc(info.salon_name)}">`;
}
