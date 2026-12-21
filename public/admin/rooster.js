// Rooster per medewerker en afwezigheden (vrije dagen, vakantie, feestdagen).
// Gebruikt helpers uit common.js en admin.js (S, api, openModal, closeModal, toast, ...).
const R = { sub: 'rooster', date: null, data: null, past: false, absences: [], weeks: 1, explicit: false, justDragged: false };

const REPEAT_OPTS = { none: 'Niet herhalen', weekly: 'Wekelijks', biweekly: 'Tweewekelijks', every4weeks: 'Elke 4 weken' };
const MON_SHORT = MONTHS_SHORT;
const shortDate = (iso, year) => { const d = parseDate(iso); return `${d.getDate()} ${MON_SHORT[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ''}`; };
const hoursLabel = (min) => `${(min / 60).toLocaleString('nl-NL', { maximumFractionDigits: 2 })} u`;
const mondayOf = (iso) => { const wd = (parseDate(iso).getDay() + 6) % 7; return addDaysISO(iso, -wd); };

/** ISO-weeknummer */
function isoWeek(iso) {
  const d = parseDate(iso);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7)); // donderdag van die week
  const jan4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - jan4) / 864e5 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}

let roosterBound = false;
function bindRooster() {
  if (roosterBound) return;
  roosterBound = true;
  $$('#rooster-seg [data-rsub]').forEach((b) => (b.onclick = () => showRoosterSub(b.dataset.rsub)));
  $('#r-prev').onclick = () => { R.date = addDaysISO(R.date, -7 * R.weeks); loadRoster(); };
  $('#r-next').onclick = () => { R.date = addDaysISO(R.date, 7 * R.weeks); loadRoster(); };
  $$('#r-span [data-weeks]').forEach((b) => (b.onclick = () => {
    R.weeks = Number(b.dataset.weeks);
    R.explicit = true;
    try { localStorage.setItem('roster-weeks', String(R.weeks)); } catch {}
    loadRoster();
  }));
  try { const w = Number(localStorage.getItem('roster-weeks')); if (w === 1 || w === 2) { R.weeks = w; R.explicit = true; } } catch {}
  $('#r-today').onclick = () => { R.date = mondayOf(S.boot.today); loadRoster(); };
  $('#r-date').onchange = (e) => { if (e.target.value) { R.date = mondayOf(e.target.value); loadRoster(); } };
  $$('#abs-when [data-when]').forEach((b) => (b.onclick = () => {
    R.past = !!b.dataset.when;
    $$('#abs-when [data-when]').forEach((x) => x.classList.toggle('on', x === b));
    loadAbsences();
  }));
  $('#abs-add').onclick = () => openAbsence({});
  $('#abs-holidays').onclick = openHolidays;
}

function showRooster() {
  bindRooster();
  R.date = R.date || mondayOf(S.boot.today);
  showRoosterSub(R.sub);
}

function showRoosterSub(sub) {
  R.sub = sub;
  $$('#rooster-seg [data-rsub]').forEach((b) => b.classList.toggle('on', b.dataset.rsub === sub));
  $('#r-rooster').classList.toggle('hidden', sub !== 'rooster');
  $('#r-weeknav').classList.toggle('hidden', sub !== 'rooster');
  $('#r-afwezig').classList.toggle('hidden', sub !== 'afwezig');
  $('#r-absnav').classList.toggle('hidden', sub !== 'afwezig');
  if (sub === 'rooster') loadRoster();
  else loadAbsences();
}

/** Na een wijziging: rooster, afwezigheden en (indien open) de agenda verversen */
function refreshAfterRoster() {
  if (S.tab === 'rooster') (R.sub === 'rooster' ? loadRoster() : loadAbsences());
  if (S.tab === 'agenda') loadCalendar(true);
}

// ---------- Weekrooster ----------
const REP_ICON = { weekly: ['↻', 'Herhaalt elke week'], biweekly: ['↻2', 'Herhaalt om de week'], every4weeks: ['↻4', 'Herhaalt elke 4 weken'] };
const alternates = (w) => w.shifts.some((x) => x.repeat === 'biweekly' || x.repeat === 'every4weeks');
const allShifts = () => (R.data || []).flatMap((w) => w.shifts);

