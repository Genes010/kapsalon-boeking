// Behandelingen → Pauzes: vaste pauzes per medewerker op gekozen weekdagen (ook meerdere per dag),
// die als blok in de agenda staan. Onder water is het per weekdag één terugkerende pauze; hier zie je ze per groep.

const BRK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const BRK_PRESETS = [['Koffiepauze', '10:30', 15], ['Lunchpauze', '12:30', 30], ['Theepauze', '15:30', 15]];
let BRK_LIST = [];

const brkWeekday = (iso) => parseDate(iso).getDay();
const brkKey = (b) => [b.staff_id, b.label, b.start_min, b.duration_min, b.repeat, b.end_date || '', b.repeat === 'none' ? b.start_date : ''].join('|');

/** Pauzes groeperen: zelfde medewerker, omschrijving, tijd, duur en herhaling → één regel met de dagen */
function breakGroups(list) {
  const map = new Map();
  for (const b of list) {
    const k = brkKey(b);
    if (!map.has(k)) map.set(k, { ...b, rows: [] });
    map.get(k).rows.push(b);
  }
  return [...map.values()].map((g) => ({ ...g, days: [...new Set(g.rows.map((r) => brkWeekday(r.start_date)))].sort((a, b) => BRK_ORDER.indexOf(a) - BRK_ORDER.indexOf(b)) }));
}

async function loadBreaksTab() {
  try { BRK_LIST = await api('/api/admin/breaks'); } catch (e) { return toast(e.message); }
  const today = S.boot.today;
  const groups = breakGroups(BRK_LIST);
  const active = groups.filter((g) => (g.repeat === 'none' ? g.rows[0].start_date >= today : !g.end_date || g.end_date >= today));
  const past = groups.length - active.length;
  const staff = S.boot.staff.filter((s) => s.active);
  $('#brk-list').innerHTML = active.length ? staff.map((s) => {
    const gs = active.filter((g) => g.staff_id === s.id).sort((a, b) => a.start_min - b.start_min);
    if (!gs.length) return '';
    return `<div class="card brk-card"><h3><span class="staff-dot" style="background:${esc(s.color || '#999')}"></span>${esc(s.name)}</h3>
      <table class="tbl plain">${gs.map((g) => `<tr class="clickable" data-grp="${esc(brkKey(g))}">
        <td><strong>☕ ${esc(g.label)}</strong></td>
        <td>${toHHMM(g.start_min)}–${toHHMM(g.start_min + g.duration_min)} <span class="muted-txt">(${g.duration_min} min)</span></td>
        <td>${g.repeat === 'none' ? `eenmalig op ${esc(longDate(g.rows[0].start_date))}` : `${BRK_REPEAT[g.repeat].toLowerCase()} op <strong>${g.days.map((d) => DAYS_SHORT[d]).join(', ')}</strong>`}
          ${g.end_date ? `<span class="muted-txt"> · t/m ${dmyDate(g.end_date)}</span>` : ''}
          ${g.rows.some((r) => r.start_date > today) ? `<span class="muted-txt"> · vanaf ${dmyDate(g.rows.map((r) => r.start_date).sort()[0])}</span>` : ''}</td>
        <td class="num"><button class="linkish">wijzigen</button></td></tr>`).join('')}</table></div>`;
  }).join('') : '<div class="card empty">Nog geen pauzes. Met <em>+ Pauze</em> zet je bijvoorbeeld een lunchpauze van 12:30 tot 13:00 op alle werkdagen in de agenda.</div>';
  if (past) $('#brk-list').insertAdjacentHTML('beforeend', `<p class="meta-line">${past} afgelopen ${past === 1 ? 'pauze' : 'pauzes'} niet getoond.</p>`);
  $$('#brk-list [data-grp]').forEach((tr) => (tr.onclick = () => openBreakGroup(groups.find((g) => brkKey(g) === tr.dataset.grp))));
}

