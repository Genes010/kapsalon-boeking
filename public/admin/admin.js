// Salon-agenda: dag/weekoverzicht per medewerker, afspraken maken, verslepen en beheren
const PX_PER_MIN = 1.5;
const S = { boot: null, mode: 'day', date: null, staffFilter: '', appts: [], tab: 'agenda' };

// ---------- Opstart en inloggen ----------
async function start() {
  const invite = new URLSearchParams(location.search).get('invite');
  if (invite) return showInvite(invite);
  const me = await api('/api/admin/me');
  if (!me.logged_in) {
    showLogin(me.mode);
    if (new URLSearchParams(location.search).get('sso')) $('#login-msg').innerHTML = '<div class="msg err">Inloggen via de centrale inlogpagina is verlopen. Log hier opnieuw in.</div>';
    return;
  }
  if (location.search.includes('sso=')) history.replaceState(null, '', location.pathname);
  // Proefperiode of abonnement afgelopen: agenda op slot (de gegevens blijven)
  S.access = await api('/api/admin/access').catch(() => null);
  if (S.access?.expired) return showExpired(S.access, me.user);
  await loadBoot();
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  S.date = S.date || S.boot.today;
  const saved = JSON.parse(localStorage.getItem('agenda-view') || '{}');
  if (saved.mode) S.mode = saved.mode;
  if (saved.staffFilter !== undefined) S.staffFilter = saved.staffFilter;
  bindApp();
  applyRole();
  showOwnMailWarning();
  showTrialBar();
  renderStaffFilter();
  renderActor();
  syncToolbar();
  loadCalendar();
  if (!start.timer) {
    start.timer = setInterval(() => S.tab === 'agenda' && loadCalendar(true), 60_000); // vangnet
    // Wijzigingen (online geboekt, door de klant verzet of geannuleerd, op een ander apparaat) binnen een paar seconden tonen
    setInterval(checkChanges, 5000);
    document.addEventListener('visibilitychange', checkChanges);
    window.addEventListener('focus', checkChanges);
  }
}

async function checkChanges() {
  if (document.hidden || S.tab !== 'agenda' || S.dragActive || checkChanges.busy) return;
  checkChanges.busy = true;
  try {
    const { v } = await api('/api/admin/changes');
    if (S.changeV && v !== S.changeV) await loadCalendar(true);
    S.changeV = v;
  } catch { /* offline of uitgelogd: het vangnet en de volgende klik merken dat */ }
  checkChanges.busy = false;
}

async function loadBoot() {
  S.boot = await api('/api/admin/bootstrap');
  renderBrand();
  applyBarColor(S.boot.settings.bar_color);
  document.title = `Agenda – ${S.boot.settings.salon_name}`;
}

let bound = false;
function bindApp() {
  if (bound) return;
  bound = true;
  $$('.tabs [data-tab]').forEach((b) => b.addEventListener('click', () => { switchTab(b.dataset.tab); setMoreOpen(false); }));
  // Telefoon: menu onderin, met "Meer" voor de overige schermen
  $('#more-btn').addEventListener('click', (e) => { e.stopPropagation(); setMoreOpen(!document.body.classList.contains('more-open')); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#tabs-more')) setMoreOpen(false); });
  $('#tabs-more a').addEventListener('click', () => setMoreOpen(false));
  // Tabbladen in een schuifbare rij (telefoon): het gekozen tabblad schuift in beeld
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.seg button, .set-tabs button'); const row = b?.parentElement;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const r = b.getBoundingClientRect(), pr = row.getBoundingClientRect();
    if (r.left < pr.left + 24 || r.right > pr.right - 24) row.scrollBy({ left: r.left - pr.left - (pr.width - r.width) / 2, behavior: 'smooth' });
  });
  $('#today').onclick = () => { S.date = S.boot.today; syncToolbar(); loadCalendar(); };
  $('#prev').onclick = () => step(-1);
  $('#next').onclick = () => step(1);
  bindJump();
  $('#date-pick').onchange = (e) => { if (e.target.value) { S.date = e.target.value; syncToolbar(); loadCalendar(); } };
  $$('.seg [data-mode]').forEach((b) => b.addEventListener('click', () => { S.mode = b.dataset.mode; saveView(); syncToolbar(); loadCalendar(); }));
  $('#staff-filter').onchange = (e) => { S.staffFilter = e.target.value; saveView(); loadCalendar(); };
  $('#new-appt').onclick = () => {
    const staffId = Number(S.staffFilter) || workingStaff(S.date)[0]?.id || S.boot.staff[0]?.id;
    openAppt({ date: S.date, start: defaultStart(), staff_id: staffId });
  };
  $('#overlay').addEventListener('click', (e) => { if (e.target.id === 'overlay') closeModal(); });
  $('#modal-close').onclick = () => closeModal();
  // Pagina sluiten of herladen terwijl er nog iets niet is opgeslagen (bv. een factuur in de maak): de browser vraagt het eerst
  window.addEventListener('beforeunload', (e) => {
    if (!$('#overlay').classList.contains('hidden') && S.modalDirty?.()) { e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
    if (S.tab !== 'agenda' || !$('#overlay').classList.contains('hidden') || e.target.matches('input,textarea,select')) return;
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 't') $('#today').click();
  });
  $('#wl-btn').onclick = () => openWaitlist('list');
  $('#add-service').onclick = () => openService({});
  $('#svc-cats').onclick = openCategories;
  $$('#svc-seg [data-svcsub]').forEach((b) => (b.onclick = () => showSvcSub(b.dataset.svcsub)));
  $('#brk-new').onclick = () => openBreakGroup();
  $('#add-staff').onclick = () => openStaff({});
  $('#settings-form').onsubmit = saveSettings;
  $('#delay-btn').onclick = openDelay;
  bindKassa();
}

/** Eigen kleur van de menubalk (Instellingen, Uiterlijk); leeg = de standaardkleur. Bij een donkere kleur wordt de tekst wit. */
/** Naam van de salon in de balk; in de zijbalk (breed scherm) staat het logo erboven. */
function renderBrand() {
  const el = $('#brand'), s = S.boot.settings;
  el.replaceChildren();
  if (/^data:image\//.test(s.logo || '')) {
    const img = document.createElement('img');
    img.className = 'brand-logo';
    img.alt = '';
    img.src = s.logo;
    el.append(img);
  }
  const name = document.createElement('span');
  name.className = 'brand-name';
  name.textContent = s.salon_name;
  el.append(name);
}

/** Tekstkleur die leesbaar is op een gekleurd vlak */
function inkOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? '#1a2230' : '#fff';
}

function applyBarColor(hex) {
  const root = document.documentElement;
  const ok = /^#[0-9a-f]{6}$/i.test(hex || '');
  root.classList.toggle('ubar', ok);
  if (!ok) { root.classList.remove('ubar-dark'); root.style.removeProperty('--ubar'); return; }
  root.style.setProperty('--ubar', hex);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  root.classList.toggle('ubar-dark', 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.32);
}

const saveView = () => localStorage.setItem('agenda-view', JSON.stringify({ mode: S.mode, staffFilter: S.staffFilter }));

function setMoreOpen(open) {
  document.body.classList.toggle('more-open', open);
  $('#more-btn')?.setAttribute('aria-expanded', String(open));
}

