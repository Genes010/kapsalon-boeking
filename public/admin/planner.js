// "Volgende afspraak" vanuit de kassa: met één tik naar de agenda, X weken verder.
// - De behandeling(en) van vandaag, met dezelfde duur en inwerktijd, staan klaar.
// - De agenda springt naar die week (het rooster, ook om-de-week-diensten, telt gewoon mee).
// - Handige, aansluitende tijden (zoals de strakke/slimme agenda online) worden gemarkeerd;
//   ★ = op haar vaste dag, zo dicht mogelijk bij haar gewone tijd.
// - Klik op een gemarkeerde tijd (of een andere plek) om de afspraak te maken.
// Gebruikt helpers uit common.js, admin.js en kassa.js.

const PLAN_WEEKS = [2, 4, 6, 8, 10];
const PLAN_INFO = new Map(); // klant-id → plan-info (vaste termijn, voorkeursdag)

function planInfo(customerId) {
  if (!PLAN_INFO.has(customerId)) {
    PLAN_INFO.set(customerId, api(`/api/admin/plan-info?customer_id=${customerId}`).catch((e) => { PLAN_INFO.delete(customerId); throw e; }));
  }
  return PLAN_INFO.get(customerId);
}

/** Wat er te plannen valt na deze bon: de klant en haar afspraken van vandaag */
function planSourceFromTicket(t) {
  const first = t.appts[0];
  const cust = t.customer?.id ? t.customer : first?.customer_id ? { id: first.customer_id, name: first.customer_name } : null;
  if (!cust) return null;
  if (!t.appts.length) {
    // Zonder afspraak uit de agenda (alleen een behandeling op de bon): plannen met die behandeling(en)
    const services = t.lines.filter((l) => l.kind === 'service' && l.ref_id).map((l) => ({ service_id: l.ref_id, staff_id: l.staff_id || null }));
    return services.length ? { customer_id: cust.id, customer_name: cust.name || '', appt_ids: [], services, date: S.boot.today } : null;
  }
  const ids = t.appts.filter((a) => !a.customer_id || a.customer_id === cust.id).map((a) => a.id);
  if (!ids.length) return null;
  return { customer_id: cust.id, customer_name: cust.name || first?.customer_name || '', appt_ids: ids, date: first.date };
}

function planButtonsHtml(id) {
  return `<div class="plan-next" id="${id}">
    <span class="pn-lbl">📅 Volgende afspraak</span>
    <span class="pn-btns">${PLAN_WEEKS.map((w) => `<button type="button" class="btn small ghost" data-weeks="${w}">+${w} weken</button>`).join('')}
      <button type="button" class="btn small ghost" data-weeks="custom">Zelf kiezen</button></span>
  </div>`;
}

/** Knoppen laten werken en de vaste termijn van de klant als favoriet vooraan zetten */
function wirePlanButtons(box, src) {
  if (!box || !src) return;
  box.onclick = (e) => {
    const b = e.target.closest('[data-weeks]');
    if (!b) return;
    let w = b.dataset.weeks;
    if (w === 'custom') {
      const v = prompt('Over hoeveel weken moet de volgende afspraak zijn?', box.dataset.fav || '7');
      if (v === null) return;
      w = Number(String(v).trim());
      if (!Number.isInteger(w) || w < 1 || w > 52) return toast('Kies een aantal weken van 1 tot en met 52');
    }
    startPlanMode(src, Number(w));
  };
  planInfo(src.customer_id).then((info) => {
    const fav = info.rebook_weeks || info.interval_weeks;
    if (!fav || !box.isConnected) return;
    box.dataset.fav = fav;
    const btns = $('.pn-btns', box);
    let b = $(`[data-weeks="${fav}"]`, btns);
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.dataset.weeks = fav; }
    b.className = 'btn small pn-fav';
    b.textContent = `★ +${fav} weken`;
    b.title = info.rebook_weeks ? 'De vaste termijn van deze klant' : 'Zelfde termijn als de vorige keer';
    btns.prepend(b);
  }).catch(() => { /* zonder favoriet */ });
}

