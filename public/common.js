// Gedeelde helpers voor klant- en salonpagina's
// Taal van de site: 'nl' of 'en' (knop NL/EN bovenaan, onthouden in deze browser).
// Zonder keuze: Nederlands als de browser Nederlands kent, anders Engels.
const LANG = (() => {
  let l = null;
  // ?lang=en in de link (bv. vanuit de inbouwcode) gaat voor
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'nl' || q === 'en') { try { localStorage.setItem('lang', q); } catch { /* privé-modus */ } return q; }
  try { l = localStorage.getItem('lang'); } catch { /* privé-modus */ }
  if (l === 'nl' || l === 'en') return l;
  const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'nl'];
  return langs.some((x) => /^nl/i.test(x)) ? 'nl' : 'en';
})();
document.documentElement.lang = LANG;
const EN = LANG === 'en';
const DAYS = EN ? ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] : ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const DAYS_SHORT = EN ? ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] : ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const MONTHS = EN ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  : ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const MONTHS_SHORT = MONTHS.map((m) => (EN ? m.slice(0, 3) : m === 'maart' ? 'mrt' : m.slice(0, 3)));
/** Maandag eerst, voor kalenders */
const DOW_MON = [1, 2, 3, 4, 5, 6, 0].map((d) => DAYS_SHORT[d]);

const euro = (cents) =>
  new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format((cents || 0) / 100);