function switchTab(tab) {
  S.tab = tab;
  $$('.tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $$('[data-view]').forEach((v) => v.classList.toggle('hidden', v.dataset.view !== tab));
  if (tab === 'agenda') loadCalendar();
  if (tab === 'kassa') showKassa();
  if (tab === 'producten') renderProducts();
  if (tab === 'klanten') loadCustomers();
  if (tab === 'behandelingen') showSvcSub(S.svcSub || 'lijst');
  if (tab === 'rooster') showRooster();
  if (tab === 'medewerkers') renderStaffTable();
  if (tab === 'rapportage') showReports();
  if (tab === 'instellingen') renderSettings();
}

function step(dir) {
  if (S.mode === 'month') {
    const d = parseDate(monthStart(S.date));
    d.setMonth(d.getMonth() + dir);
    S.date = fmtISO(d);
  } else S.date = addDaysISO(S.date, dir * (S.mode === 'week' ? 7 : 1));
  syncToolbar();
  loadCalendar();
}

function syncToolbar() {
  $$('.seg [data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === S.mode));
  $('#date-pick').value = S.date;
  if (S.mode === 'day') {
    $('#range-label').textContent = longDate(S.date);
  } else if (S.mode === 'month') {
    $('#range-label').textContent = monthLabel(S.date);
  } else {
    const from = weekStart(S.date), to = addDaysISO(from, 6);
    const f = parseDate(from), t = parseDate(to);
    $('#range-label').textContent = `${f.getDate()} ${f.getMonth() !== t.getMonth() ? MONTHS[f.getMonth()] + ' ' : ''}– ${t.getDate()} ${MONTHS[t.getMonth()]} ${t.getFullYear()}`;
  }
}

/** Wie werkt er: komt in de klantgeschiedenis (wie een afspraak maakte, verplaatste, ...) */
function renderActor() {
  const sel = $('#actor');
  const names = S.boot.staff.filter((s) => s.active).map((s) => s.name);
  // Met een eigen account: standaard de medewerker die bij het account hoort
  const mine = S.boot.staff.find((s) => s.id === S.boot.me?.staff_id)?.name || '';
  const cur = localStorage.getItem('actor') || mine;
  sel.innerHTML = `<option value="">Wie werkt er?</option>${[...new Set([...names, cur].filter(Boolean))].map((n) => `<option ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('')}`;
  sel.classList.toggle('unset', !cur);
  sel.onchange = () => { localStorage.setItem('actor', sel.value); sel.classList.toggle('unset', !sel.value); };
}

function renderStaffFilter() {
  const active = S.boot.staff.filter((s) => s.active);
  $('#staff-filter').innerHTML = `<option value="">Alle medewerkers</option>` +
    active.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  if (!active.some((s) => String(s.id) === S.staffFilter)) S.staffFilter = '';
  $('#staff-filter').value = S.staffFilter;
}

// ---------- Agenda ----------
const weekStart = (d) => { const wd = (parseDate(d).getDay() + 6) % 7; return addDaysISO(d, -wd); };
/** Rooster van de geladen agendaperiode: { [staffId]: { [datum]: {scheduled, work:[{start_min,end_min}], absences:[...]} } } */
const rosterDay = (s, date) => S.roster?.[s.id]?.[date] || null;
const worksOn = (s, date) => {
  const r = rosterDay(s, date);
  return r ? r.work.length > 0 : String(s.work_days).split(',').map(Number).includes(parseDate(date).getDay());
};
/** Afwezigheden voor het hele bedrijf op een datum (staan bij elke medewerker, dus één keer nemen) */
function companyAbsences(date) {
  const seen = new Map();
  for (const st of S.boot.staff) for (const a of rosterDay(st, date)?.absences || []) if (a.company) seen.set(a.id, a);
  return [...seen.values()];
}
const workingStaff = (date) => S.boot.staff.filter((s) => s.active && worksOn(s, date));
const staffById = (id) => S.boot.staff.find((s) => s.id === Number(id));
const hoursFor = (date) => S.boot.settings.opening_hours[parseDate(date).getDay()] || null;

function defaultStart() {
  const h = hoursFor(S.date);
  return h ? h.open : '09:00';
}

async function loadCalendar(quiet) {
  if (S.mode === 'month') return loadMonth(quiet);
  const from = S.mode === 'week' ? weekStart(S.date) : S.date;
  const days = S.mode === 'week' ? 7 : 1;
  try {
    const r = await api(`/api/admin/calendar?from=${from}&days=${days}`);
    S.appts = r.appointments;
    if (r.changes) S.changeV = r.changes; // stand van deze gegevens: alles daarna laat checkChanges opnieuw laden
    S.breaks = r.breaks || [];
    S.roster = r.roster || {};
    updateWlBadge(r.waitlist);
    renderCalendar(from, days);
  } catch (e) {
    if (e.status === 401) return location.reload();
    if (!quiet) toast(e.message);
  }
}

function columns(from, days) {
  if (S.mode === 'day') {
    // Wie ingeroosterd is (ook als die afwezig is, zodat je dat ziet) of afspraken heeft
    let list = S.boot.staff.filter((s) => s.active && (worksOn(s, from) || rosterDay(s, from)?.scheduled || S.appts.some((a) => a.staff_id === s.id)));
    if (S.staffFilter) list = S.boot.staff.filter((s) => String(s.id) === S.staffFilter);
    if (!list.length) list = S.boot.staff.filter((s) => s.active);
    return list.map((s) => ({ date: from, staff: s }));
  }
  const staff = S.staffFilter ? staffById(S.staffFilter) : null;
  return Array.from({ length: days }, (_, i) => ({ date: addDaysISO(from, i), staff }));
}

function visibleRange(cols) {
  let lo = 24 * 60, hi = 0;
  for (const h of Object.values(S.boot.settings.opening_hours)) {
    if (!h) continue;
    lo = Math.min(lo, toMin(h.open));
    hi = Math.max(hi, toMin(h.close));
  }
  for (const a of S.appts) { lo = Math.min(lo, a.start_min); hi = Math.max(hi, a.end_min); }
  for (const c of cols) {
    for (const st of c.staff ? [c.staff] : []) for (const w of rosterDay(st, c.date)?.work || []) { lo = Math.min(lo, w.start_min); hi = Math.max(hi, w.end_min); }
  }
  if (lo >= hi) { lo = 9 * 60; hi = 18 * 60; }
  lo = Math.max(0, Math.floor(lo / 60) * 60 - 60);
  hi = Math.min(24 * 60, Math.ceil(hi / 60) * 60 + 60);
  return { lo, hi };
}

/** Bezette blokken van een afspraak: zonder de inwerktijd (dan kan er een andere klant tussendoor). */
function apptBlocksOf(a) {
  if (!a.gap_min) return [[a.start_min, a.end_min]];
  const g1 = a.start_min + a.gap_start, g2 = g1 + a.gap_min;
  return [[a.start_min, g1], [g2, a.end_min]].filter(([x, y]) => y > x);
}

/** Overlappende afspraken naast elkaar zetten. Een afspraak in de inwerktijd van een ander mag eroverheen. */
function layoutLanes(list) {
  const sorted = [...list].sort((a, b) => a.start_min - b.start_min || b.end_min - a.end_min);
  const out = [];
  let cluster = [], clusterEnd = -1;
  const hit = (x, y) => apptBlocksOf(x).some(([s1, e1]) => apptBlocksOf(y).some(([s2, e2]) => s1 < e2 && s2 < e1));
  const flush = () => {
    const lanes = [];
    for (const a of cluster) {
      let lane = lanes.findIndex((occ) => !occ.some((x) => hit(x, a)));
      if (lane === -1) { lane = lanes.length; lanes.push([]); }
      lanes[lane].push(a);
      out.push({ a, lane });
    }
    for (const o of out.slice(out.length - cluster.length)) o.lanes = lanes.length;
    cluster = [];
  };
  for (const a of sorted) {
    if (a.start_min >= clusterEnd && cluster.length) flush();
    cluster.push(a);
    clusterEnd = Math.max(clusterEnd, a.end_min);
  }
  if (cluster.length) flush();
  return out;
}

function renderCalendar(from, days) {
  const cols = columns(from, days);
  const { lo, hi } = visibleRange(cols);
  const H = (hi - lo) * PX_PER_MIN;
  const minW = S.mode === 'day' ? 170 : 120;
  const cal = $('#calendar');
  const prevScroll = cal.scrollTop;
  const firstRender = !cal.firstChild || cal.dataset.key !== `${S.mode}`;
  cal.dataset.key = S.mode;

  const hourPx = 60 * PX_PER_MIN;
  const bg = `repeating-linear-gradient(to bottom, var(--grid1, #ebe4de) 0 1px, transparent 1px ${hourPx / 2}px, var(--grid2, #f5f1ed) ${hourPx / 2}px ${hourPx / 2 + 1}px, transparent ${hourPx / 2 + 1}px ${hourPx}px)`;
  const now = new Date();
  const todayISO = fmtISO(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  let html = `<div class="cal-grid" style="grid-template-columns:56px repeat(${cols.length}, minmax(${minW}px, 1fr)); grid-template-rows:auto ${H}px">`;
  html += '<div class="cal-corner"></div>';
  cols.forEach((c) => {
    const count = S.appts.filter((a) => matchCol(a, c) && a.customer_id).length;
    const title = S.mode === 'day'
      ? `<span class="dot" style="background:${esc(c.staff.color)}"></span>${esc(c.staff.name)}`
      : `${DAYS_SHORT[parseDate(c.date).getDay()]} ${parseDate(c.date).getDate()}`;
    const allDay = (c.staff ? rosterDay(c.staff, c.date)?.absences || [] : companyAbsences(c.date)).filter((a) => a.all_day);
    const flag = allDay.length ? `<span class="abs-flag">${esc(allDay.map((a) => a.description).join(', '))}</span>` : '';
    html += `<div class="cal-colhead ${c.date === todayISO && S.mode === 'week' ? 'today' : ''}">${title}<span class="count">${count || ''}</span>${flag}</div>`;
  });

  // Tijden-kolom
  html += `<div class="cal-times" style="height:${H}px">`;
  for (let m = lo + 60; m < hi; m += 60) html += `<div style="top:${(m - lo) * PX_PER_MIN}px">${toHHMM(m)}</div>`;
  html += '</div>';

  cols.forEach((c, ci) => {
    html += `<div class="cal-col" data-col="${ci}" style="height:${H}px; background-image:${bg}">`;
    // Gesloten / niet ingeroosterd
    const shade = (a, b) => { a = Math.max(a, lo); b = Math.min(b, hi); if (b > a) html += `<div class="closed" style="top:${(a - lo) * PX_PER_MIN}px;height:${(b - a) * PX_PER_MIN}px"></div>`; };
    const rd = c.staff ? rosterDay(c.staff, c.date) : null;
    let absList;
    if (rd) {
      // Per medewerker: alles buiten de werktijden (rooster min afwezigheid) is dicht
      let at = lo;
      for (const w of rd.work) { shade(at, w.start_min); at = Math.max(at, w.end_min); }
      shade(at, hi);
      absList = rd.absences;
    } else {
      const h = hoursFor(c.date);
      const off = c.staff && !worksOn(c.staff, c.date);
      absList = companyAbsences(c.date);
      if (!h || off) shade(lo, hi);
      else { shade(lo, toMin(h.open)); shade(toMin(h.close), hi); }
    }
    for (const a of absList) {
      const top = Math.max(a.start_min, lo), bot = Math.min(a.end_min, hi);
      if (bot <= top) continue;
      const cls = a.company ? 'company' : '';
      html += `<div class="absence ${cls}" style="top:${(top - lo) * PX_PER_MIN}px;height:${(bot - top) * PX_PER_MIN}px"></div>
        <span class="abs-lbl ${cls}" data-abs="${a.id}" style="top:${(top - lo) * PX_PER_MIN}px" title="Afwezigheid bewerken">${esc(a.description)}${a.all_day ? '' : ` ${toHHMM(a.start_min)}–${a.end_min >= 1440 ? '24:00' : toHHMM(a.end_min)}`}</span>`;
    }
    // Terugkerende pauzes
    for (const br of (S.breaks || []).filter((x) => x.date === c.date && (c.staff ? x.staff_id === c.staff.id : !S.staffFilter || x.staff_id === Number(S.staffFilter)))) {
      const top = Math.max(br.start_min, lo), bot = Math.min(br.end_min, hi);
      if (bot <= top) continue;
      const many = !c.staff && S.boot.staff.filter((s) => s.active).length > 1 && !S.staffFilter;
      html += `<div class="brk" data-brk="${br.id}" data-date="${br.date}" style="top:${(top - lo) * PX_PER_MIN}px;height:${Math.max((bot - top) * PX_PER_MIN - 1, 12)}px" title="Klik om te wijzigen">
        <span>☕ ${esc(br.label)} ${br.start}–${br.end}${many ? ` · ${esc(staffById(br.staff_id)?.name || '')}` : ''}${br.repeat !== 'none' ? ' 🔁' : ''}</span></div>`;
    }
    if (c.date === todayISO && nowMin > lo && nowMin < hi) html += `<div class="now-line" style="top:${(nowMin - lo) * PX_PER_MIN}px"></div>`;
    html += '<div class="hover-slot"></div>';

    for (const { a, lane, lanes } of layoutLanes(S.appts.filter((a) => matchCol(a, c)))) {
      const st = staffById(a.staff_id);
      const color = apptColor(a, st);
      const top = (a.start_min - lo) * PX_PER_MIN;
      const height = Math.max((a.end_min - a.start_min) * PX_PER_MIN - 2, 16);
      const w = 100 / lanes;
      const short = a.end_min - a.start_min <= 20;
      const block = !a.customer_id;
      const ns = a.status === 'no_show';
      const inner = S.appts.some((o) => o !== a && o.gap_min && matchCol(o, c) && a.start_min >= o.start_min + o.gap_start && a.end_min <= o.start_min + o.gap_start + o.gap_min);
      const badges = `${ns ? '<span class="badge ns">no-show</span>' : ''}${a.series_id ? '<span class="badge" title="Reeks">🔁</span>' : ''}${a.source === 'online' ? '<span class="badge">online</span>' : ''}${a.sale_id ? '<span class="badge paid">✓ betaald</span>' : ''}${!a.sale_id && a.deposit_status === 'paid' ? `<span class="badge dep" title="Aanbetaling online betaald">✓ ${euro(a.deposit_cents)} vooraf</span>` : ''}${a.deposit_status === 'open' ? `<span class="badge dep-open" title="Aanbetaling nog niet betaald; vervalt om ${(a.deposit_due || '').slice(11, 16)}">aanbetaling open</span>` : ''}`;
      const who = esc(a.customer_name || 'Geblokkeerd');
      const what = `${esc(a.service_name || a.notes || '')}${S.mode === 'week' && !S.staffFilter ? ` · ${esc(a.staff_name)}` : ''}`;
      const pos = `top:${top}px;height:${height}px;left:calc(${lane * w}% + 2px);width:calc(${w}% - ${inner ? 10 : 4}px);`;
      if (a.gap_min) {
        // Inwerktijd: twee delen met elk naam en tijden; de tijd ertussen is vrij (daar kun je klikken
        // voor een nieuwe afspraak). Een stippellijn in dezelfde kleur verbindt de twee delen.
        const g1 = a.start_min + a.gap_start, g2 = g1 + a.gap_min;
        const h1 = Math.max(a.gap_start * PX_PER_MIN - 2, 14), h2 = Math.max((a.end_min - g2) * PX_PER_MIN - 2, 14);
        const part = (cls, from, to, h, extra) => `<div class="part ${cls}" style="height:${h}px;${cls === 'p2' ? `top:${(g2 - a.start_min) * PX_PER_MIN}px;` : ''}background:${color}33;border-left-color:${color};--c:${color};--ct:${inkOn(color)}">
            ${h < 34
              ? `<div class="n"><span class="t${cls === 'p2' ? '2' : ''}">${toHHMM(from)}</span> ${who} <span class="part-no" style="background:${color}">${cls === 'p1' ? '1' : '2'}/2</span></div>`
              : `<div class="t${cls === 'p2' ? '2' : ''}">${toHHMM(from)}–${toHHMM(to)}<span class="part-no" style="background:${color}">${cls === 'p1' ? '1' : '2'}/2</span>${cls === 'p1' ? badges : ''}</div>
                 <div class="n">${who}</div><div class="s">${extra}</div>`}</div>`;
        html += `<div class="appt has-gap ${ns ? 'no-show' : ''} ${inner ? 'in-gap' : ''}" data-id="${a.id}" style="${pos}border-left-color:${color};--c:${color}">
          ${part('p1', a.start_min, g1, h1, what)}
          <div class="gap-link" style="top:${a.gap_start * PX_PER_MIN}px;height:${a.gap_min * PX_PER_MIN}px;border-color:${color}"><span style="color:${color}">⏳ inwerktijd ${a.gap_min} min</span></div>
          ${part('p2', g2, a.end_min, h2, `vervolg ${esc(a.service_name || '')}`)}
        </div>`;
        continue;
      }
      html += `<div class="appt ${block ? 'block' : ''} ${ns ? 'no-show' : ''} ${inner ? 'in-gap' : ''}" data-id="${a.id}"
        style="${pos}${inner ? `margin-left:6px;background:linear-gradient(${color}2a,${color}2a),var(--card);` : `background:${color}22;`}border-left-color:${color};--c:${color};--ct:${inkOn(color)}">
        ${short
          ? `<div class="n"><span class="t">${a.start}</span> ${ns ? '<span class="badge ns">no-show</span> ' : ''}${esc(a.customer_name || a.notes || 'Geblokkeerd')}</div>`
          : `<div class="t">${a.start}–${a.end}${badges}</div>
             <div class="n">${who}</div>
             <div class="s">${what}</div>`}
      </div>`;
    }
    html += '</div>';
  });
  html += '</div>';
  cal.innerHTML = html;

  if (firstRender) {
    const h = hoursFor(S.date);
    cal.scrollTop = Math.max(0, ((h ? toMin(h.open) : 9 * 60) - lo - 30) * PX_PER_MIN);
  } else cal.scrollTop = prevScroll;

  bindCalendar(cols, lo);
  if (S.planning) drawPlanSlots(cols, lo);
}

function matchCol(a, c) {
  return a.date === c.date && (!c.staff || a.staff_id === c.staff.id);
}

function bindCalendar(cols, lo) {
  const stepMin = Math.min(S.boot.settings.slot_step_min || 15, 15); // raster in de agenda, los van de tijdstappen online
  const minuteAt = (col, clientY) => {
    const r = col.getBoundingClientRect();
    return lo + Math.floor((clientY - r.top) / PX_PER_MIN / stepMin) * stepMin;
  };

  $$('#calendar .cal-col').forEach((col) => {
    const c = cols[Number(col.dataset.col)];
    const hover = $('.hover-slot', col);
    col.addEventListener('mousemove', (e) => {
      if ((e.target.closest('.appt') && !S.moving && !S.planning) || e.target.closest('.plan-slot')) { hover.style.display = 'none'; return; }
      hover.style.display = '';
      const m = minuteAt(col, e.clientY);
      const ghost = S.moving || S.planning;
      const len = S.moving ? S.moving.end_min - S.moving.start_min : S.planning ? S.planning.span : stepMin;
      hover.style.top = `${(m - lo) * PX_PER_MIN}px`;
      hover.style.height = `${len * PX_PER_MIN}px`;
      hover.classList.toggle('ghost', !!ghost);
      hover.textContent = ghost ? `${toHHMM(m)}–${toHHMM(m + len)} ${ghost.customer_name || ''}` : toHHMM(m);
    });
    col.addEventListener('click', (e) => {
      if (S.planning) {
        // Volgende afspraak plannen: een gemarkeerde tijd, of zelf een plek kiezen
        const slot = e.target.closest('.plan-slot');
        return planHere(c, slot ? Number(slot.dataset.min) : minuteAt(col, e.clientY));
      }
      if (S.moving) {
        // Verplaatsen: elke plek mag (ook over een andere afspraak heen; dan volgt de vraag of dat goed is)
        if (e.target.closest('.appt')?.dataset.id === String(S.moving.id)) return;
        return moveHere(c, minuteAt(col, e.clientY));
      }
      if (e.target.closest('.appt')) return;
      const brk = e.target.closest('.brk');
      if (brk) return openBreak(S.breaks.find((x) => x.id === Number(brk.dataset.brk) && x.date === brk.dataset.date));
      const lbl = e.target.closest('.abs-lbl');
      if (lbl) return openAbsenceById(Number(lbl.dataset.abs));
      const staffId = c.staff?.id || Number(S.staffFilter) || workingStaff(c.date)[0]?.id || S.boot.staff[0]?.id;
      openAppt({ date: c.date, start: toHHMM(minuteAt(col, e.clientY)), staff_id: staffId });
    });
  });

  $$('#calendar .appt').forEach((el) => {
    el.addEventListener('pointerdown', (e) => startDrag(e, el, cols, lo, stepMin));
  });
}

const HOLD_MS = 450; // zo lang vasthouden voordat je een afspraak op een aanraakscherm kunt slepen

function startDrag(e, el, cols, lo, stepMin) {
  if (e.button !== 0 || S.moving || S.planning) return;
  const a = S.appts.find((x) => x.id === Number(el.dataset.id));
  const startY = e.clientY, startX = e.clientX;
  const origTop = parseFloat(el.style.top);
  const colEls = $$('#calendar .cal-col');
  const origCol = el.parentElement;
  let dragging = false, targetCol = origCol, newStart = a.start_min;
  S.dragActive = true;
  // Aanraakscherm: vegen is scrollen. Slepen kan pas na even vasthouden (dan "komt de afspraak los"),
  // en bij loslaten volgt nog een vraag. Met de muis sleep je direct, zoals altijd.
  const touch = e.pointerType !== 'mouse';
  let armed = !touch, timer = 0;
  // Luisteren op het hele venster: een afspraak naar een andere kolom verplaatsen haalt de
  // pointer capture van het element weg, en dan stopte het slepen na één dag.
  if (!touch) e.preventDefault();
  const blockScroll = (te) => { if (armed && te.cancelable) te.preventDefault(); };
  if (touch) {
    timer = setTimeout(() => { armed = true; el.classList.add('drag-armed'); navigator.vibrate?.(15); }, HOLD_MS);
    el.addEventListener('touchmove', blockScroll, { passive: false });
  }
  const cleanup = () => {
    S.dragActive = false;
    clearTimeout(timer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    el.removeEventListener('touchmove', blockScroll);
    el.classList.remove('drag-armed');
  };

  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const dy = ev.clientY - startY, dx = ev.clientX - startX;
    if (!armed) { if (Math.hypot(dx, dy) > 8) cleanup(); return; } // de vinger scrolt: niets verplaatsen
    if (!dragging && Math.hypot(dx, dy) < 5) return;
    if (!dragging) {
      dragging = true;
      el.classList.add('dragging');
      el.style.left = '2px';
      el.style.width = 'calc(100% - 4px)';
    }
    const deltaMin = Math.round(dy / PX_PER_MIN / stepMin) * stepMin;
    newStart = Math.max(0, Math.min(24 * 60 - (a.end_min - a.start_min), a.start_min + deltaMin));
    const over = colEls.find((c) => { const r = c.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX < r.right; });
    if (over && over !== targetCol) { targetCol = over; over.appendChild(el); }
    el.style.top = `${(newStart - lo) * PX_PER_MIN}px`;
    const t = $('.t', el);
    if (a.gap_min) {
      const g1 = newStart + a.gap_start, g2 = g1 + a.gap_min;
      const t2 = $('.t2', el);
      if (t) t.firstChild.textContent = t.closest('.n') ? toHHMM(newStart) : `${toHHMM(newStart)}–${toHHMM(g1)}`;
      if (t2) t2.firstChild.textContent = t2.closest('.n') ? toHHMM(g2) : `${toHHMM(g2)}–${toHHMM(newStart + a.end_min - a.start_min)}`;
    } else if (t) t.textContent = `${toHHMM(newStart)}–${toHHMM(newStart + a.end_min - a.start_min)}`;
  };

  const up = async (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    cleanup();
    if (ev.type === 'pointercancel') return dragging ? loadCalendar() : undefined; // bv. de browser ging scrollen
    if (!dragging) return openAppt(a);
    const c = cols[Number(targetCol.dataset.col)];
    const patch = { date: c.date, start: toHHMM(newStart), staff_id: c.staff ? c.staff.id : a.staff_id };
    if (patch.date === a.date && newStart === a.start_min && patch.staff_id === a.staff_id) {
      el.style.top = `${origTop}px`;
      return loadCalendar();
    }
    if (touch) {
      const dur = a.end_min - a.start_min;
      const other = c.staff && c.staff.id !== a.staff_id;
      const q = `Afspraak naar deze tijd verplaatsen?\n\n${a.customer_name || 'Blokkade'}${a.service_name ? ` · ${a.service_name}` : ''}\nVan: ${longDate(a.date)} ${a.start}\nNaar: ${longDate(patch.date)} ${patch.start}–${toHHMM(newStart + dur)}${other ? `\nBij: ${c.staff.name} (was ${a.staff_name})` : ''}`;
      if (!confirm(q)) return loadCalendar();
    }
    try {
      await saveWithOverlap((allow) => api(`/api/admin/appointments/${a.id}`, { method: 'PUT', body: { ...patch, allow_overlap: allow } }));
      toast(`Verplaatst naar ${patch.start}${c.staff && c.staff.id !== a.staff_id ? ` bij ${c.staff.name}` : ''}`);
      askMovedMessage(a, patch);
    } catch (err) {
      if (err.message !== 'cancelled') toast(err.message);
    }
    loadCalendar();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/** Bij een overlap (409) vragen of het toch mag. */
async function saveWithOverlap(fn) {
  try {
    return await fn(false);
  } catch (e) {
    if (e.status === 409 && confirm(e.message)) return fn(true);
    if (e.status === 409) throw new Error('cancelled');
    throw e;
  }
}

// ---------- Afspraak-venster ----------
function openAppt(a) {
  // Bestaande afspraak met klant: eerst het overzicht (afspraakvenster.js); het formulier komt bij "Bewerken"
  if (a.id && a.customer_id && !a._edit) return openApptView(a);
  const isNew = !a.id;
  const slim = !!a._edit; // bewerken vanuit het overzicht: alleen het formulier
  const services = S.boot.services.filter((s) => ((s.active && !s.variant_count) || s.id === a.service_id));
  const staff = S.boot.staff.filter((s) => s.active || s.id === a.staff_id);
  const dur = a.end_min ? a.end_min - a.start_min : (services[0]?.duration_min || 30);
  const svcId = a.id || a.service_id ? a.service_id : null;
  const cust = a.customer_id ? { id: a.customer_id, name: a.customer_name, phone: a.phone, email: a.email, blocked: a.customer_blocked, blocked_reason: a.customer_blocked_reason } : null;

  openModal(isNew ? (a.from_waitlist ? 'Afspraak van de wachtlijst' : 'Nieuwe afspraak') : 'Afspraak', `
    <form id="appt-form" autocomplete="off">
      ${slim ? '<button type="button" class="linkish" id="appt-back" style="margin-bottom:.8rem">← Terug naar het overzicht</button>' : ''}
      <div class="cust-box" id="cust-box"></div>
      <label><span>Behandeling</span>
        <select name="service_id">
          <option value="">— Geen (blokkade / pauze) —</option>
          ${groupedServiceOptions(services, svcId ?? (isNew ? services[0]?.id : null))}
        </select></label>
      <label><span>Medewerker</span>
        <select name="staff_id">${staff.map((s) => `<option value="${s.id}" ${s.id === Number(a.staff_id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <div class="row2">
        <label><span>Datum</span><input type="date" name="date" value="${a.date}" required></label>
        <label><span>Begintijd</span><input type="time" name="start" value="${a.start}" step="300" required></label>
      </div>
      ${isNew ? '<div class="nf-line"><button type="button" class="linkish" id="nf-btn">⚡ Eerste vrije tijd zoeken</button></div><div id="nf-box" class="nf-box"></div>'
        : !a.sale_id && a.status === 'booked' ? '<div class="nf-line"><button type="button" class="linkish" id="appt-move">↔ Verplaatsen: kies een nieuwe plek in de agenda</button></div>' : ''}
      <div class="row2">
        <label><span>Duur (minuten)</span><input type="number" name="duration_min" min="5" max="720" step="5" value="${dur}"></label>
        <label><span>Eindtijd</span><input name="end" disabled></label>
      </div>
      <label class="check-inline"><input type="checkbox" name="has_gap"> Inwerktijd (de medewerker is dan vrij voor een andere klant)</label>
      <div class="row2 gap-fields hidden" id="appt-gap">
        <label><span>Inwerken begint na (min)</span><input type="number" name="gap_start" min="5" step="5"></label>
        <label><span>Inwerktijd (min)</span><input type="number" name="gap_min" min="5" step="5"></label>
      </div>
      <div class="meta-line hidden" id="appt-gap-info" style="margin:-.4rem 0 .9rem"></div>
      <label><span>Notitie</span><textarea name="notes" rows="3">${esc(a.notes || '')}</textarea></label>
      ${isNew && S.boot.channels?.email && S.boot.settings.confirm_email_enabled !== false ? '<label class="radio"><input type="checkbox" name="send_confirm" checked> Bevestiging mailen (met de link naar Mijn afspraken), als de klant een e-mailadres heeft</label>' : ''}
      <div id="appt-msg"></div>
      <div class="actions">
        ${slim ? '<button type="button" class="btn ghost" id="appt-back2">Terug</button>' : isNew || a.sale_id ? '<span></span>' : '<button type="button" class="btn ghost" id="appt-cancel" style="color:var(--err);border-color:var(--err)">Afspraak annuleren</button>'}
        <button class="btn">Opslaan</button>
      </div>
      ${slim ? '' : `${!isNew && !a.sale_id ? `<button type="button" class="btn ${a.status === 'no_show' ? 'ghost' : ''}" id="appt-checkout" style="width:100%;margin-top:.75rem">${a.status === 'no_show' ? 'No-show afrekenen (bv. kosten)' : 'Afrekenen'}</button>` : ''}
      ${!isNew && a.customer_id ? `<div class="appt-extra">
        ${a.missed ? missedLine(a)
          : a.status === 'no_show' ? `<div class="msg err" style="flex:1;margin:0">No-show: de klant is niet gekomen. ${a.email ? '<button type="button" class="linkish" id="appt-ns-mail">Mail sturen</button> · ' : ''}<button type="button" class="linkish" id="appt-ns-undo">Ongedaan maken</button></div>`
          : ''}
        ${canMarkMissed(a) ? '<button type="button" class="btn ghost small" id="appt-missed" title="Te laat, no-show, te laat afgezegd of overmacht">⚠️ Gemist / te laat</button>' : ''}
        ${waNumber(a.phone) ? '<button type="button" class="btn ghost small wa-btn" id="appt-wa">💬 WhatsApp</button>' : ''}
        <button type="button" class="btn ghost small" id="appt-cust">👤 Klantpagina</button>
        ${a.status === 'booked' && a.date >= S.boot.today ? '<button type="button" class="btn ghost small" id="appt-overview" title="Alle komende afspraken van deze klant in één bericht">📋 Afsprakenoverzicht</button>' : ''}
        ${a.status !== 'cancelled' && a.service_id ? `${a.rebook_weeks ? `<button type="button" class="btn ghost small" id="appt-next" title="Zelfde tijd, medewerker en behandeling">📅 Volgende over ${weeksTxt(a.rebook_weeks)}</button>` : ''}
          <button type="button" class="btn ghost small" id="appt-repeat">🔁 Herhalen…</button>` : ''}
      </div>
      ${a.series_id ? `<div class="meta-line">🔁 Onderdeel van een reeks${!a.sale_id && a.status === 'booked' ? ' · <button type="button" class="linkish" id="appt-cancel-following">deze en alle volgende annuleren</button>' : ''}</div>` : ''}` : ''}
      ${a.sale_id ? `<div class="msg ok" style="margin-top:.75rem">Afgerekend · <button type="button" class="linkish" id="appt-sale">bon ${esc(a.sale_number)}</button></div>` : ''}
      ${!isNew ? `<div class="meta-line">${a.source === 'online' ? 'Online geboekt door de klant' : `Ingepland door ${a.created_by ? esc(a.created_by) : 'de salon'}`} op ${esc(dmyTime(a.created_at))}</div>` : ''}
      ${!isNew && a.deposit_status === 'paid' ? `<div class="msg ok" style="margin:.4rem 0">✓ Aanbetaling van ${euro(a.deposit_cents)} online betaald${a.sale_id ? ' en verrekend' : '. Verreken die bij het afrekenen met de knop "Online betaald".'}${!a.sale_id && S.boot.channels?.mollie && isOwner() ? ` <button type="button" class="linkish" id="appt-refund">${a.status === 'cancelled' ? 'Terugstorten' : 'Terugstorten…'}</button>` : ''}</div>` : ''}
      ${!isNew && a.deposit_status === 'refunded' ? `<div class="msg info" style="margin:.4rem 0">Aanbetaling van ${euro(a.deposit_cents)} teruggestort via Mollie.</div>` : ''}
      ${!isNew && a.deposit_status === 'open' && a.status === 'booked' ? `<div class="msg info" style="margin:.4rem 0">Aanbetaling van ${euro(a.deposit_cents)} nog niet betaald. Zonder betaling vervalt de afspraak om ${(a.deposit_due || '').slice(11, 16)}.</div>` : ''}
      ${!isNew && a.deposit_status === 'expired' ? '<div class="msg err" style="margin:.4rem 0">Vervallen: de aanbetaling is niet op tijd betaald.</div>' : ''}`}
    </form>`);
  const backToView = () => { const { _edit, ...orig } = a; openApptView(orig); };
  $('#appt-back')?.addEventListener('click', backToView);
  $('#appt-back2')?.addEventListener('click', backToView);

  const f = $('#appt-form');
  let customer = cust;
  let newCustomer = null;
  renderCustBox();

  const setGap = (start, min) => {
    f.has_gap.checked = !!min;
    f.gap_start.value = min ? start : '';
    f.gap_min.value = min || '';
  };
  const updateEnd = () => {
    const s = f.start.value, d = Number(f.duration_min.value);
    f.end.value = s && d ? toHHMM(toMin(s) + d) : '';
    $('#appt-gap').classList.toggle('hidden', !f.has_gap.checked);
    const gs = Number(f.gap_start.value), gm = Number(f.gap_min.value);
    const info = $('#appt-gap-info');
    if (f.has_gap.checked && s && gs && gm) {
      info.textContent = `Aanbrengen ${toHHMM(toMin(s))}–${toHHMM(toMin(s) + gs)} · inwerken ${toHHMM(toMin(s) + gs)}–${toHHMM(toMin(s) + gs + gm)} (vrij) · afronden ${toHHMM(toMin(s) + gs + gm)}–${f.end.value}`;
      info.classList.remove('hidden');
    } else info.classList.add('hidden');
  };
  setGap(a.gap_start, a.id ? a.gap_min : 0);
  f.service_id.onchange = () => {
    const s = S.boot.services.find((x) => x.id === Number(f.service_id.value));
    if (s) f.duration_min.value = s.duration_min;
    setGap(s?.apply_min, s?.process_min || 0);
    updateEnd();
  };
  f.has_gap.onchange = () => {
    if (f.has_gap.checked && !f.gap_min.value) {
      const d = Number(f.duration_min.value) || 60;
      f.gap_start.value = Math.max(5, Math.round(d / 3 / 5) * 5);
      f.gap_min.value = Math.max(5, Math.round(d / 3 / 5) * 5);
    }
    updateEnd();
  };
  f.start.oninput = f.duration_min.oninput = f.gap_start.oninput = f.gap_min.oninput = updateEnd;
  if (isNew && a.gap_min === undefined) {
    // Nieuwe afspraak: inwerktijd van de behandeling, als die in de gekozen duur past
    const s0 = S.boot.services.find((x) => x.id === Number(f.service_id.value));
    if (s0?.process_min && s0.apply_min + s0.process_min < (Number(f.duration_min.value) || 0)) setGap(s0.apply_min, s0.process_min);
  }
  if (isNew && !a.end_min) f.service_id.onchange();
  updateEnd();

  function renderCustBox() {
    const box = $('#cust-box');
    if (customer) {
      box.innerHTML = `<div class="chosen"><div><strong>${esc(customer.name)}</strong>
        <div class="sub">${esc([customer.phone, customer.email].filter(Boolean).join(' · '))}</div></div>
        <button type="button" class="linkish" id="cust-change">Wijzigen</button></div>
        ${customer.blocked ? `<div class="msg err blocked-warn">🚫 Deze klant staat op de <strong>zwarte lijst</strong>${customer.blocked_reason ? `: ${esc(customer.blocked_reason)}` : ''}. Online boeken is voor deze klant geblokkeerd.</div>` : ''}`;
      $('#cust-change').onclick = () => { customer = null; newCustomer = null; renderCustBox(); $('#cust-search').focus(); };
    } else if (newCustomer) {
      box.innerHTML = `<div class="row2">
          <label><span>Voornaam *</span><input id="nc-first" value="${esc(newCustomer.first_name)}"></label>
          <label><span>Achternaam</span><input id="nc-last"></label></div>
        <div class="row2">
          <label><span>Telefoon</span><input id="nc-phone" type="tel"></label>
          <label><span>E-mail</span><input id="nc-email" type="email"></label></div>
        <button type="button" class="linkish" id="nc-back">Bestaande klant zoeken</button>`;
      $('#nc-back').onclick = () => { newCustomer = null; renderCustBox(); };
      $('#nc-first').focus();
    } else {
      box.innerHTML = `<label style="margin-bottom:.5rem"><span>Klant</span><input id="cust-search" data-clear placeholder="Zoek klant op naam of telefoon, of scroll door de lijst"></label>
        <div id="cust-sugg"></div>
        <button type="button" class="linkish" id="cust-new">+ Nieuwe klant</button>
        <span class="meta-line" style="margin-left:.5rem">of leeg laten voor een blokkade</span>
`;
      const input = $('#cust-search');
      customerBrowser(input, $('#cust-sugg'), (c) => {
        customer = { id: c.id, name: `${c.first_name} ${c.last_name}`.trim(), phone: c.phone, email: c.email, blocked: c.blocked, blocked_reason: c.blocked_reason };
        renderCustBox();
      });
      $('#cust-new').onclick = () => { newCustomer = { first_name: input.value.trim() }; renderCustBox(); };
    }
  }

  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      service_id: f.service_id.value ? Number(f.service_id.value) : null,
      staff_id: Number(f.staff_id.value),
      date: f.date.value,
      start: f.start.value,
      duration_min: Number(f.duration_min.value),
      notes: f.notes.value,
      gap_start: f.has_gap.checked ? Number(f.gap_start.value) : null,
      gap_min: f.has_gap.checked ? Number(f.gap_min.value) || 0 : 0,
    };
    if (a.waitlist_id) body.waitlist_id = a.waitlist_id;
    if (f.send_confirm?.checked) body.send_confirm = true;
    if (customer) body.customer_id = customer.id;
    else if (newCustomer) {
      body.customer = {
        first_name: $('#nc-first').value, last_name: $('#nc-last').value,
        phone: $('#nc-phone').value, email: $('#nc-email').value,
      };
    } else body.customer_id = null;
    if (!isNew && !customer && !newCustomer) body.customer_id = null;
    if (customer?.blocked && (isNew || customer.id !== a.customer_id)
      && !confirm(`${customer.name} staat op de zwarte lijst${customer.blocked_reason ? ` (${customer.blocked_reason})` : ''}.\n\nToch een afspraak maken?`)) return;
    try {
      const saved = await saveWithOverlap((allow) =>
        api(isNew ? '/api/admin/appointments' : `/api/admin/appointments/${a.id}`, {
          method: isNew ? 'POST' : 'PUT', body: { ...body, allow_overlap: allow },
        }));
      closeModal();
      toast(isNew ? 'Afspraak ingepland' : 'Afspraak opgeslagen');
      if (!isNew) askMovedMessage(a, saved);
      if (S.tab === 'agenda') {
        if (saved.date !== S.date && S.mode === 'day') { S.date = saved.date; syncToolbar(); }
        loadCalendar();
      } else if (S.tab === 'klanten' && saved.customer_id) showCustomer(saved.customer_id);
    } catch (err) {
      if (err.message !== 'cancelled') $('#appt-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
    }
  };

  $('#appt-checkout')?.addEventListener('click', () => checkoutAppointment(a));
  $('#nf-btn')?.addEventListener('click', () => showNextFree(f, $('#nf-box')));
  $('#appt-move')?.addEventListener('click', () => startMoveMode(a));
  const afterApptChange = () => { if (S.tab === 'agenda') loadCalendar(); else if (S.tab === 'klanten' && a.customer_id) showCustomer(a.customer_id); };
  const setNoShow = async (on) => {
    try {
      await api(`/api/admin/appointments/${a.id}/no_show`, { method: 'POST', body: { no_show: on } });
      closeModal();
      toast(on ? 'Als no-show vastgelegd' : 'No-show ongedaan gemaakt');
      afterApptChange();
      if (on && a.email) openCompose({ kind: 'noshow', appointment_id: a.id });
    } catch (err) { $('#appt-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  $('#appt-ns')?.addEventListener('click', () => confirm(`${a.customer_name} is niet gekomen? De afspraak blijft in de agenda staan als no-show.${a.sale_id ? `\n\nLet op: deze afspraak is al afgerekend (bon ${a.sale_number}). De bon blijft staan; maak zo nodig een creditbon.` : ''}`) && setNoShow(true));
  $('#appt-ns-undo')?.addEventListener('click', () => setNoShow(false));
  $('#appt-missed')?.addEventListener('click', () => openMissed(a));
  $('#appt-missed-go')?.addEventListener('click', () => openMissed(a));
  $('#appt-missed-undo')?.addEventListener('click', () => undoMissed(a));
  $('#appt-ns-mail')?.addEventListener('click', () => openCompose({ kind: 'noshow', appointment_id: a.id }));
  $('#appt-overview')?.addEventListener('click', () => openCompose({ kind: 'overview', customer_id: a.customer_id }));
  $('#appt-wa')?.addEventListener('click', () => openWhatsApp(a.customer_id, a.phone, reminderText(a, (a.customer_name || '').split(' ')[0]), `afspraakherinnering ${dmyDate(a.date)} ${a.start}`, a.id));
  $('#appt-cust')?.addEventListener('click', () => { closeModal(); showCustomer(a.customer_id); });
  $('#appt-sale')?.addEventListener('click', () => openSale(a.sale_id));
  $('#appt-refund')?.addEventListener('click', () => refundDeposit(a));
  $('#appt-next')?.addEventListener('click', () => quickNextAppt(a, a.rebook_weeks));
  $('#appt-repeat')?.addEventListener('click', () => openRepeat(a));
  $('#appt-cancel-following')?.addEventListener('click', async () => {
    if (!confirm('Deze afspraak en alle volgende afspraken van deze reeks annuleren?')) return;
    try {
      const r = await api(`/api/admin/appointments/${a.id}?following=1`, { method: 'DELETE' });
      closeModal();
      toast(`${r.cancelled} ${r.cancelled === 1 ? 'afspraak' : 'afspraken'} geannuleerd`);
      refreshAfterAppt(a.customer_id);
    } catch (err) { $('#appt-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  });

  $('#appt-cancel')?.addEventListener('click', async () => {
    if (!confirm('Deze afspraak annuleren?')) return;
    await api(`/api/admin/appointments/${a.id}`, { method: 'DELETE' });
    closeModal();
    toast('Afspraak geannuleerd');
    S.tab === 'agenda' ? loadCalendar() : a.customer_id && showCustomer(a.customer_id);
  });
}

/** Is de afspraak begonnen (alleen dan kan het een no-show zijn)? */
function apptStarted(a) {
  const now = new Date();
  const today = fmtISO(now);
  return a.date < today || (a.date === today && a.start_min <= now.getHours() * 60 + now.getMinutes());
}

function groupedServiceOptions(services, selectedId) {
  const groups = {};
  // Een behandeling met variaties is zelf niet te kiezen: de variaties wel
  for (const s of services) if (!s.variant_count || s.id === selectedId) (groups[s.category] ||= []).push(s);
  return Object.entries(groups).map(([cat, list]) => `<optgroup label="${esc(cat)}">${list.map((s) =>
    `<option value="${s.id}" ${s.id === selectedId ? 'selected' : ''}>${esc(s.name)} (${duration(s.duration_min)}, ${euro(s.price_cents)})</option>`).join('')}</optgroup>`).join('');
}

// ---------- Behandelingen ----------
const variantsOf = (id) => S.boot.services.filter((x) => x.parent_id === id && !x.archived); // verwijderd (archived) telt niet mee
const svcDurTxt = (s) => `${duration(s.duration_min)}${s.process_min ? ` <span class="meta-line" title="Aanbrengen ${s.apply_min} · inwerken ${s.process_min} · afronden ${s.duration_min - s.apply_min - s.process_min} min">incl. ${s.process_min} min inwerktijd</span>` : ''}`;
const rangeTxt = (vals, fmt) => {
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`;
};

function renderServices() {
  const top = S.boot.services.filter((x) => !x.parent_id && !x.archived);
  const cats = [...new Set([...(S.boot.categories || []), ...top.map((x) => x.category)])];
  const rows = [];
  for (const cat of cats) {
    const list = top.filter((x) => x.category === cat);
    rows.push(`<tr class="cat-row" data-cat="${esc(cat)}"><td colspan="7">${esc(cat)} <span class="meta-line">${list.length || 'leeg: sleep hier een behandeling naartoe'}</span></td></tr>`);
    for (const s of list) {
      const vars = variantsOf(s.id);
      const handle = '<td class="drag-h" title="Slepen om de volgorde te veranderen">⋮⋮</td>';
      if (!vars.length) {
        rows.push(`<tr data-id="${s.id}" data-top="1" draggable="true" class="${s.active ? '' : 'inactive'}">${handle}
          <td>${s.color ? `<span class="svc-dot" style="background:${s.color}"></span>` : ''}${esc(s.name)}</td><td>${esc(s.category)}</td><td>${svcDurTxt(s)}</td><td>${priceCell(s)}</td><td>${s.vat_rate}%</td>
          <td>${s.active ? '' : 'niet online'}</td></tr>`);
        continue;
      }
      rows.push(`<tr data-id="${s.id}" data-top="1" draggable="true" class="svc-group ${s.active ? '' : 'inactive'}">${handle}
        <td>${s.color ? `<span class="svc-dot" style="background:${s.color}"></span>` : ''}<strong>${esc(s.name)}</strong> <span class="meta-line">${vars.length} ${vars.length === 1 ? 'variatie' : 'variaties'}</span></td><td>${esc(s.category)}</td>
        <td>${rangeTxt(vars.map((v) => v.duration_min), duration)}</td><td>${rangeTxt(vars.map((v) => v.price_cents), euro)}</td><td></td>
        <td>${s.active ? '' : 'niet online'}</td></tr>`);
      for (const v of vars) {
        rows.push(`<tr data-id="${v.id}" data-var-of="${s.id}" class="svc-var ${v.active && s.active ? '' : 'inactive'}"><td></td>
          <td><span class="var-arrow">↳</span>${esc(v.variant_name || v.name)}</td><td></td><td>${svcDurTxt(v)}</td><td>${priceCell(v)}</td><td>${v.vat_rate}%</td>
          <td>${v.active ? '' : 'niet online'}</td></tr>`);
      }
    }
  }
  const t = $('#svc-table');
  t.innerHTML = `<tr><th></th><th>Behandeling</th><th>Categorie</th><th>Duur</th><th>Prijs</th><th>Btw</th><th></th></tr>` + rows.join('');
  $$('#svc-table [data-id]').forEach((tr) => (tr.onclick = () => openService(S.boot.services.find((s) => s.id === Number(tr.dataset.id)))));
  bindServiceDrag(t);
  renderPricePlans();
}

/** Behandelingen slepen (ook naar een andere categorie); variaties gaan mee met hun behandeling */
function bindServiceDrag(t) {
  let drag = null;
  const rowsOf = (id) => [$(`tr[data-id="${id}"]`, t), ...$$(`tr[data-var-of="${id}"]`, t)];
  $$('tr[data-top]', t).forEach((tr) => {
    tr.ondragstart = (e) => { drag = tr; tr.classList.add('drag-src'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', tr.dataset.id); };
    tr.ondragend = () => { tr.classList.remove('drag-src'); $$('.drop-before,.drop-after', t).forEach((x) => x.classList.remove('drop-before', 'drop-after')); };
  });
  const target = (e) => e.target.closest('tr[data-top], tr.cat-row, tr[data-var-of]');
  t.ondragover = (e) => {
    const tr = target(e);
    if (!drag || !tr) return;
    e.preventDefault();
    $$('.drop-before,.drop-after', t).forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    const r = tr.getBoundingClientRect();
    tr.classList.add(tr.classList.contains('cat-row') || e.clientY > r.top + r.height / 2 ? 'drop-after' : 'drop-before');
  };
  t.ondrop = async (e) => {
    e.preventDefault();
    let tr = target(e);
    if (!drag || !tr) return;
    const before = tr.classList.contains('drop-before');
    $$('.drop-before,.drop-after', t).forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    const moving = rowsOf(drag.dataset.id);
    if (moving.includes(tr)) return;
    if (tr.dataset.varOf) { tr = $(`tr[data-id="${tr.dataset.varOf}"]`, t); }
    // Na een behandeling met variaties: achter de laatste variatie
    let anchor = tr;
    if (!before && tr.dataset.top) { const v = rowsOf(tr.dataset.id); anchor = v[v.length - 1]; }
    if (before) for (const m of moving) anchor.before(m);
    else { let at = anchor; for (const m of moving) { at.after(m); at = m; } }
    // Nieuwe volgorde en categorie (de categorieregel erboven) uitlezen
    const ids = [], category = {};
    let cat = null;
    for (const row of $$('tr', t)) {
      if (row.classList.contains('cat-row')) cat = row.dataset.cat;
      else if (row.dataset.top) {
        const id = Number(row.dataset.id);
        ids.push(id);
        if (S.boot.services.find((x) => x.id === id)?.category !== cat) category[id] = cat;
      }
    }
    try {
      await api('/api/admin/services/order', { method: 'PUT', body: { ids, category } });
      await loadBoot();
      toast(Object.keys(category).length ? `Verplaatst naar ${Object.values(category)[0]}` : 'Volgorde opgeslagen');
    } catch (err) { toast(err.message); }
    renderServices();
  };
}

/** Categorieën toevoegen, hernoemen, verwijderen en de volgorde bepalen */
function openCategories() {
  const top = S.boot.services.filter((x) => !x.parent_id);
  const catColor = (name) => { const cs = [...new Set(top.filter((x) => x.category === name).map((x) => x.color || ''))]; return cs.length === 1 ? cs[0] : null; };
  let list = (S.boot.categories || []).map((name) => ({ name, from: name, n: top.filter((x) => x.category === name).length, color: catColor(name), color0: catColor(name) }));
  const removed = [];
  let openSw = -1;
  const draw = () => {
    $('#cat-list').innerHTML = list.map((c, i) => `<div class="cat-edit" data-i="${i}">
      <span class="cat-arrows"><button type="button" class="iconbtn" data-up="${i}" ${i ? '' : 'disabled'} title="Omhoog">▲</button><button type="button" class="iconbtn" data-down="${i}" ${i < list.length - 1 ? '' : 'disabled'} title="Omlaag">▼</button></span>
      <input data-name="${i}" value="${esc(c.name)}" placeholder="Naam van de categorie">
      <span class="meta-line">${c.n} behandeling${c.n === 1 ? '' : 'en'}</span>
      <button type="button" class="cat-color ${c.color === null ? 'mixed' : ''}" data-catcol="${i}" title="Eén kleur voor alle behandelingen in deze categorie" style="${c.color ? `background:${c.color}` : ''}">${c.color === null ? '?' : c.color ? '' : '∅'}</button>
      <button type="button" class="iconbtn" data-del="${i}" title="Verwijderen">🗑</button>
      ${openSw === i ? `<div class="cat-sw swatches">${SVC_COLORS.map((col) => `<button type="button" class="sw ${col === c.color ? 'on' : ''}" data-sw="${col}" style="background:${col}"></button>`).join('')}
        <label class="sw-custom" title="Eigen kleur"><input type="color" value="${c.color || '#e8a0bf'}"></label>
        <button type="button" class="sw none ${c.color === '' ? 'on' : ''}" data-sw="" title="Geen eigen kleur">∅</button>
        <span class="meta-line">geldt voor alle ${c.n} behandeling${c.n === 1 ? '' : 'en'} (ook variaties) na Opslaan</span></div>` : ''}</div>`).join('');
    $$('#cat-list [data-catcol]').forEach((x) => (x.onclick = () => { const i = Number(x.dataset.catcol); openSw = openSw === i ? -1 : i; draw(); }));
    if (openSw >= 0) {
      const row = $(`#cat-list [data-i="${openSw}"]`), c = list[openSw];
      const set = (col) => { c.color = col; openSw = -1; draw(); };
      $$('[data-sw]', row).forEach((b) => (b.onclick = () => set(b.dataset.sw)));
      $('input[type=color]', row).onchange = (e) => set(e.target.value);
    }
    $$('#cat-list [data-name]').forEach((inp) => (inp.oninput = () => { list[inp.dataset.name].name = inp.value; }));
    $$('#cat-list [data-up]').forEach((x) => (x.onclick = () => { const i = Number(x.dataset.up); [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); }));
    $$('#cat-list [data-down]').forEach((x) => (x.onclick = () => { const i = Number(x.dataset.down); [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); }));
    $$('#cat-list [data-del]').forEach((x) => (x.onclick = () => {
      const i = Number(x.dataset.del), c = list[i];
      if (list.length === 1) return toast('Houd minstens één categorie over');
      let moveTo = null;
      if (c.n) {
        const others = list.filter((o) => o !== c);
        const pick = prompt(`"${c.name}" heeft ${c.n} behandeling${c.n === 1 ? '' : 'en'}. Naar welke categorie gaan die?\n\n${others.map((o, k) => `${k + 1}. ${o.name}`).join('\n')}\n\nTyp het nummer:`, '1');
        if (pick === null) return;
        const o = others[Number(pick) - 1];
        if (!o) return toast('Onbekend nummer');
        moveTo = o.from || o.name;
        o.n += c.n;
      }
      if (c.from) removed.push({ name: c.from, move_to: moveTo });
      list.splice(i, 1);
      draw();
    }));
  };
  openModal('Categorieën', `
    <p class="meta-line" style="margin-top:0">In deze volgorde staan de categorieën op de boekingspagina en in de lijsten. Een nieuwe naam geldt meteen voor alle behandelingen in die categorie. Met het rondje geef je een hele categorie in één keer een kleur in de agenda.</p>
    <div id="cat-list"></div>
    <button type="button" class="linkish" id="cat-add">+ Categorie toevoegen</button>
    <div id="cat-msg"></div>
    <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Annuleren</button><button type="button" class="btn" id="cat-save">Opslaan</button></div>`);
  $('#cat-add').onclick = () => { list.push({ name: '', from: '', n: 0 }); draw(); $$('#cat-list [data-name]').pop().focus(); };
  $('#cat-save').onclick = async () => {
    try {
      await api('/api/admin/categories', { method: 'PUT', body: { list: list.map(({ name, from, color, color0 }) => ({ name: name.trim(), from, ...(color !== null && color !== color0 ? { color } : {}) })), remove: removed } });
      await loadBoot();
      closeModal();
      toast('Categorieën opgeslagen');
      if (S.tab === 'behandelingen') renderServices();
    } catch (err) { $('#cat-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  draw();
}

/**
 * Behandeling, groep met variaties of variatie bewerken.
 * Een variatie heeft parent_id; een groep heeft variaties (dan staan prijs en duur per variatie).
 */
function openService(s) {
  const parent = s.parent_id ? S.boot.services.find((x) => x.id === s.parent_id) : null;
  const vars = s.id && !parent ? variantsOf(s.id) : [];
  const group = vars.length > 0;
  const title = parent ? (s.id ? 'Variatie bewerken' : 'Nieuwe variatie') : group ? 'Behandeling met variaties' : s.id ? 'Behandeling bewerken' : 'Nieuwe behandeling';
  openModal(title, `
    <form id="svc-form">
      ${parent ? `<div class="meta-line" style="margin:0 0 .6rem">Variatie van <strong>${esc(parent.name)}</strong> · ${esc(parent.category)}</div>` : ''}
      <label><span>${parent ? 'Naam variatie' : 'Naam'}</span><input name="name" value="${esc(parent ? s.variant_name || '' : s.name || '')}" required
        ${parent ? 'placeholder="Bijvoorbeeld: kort haar, lang of dik haar"' : ''}></label>
      ${parent ? '' : `<label><span>Categorie</span><input name="category" value="${esc(s.category || '')}" list="cats"></label>
      <datalist id="cats">${[...new Set([...(S.boot.categories || []), ...S.boot.services.map((x) => x.category)])].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`}
      <div id="svc-timing" class="${group ? 'hidden' : ''}">
        <div class="row2">
          <label><span>Duur (minuten)</span><input name="duration_min" type="number" min="5" step="5" value="${s.duration_min || 30}"></label>
          <label><span>Prijs incl. btw (€)</span><input name="price" type="number" min="0" step="0.05" value="${((s.price_cents || 0) / 100).toFixed(2)}"></label>
        </div>
        <label class="check-inline"><input type="checkbox" name="has_process" ${s.process_min ? 'checked' : ''}> Met inwerktijd (bijvoorbeeld bij kleuren)</label>
        <div class="gap-box hidden" id="svc-gap">
          <p class="meta-line" style="margin:0 0 .5rem">Tijdens de inwerktijd is de medewerker vrij: daar kan een andere afspraak tussen, in de agenda en online.</p>
          <div class="row3">
            <label><span>Aanbrengtijd</span><input name="apply_min" type="number" min="5" step="5" value="${s.process_min ? s.apply_min : ''}"></label>
            <label><span>Inwerktijd</span><input name="process_min" type="number" min="5" step="5" value="${s.process_min || ''}"></label>
            <label><span>Afrondtijd</span><input name="finish_min" type="number" min="5" step="5" value="${s.process_min ? s.duration_min - s.apply_min - s.process_min : ''}"></label>
          </div>
          <div class="meta-line" id="svc-gap-sum"></div>
        </div>
        <label><span>Btw-tarief</span><select name="vat_rate">${[9, 21, 0].map((r) => `<option value="${r}" ${r === (s.vat_rate ?? parent?.vat_rate ?? 9) ? 'selected' : ''}>${r}%</option>`).join('')}</select></label>
      </div>
      <div class="svc-color"><span class="lbl">Kleur in de agenda</span>
        <div class="swatches">${SVC_COLORS.map((c) => `<button type="button" class="sw ${c === (s.color || '') ? 'on' : ''}" data-sw="${c}" style="background:${c}" title="${c}"></button>`).join('')}
          <label class="sw-custom" title="Eigen kleur"><input type="color" name="color_pick" value="${s.color || '#e8a0bf'}"></label>
          <button type="button" class="sw none ${!s.color ? 'on' : ''}" data-sw="" title="Geen eigen kleur">∅</button></div>
        <input type="hidden" name="color" value="${esc(s.color || '')}">
        <span class="meta-line">${parent ? 'Leeg = de kleur van de behandeling erboven. ' : ''}Zonder eigen kleur krijgt de afspraak de kleur van de medewerker.</span></div>
      ${parent ? '' : `<label><span>Omschrijving</span><input name="description" value="${esc(s.description || '')}"></label>`}
      <div class="row2">
        <label><span>${parent ? 'Naam variatie in het Engels' : 'Naam in het Engels'} <small class="meta-line">(optioneel)</small></span><input name="name_en" value="${esc(s.name_en || '')}"></label>
        ${parent ? '' : `<label><span>Omschrijving in het Engels <small class="meta-line">(optioneel)</small></span><input name="description_en" value="${esc(s.description_en || '')}"></label>`}
      </div>
      ${parent ? '' : (() => {
        const staff = (S.boot.staff || []).filter((x) => x.active);
        if (staff.length < 2) return '';
        const ids = String(s.staff_ids || '').split(',').map(Number).filter(Boolean);
        return `<div class="svc-staff"><span class="lbl">Wie doet deze behandeling?</span>
          <div class="days-pick">${staff.map((x) => `<label><input type="checkbox" name="svc_staff" value="${x.id}" ${!ids.length || ids.includes(x.id) ? 'checked' : ''}>${esc(x.name)}</label>`).join('')}</div>
          <span class="meta-line">Online kan de klant alleen deze medewerkers kiezen, en de vrije tijden houden er rekening mee.${group ? ' Geldt voor alle variaties.' : ''}</span></div>`;
      })()}
      <label class="radio"><input type="checkbox" name="active" ${s.active !== 0 ? 'checked' : ''}> Online boekbaar</label>
      ${s.id && !parent ? `<div class="var-box">
        <div class="var-head"><strong>Variaties</strong><button type="button" class="btn small ghost" id="var-add">+ Variatie toevoegen</button></div>
        ${group
          ? `<div class="var-list">${vars.map((v) => `<button type="button" class="var-row ${v.active ? '' : 'inactive'}" data-var="${v.id}">
              <span class="grow">${esc(v.variant_name || v.name)}${v.active ? '' : ' <span class="meta-line">(niet online)</span>'}</span>
              <span>${duration(v.duration_min)}${v.process_min ? ` <span class="meta-line">· ${v.process_min} min inwerken</span>` : ''}</span><strong>${euro(v.price_cents)}</strong></button>`).join('')}</div>
             <p class="meta-line" style="margin:.4rem 0 0">Prijs, duur en inwerktijd staan per variatie. Bij het boeken kiest de klant eerst de behandeling en dan de variatie.</p>`
          : '<p class="meta-line" style="margin:.2rem 0 0">Bijvoorbeeld kort haar, lang of dik haar: elk met een eigen prijs, duur en inwerktijd.</p>'}
      </div>` : ''}
      <div id="svc-msg"></div>
      <div class="actions">
        ${parent && s.id ? '<button type="button" class="btn ghost" id="var-del" style="color:var(--err);border-color:var(--err)">Variatie verwijderen</button>' : parent ? `<button type="button" class="btn ghost" id="var-back">Terug</button>` : s.id ? '<button type="button" class="btn ghost" id="svc-del" style="color:var(--err);border-color:var(--err)">Verwijderen</button>' : '<span></span>'}
        <button class="btn">Opslaan</button>
      </div>
    </form>`);
  const sf = $('#svc-form');
  // Met inwerktijd: duur = aanbrengen + inwerken + afronden
  const syncGap = (from) => {
    const on = sf.has_process.checked;
    $('#svc-gap').classList.toggle('hidden', !on);
    sf.duration_min.readOnly = on;
    if (!on) return;
    const d = Number(sf.duration_min.value) || 60;
    if (from === 'toggle' && !sf.process_min.value) {
      const third = Math.max(5, Math.round(d / 3 / 5) * 5);
      sf.apply_min.value = third;
      sf.process_min.value = third;
      sf.finish_min.value = Math.max(5, d - 2 * third);
    }
    const a1 = Number(sf.apply_min.value) || 0, p1 = Number(sf.process_min.value) || 0, f1 = Number(sf.finish_min.value) || 0;
    sf.duration_min.value = a1 + p1 + f1;
    $('#svc-gap-sum').textContent = `Totaal ${duration(a1 + p1 + f1)}, waarvan ${p1} min vrij voor een andere klant.`;
  };
  // Kleur kiezen
  const setColor = (c) => { sf.color.value = c; $$('#svc-form [data-sw]').forEach((b) => b.classList.toggle('on', b.dataset.sw === c)); };
  $$('#svc-form [data-sw]').forEach((b) => (b.onclick = () => setColor(b.dataset.sw)));
  sf.color_pick.oninput = () => setColor(sf.color_pick.value);
  sf.has_process.onchange = () => syncGap('toggle');
  sf.apply_min.oninput = sf.process_min.oninput = sf.finish_min.oninput = () => syncGap();
  syncGap();

  const reopenParent = async () => {
    await loadBoot();
    renderServices();
    const p = S.boot.services.find((x) => x.id === (parent?.id ?? s.id));
    if (p) openService(p); else closeModal();
  };
  $$('#svc-form [data-var]').forEach((b) => (b.onclick = () => openService(S.boot.services.find((x) => x.id === Number(b.dataset.var)))));
  if ($('#var-add')) {
    $('#var-add').onclick = () => {
      if (!group && !confirm(`${s.name} krijgt variaties. De huidige prijs en duur blijven bestaan als variatie "Standaard" (naam aan te passen). Bij het boeken kiest de klant daarna een variatie. Doorgaan?`)) return;
      // Nieuwe variatie begint met de gegevens van de behandeling (of de laatste variatie)
      const from = vars[vars.length - 1] || s;
      openService({ parent_id: s.id, variant_name: '', duration_min: from.duration_min, price_cents: from.price_cents, vat_rate: from.vat_rate, apply_min: from.apply_min, process_min: from.process_min, active: 1, sort: vars.length });
    };
  }
  if ($('#var-back')) $('#var-back').onclick = () => openService(parent);
  if ($('#var-del')) {
    $('#var-del').onclick = async () => {
      if (!confirm(`Variatie "${s.variant_name}" verwijderen?`)) return;
      try {
        const r = await api(`/api/admin/services/${s.id}`, { method: 'DELETE' });
        toast(r.deactivated ? 'Deze variatie is al gebruikt: hij staat nu uit (niet meer te kiezen)' : 'Variatie verwijderd');
        reopenParent();
      } catch (err) { $('#svc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
    };
  }

  if ($('#svc-del')) {
    $('#svc-del').onclick = async () => {
      if (!confirm(`${s.name}${vars.length ? ` (met ${vars.length} variaties)` : ''} verwijderen?`)) return;
      try {
        const r = await api(`/api/admin/services/${s.id}`, { method: 'DELETE' });
        toast(r.deactivated ? `${s.name} staat al in afspraken of op bonnen: hij staat nu uit (niet meer te kiezen), zodat de geschiedenis klopt` : `${s.name} verwijderd`);
        await loadBoot();
        closeModal();
        renderServices();
      } catch (err) { $('#svc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
    };
  }

  sf.onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = {
      duration_min: Number(f.duration_min.value),
      price_cents: Math.round(Number(f.price.value) * 100),
      active: f.active.checked, vat_rate: Number(f.vat_rate.value), color: f.color.value,
      apply_min: f.has_process.checked ? Number(f.apply_min.value) : 0,
      process_min: f.has_process.checked ? Number(f.process_min.value) : 0,
    };
    body.name_en = f.name_en.value;
    if (!parent) body.description_en = f.description_en.value;
    const staffBoxes = $$('#svc-form [name=svc_staff]');
    if (!parent && staffBoxes.length) {
      body.staff_ids = staffBoxes.filter((x) => x.checked).map((x) => Number(x.value));
      if (!body.staff_ids.length) { $('#svc-msg').innerHTML = '<div class="msg err">Kies minstens één medewerker</div>'; return; }
    }
    if (parent) Object.assign(body, { parent_id: parent.id, variant_name: f.name.value });
    else Object.assign(body, { name: f.name.value, category: f.category.value, description: f.description.value });
    try {
      await api(s.id ? `/api/admin/services/${s.id}` : '/api/admin/services', { method: s.id ? 'PUT' : 'POST', body });
      if (parent) { toast('Variatie opgeslagen'); return reopenParent(); }
      await loadBoot();
      closeModal();
      renderServices();
    } catch (err) { $('#svc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

// ---------- Medewerkers ----------
const dayCheckboxes = (wd) => {
  const set = String(wd || '').split(',').map(Number);
  return `<div class="days-pick">${[1, 2, 3, 4, 5, 6, 0].map((d) =>
    `<label><input type="checkbox" name="wd" value="${d}" ${set.includes(d) ? 'checked' : ''}>${DAYS_SHORT[d]}</label>`).join('')}</div>`;
};

function renderStaffTable() {
  const draw = (week) => {
    const info = (s) => {
      const r = week?.staff.find((x) => x.id === s.id);
      if (!r) return '';
      const days = week.dates.filter((d) => r.days[d].shifts.length).map((d) => DAYS_SHORT[parseDate(d).getDay()]);
      return days.length ? `${days.join(', ')} · ${hoursLabel(r.planned_min)}` : '<span class="muted-txt">niet ingeroosterd</span>';
    };
    $('#staff-table').innerHTML = `<tr><th>Naam</th><th>Rooster deze week</th><th></th></tr>` +
      S.boot.staff.map((s) => `<tr data-id="${s.id}" class="${s.active ? '' : 'inactive'}">
        <td><span class="avatar" style="background:${esc(s.color)};width:28px;height:28px;font-size:.75rem;vertical-align:middle">${esc(initials(s.name))}</span>${esc(s.name)}</td>
        <td>${info(s)}</td>
        <td>${s.active ? '' : 'inactief'}</td></tr>`).join('');
    $$('#staff-table [data-id]').forEach((tr) => (tr.onclick = () => openStaff(S.boot.staff.find((s) => s.id === Number(tr.dataset.id)))));
  };
  draw(null);
  api(`/api/admin/roster?from=${mondayOf(S.boot.today)}&days=7`).then(draw).catch(() => {});
}

function openStaff(s) {
  openModal(s.id ? 'Medewerker bewerken' : 'Nieuwe medewerker', `
    <form id="staff-form">
      <div class="row2">
        <label><span>Naam</span><input name="name" value="${esc(s.name || '')}" required></label>
        <label><span>Kleur in agenda</span><input name="color" type="color" value="${esc(s.color || '#7c6a5a')}" style="height:42px;padding:.2rem"></label>
      </div>
      ${s.id
        ? `<p class="muted-txt" style="margin:.2rem 0 0">Werktijden, vrije dagen en vakanties regel je in het <button type="button" class="r-link" id="staff-roster">Rooster</button>.</p>`
        : `<label><span>Vaste werkdagen</span></label>${dayCheckboxes('2,3,4,5,6')}
           <p class="muted-txt" style="margin:.3rem 0 0;font-size:.85rem">Dit wordt een wekelijks rooster met de openingstijden. Daarna pas je het aan in het Rooster.</p>`}
      <div class="row2" style="margin-top:1rem">
        <label><span>Tijdstappen online (min)</span><input name="slot_step_min" type="number" min="5" max="120" step="5" list="step-list" value="${s.slot_step_min || ''}" placeholder="zoals de salon (${S.boot.settings.slot_step_min})"></label>
        <label style="display:flex;gap:.5rem;align-items:center;margin-top:1.4rem"><input type="checkbox" name="active" style="width:auto" ${s.active !== 0 ? 'checked' : ''}> Actief</label>
      </div>
      <p class="meta-line" style="margin-top:-.3rem">Om de hoeveel minuten klanten online een begintijd kunnen kiezen bij deze medewerker, bv. 45. Leeg = zoals bij Instellingen.</p>
      <div id="staff-msg"></div>
      <div class="actions">${s.id ? '<button type="button" class="btn ghost danger-ghost" id="staff-del">Verwijderen</button>' : '<span></span>'}<button class="btn">Opslaan</button></div>
    </form>`);
  if ($('#staff-roster')) $('#staff-roster').onclick = () => { closeModal(); R.sub = 'rooster'; switchTab('rooster'); };
  if (s.id) $('#staff-del').onclick = async () => {
    if (!confirm(`${s.name} verwijderen?\n\nHeeft ${s.name} al afspraken of bonnen gehad, dan wordt de medewerker op inactief gezet zodat de agenda en de bonnen blijven kloppen.`)) return;
    try {
      const r = await api(`/api/admin/staff/${s.id}`, { method: 'DELETE' });
      await loadBoot();
      closeModal();
      renderStaffTable();
      renderStaffFilter();
      renderActor();
      toast(r.deleted ? `${s.name} is verwijderd` : `${s.name} is op inactief gezet (er is historie) en uit het rooster gehaald`);
    } catch (err) { $('#staff-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  $('#staff-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = {
      name: f.name.value, color: f.color.value, active: f.active.checked, slot_step_min: f.slot_step_min.value,
    };
    if (!s.id) body.work_days = $$('input[name=wd]:checked', f).map((x) => Number(x.value));
    try {
      await api(s.id ? `/api/admin/staff/${s.id}` : '/api/admin/staff', { method: s.id ? 'PUT' : 'POST', body });
      await loadBoot();
      closeModal();
      renderStaffTable();
      renderStaffFilter();
      renderActor();
    } catch (err) { $('#staff-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

// ---------- Instellingen ----------
function renderSettings() {
  const s = S.boot.settings;
  const f = $('#settings-form');
  for (const k of ['salon_name', 'address', 'phone', 'salon_email', 'privacy_url', 'retention_months', 'min_notice_min', 'max_days_ahead', 'cancel_hours', 'kvk_number', 'vat_number', 'receipt_footer', ...MSG_TEXT_KEYS]) f[k].value = s[k] ?? '';
  for (const k of MSG_BOOL_KEYS) f[k].checked = !!s[k];
  const chs = S.boot.channels || {};
  $('#msg-channels').innerHTML = `Automatisch versturen: e-mail <strong>${chs.email ? 'ingesteld' : 'niet ingesteld'}</strong>, WhatsApp <strong>${chs.whatsapp ? 'ingesteld' : 'niet ingesteld'}</strong>. ${chs.email && chs.whatsapp ? '' : 'Wat niet ingesteld is, zet de site klaar onder Agenda → Wachtlijst → Berichten; daar verstuur je het met één klik zelf.'}`;
  f.cash_float.value = ((s.cash_float_cents || 0) / 100).toFixed(2).replace('.', ',');
  f.waitlist_enabled.checked = !!s.waitlist_enabled;
  f.lookup_code.checked = !!s.lookup_code;
  f.waitlist_auto.checked = !!s.waitlist_auto;
  f.waitlist_subject.value = s.waitlist_subject || '';
  f.waitlist_template.value = s.waitlist_template || '';
  const ch = S.boot.channels || {};
  $('#wl-channels').innerHTML = `Automatisch versturen kan via e-mail: <strong>${ch.email ? 'ingesteld' : 'niet ingesteld'}</strong>, WhatsApp: <strong>${ch.whatsapp ? 'ingesteld' : 'niet ingesteld'}</strong>. ${ch.email && ch.whatsapp ? '' : 'Wat niet ingesteld is, zet de site klaar onder Agenda → Wachtlijst → Berichten, en verstuur je daar met één klik zelf.'}`;
  f.slot_step_min.value = String(s.slot_step_min);
  f.slot_mode.value = s.slot_mode || 'uit';
  f.slot_min_gap.value = s.slot_min_gap ?? 30;
  f.slot_slim_min.value = s.slot_slim_min ?? 3;
  $('#slim-row').hidden = f.slot_mode.value !== 'slim';
  f.slot_mode.onchange = () => { $('#slim-row').hidden = f.slot_mode.value !== 'slim'; };
  f.slot_afternoon.value = s.slot_afternoon || '13:00';
  f.slot_empty_day.checked = !!s.slot_empty_day;
  f.agenda_color.value = s.agenda_color || 'service';
  $('#hours').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const h = s.opening_hours[d];
    return `<div class="hours-row" data-day="${d}">
      <strong style="text-transform:capitalize">${DAYS[d]}</strong>
      <label><input type="checkbox" class="open" ${h ? 'checked' : ''}> open</label>
      <input type="time" class="from" value="${h?.open || '09:00'}" ${h ? '' : 'disabled'}>
      <input type="time" class="to" value="${h?.close || '17:00'}" ${h ? '' : 'disabled'}>
    </div>`;
  }).join('');
  $$('#hours .open').forEach((cb) => (cb.onchange = () => {
    const row = cb.closest('.hours-row');
    $('.from', row).disabled = $('.to', row).disabled = !cb.checked;
  }));
  $('#settings-msg').innerHTML = '';
  fillSettingsExtra(s);
}

const MSG_TEXT_KEYS = ['missed_window_months', 'missed_cancel_hours', 'missed_warn_subject', 'missed_warn_template', 'missed_invoice_subject', 'missed_invoice_template', 'whatsapp_template', 'reminder_email_days', 'reminder_email_subject', 'reminder_email_template', 'reminder_wa_days',
  'noshow_subject', 'noshow_template', 'delay_template', 'overview_subject', 'overview_template', 'mailing_subject', 'mailing_template',
  'confirm_subject', 'confirm_template', 'portal_subject', 'portal_template', 'moved_subject', 'moved_template'];
const MSG_BOOL_KEYS = ['reminder_email_enabled', 'reminder_wa_enabled', 'reminders_manual', 'confirm_email_enabled', 'receipt_auto_email'];

async function saveSettings(e) {
  e.preventDefault();
  const f = e.target;
  const opening_hours = {};
  $$('#hours .hours-row').forEach((row) => {
    opening_hours[row.dataset.day] = $('.open', row).checked ? { open: $('.from', row).value, close: $('.to', row).value } : null;
  });
  try {
    await api('/api/admin/settings', {
      method: 'PUT',
      body: {
        salon_name: f.salon_name.value, address: f.address.value, phone: f.phone.value, salon_email: f.salon_email.value, privacy_url: f.privacy_url.value, retention_months: Number(f.retention_months.value || 0),
        slot_step_min: Number(f.slot_step_min.value), min_notice_min: Number(f.min_notice_min.value), agenda_color: f.agenda_color.value,
        max_days_ahead: Number(f.max_days_ahead.value), cancel_hours: Number(f.cancel_hours.value), opening_hours,
        slot_mode: f.slot_mode.value, slot_slim_min: Number(f.slot_slim_min.value || 3), slot_min_gap: Number(f.slot_min_gap.value || 0), slot_afternoon: f.slot_afternoon.value || '13:00', slot_empty_day: f.slot_empty_day.checked,
        kvk_number: f.kvk_number.value, vat_number: f.vat_number.value, receipt_footer: f.receipt_footer.value,
        ...Object.fromEntries(MSG_TEXT_KEYS.map((k) => [k, /_days$/.test(k) ? Number(f[k].value) : f[k].value])),
        ...Object.fromEntries(MSG_BOOL_KEYS.map((k) => [k, f[k].checked])),
        ...gatherSettingsExtra(f),
        lookup_code: f.lookup_code.checked, waitlist_enabled: f.waitlist_enabled.checked, waitlist_auto: f.waitlist_auto.checked, waitlist_subject: f.waitlist_subject.value, waitlist_template: f.waitlist_template.value,
        cash_float_cents: parseEuro(f.cash_float.value) || 0,
      },
    });
    await loadBoot();
    $('#settings-msg').innerHTML = '<div class="msg ok">Opgeslagen.</div>';
  } catch (err) { $('#settings-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
}

// ---------- Hulpjes ----------
function openModal(title, html, { wide = false, xwide = false, onClose = null } = {}) {
  const prev = S.modalOnClose; S.modalOnClose = null; if (prev) prev();
  $('#modal-title').textContent = title;
  $('#modal-title').closest('.modal').classList.toggle('wide', wide);
  $('#modal-title').closest('.modal').classList.toggle('xwide', xwide);
  $('#modal-body').innerHTML = html;
  S.modalGuard = S.modalDirty = null; // een nieuw venster heeft (nog) geen "niet opgeslagen"-bewaking
  $('#overlay').classList.remove('hidden');
  S.modalOnClose = onClose;
}
/** Sluiten. Een venster kan S.modalGuard zetten: geeft die false terug, dan blijft het open (bv. om eerst te vragen of je wilt opslaan).
 *  closeModal(true) sluit altijd. */
function closeModal(force) {
  if (force !== true && S.modalGuard && S.modalGuard() === false) return;
  S.modalGuard = S.modalDirty = null;
  $('#overlay').classList.add('hidden');
  const cb = S.modalOnClose; S.modalOnClose = null; if (cb) cb();
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function toast(msg) {
  $$('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

start().catch((e) => { document.body.innerHTML = `<div class="msg err" style="margin:2rem">${esc(e.message)}</div>`; });

// ---------- Kleur van een afspraak in de agenda ----------
const SVC_COLORS = ['#e8a0bf', '#b58cdb', '#c77dba', '#f2c14e', '#f4a261', '#e76f51', '#7fc8e8', '#5b9bd5', '#4fb3a9', '#8a9a5b'];
/** Kleur van de behandeling (of die van de groep bij een variatie), anders van de medewerker */
function serviceColor(id) {
  const s = S.boot.services.find((x) => x.id === id);
  if (!s) return '';
  return s.color || (s.parent_id ? S.boot.services.find((x) => x.id === s.parent_id)?.color || '' : '');
}
function apptColor(a, st) {
  const own = S.boot.settings.agenda_color !== 'staff' && a.service_id ? serviceColor(a.service_id) : '';
  return own || st?.color || '#888';
}

/** Behandelingen-scherm: lijst of pauzes */
function showSvcSub(sub) {
  S.svcSub = sub;
  $$('#svc-seg [data-svcsub]').forEach((b) => b.classList.toggle('on', b.dataset.svcsub === sub));
  $$('[data-svcpage]').forEach((p) => p.classList.toggle('hidden', p.dataset.svcpage !== sub));
  if (sub === 'pauzes') loadBreaksTab(); else renderServices();
}

/**
 * Klant kiezen: zoeken op naam, telefoon of e-mail, of door het hele klantenbestand scrollen (bijladen onderaan).
 * Wordt gebruikt bij afspraak, kassa, wachtlijst en factuur. onPick krijgt de volledige klantregel.
 * Met onFocus: true verschijnt de lijst pas als je in het zoekveld klikt (bv. in de kassa).
 */
function customerBrowser(input, box, onPick, { onFocus = false } = {}) {
  const PAGE = 50;
  let run = 0, q = '', count = 0, total = 0, loading = false;
  const rows = new Map();
  const rowHtml = (c) => { rows.set(c.id, c); return `<button type="button" data-cid="${c.id}">
      ${esc(c.first_name)} ${esc(c.last_name)}${c.blocked ? ' <span class="tag blocked-tag">zwarte lijst</span>' : ''}${c.no_shows ? ` <span class="tag noshow-tag">${c.no_shows} no-show</span>` : ''}
      <div class="sub">${esc([c.phone, c.email].filter(Boolean).join(' · ')) || '&nbsp;'}</div></button>`; };
  const bindRows = () => $$('[data-cid]', box).forEach((b) => (b.onclick = () => onPick(rows.get(Number(b.dataset.cid)))));
  const loadMore = async () => {
    if (loading || count >= total) return;
    loading = true;
    const my = run;
    const list = await api(`/api/admin/customers?q=${encodeURIComponent(q)}&limit=${PAGE}&offset=${count}`).finally(() => { loading = false; });
    if (my !== run) return;
    $('.suggest', box)?.insertAdjacentHTML('beforeend', list.map(rowHtml).join(''));
    count += list.length;
    if (!list.length) total = count;
    bindRows();
  };
  const load = async () => {
    q = input.value.trim();
    const my = ++run;
    const [list, cnt] = await Promise.all([
      api(`/api/admin/customers?q=${encodeURIComponent(q)}&limit=${PAGE}&offset=0`),
      api(`/api/admin/customers/count?q=${encodeURIComponent(q)}`),
    ]);
    if (my !== run) return;
    count = list.length;
    total = cnt.total;
    box.innerHTML = list.length
      ? `<div class="meta-line cust-count-line">${q ? `${total} gevonden` : `${total} klanten`}</div><div class="suggest cust-browse">${list.map(rowHtml).join('')}</div>`
      : `<div class="meta-line" style="margin:-.25rem 0 .5rem">Geen klant gevonden.</div>`;
    const el = $('.suggest', box);
    if (el) el.onscroll = () => { if (el.scrollTop + el.clientHeight > el.scrollHeight - 60) loadMore(); };
    bindRows();
  };
  input.oninput = debounce(load, 200);
  if (onFocus) input.onfocus = () => { if (!box.innerHTML) load(); };
  else load();
  return { reload: load };
}

/** Aanbetaling (deels) terugstorten via Mollie; alleen de eigenaar */
async function refundDeposit(a) {
  const max = a.deposit_cents;
  const input = prompt(`Hoeveel terugstorten naar ${a.first_name || 'de klant'}? (maximaal ${euro(max)})`, (max / 100).toFixed(2).replace('.', ','));
  if (input === null) return;
  const cents = Math.round(Number(String(input).replace(/[^\d,.-]/g, '').replace(',', '.')) * 100);
  if (!cents || cents < 1 || cents > max) return toast(`Vul een bedrag in tussen € 0,01 en ${euro(max)}`);
  if (!confirm(`${euro(cents)} terugstorten via Mollie? Dit kan niet ongedaan worden gemaakt.`)) return;
  try {
    const r = await api(`/api/admin/appointments/${a.id}/refund-deposit`, { method: 'POST', body: { amount_cents: cents } });
    toast(r.refunded_cents >= r.amount_cents ? 'Aanbetaling teruggestort' : `${euro(cents)} teruggestort`);
    closeModal();
    if (S.tab === 'agenda') loadCalendar();
    else if (S.tab === 'klanten' && a.customer_id) showCustomer(a.customer_id);
  } catch (err) { toast(err.message); }
}