// ---------- Planmodus in de agenda ----------
async function startPlanMode(src, weeks) {
  closeModal(true);
  let list = [];
  let info = { pref: null, rebook_weeks: null };
  try {
    const [r, i] = await Promise.all([api(`/api/admin/calendar?from=${src.date}&days=1`), planInfo(src.customer_id).catch(() => info)]);
    info = i;
    list = r.appointments.filter((a) => src.appt_ids.includes(a.id));
    if (!list.length) list = r.appointments.filter((a) => a.customer_id === src.customer_id && a.status === 'booked');
  } catch (e) { return toast(e.message); }
  if (!list.length && src.services?.length) list = apptsFromServices(src.services);
  if (!list.length) return toast('De afspraak van vandaag is niet gevonden');
  list.sort((a, b) => a.start_min - b.start_min);
  const first = list[0].start_min;
  const items = list.map((a) => ({
    service_id: a.service_id, service_name: a.service_name || 'Afspraak', staff_id: a.staff_id, staff_name: a.staff_name,
    offset: a.start_min - first, duration: a.end_min - a.start_min, gap_start: a.gap_min ? a.gap_start : null, gap_min: a.gap_min || 0,
  }));
  const span = Math.max(...items.map((it) => it.offset + it.duration));
  const target = addDaysISO(src.date, weeks * 7);
  if (S.moving) { S.moving = null; renderMoveBar(); }
  S.planning = {
    ...src, items, span, weeks, target, pref: info.pref, has_rebook: !!info.rebook_weeks,
    staff_id: items[0].staff_id, prev: { mode: S.mode, staffFilter: S.staffFilter, date: S.date }, slots: null, slotsKey: '',
  };
  S.mode = 'week';
  S.staffFilter = String(items[0].staff_id);
  S.date = target;
  $('#staff-filter').value = S.staffFilter;
  renderPlanBar();
  syncToolbar();
  switchTab('agenda');
}

/** Behandelingen van de bon als (denkbeeldige) afspraken achter elkaar, met hun duur en inwerktijd */
function apptsFromServices(services) {
  const staff = S.boot.staff.filter((x) => x.active !== 0);
  let at = 9 * 60;
  return services.map((x) => {
    const svc = S.boot.services.find((s) => s.id === x.service_id);
    if (!svc) return null;
    const st = staff.find((m) => m.id === x.staff_id) || staff[0];
    const a = { service_id: svc.id, service_name: svc.name, staff_id: st?.id, staff_name: st?.name || '', start_min: at, end_min: at + (svc.duration_min || 30),
      gap_start: svc.process_min ? svc.apply_min : null, gap_min: svc.process_min || 0 };
    at = a.end_min;
    return a;
  }).filter(Boolean);
}

function stopPlanMode() {
  const P = S.planning;
  if (!P) return;
  S.planning = null;
  S.mode = P.prev.mode;
  S.staffFilter = P.prev.staffFilter;
  $('#staff-filter').value = S.staffFilter;
  renderPlanBar();
  syncToolbar();
  if (S.tab === 'agenda') loadCalendar(true);
}