/** Nieuwe pauze(s) of een groep wijzigen */
function openBreakGroup(g = null) {
  const isNew = !g;
  const oh = S.boot.settings.opening_hours || {};
  const days = isNew ? BRK_ORDER.filter((d) => oh[d]) : g.days;
  const staff = S.boot.staff.filter((s) => s.active || s.id === g?.staff_id);
  const filterStaff = Number(S.staffFilter) || null;
  openModal(isNew ? 'Pauze in de agenda zetten' : 'Pauze wijzigen', `
    <form id="bg-form">
      ${isNew ? `<div class="bg-presets">${BRK_PRESETS.map(([l, t, m]) => `<button type="button" class="chip" data-pre="${l}|${t}|${m}">${l} ${t} (${m} min)</button>`).join('')}</div>` : ''}
      <label><span>Omschrijving</span><input name="label" value="${esc(g?.label || 'Lunchpauze')}" maxlength="60"></label>
      <div class="row3">
        <label><span>Begintijd</span><input type="time" name="start" step="300" value="${g ? toHHMM(g.start_min) : '12:30'}" required></label>
        <label><span>Duur (min)</span><input type="number" name="duration_min" min="5" max="480" step="5" value="${g?.duration_min || 30}" required></label>
        <label><span>Herhalen</span><select name="repeat">${Object.entries(BRK_REPEAT).map(([k, l]) => `<option value="${k}" ${k === (g?.repeat || 'weekly') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <div id="bg-days-wrap"><span class="lbl">Op welke dagen</span>
        <div class="chips bg-days">${BRK_ORDER.map((d) => `<button type="button" data-day="${d}" class="${days.includes(d) ? 'on' : ''}">${DAYS_SHORT[d]}</button>`).join('')}</div></div>
      <div id="bg-once-wrap" class="hidden"><label><span>Datum</span><input type="date" name="once" value="${g?.repeat === 'none' ? g.rows[0].start_date : S.boot.today}"></label></div>
      ${isNew ? `<span class="lbl">Voor wie</span>
        <div class="chips bg-staff">${staff.map((s) => `<button type="button" data-st="${s.id}" class="${!filterStaff || filterStaff === s.id ? 'on' : ''}">${esc(s.name)}</button>`).join('')}</div>`
        : `<p class="meta-line">Voor ${esc(staff.find((s) => s.id === g.staff_id)?.name || '')}</p>`}
      <div class="row2">
        <label><span>${isNew ? 'Ingaan op' : 'Nieuwe dagen ingaan op'}</span><input type="date" name="from" value="${S.boot.today}"></label>
        <label><span>Tot en met (optioneel)</span><input type="date" name="end_date" value="${g?.end_date || ''}"></label>
      </div>
      <p class="meta-line" id="bg-sum"></p>
      <div id="bg-msg"></div>
      <div class="actions">${isNew ? '<span></span>' : '<button type="button" class="btn ghost danger-ghost" id="bg-del">Verwijderen</button>'}<button class="btn">${isNew ? 'In de agenda zetten' : 'Opslaan'}</button></div>
    </form>`);
  const f = $('#bg-form');
  const sel = (box) => $$(`${box} button.on`).map((b) => Number(b.dataset.day ?? b.dataset.st));
  const sum = () => {
    const once = f.repeat.value === 'none';
    $('#bg-days-wrap').classList.toggle('hidden', once);
    $('#bg-once-wrap').classList.toggle('hidden', !once);
    const ds = sel('.bg-days');
    const end = toHHMM(toMin(f.start.value || '00:00') + (Number(f.duration_min.value) || 0));
    const who = isNew ? sel('.bg-staff').length : 1;
    $('#bg-sum').textContent = once
      ? `Eenmalig op ${longDate(f.once.value)} van ${f.start.value} tot ${end}.`
      : ds.length ? `${BRK_REPEAT[f.repeat.value]} op ${ds.map((d) => DAYS[d]).join(', ')} van ${f.start.value} tot ${end}${who > 1 ? `, voor ${who} medewerkers` : ''}. Online kan er dan niet geboekt worden. Een tweede pauze op dezelfde dag voeg je gewoon apart toe.` : 'Kies minstens één dag.';
  };
  $$('.bg-days button, .bg-staff button').forEach((b) => (b.onclick = () => { b.classList.toggle('on'); sum(); }));
  $$('[data-pre]').forEach((b) => (b.onclick = () => { const [l, t, m] = b.dataset.pre.split('|'); f.label.value = l; f.start.value = t; f.duration_min.value = m; sum(); }));
  f.oninput = sum;
  f.onchange = sum;
  sum();
  /** Eerste datum op of na `from` die op weekdag `d` valt */
  const firstOn = (from, d) => { let x = from; while (brkWeekday(x) !== d) x = addDaysISO(x, 1); return x; };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const msg = (t) => { $('#bg-msg').innerHTML = `<div class="msg err">${esc(t)}</div>`; };
    const once = f.repeat.value === 'none';
    const ds = once ? [brkWeekday(f.once.value)] : sel('.bg-days');
    if (!ds.length) return msg('Kies minstens één dag');
    const base = { label: f.label.value.trim() || 'Pauze', start: f.start.value, duration_min: Number(f.duration_min.value), repeat: f.repeat.value, end_date: f.end_date.value };
    const from = f.from.value || S.boot.today;
    try {
      if (isNew) {
        const who = sel('.bg-staff');
        if (!who.length) return msg('Kies voor wie de pauze is');
        for (const sid of who) for (const d of ds) {
          await api('/api/admin/breaks', { method: 'POST', body: { ...base, staff_id: sid, start_date: once ? f.once.value : firstOn(from, d) } });
        }
      } else {
        for (const r of g.rows) {
          const d = brkWeekday(r.start_date);
          if (once || ds.includes(d)) await api(`/api/admin/breaks/${r.id}`, { method: 'PUT', body: { ...base, staff_id: g.staff_id, scope: 'all', ...(once ? { start_date: f.once.value } : {}) } });
          else await api(`/api/admin/breaks/${r.id}?scope=all`, { method: 'DELETE' });
        }
        const had = g.rows.map((r) => brkWeekday(r.start_date));
        if (!once) for (const d of ds.filter((x) => !had.includes(x))) {
          await api('/api/admin/breaks', { method: 'POST', body: { ...base, staff_id: g.staff_id, start_date: firstOn(from, d) } });
        }
      }
      closeModal();
      toast(isNew ? 'Pauze staat in de agenda' : 'Pauze opgeslagen');
      if (S.tab === 'behandelingen') loadBreaksTab();
      refreshAfterRoster();
    } catch (err) { msg(err.message); }
  };
  $('#bg-del')?.addEventListener('click', async () => {
    if (!confirm(`${g.label} ${toHHMM(g.start_min)} verwijderen, op alle dagen?\n\nAlleen één dag overslaan (bv. een vrije dag) doe je door in de agenda op de pauze te klikken.`)) return;
    for (const r of g.rows) await api(`/api/admin/breaks/${r.id}?scope=all`, { method: 'DELETE' });
    closeModal();
    toast('Pauze verwijderd');
    loadBreaksTab();
    refreshAfterRoster();
  });
}