async function loadRoster() {
  try {
    const get = (i) => api(`/api/admin/roster?from=${addDaysISO(R.date, 7 * i)}&days=7`);
    const weeks = [await get(0)];
    // Om de week of om de 4 weken: dan zie je standaard twee weken onder elkaar
    if (!R.explicit && R.weeks === 1 && alternates(weeks[0])) R.weeks = 2;
    if (R.weeks === 2) weeks.push(await get(1));
    R.data = weeks;
    renderRoster();
  } catch (e) { toast(e.message); }
}

function weekHtml(w) {
  const { dates, staff } = w;
  const today = S.boot.today;
  const list = staff.filter((s) => s.active || Object.values(s.days).some((d) => d.shifts.length));
  let html = '<div class="rg-head rg-name">Medewerker</div>';
  for (const d of dates) {
    const dt = parseDate(d);
    html += `<div class="rg-head ${d === today ? 'today' : ''}">${DAYS_SHORT[dt.getDay()]} <strong>${dt.getDate()}</strong> ${MON_SHORT[dt.getMonth()]}</div>`;
  }
  for (const s of list) {
    html += `<div class="rg-name"><span class="avatar" style="background:${esc(s.color)}">${esc(initials(s.name))}</span>
      <span><strong>${esc(s.name)}</strong><small>${hoursLabel(s.planned_min)}${s.work_min !== s.planned_min ? ` · ${hoursLabel(s.work_min)} na afwezigheid` : ''}</small></span></div>`;
    for (const d of dates) {
      const day = s.days[d];
      // Tijdblokken per roosterregel samen tonen
      const groups = [];
      for (const b of day.shifts) {
        let g = groups.find((x) => x.shift_id === b.shift_id);
        if (!g) groups.push((g = { shift_id: b.shift_id, repeat: b.repeat, blocks: [] }));
        g.blocks.push(b);
      }
      const chips = groups.map((g) => {
        const [ico, tip] = REP_ICON[g.repeat] || [];
        return `<button class="shift-chip" data-shift="${g.shift_id}" data-date="${d}" data-staff="${s.id}" title="Wijzigen, of slepen naar een andere dag">
          ${g.blocks.map((b) => `<span>${b.start} - ${b.end}</span>`).join('')}${ico ? `<i class="rep" title="${tip}">${ico}</i>` : ''}</button>`;
      }).join('');
      const abs = day.absences.map((a) => `<button class="abs-chip ${a.staff_id === null ? 'company' : ''}" data-abs="${a.id}" title="${esc(a.description)}">
          ${esc(a.description)}${a.all_day ? '' : ` <small>${a.start}–${a.end}</small>`}</button>`).join('');
      const brks = (w.breaks || []).filter((b) => b.staff_id === s.id && b.date === d).map((b) => `<button class="brk-chip" data-brk="${b.id}" data-date="${d}" title="Pauze wijzigen">
          ☕ ${b.start}–${b.end}${b.label && b.label !== 'Pauze' ? ` <small>${esc(b.label)}</small>` : ''}${b.repeat !== 'none' ? '<i class="rep" title="Herhaalt">↻</i>' : ''}</button>`).join('');
      html += `<div class="rg-cell ${d === today ? 'today' : ''} ${groups.length ? '' : 'empty'}" data-date="${d}" data-staff="${s.id}">
        ${chips}${brks}${abs}<span class="rg-adds"><button class="rg-add" data-date="${d}" data-staff="${s.id}" title="Tijden toevoegen">+</button></span></div>`;
    }
  }
  if (!list.length) html += '<div class="rg-empty">Nog geen medewerkers. Voeg ze toe onder Medewerkers.</div>';
  return `<h2 class="r-week">Week ${isoWeek(dates[0])} <span>${shortDate(dates[0])} – ${shortDate(dates[6], true)}</span></h2>
    <div class="card roster-card"><div class="roster-grid">${html}</div></div>`;
}

