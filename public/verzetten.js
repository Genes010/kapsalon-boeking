// Afspraak verzetten door de klant: kalender met vrije dagen en tijden (de eigen afspraak telt niet als bezet).
// Gebruikt op afspraak.html en mijn-afspraken.html. Gebruikt helpers uit common.js.

/**
 * Toon de verzet-kiezer in box.
 * appt: { token, service_id, staff_id, staff_name, date, start, service_name }, info: /api/info
 */
function openReschedule(box, appt, info, onDone) {
  const st = { month: (appt.date > info.today ? appt.date : info.today).slice(0, 7), staffId: appt.staff_id || '', date: null, time: null, avail: new Set() };
  const staffWorks = info.staff.some((s) => s.id === appt.staff_id);
  box.innerHTML = `<div class="resched">
    <h3>Nieuwe dag en tijd kiezen</h3>
    <p class="muted">Nu: ${longDate(appt.date)} om ${appt.start}. ${esc(appt.service_name || '')}</p>
    ${staffWorks ? `<div class="seg-choice">
      <label><input type="radio" name="rs-staff" value="${appt.staff_id}" checked> Bij ${esc(appt.staff_name)}</label>
      <label><input type="radio" name="rs-staff" value=""> Maakt niet uit (meer tijden)</label></div>` : ''}
    <div class="split">
      <div>
        <div class="cal-head"><button class="iconbtn" data-rs="prev" aria-label="Vorige maand">‹</button><strong data-rs="label"></strong><button class="iconbtn" data-rs="next" aria-label="Volgende maand">›</button></div>
        <div class="cal" data-rs="cal"></div>
      </div>
      <div><div data-rs="day" class="empty">Kies een dag.</div><div class="times" data-rs="times"></div></div>
    </div>
    <div data-rs="msg"></div>
    <div class="actions"><button class="btn ghost" data-rs="cancel" type="button">Toch niet</button><button class="btn" data-rs="ok" type="button" disabled>Verzetten</button></div>
  </div>`;
  if (!staffWorks) st.staffId = '';
  const q = (k) => box.querySelector(`[data-rs="${k}"]`);
  const maxDate = addDaysISO(info.today, info.max_days_ahead);
  const params = (extra) => {
    const p = new URLSearchParams({ service_id: appt.service_id, move: appt.token, ...extra });
    if (st.staffId) p.set('staff_id', st.staffId);
    return p;
  };
  const drawCal = () => {
    const [y, m] = st.month.split('-').map(Number);
    q('label').textContent = `${MONTHS[m - 1]} ${y}`;
    q('prev').disabled = st.month <= info.today.slice(0, 7);
    q('next').disabled = st.month >= maxDate.slice(0, 7);
    const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const n = new Date(y, m, 0).getDate();
    let html = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'].map((d) => `<div class="dow">${d}</div>`).join('') + '<div></div>'.repeat(offset);
    for (let d = 1; d <= n; d++) {
      const iso = `${st.month}-${String(d).padStart(2, '0')}`;
      const cls = [st.avail.has(iso) && 'avail', iso === st.date && 'sel', iso === appt.date && 'today'].filter(Boolean).join(' ');
      html += `<button type="button" class="${cls}" data-date="${iso}" ${st.avail.has(iso) ? '' : 'disabled'} ${iso === appt.date ? 'title="Huidige afspraak"' : ''}>${d}</button>`;
    }
    q('cal').innerHTML = html;
    box.querySelectorAll('[data-rs="cal"] [data-date]').forEach((b) => (b.onclick = () => pickDay(b.dataset.date)));
  };
  const loadMonth = async () => {
    const first = `${st.month}-01`;
    const from = first < info.today ? info.today : first;
    const [y, m] = st.month.split('-').map(Number);
    const days = new Date(y, m, 0).getDate() - Number(from.slice(8, 10)) + 1;
    st.avail = new Set();
    drawCal();
    try {
      const r = await api(`/api/days?${params({ from, days })}`);
      st.avail = new Set(r.available);
    } catch (e) { q('msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
    drawCal();
  };
  const pickDay = async (date) => {
    st.date = date; st.time = null; q('ok').disabled = true;
    drawCal();
    q('day').className = '';
    q('day').innerHTML = `<strong>${longDate(date)}</strong>`;
    q('times').innerHTML = '<div class="empty">Tijden laden…</div>';
    const { slots } = await api(`/api/slots?${params({ date })}`);
    if (st.date !== date) return;
    q('times').innerHTML = slots.length ? slots.map((s) => `<button type="button" data-time="${s.time}" ${date === appt.date && s.time === appt.start ? 'disabled title="Huidige tijd"' : ''}>${s.time}</button>`).join('')
      : '<div class="empty">Geen tijden meer vrij op deze dag.</div>';
    box.querySelectorAll('[data-rs="times"] [data-time]').forEach((b) => (b.onclick = () => {
      st.time = b.dataset.time;
      box.querySelectorAll('[data-rs="times"] button').forEach((x) => x.classList.toggle('sel', x === b));
      q('ok').disabled = false;
      q('ok').textContent = `Verzetten naar ${DAYS[parseDate(date).getDay()]} ${parseDate(date).getDate()} ${MONTHS[parseDate(date).getMonth()]} ${st.time}`;
    }));
  };
  q('prev').onclick = () => { st.month = addDaysISO(`${st.month}-01`, -1).slice(0, 7); loadMonth(); };
  q('next').onclick = () => { st.month = addDaysISO(`${st.month}-28`, 7).slice(0, 7); loadMonth(); };
  box.querySelectorAll('[name="rs-staff"]').forEach((r) => (r.onchange = () => {
    st.staffId = r.value; st.date = null; st.time = null; q('ok').disabled = true;
    q('times').innerHTML = ''; q('day').className = 'empty'; q('day').textContent = 'Kies een dag.';
    loadMonth();
  }));
  q('cancel').onclick = () => { box.innerHTML = ''; };
  q('ok').onclick = async () => {
    q('ok').disabled = true;
    try {
      const r = await api(`/api/bookings/${encodeURIComponent(appt.token)}/reschedule`, { method: 'POST', body: { date: st.date, time: st.time, staff_id: st.staffId || null } });
      box.innerHTML = '';
      onDone(r);
    } catch (e) {
      q('msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
      if (e.status === 409) pickDay(st.date);
      else q('ok').disabled = false;
    }
  };
  loadMonth();
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
