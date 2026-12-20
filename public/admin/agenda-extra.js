// Agenda-extra's: afspraak verplaatsen naar een andere dag (ook weken verder), de eerstvolgende vrije tijd
// zoeken bij een nieuwe afspraak, en terugkerende pauzes. Gebruikt helpers uit common.js en admin.js.

const shortDay = (iso) => { const d = parseDate(iso); return `${DAYS_SHORT[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`; };

/** Knoppen met vrije tijden, gegroepeerd per dag */
function slotButtons(slots, { showDay = true, showStaff = true } = {}) {
  const byDay = {};
  for (const s of slots) (byDay[s.date] ||= []).push(s);
  return Object.entries(byDay).map(([d, list]) => `<div class="fs-day">${showDay ? `<strong>${esc(shortDay(d))}</strong>` : ''}
    <div class="chips">${list.map((s) => `<button type="button" data-slot='${esc(JSON.stringify({ date: s.date, time: s.time, staff_id: s.staff_id, staff_name: s.staff_name }))}'>${s.time}${showStaff ? ` <small>${esc(s.staff_name)}</small>` : ''}</button>`).join('')}</div></div>`).join('');
}

// ---------- Eerstvolgende vrije tijd (nieuwe afspraak) ----------
/** In het afspraakvenster: zoek de eerste vrije tijd voor de gekozen behandeling en vul die in */
async function showNextFree(f, box) {
  const svc = f.service_id.value;
  const only = $('#nf-only')?.checked;
  const q = new URLSearchParams({ count: 9, duration: f.duration_min.value || '' });
  if (svc) q.set('service_id', svc);
  if (only) q.set('staff_id', f.staff_id.value);
  if (f.has_gap?.checked) { q.set('gap_start', f.gap_start.value); q.set('gap_min', f.gap_min.value); } else q.set('gap_min', '0');
  box.innerHTML = '<div class="meta-line">Zoeken…</div>';
  try {
    const r = await api(`/api/admin/next-free?${q}`);
    const staffName = S.boot.staff.find((s) => s.id === Number(f.staff_id.value))?.name || '';
    box.innerHTML = `<div class="nf-head"><strong>Eerste vrije tijden</strong>
        <label class="radio"><input type="checkbox" id="nf-only" ${only ? 'checked' : ''}> alleen ${esc(staffName)}</label>
        <button type="button" class="iconbtn" id="nf-close" title="Sluiten">×</button></div>
      ${r.slots.length ? slotButtons(r.slots, { showStaff: !only }) : '<div class="meta-line">Geen vrije tijd gevonden in de komende 3 maanden.</div>'}`;
    $('#nf-only').onchange = () => showNextFree(f, box);
    $('#nf-close').onclick = () => { box.innerHTML = ''; };
    $$('[data-slot]', box).forEach((b) => (b.onclick = () => {
      const s = JSON.parse(b.dataset.slot);
      f.date.value = s.date;
      f.start.value = s.time;
      f.staff_id.value = String(s.staff_id);
      for (const el of [f.date, f.start, f.staff_id]) { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
      $$('[data-slot]', box).forEach((x) => x.classList.toggle('on', x === b));
      toast(`${shortDay(s.date)} om ${s.time} bij ${s.staff_name} ingevuld`);
    }));
  } catch (e) { box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
}

// ---------- Verplaatsen ----------
function openMove(a) {
  const staff = S.boot.staff.filter((s) => s.active || s.id === a.staff_id);
  openModal('Afspraak verplaatsen', `
    <div class="move-now"><strong>${esc(a.customer_name || 'Blokkade')}</strong> · ${esc(a.service_name || a.notes || '')}<br>
      <span class="meta-line">Nu: ${esc(longDate(a.date))} ${a.start}–${a.end} bij ${esc(a.staff_name)}</span></div>
    <div class="row3">
      <label><span>Nieuwe datum</span><input type="date" id="mv-date" value="${a.date}"></label>
      <label><span>Medewerker</span><select id="mv-staff"><option value="">Iedereen</option>
        ${staff.map((s) => `<option value="${s.id}" ${s.id === a.staff_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label><span>Snel kiezen</span><select id="mv-jump"><option value="">—</option>
        ${[1, 2, 3, 4, 5, 6, 8, 10, 12].map((w) => `<option value="${w * 7}">${w} ${w === 1 ? 'week' : 'weken'} later</option>`).join('')}</select></label>
    </div>
    <div id="mv-slots" class="mv-slots"><div class="empty">Laden…</div></div>
    <div class="mv-manual"><span class="meta-line">Of een eigen tijd:</span> <input type="time" id="mv-time" step="300" value="${a.start}"> <button type="button" class="btn small ghost" id="mv-manual">Naar deze tijd</button></div>
    <div id="mv-msg"></div>
    <div class="actions"><button type="button" class="btn ghost" id="mv-back">Terug</button><span></span></div>`, { wide: true });
  const load = async () => {
    const date = $('#mv-date').value;
    const q = new URLSearchParams({ exclude_id: a.id });
    if ($('#mv-staff').value) q.set('staff_id', $('#mv-staff').value);
    $('#mv-slots').innerHTML = '<div class="empty">Laden…</div>';
    try {
      const day = await api(`/api/admin/free?${q}&date=${date}`);
      let html = day.slots.length
        ? `<h3>Vrij op ${esc(longDate(date))}</h3>${slotButtons(day.slots, { showDay: false, showStaff: !$('#mv-staff').value })}`
        : `<div class="meta-line">Op ${esc(longDate(date))} is er geen vrije tijd${$('#mv-staff').value ? ' bij deze medewerker' : ''}.</div>`;
      const next = await api(`/api/admin/next-free?${q}&from=${addDaysISO(date, 1)}&count=6`);
      if (next.slots.length) html += `<h3>Eerstvolgende vrije tijden daarna</h3>${slotButtons(next.slots, { showStaff: !$('#mv-staff').value })}`;
      $('#mv-slots').innerHTML = html;
      $$('#mv-slots [data-slot]').forEach((b) => (b.onclick = () => moveTo(a, JSON.parse(b.dataset.slot))));
    } catch (e) { $('#mv-slots').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  };
  $('#mv-date').onchange = load;
  $('#mv-staff').onchange = load;
  $('#mv-jump').onchange = (e) => { if (e.target.value) { $('#mv-date').value = addDaysISO(a.date, Number(e.target.value)); load(); } };
  $('#mv-manual').onclick = () => {
    const sid = Number($('#mv-staff').value) || a.staff_id;
    moveTo(a, { date: $('#mv-date').value, time: $('#mv-time').value, staff_id: sid, staff_name: staffById(sid)?.name || '' });
  };
  $('#mv-back').onclick = () => openAppt(a);
  load();
}

async function moveTo(a, s) {
  const otherStaff = s.staff_id !== a.staff_id;
  if (!confirm(`Afspraak naar deze tijd verplaatsen?\n\n${longDate(s.date)} om ${s.time}${otherStaff ? ` bij ${s.staff_name}` : ''}\n(was ${longDate(a.date)} om ${a.start}${otherStaff ? ` bij ${a.staff_name}` : ''})`)) return;
  try {
    await saveWithOverlap((allow) => api(`/api/admin/appointments/${a.id}`, { method: 'PUT', body: { date: s.date, start: s.time, staff_id: s.staff_id, allow_overlap: allow } }));
    closeModal();
    toast(`Verplaatst naar ${shortDay(s.date)} ${s.time}`);
    askMovedMessage(a, { date: s.date, start: s.time });
    if (S.tab === 'agenda') {
      S.date = s.date;
      syncToolbar();
      loadCalendar();
    } else if (S.tab === 'klanten' && a.customer_id) showCustomer(a.customer_id);
  } catch (err) {
    if (err.message !== 'cancelled') $('#mv-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
  }
}


// ---------- Terugkerende pauzes ----------
const BRK_REPEAT = { none: 'Niet herhalen', weekly: 'Elke week', biweekly: 'Om de week', '4weekly': 'Elke 4 weken' };

/** Pauze maken of wijzigen. br: bestaande pauze (met date = de geklikte dag) of { staff_id, date, start } */
function openBreak(br) {
  const isNew = !br.id;
  const date = br.date || S.date;
  const startVal = br.start || (br.start_min != null ? toHHMM(br.start_min) : '12:30');
  const series = !isNew && br.repeat !== 'none';
  openModal(isNew ? 'Terugkerende pauze' : 'Pauze', `
    <form id="brk-form">
      <div class="row2">
        <label><span>Medewerker</span><select name="staff_id">${S.boot.staff.filter((s) => s.active || s.id === br.staff_id).map((s) => `<option value="${s.id}" ${s.id === Number(br.staff_id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label><span>Omschrijving</span><input name="label" value="${esc(br.label || 'Pauze')}" placeholder="bv. Lunchpauze"></label>
      </div>
      <div class="row3">
        <label><span>${isNew ? 'Eerste dag' : 'Dag'}</span><input type="date" name="date" value="${isNew ? date : (series ? date : br.start_date)}"></label>
        <label><span>Begintijd</span><input type="time" name="start" step="300" value="${startVal}"></label>
        <label><span>Duur (min)</span><input type="number" name="duration_min" min="5" max="480" step="5" value="${br.duration_min || 30}"></label>
      </div>
      <div class="row2">
        <label><span>Herhalen</span><select name="repeat">${Object.entries(BRK_REPEAT).map(([k, l]) => `<option value="${k}" ${k === (br.repeat || 'weekly') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label><span>Tot en met (optioneel)</span><input type="date" name="end_date" value="${br.end_date || ''}"></label>
      </div>
      <p class="meta-line" id="brk-sum" style="margin-top:-.3rem"></p>
      ${series ? `<label><span>Wijziging geldt voor</span><select name="scope">
          <option value="day">Alleen ${esc(longDate(date))}</option><option value="from">Deze en volgende keren</option><option value="all">Alle keren (de hele reeks)</option></select></label>` : ''}
      <div id="brk-msg"></div>
      <div class="actions">${isNew ? '<span></span>' : '<button type="button" class="btn ghost danger-ghost" id="brk-del">Verwijderen</button>'}<button class="btn">Opslaan</button></div>
    </form>`);
  const f = $('#brk-form');
  const sum = () => {
    const d = parseDate(f.date.value || date);
    const r = f.repeat.value;
    $('#brk-sum').textContent = r === 'none'
      ? `Eenmalig op ${longDate(f.date.value)}.`
      : `${BRK_REPEAT[r]} op ${DAYS[d.getDay()]} van ${f.start.value} tot ${toHHMM(toMin(f.start.value) + (Number(f.duration_min.value) || 0))}${f.end_date.value ? `, tot en met ${longDate(f.end_date.value)}` : ''}. Online kan er dan niet geboekt worden.`;
  };
  f.oninput = sum;
  f.onchange = sum;
  sum();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { staff_id: Number(f.staff_id.value), label: f.label.value, start: f.start.value, duration_min: Number(f.duration_min.value), repeat: f.repeat.value, end_date: f.end_date.value };
    try {
      if (isNew) await api('/api/admin/breaks', { method: 'POST', body: { ...body, start_date: f.date.value } });
      else {
        const scope = f.scope?.value || 'all';
        // Bij de hele reeks blijft de eerste dag staan, tenzij er geen reeks is
        const extra = scope === 'all' ? (series ? {} : { start_date: f.date.value }) : { date };
        await api(`/api/admin/breaks/${br.id}`, { method: 'PUT', body: { ...body, ...extra, scope } });
      }
      closeModal();
      toast('Pauze opgeslagen');
      refreshAfterRoster();
    } catch (err) { $('#brk-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  if ($('#brk-del')) $('#brk-del').onclick = async () => {
    const scope = f.scope?.value || 'all';
    const what = { day: `de pauze op ${longDate(date)}`, from: `deze pauze vanaf ${longDate(date)}`, all: 'deze pauze (alle keren)' }[scope];
    if (!confirm(`${what[0].toUpperCase()}${what.slice(1)} verwijderen?`)) return;
    await api(`/api/admin/breaks/${br.id}?scope=${scope}&date=${date}`, { method: 'DELETE' });
    closeModal();
    toast('Pauze verwijderd');
    refreshAfterRoster();
  };
}