const duration = (min) => {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} ${EN ? 'h' : 'uur'}${m ? ` ${m} min` : ''}` : `${m} min`;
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

// ---------- Vertalen naar het Engels ----------
// De pagina's zijn in het Nederlands geschreven. In het Engels vertaalt deze laag alle teksten op de
// pagina (ook wat later wordt toegevoegd), vragen (confirm/alert/prompt) en meldingen van de server,
// met de tabel in i18n-en.js. Zinnen met namen, getallen of datums gaan via patronen: "Bon {0}" → "Receipt {0}".
const I18N = { exact: new Map(), pre: new Map(), post: new Map(), loose: [], cache: new Map() };
const i18nNorm = (s) => s.replace(/\s+/g, ' ').trim();
function i18nLoad(dict) {
  const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [nl, en] of Object.entries(dict)) {
    if (en == null) continue;
    const k = i18nNorm(nl);
    if (!/\{\d+\}/.test(k)) { I18N.exact.set(k, en); continue; }
    // Plaatshouders mogen leeg zijn; een spatie vóór een plaatshouder aan het eind (of erna aan het begin) is dan ook weg
    let src = k.split(/(\{\d+\})/).map((p) => (/^\{\d+\}$/.test(p) ? '(.*?)' : escRe(p))).join('');
    src = src.replace(/ \(\.\*\?\)$/, '(?: (.*?))?').replace(/^\(\.\*\?\) /, '(?:(.*?) )?');
    const re = new RegExp('^' + src + '$', 's');
    const lit = k.replace(/\{\d+\}/g, '').trim();
    // weak: weinig vaste tekst (bv. "{0} om {1}"); dan mogen de stukken geen losse Nederlandse zinsdelen zijn
    const entry = { re, en, len: lit.length, weak: lit.split(/\s+/).filter((w) => /[a-zà-ÿ]{2}/i.test(w)).length < 2 };
    const head = k.match(/^[^{\s]+(?= )/), tail = k.match(/(?<= )[^}\s]+$/);
    if (head && !k.startsWith('{')) (I18N.pre.get(head[0]) || I18N.pre.set(head[0], []).get(head[0])).push(entry);
    else if (tail) (I18N.post.get(tail[0]) || I18N.post.set(tail[0], []).get(tail[0])).push(entry);
    else I18N.loose.push(entry);
  }
  // Specifiekste patronen (meeste vaste tekst) eerst
  const bySize = (a, b) => b.len - a.len;
  for (const m of [I18N.pre, I18N.post]) for (const list of m.values()) list.sort(bySize);
  I18N.loose.sort(bySize);
}
const I18N_STOP = /(^|\s)(de|het|een|en|te|om|op|bij|je|jouw|zelf|voor|met|naar|niet|of|is|van|dan|als|wordt|kan|kun|zijn|heeft|door|aan|uit|nog|ook|er|die|dat|wat|wie|hoe)(\s|$)/i;
function i18nCore(c, depth = 0) {
  if (I18N.cache.has(c)) return I18N.cache.get(c);
  let out = I18N.exact.get(c);
  if (out == null && depth < 4) {
    const words = c.split(' ');
    const lists = [I18N.pre.get(words[0]), I18N.post.get(words[words.length - 1]), I18N.loose];
    outer: for (const list of lists) {
      if (!list) continue;
      for (const p of list) {
        const m = c.match(p.re);
        if (!m) continue;
        if (p.weak && m.slice(1).some((v) => I18N_STOP.test(v) && i18nCore(i18nNorm(v), depth + 1) == null)) continue;
        out = p.en.replace(/\{(\d+)\}/g, (ph, n, at, str) => {
          const v = m[Number(n) + 1] ?? '';
          // Nederlandse meervoudsuitgang achter een woord ("behandeling{1}" met "en") → Engelse "s"
          if (at > 0 && /[A-Za-z]/.test(str[at - 1]) && /^(en|n|nen|s|ken|ren|e|t|ak|ur|)$/.test(v)) return /^(|ak|ur|t)$/.test(v) ? '' : 's';
          const t = v.trim() ? i18nCore(i18nNorm(v), depth + 1) : null;
          return t ?? v;
        });
        break outer;
      }
    }
  }
  out = out ?? null;
  if (I18N.cache.size > 5000) I18N.cache.clear();
  I18N.cache.set(c, out);
  return out;
}
/** Vertaal een tekst (Nederlands → Engels); onbekende tekst blijft zoals hij is. */
function tr(s) {
  if (!EN || s == null) return s;
  s = String(s);
  const core = i18nNorm(s);
  if (!core || !/[A-Za-zÀ-ÿ]/.test(core)) return s;
  let t = i18nCore(core), pre = '', post = '';
  if (t == null) {
    // Losse leestekens ervoor of erna (". Wat niet …", "Bericht:") los vertalen
    const m = core.match(/^([.,;:·–—]\s*)?(.*?)(\s*[.,;:])?$/);
    if (m && (m[1] || m[3]) && m[2]) {
      for (const [a, b] of [[m[1] || '', ''], ['', m[3] || ''], [m[1] || '', m[3] || '']]) {
        const mid = core.slice(a.length, core.length - b.length);
        if (mid && (t = i18nCore(mid)) != null) { pre = a; post = b; break; }
      }
    }
  }
  // Niets te vertalen (alleen spaties anders, bv. "{0} no-show" met een lege {0}): laten zoals het is
  if (t == null || (pre + t + post).trim() === core.trim()) return s;
  return s.match(/^\s*/)[0] + pre + t + post + s.match(/\s*$/)[0];
}
const I18N_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const I18N_SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT']);
// Wat de vertaler zelf heeft neergezet: dat niet nog eens vertalen (anders kan een tekst eindeloos blijven veranderen)
const I18N_SET = new WeakMap();
function i18nText(n) {
  const p = n.parentElement;
  if (!p || I18N_SKIP.has(p.nodeName) || p.closest('[translate="no"], .notranslate, [contenteditable="true"]')) return;
  const v = n.nodeValue;
  if (I18N_SET.get(n) === v) return;
  const t = tr(v);
  if (t !== v) { I18N_SET.set(n, t); n.nodeValue = t; }
}
function i18nAttrs(el) {
  for (const a of I18N_ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    let done = I18N_SET.get(el);
    if (done?.[a] === v) continue;
    const t = tr(v);
    if (t !== v) { if (!done || typeof done !== 'object') I18N_SET.set(el, (done = {})); done[a] = t; el.setAttribute(a, t); }
  }
  if (el.nodeName === 'INPUT' && /^(button|submit)$/i.test(el.type) && el.value) { const t = tr(el.value); if (t !== el.value) el.value = t; }
}
function i18nTree(root) {
  if (root.nodeType === 3) return i18nText(root);
  if (root.nodeType !== 1 || I18N_SKIP.has(root.nodeName) && root.nodeName !== 'TEXTAREA') return;
  if (root.closest && root.closest('[translate="no"], .notranslate')) return;
  i18nAttrs(root);
  for (const el of root.querySelectorAll('[placeholder], [title], [aria-label], [alt], input[type=button], input[type=submit]')) i18nAttrs(el);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) i18nText(n);
}
if (EN) {
  document.documentElement.classList.add('i18n-wait');
  if (document.readyState === 'loading') document.write(`<script src="${APP_BASE}i18n-en.js"><\/script>`);
  // Vragen en meldingen in het Engels
  const oc = window.confirm, oa = window.alert, op = window.prompt;
  window.confirm = (m) => oc.call(window, tr(m));
  window.alert = (m) => oa.call(window, tr(m));
  window.prompt = (m, d) => op.call(window, tr(m), d);
}
/** Engelse namen en omschrijvingen van behandelingen (ingevuld bij Behandelingen) als vertaling toevoegen. */
function i18nServices(list) {
  const byId = new Map(list.map((x) => [x.id, x]));
  const set = (nl, en) => { if (nl && en && nl !== en) { I18N.exact.set(i18nNorm(nl), en); } };
  for (const x of list) {
    const parent = x.parent_id ? byId.get(x.parent_id) : null;
    set(x.description, x.description_en);
    if (parent) {
      const vNl = x.variant_name || x.name.split(' · ').pop();
      set(vNl, x.name_en);
      set(x.name, `${parent.name_en || parent.name} · ${x.name_en || vNl}`);
    } else set(x.name, x.name_en);
  }
  I18N.cache.clear();
  if (document.body && I18N.exact.size) i18nTree(document.body);
}
/** Wordt aangeroepen door i18n-en.js zodra de tabel geladen is. */
function i18nReady(dict) {
  i18nLoad(dict);
  i18nTree(document.documentElement);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList') m.addedNodes.forEach(i18nTree);
      else if (m.type === 'characterData') i18nText(m.target);
      else if (m.type === 'attributes') i18nAttrs(m.target);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: I18N_ATTRS });
  const show = () => document.documentElement.classList.remove('i18n-wait');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { i18nTree(document.documentElement); show(); });
  else show();
}
setTimeout(() => document.documentElement.classList.remove('i18n-wait'), 2500); // nooit blijven hangen

// ---------- Knop NL / EN (naast de knop licht/donker) ----------
(function () {
  const init = () => document.querySelectorAll('[data-theme-toggle]').forEach((t) => {
    if (t.previousElementSibling?.classList.contains('lang-toggle')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lang-toggle notranslate';
    b.textContent = EN ? 'NL' : 'EN';
    b.title = EN ? 'Nederlands' : 'English';
    b.setAttribute('aria-label', b.title);
    b.onclick = () => {
      try { localStorage.setItem('lang', EN ? 'nl' : 'en'); } catch { /* privé-modus */ }
      location.reload();
    };
    t.parentNode.insertBefore(b, t);
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

async function api(path, opts = {}) {
  const res = await fetch(new URL(path.replace(/^\//, ''), APP_BASE), {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(localStorage.getItem('actor') ? { 'X-Actor': encodeURIComponent(localStorage.getItem('actor')) } : {}), ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (EN && data && Array.isArray(data.services)) i18nServices(data.services);
  if (!res.ok) {
    const err = new Error(tr(data.error || `Fout ${res.status}`));
    err.status = res.status;
    if (data.code) err.code = data.code;
    throw err;
  }
  return data;
}

function openingHoursText(oh) {
  // Groepeer opeenvolgende dagen met dezelfde tijden, maandag eerst
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order
    .map((d) => `${DAYS_SHORT[d]} ${oh[d] ? `${oh[d].open}–${oh[d].close}` : (EN ? 'closed' : 'gesloten')}`)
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

// ---------- Ingebouwd in de website van de salon (embed.js) ----------
const EMBEDDED = (() => { try { return window.self !== window.top && !location.pathname.includes('/admin/'); } catch { return true; } })();
/**
 * Naar een andere site (betalen bij Mollie): niet in het kader, maar in het hele venster.
 * embed.js op de website van de salon doet dat; zonder embed.js een nieuw tabblad.
 */
function navigateTop(url) {
  if (!EMBEDDED) { location.href = url; return; }
  let done = false;
  const onAck = (e) => { if (e.data && e.data.kapsalon === 'ack' && e.data.url === url) done = true; };
  window.addEventListener('message', onAck);
  window.parent.postMessage({ kapsalon: 'navigate', url }, '*');
  setTimeout(() => {
    window.removeEventListener('message', onAck);
    if (done) return;
    if (!window.open(url, '_blank', 'noopener')) location.href = url;
  }, 600);
}
if (EMBEDDED) {
  (function () {
    const root = document.documentElement;
    root.classList.add('embedded');
    // Licht of donker zoals de website van de salon het vraagt (embed.js: data-theme)
    const p = new URLSearchParams(location.search).get('theme');
    try { if (p === 'light' || p === 'dark') sessionStorage.setItem('embed-theme', p); } catch {}
    let t = p; try { t = t || sessionStorage.getItem('embed-theme'); } catch {}
    if (t === 'light' || t === 'dark') root.dataset.theme = t;
    // Hoogte doorgeven, zodat het kader meegroeit en er geen tweede schuifbalk komt
    let last = 0;
    const send = () => {
      const h = Math.ceil(document.body ? document.body.scrollHeight : root.scrollHeight);
      if (h && Math.abs(h - last) > 2) { last = h; window.parent.postMessage({ kapsalon: 'height', height: h }, '*'); }
    };
    const start = () => {
      send();
      if (window.ResizeObserver) new ResizeObserver(send).observe(document.body);
      window.addEventListener('load', send);
      setInterval(send, 1000);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
    // Naar boven scrollen (volgende stap) moet de pagina van de salon doen
    const scrollTo = window.scrollTo.bind(window);
    window.scrollTo = function (a, b) {
      const top = typeof a === 'object' && a ? a.top : b;
      if (top === 0) window.parent.postMessage({ kapsalon: 'scrolltop' }, '*');
      return scrollTo(a, b);
    };
  })();
}