function renderPlanBar() {
  const bar = $('#plan-bar');
  const P = S.planning;
  bar.classList.toggle('hidden', !P);
  document.body.classList.toggle('planning', !!P);
  if (!P) { bar.innerHTML = ''; return; }
  const what = P.items.map((it) => it.service_name).join(' + ');
  const pref = P.pref ? ` ★ = haar vaste dag (${DAYS[P.pref.weekday]} rond ${toHHMM(P.pref.start_min)}).` : '';
  bar.innerHTML = `<span class="mv-ico">📅</span>
    <span class="grow"><strong>Volgende afspraak:</strong> ${esc(P.customer_name)} · ${esc(what)} (${fmtDur(P.span)}) · +${P.weeks} weken.
      <span id="plan-msg">Handige tijden worden gemarkeerd.</span>${pref} Klik op een tijd om te plannen.</span>
    <button class="btn small ghost" id="pl-prev" title="Week eerder">‹ week</button>
    <button class="btn small ghost" id="pl-next" title="Week later">week ›</button>
    <button class="btn small ghost" id="pl-kassa">Terug naar de kassa</button>
    <button class="btn small ghost" id="pl-stop">Stoppen</button>`;
  $('#pl-prev').onclick = () => step(-1);
  $('#pl-next').onclick = () => step(1);
  $('#pl-stop').onclick = stopPlanMode;
  $('#pl-kassa').onclick = () => { stopPlanMode(); switchTab('kassa'); };
}
const fmtDur = (m) => (m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} uur` : `${m} min`);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.planning && $('#overlay').classList.contains('hidden')) stopPlanMode();
});

/** Na het tekenen van de agenda: handige tijden erin zetten (eerst ophalen voor deze week) */
async function drawPlanSlots(cols, lo) {
  const P = S.planning;
  if (!P || !cols.length) return;
  const dates = [...new Set(cols.map((c) => c.date))];
  const staffId = cols[0].staff?.id || P.staff_id;
  const key = `${dates[0]}|${dates.length}|${staffId}`;
  if (P.slotsKey !== key) {
    P.slotsKey = key;
    P.slots = null;
    const it = P.items[0];
    const qs = new URLSearchParams({ from: dates[0], days: dates.length, duration: P.span, staff_id: staffId });
    if (P.items.length === 1 && it.gap_min) { qs.set('gap_start', it.gap_start); qs.set('gap_min', it.gap_min); }
    if (P.items.length === 1 && it.service_id) qs.set('service_id', it.service_id);
    try {
      const r = await api(`/api/admin/plan-slots?${qs}`);
      if (S.planning !== P || P.slotsKey !== key) return;
      P.slots = r.slots.filter((s) => s.staff_ids.includes(staffId));
    } catch (e) { P.slots = []; toast(e.message); }
  }
  if (!P.slots) return;
  // ★: op haar vaste weekdag, de tijd die het dichtst bij haar gewone begintijd ligt
  const best = new Set();
  if (P.pref) {
    for (const d of dates) {
      if (new Date(`${d}T12:00:00`).getDay() !== P.pref.weekday) continue;
      const day = P.slots.filter((s) => s.date === d);
      if (!day.length) continue;
      const near = day.reduce((a, b) => (Math.abs(toMin(b.time) - P.pref.start_min) < Math.abs(toMin(a.time) - P.pref.start_min) ? b : a));
      best.add(`${near.date} ${near.time}`);
    }
  }
  $$('#calendar .plan-slot').forEach((el) => el.remove());
  $$('#calendar .cal-col').forEach((col) => {
    const c = cols[Number(col.dataset.col)];
    if (!c) return;
    for (const s of P.slots) {
      if (s.date !== c.date || (c.staff && !s.staff_ids.includes(c.staff.id))) continue;
      const m = toMin(s.time);
      const star = best.has(`${s.date} ${s.time}`);
      const el = document.createElement('div');
      el.className = `plan-slot${star ? ' best' : ''}`;
      el.dataset.min = m;
      el.style.top = `${(m - lo) * PX_PER_MIN}px`;
      el.style.height = `${P.span * PX_PER_MIN}px`;
      el.innerHTML = `<span>${star ? '★ ' : ''}${s.time}–${toHHMM(m + P.span)}</span>`;
      el.title = star ? 'Op haar vaste dag, dicht bij haar gewone tijd' : 'Sluit mooi aan in de agenda';
      col.appendChild(el);
    }
  });
  const msg = $('#plan-msg');
  if (msg) msg.textContent = P.slots.length ? `${P.slots.length} handige ${P.slots.length === 1 ? 'tijd' : 'tijden'} in deze week.` : 'Geen aansluitende tijden in deze week: kies zelf een plek of kijk een week verder.';
  if (best.size) $('#calendar .plan-slot.best')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/** Klik in de agenda tijdens het plannen */
async function planHere(c, minute) {
  const P = S.planning;
  const staff = c.staff || staffById(P.staff_id);
  const rows = P.items.map((it) => `  ${toHHMM(minute + it.offset)} ${it.service_name}${it.staff_id !== P.staff_id ? ` (bij ${it.staff_name})` : ''}`);
  const q = `Volgende afspraak inplannen?\n\n${P.customer_name}\n${longDate(c.date)} ${toHHMM(minute)}–${toHHMM(minute + P.span)} bij ${staff.name}\n${rows.join('\n')}`;
  if (!confirm(q)) return;
  let made = 0;
  try {
    for (const it of P.items) {
      const staffId = it.staff_id === P.staff_id ? staff.id : it.staff_id;
      const body = {
        customer_id: P.customer_id, staff_id: staffId, service_id: it.service_id ?? null, date: c.date,
        start: toHHMM(minute + it.offset), duration_min: it.duration, gap_min: it.gap_min || 0,
      };
      if (it.gap_min) body.gap_start = it.gap_start;
      await saveWithOverlap((allow) => api('/api/admin/appointments', { method: 'POST', body: { ...body, allow_overlap: allow } }));
      made++;
    }
  } catch (err) {
    if (err.message !== 'cancelled') toast(err.message);
    if (!made) return loadCalendar(true);
  }
  const weeks = Math.round((Date.parse(c.date) - Date.parse(P.date)) / (7 * 86400000));
  // Vaste termijn alleen invullen als de klant er nog geen heeft (een bewuste keuze niet overschrijven)
  if (!P.has_rebook && weeks >= 1 && weeks <= 52) api(`/api/admin/customers/${P.customer_id}/rebook`, { method: 'POST', body: { weeks } }).catch(() => {});
  PLAN_INFO.delete(P.customer_id);
  toast(`Volgende afspraak gepland: ${longDate(c.date)} ${toHHMM(minute)}`);
  stopPlanMode();
  S.date = c.date;
  syncToolbar();
  loadCalendar();
}