function renderRoster() {
  $('#r-date').value = R.date;
  $$('#r-span [data-weeks]').forEach((b) => b.classList.toggle('on', Number(b.dataset.weeks) === R.weeks));
  const box = $('#roster-weeks');
  box.innerHTML = R.data.map(weekHtml).join('');
  const shiftById = (id) => allShifts().find((x) => x.id === id);
  const breaks = R.data.flatMap((w) => w.breaks || []);

  $$('.shift-chip', box).forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      if (R.justDragged) return;
      const sh = shiftById(Number(el.dataset.shift));
      if (sh) openShift({ staff_id: Number(el.dataset.staff), date: el.dataset.date, shift: sh });
    };
    el.addEventListener('pointerdown', (e) => startShiftDrag(e, el));
  });
  $$('.abs-chip', box).forEach((el) => (el.onclick = (e) => { e.stopPropagation(); openAbsenceById(Number(el.dataset.abs)); }));
  $$('.brk-chip', box).forEach((el) => (el.onclick = (e) => {
    e.stopPropagation();
    openBreak(breaks.find((b) => b.id === Number(el.dataset.brk) && b.date === el.dataset.date));
  }));
  $$('.rg-cell, .rg-add:not([data-brk-add])', box).forEach((el) => (el.onclick = (e) => {
    if (e.target.closest('.shift-chip, .abs-chip, .brk-chip, [data-brk-add]')) return;
    e.stopPropagation();
    if (R.justDragged) return;
    openShift({ staff_id: Number(el.dataset.staff), date: el.dataset.date });
  }));
}

// ---------- Werktijden slepen (verplaatsen of kopiëren) ----------
// Muis: direct slepen (met Alt of Ctrl ingedrukt staat "kopiëren" alvast aan).
// Aanraakscherm: eerst even vasthouden, net als in de agenda; vegen blijft scrollen.
function startShiftDrag(e, el) {
  if (e.button !== 0) return;
  const touch = e.pointerType !== 'mouse';
  let armed = !touch, timer = 0, dragging = false, ghost = null, over = null;
  const sx = e.clientX, sy = e.clientY;
  if (!touch) e.preventDefault();
  const blockScroll = (te) => { if (armed && te.cancelable) te.preventDefault(); };
  if (touch) {
    timer = setTimeout(() => { armed = true; el.classList.add('drag-armed'); navigator.vibrate?.(15); }, HOLD_MS);
    el.addEventListener('touchmove', blockScroll, { passive: false });
  }
  const setOver = (c) => { if (over === c) return; over?.classList.remove('drop-over'); over = c; over?.classList.add('drop-over'); };
  const cleanup = () => {
    clearTimeout(timer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    el.removeEventListener('touchmove', blockScroll);
    ghost?.remove();
    setOver(null);
    el.classList.remove('drag-armed', 'drag-src');
    document.body.classList.remove('rg-dragging');
  };
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (!armed) { if (Math.hypot(dx, dy) > 8) cleanup(); return; }
    if (!dragging && Math.hypot(dx, dy) < 5) return;
    if (!dragging) {
      dragging = true;
      ghost = el.cloneNode(true);
      ghost.classList.add('shift-ghost');
      ghost.style.width = `${el.offsetWidth}px`;
      document.body.appendChild(ghost);
      el.classList.add('drag-src');
      document.body.classList.add('rg-dragging');
    }
    ghost.style.left = `${ev.clientX - 16}px`;
    ghost.style.top = `${ev.clientY - 14}px`;
    if (ev.clientY < 70) window.scrollBy(0, -14);
    else if (ev.clientY > innerHeight - 70) window.scrollBy(0, 14);
    const cell = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('#roster-weeks .rg-cell');
    setOver(cell && !(cell.dataset.date === el.dataset.date && cell.dataset.staff === el.dataset.staff) ? cell : null);
  };
  const up = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const target = over;
    cleanup();
    if (!dragging) return;
    R.justDragged = true;
    setTimeout(() => { R.justDragged = false; }, 0);
    if (ev.type === 'pointercancel' || !target) return;
    askShiftMove(el, target, ev.altKey || ev.ctrlKey || ev.metaKey);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

function askShiftMove(el, cell, copyFirst) {
  const sh = allShifts().find((x) => x.id === Number(el.dataset.shift));
  if (!sh) return;
  const from = { date: el.dataset.date, staff: Number(el.dataset.staff) };
  const to = { date: cell.dataset.date, staff: Number(cell.dataset.staff) };
  const who = (id) => S.boot.staff.find((s) => s.id === id)?.name || '';
  const recurring = sh.repeat !== 'none';
  openModal('Werktijden verplaatsen of kopiëren', `
    <form id="mv-form" class="shift-form">
      <p style="margin-top:0"><strong>${esc(sh.times.map((t) => `${t.start}–${t.end}`).join(', '))}</strong></p>
      <p class="muted-txt">Van: ${esc(longDate(from.date))} · ${esc(who(from.staff))}</p>
      <p class="muted-txt" style="margin-bottom:1rem">Naar: <strong>${esc(longDate(to.date))} · ${esc(who(to.staff))}</strong></p>
      <label><span>Wat wil je doen?</span></label>
      <div class="seg-radio" style="margin-bottom:.8rem">
        <label><input type="radio" name="act" value="move" ${copyFirst ? '' : 'checked'}><span>Verplaatsen</span></label>
        <label><input type="radio" name="act" value="copy" ${copyFirst ? 'checked' : ''}><span>Kopiëren</span></label>
      </div>
      ${recurring ? `<label><span>Dit rooster herhaalt (${esc(REPEAT_OPTS[sh.repeat].toLowerCase())}). Geldt voor</span></label>
      <div class="seg-radio">
        <label><input type="radio" name="scope" value="one" checked><span>Alleen deze dag</span></label>
        <label><input type="radio" name="scope" value="future"><span>Deze en volgende</span></label>
      </div>` : ''}
      <p class="hint" id="mv-hint"></p>
      <div id="mv-msg"></div>
      <div class="actions">
        <button type="button" class="btn ghost" id="mv-cancel">Annuleren</button>
        <button class="btn" id="mv-ok">Verplaatsen</button>
      </div>
    </form>`);
  const f = $('#mv-form');
  const sync = () => {
    const copy = f.act.value === 'copy', future = f.scope?.value === 'future';
    $('#mv-ok').textContent = copy ? 'Kopiëren' : 'Verplaatsen';
    $('#mv-hint').textContent = !recurring
      ? (copy ? 'Dezelfde tijden komen ook op de nieuwe dag.' : 'De tijden gaan naar de nieuwe dag.')
      : future
        ? (copy ? 'Er komt een tweede reeks bij, met hetzelfde ritme, vanaf de nieuwe dag.' : 'De reeks gaat vanaf de nieuwe dag verder, met hetzelfde ritme. Eerdere weken blijven zoals ze zijn.')
        : (copy ? 'Dezelfde tijden komen eenmalig op de nieuwe dag; de reeks blijft zoals hij is.' : 'De reeks slaat deze dag over; op de nieuwe dag komen dezelfde tijden, eenmalig.');
  };
  f.addEventListener('change', sync);
  sync();
  $('#mv-cancel').onclick = () => closeModal();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const copy = f.act.value === 'copy';
    try {
      await api(`/api/admin/shifts/${sh.id}/move`, { method: 'POST', body: { date: from.date, to_date: to.date, to_staff: to.staff, copy, scope: f.scope?.value || 'one' } });
      closeModal();
      toast(copy ? 'Werktijden gekopieerd' : 'Werktijden verplaatst');
      refreshAfterRoster();
    } catch (err) { $('#mv-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

// ---------- Rooster bewerken ----------
function timeRow(t = {}) {
  return `<div class="time-row">
    <input type="time" class="t-start" value="${esc(t.start || '09:00')}" step="300" required>
    <span>–</span>
    <input type="time" class="t-end" value="${esc(t.end || '17:00')}" step="300" required>
    <button type="button" class="iconbtn t-del" title="Tijdblok verwijderen">×</button></div>`;
}

function openShift({ staff_id, date, shift }) {
  const st = S.boot.staff.find((s) => s.id === staff_id);
  const edit = !!shift;
  const recurring = edit && shift.repeat !== 'none';
  const h = S.boot.settings.opening_hours[parseDate(date).getDay()];
  const times = edit ? shift.times : [{ start: h?.open || '09:00', end: h?.close || '17:00' }];
  const repeat = edit ? shift.repeat : 'weekly';
  openModal(edit ? 'Rooster bewerken' : 'Rooster toevoegen', `
    <form id="shift-form" class="shift-form">
      <p class="muted-txt" style="margin-top:0"><strong>${esc(st?.name || '')}</strong> · ${esc(longDate(date))}</p>
      ${recurring ? `<label><span>Wijziging geldt voor</span></label>
        <div class="seg-radio" style="margin-bottom:.8rem">
          <label><input type="radio" name="scope" value="future" checked><span>Deze en volgende</span></label>
          <label><input type="radio" name="scope" value="one"><span>Alleen deze dag</span></label>
        </div>` : ''}
      <label><span>Tijd</span></label>
      <div id="time-rows">${times.map(timeRow).join('')}</div>
      <button type="button" class="r-link" id="add-time">+ Tijden toevoegen</button>
      <div id="repeat-fields">
        <label style="margin-top:.9rem"><span>Herhalen</span>
          <select name="repeat">${Object.entries(REPEAT_OPTS).map(([k, v]) => `<option value="${k}" ${k === repeat ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <div id="end-fields">
          <label><span>Eindigt</span></label>
          <div class="seg-radio">
            <label><input type="radio" name="ends" value="never" ${edit && shift.end_date ? '' : 'checked'}><span>Nooit</span></label>
            <label><input type="radio" name="ends" value="date" ${edit && shift.end_date ? 'checked' : ''}><span>Specifieke datum</span></label>
          </div>
          <label id="end-date-wrap" style="margin-top:.6rem"><span>Einddatum</span><input type="date" name="end_date" value="${esc(shift?.end_date || addDaysISO(date, 7 * 12))}" min="${date}"></label>
        </div>
      </div>
      <div id="shift-msg"></div>
      <div class="actions">
        ${edit ? '<button type="button" class="btn ghost danger-ghost" id="shift-del">Verwijderen</button>' : '<span></span>'}
        <button class="btn">Opslaan</button>
      </div>
    </form>`);
  const f = $('#shift-form');
  const sync = () => {
    const one = f.scope?.value === 'one';
    $('#repeat-fields').classList.toggle('hidden', one);
    $('#end-fields').classList.toggle('hidden', f.repeat.value === 'none');
    $('#end-date-wrap').classList.toggle('hidden', f.ends.value !== 'date');
    $$('.t-del', f).forEach((b) => (b.style.visibility = $$('.time-row', f).length > 1 ? '' : 'hidden'));
  };
  f.addEventListener('change', sync);
  f.addEventListener('click', (e) => { if (e.target.closest('.t-del')) { e.target.closest('.time-row').remove(); sync(); } });
  $('#add-time').onclick = () => {
    const rows = $$('.time-row', f);
    const last = rows[rows.length - 1];
    const from = last ? $('.t-end', last).value : '12:00';
    const m = Math.min(toMin(from || '12:00') + 60, 23 * 60);
    $('#time-rows').insertAdjacentHTML('beforeend', timeRow({ start: toHHMM(m), end: toHHMM(Math.min(m + 4 * 60, 23 * 60 + 55)) }));
    sync();
  };
  sync();

  const scope = () => f.scope?.value || 'future';
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      staff_id, date, scope: scope(),
      times: $$('.time-row', f).map((r) => ({ start: $('.t-start', r).value, end: $('.t-end', r).value })),
      repeat: f.repeat.value,
      end_date: f.repeat.value !== 'none' && f.ends.value === 'date' ? f.end_date.value : null,
    };
    try {
      await api(edit ? `/api/admin/shifts/${shift.id}` : '/api/admin/shifts', { method: edit ? 'PUT' : 'POST', body });
      closeModal();
      toast('Rooster opgeslagen');
      // Om de week of om de 4 weken: laat meteen twee weken zien
      if ((body.repeat === 'biweekly' || body.repeat === 'every4weeks') && R.weeks === 1) R.weeks = 2;
      refreshAfterRoster();
    } catch (err) { $('#shift-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  if (edit) $('#shift-del').onclick = async () => {
    const sc = recurring ? scope() : 'future';
    const what = !recurring ? 'deze werktijden' : sc === 'one' ? `de werktijden op ${longDate(date)}` : `deze werktijden vanaf ${longDate(date)}`;
    if (!confirm(`Weet je zeker dat je ${what} wilt verwijderen?`)) return;
    try {
      await api(`/api/admin/shifts/${shift.id}?date=${date}&scope=${sc}`, { method: 'DELETE' });
      closeModal();
      toast('Verwijderd');
      refreshAfterRoster();
    } catch (err) { $('#shift-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

// ---------- Afwezigheden ----------
function absenceWhen(a) {
  const sameDay = a.start_date === a.end_date;
  const year = (iso) => parseDate(iso).getFullYear() !== parseDate(S.boot.today).getFullYear();
  const day = (iso) => `${DAYS_SHORT[parseDate(iso).getDay()]} ${shortDate(iso, year(iso))}`;
  if (a.all_day) return sameDay ? day(a.start_date) : `${day(a.start_date)} – ${day(a.end_date)}`;
  return sameDay ? `${day(a.start_date)}, ${a.start}–${a.end}` : `${day(a.start_date)} ${a.start} – ${day(a.end_date)} ${a.end}`;
}

async function loadAbsences() {
  try {
    R.absences = await api(`/api/admin/absences${R.past ? '?past=1' : ''}`);
    renderAbsences();
  } catch (e) { toast(e.message); }
}

function renderAbsences() {
  const t = $('#abs-table');
  if (!R.absences.length) {
    t.innerHTML = `<tr><td class="muted-txt" style="padding:1.2rem">${R.past ? 'Geen eerdere afwezigheden.' : 'Geen geplande afwezigheden. Voeg vakanties, vrije dagen of feestdagen toe.'}</td></tr>`;
    return;
  }
  t.innerHTML = '<tr><th>Omschrijving</th><th>Datum</th><th>Geldt voor</th></tr>' + R.absences.map((a) => `
    <tr data-id="${a.id}" class="clickable"><td><strong>${esc(a.description)}</strong></td><td>${esc(absenceWhen(a))}</td>
      <td>${a.staff_id ? esc(a.staff_name || '') : '<span class="tag">Hele bedrijf</span>'}</td></tr>`).join('');
  $$('#abs-table [data-id]').forEach((tr) => (tr.onclick = () => openAbsence(R.absences.find((a) => a.id === Number(tr.dataset.id)))));
}

async function openAbsenceById(id) {
  let a = R.absences.find((x) => x.id === id);
  if (!a) {
    try {
      const [up, past] = await Promise.all([api('/api/admin/absences'), api('/api/admin/absences?past=1')]);
      a = [...up, ...past].find((x) => x.id === id);
    } catch (e) { return toast(e.message); }
  }
  if (a) openAbsence(a);
}

function openAbsence(a = {}, preset = {}) {
  const edit = !!a.id;
  const v = { all_day: true, start_date: S.boot.today, end_date: S.boot.today, start: '09:00', end: '17:00', staff_id: null, ...preset, ...a };
  const staff = S.boot.staff.filter((s) => s.active || s.id === v.staff_id);
  const forStaff = edit ? !!v.staff_id : (v.staff_id ?? null) !== null;
  openModal(edit ? 'Afwezigheid bewerken' : 'Afwezigheid toevoegen', `
    <form id="abs-form">
      <label><span>Omschrijving *</span><input name="description" value="${esc(v.description || '')}" placeholder="Bijv. vakantie, cursus, tandarts" required maxlength="120"></label>
      <label><span>Datum en tijd</span></label>
      <div class="abs-dates">
        <input type="date" name="start_date" value="${esc(v.start_date)}" required>
        <input type="time" name="start" value="${esc(v.start === '24:00' ? '23:55' : v.start)}" step="300" class="abs-time">
        <span>tot</span>
        <input type="date" name="end_date" value="${esc(v.end_date)}" required>
        <input type="time" name="end" value="${esc(v.end === '24:00' ? '23:55' : v.end)}" step="300" class="abs-time">
      </div>
      <label class="r-check"><input type="checkbox" name="all_day" ${v.all_day ? 'checked' : ''}> Hele dag</label>
      <label style="margin-top:.8rem"><span>Geldt voor</span></label>
      <div class="seg-radio">
        <label><input type="radio" name="scope" value="company" ${forStaff ? '' : 'checked'}><span>Hele bedrijf</span></label>
        <label><input type="radio" name="scope" value="staff" ${forStaff ? 'checked' : ''}><span>Medewerker</span></label>
      </div>
      <label id="abs-staff-wrap" style="margin-top:.6rem"><span>Medewerker</span>
        <select name="staff_id">${staff.map((s) => `<option value="${s.id}" ${s.id === v.staff_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <div id="abs-msg"></div>
      <div class="actions">
        ${edit ? '<button type="button" class="btn ghost danger-ghost" id="abs-del">Verwijderen</button>' : '<span></span>'}
        <button class="btn">Opslaan</button>
      </div>
    </form>`);
  const f = $('#abs-form');
  const sync = () => {
    $$('.abs-time', f).forEach((x) => x.classList.toggle('hidden', f.all_day.checked));
    $('#abs-staff-wrap').classList.toggle('hidden', f.scope.value !== 'staff');
    if (f.end_date.value < f.start_date.value) f.end_date.value = f.start_date.value;
    f.end_date.min = f.start_date.value;
  };
  f.addEventListener('change', sync);
  sync();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      description: f.description.value.trim(), start_date: f.start_date.value, end_date: f.end_date.value,
      all_day: f.all_day.checked, start: f.start.value, end: f.end.value,
      staff_id: f.scope.value === 'staff' ? Number(f.staff_id.value) : null,
    };
    try {
      await api(edit ? `/api/admin/absences/${a.id}` : '/api/admin/absences', { method: edit ? 'PUT' : 'POST', body });
      closeModal();
      toast('Afwezigheid opgeslagen');
      refreshAfterRoster();
    } catch (err) { $('#abs-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  if (edit) $('#abs-del').onclick = async () => {
    if (!confirm(`"${a.description}" verwijderen?`)) return;
    try {
      await api(`/api/admin/absences/${a.id}`, { method: 'DELETE' });
      closeModal();
      toast('Verwijderd');
      refreshAfterRoster();
    } catch (err) { $('#abs-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

function openHolidays() {
  const y = parseDate(S.boot.today).getFullYear();
  openModal('Nederlandse feestdagen toevoegen', `
    <form id="hol-form">
      <p class="muted-txt" style="margin-top:0">De feestdagen worden als afwezigheid voor het hele bedrijf toegevoegd: op die dagen kan er niet online geboekt worden. Feestdagen die er al staan worden overgeslagen.</p>
      <label><span>Jaar</span><select name="year">${[y, y + 1, y + 2].map((x) => `<option>${x}</option>`).join('')}</select></label>
      <label class="r-check"><input type="checkbox" name="opt" value="Goede Vrijdag"> Ook Goede Vrijdag</label>
      <label class="r-check"><input type="checkbox" name="opt" value="Bevrijdingsdag"> Ook Bevrijdingsdag (5 mei)</label>
      <div id="hol-msg"></div>
      <div class="actions"><span></span><button class="btn">Toevoegen</button></div>
    </form>`);
  $('#hol-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await api('/api/admin/absences/holidays', { method: 'POST', body: { year: Number(f.year.value), include: $$('input[name=opt]:checked', f).map((x) => x.value) } });
      closeModal();
      toast(r.added ? `${r.added} feestdag${r.added === 1 ? '' : 'en'} toegevoegd` : 'Alle feestdagen stonden er al');
      refreshAfterRoster();
    } catch (err) { $('#hol-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}
