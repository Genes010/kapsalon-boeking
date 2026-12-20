// Boekingsflow voor klanten: behandeling → medewerker → datum/tijd → gegevens
const state = { info: null, step: 1, service: null, staffId: null, month: null, available: new Set(), date: null, time: null };

async function init() {
  state.info = await api('/api/info');
  const i = state.info;
  document.title = `Afspraak maken – ${i.salon_name}`;
  $('#salon-name').textContent = i.salon_name;
  $('#salon-meta').textContent = [i.address, i.phone].filter(Boolean).join(' · ');
  $('#footer').textContent = `Openingstijden: ${openingHoursText(i.opening_hours)}`;
  state.month = i.today.slice(0, 7);
  renderServices();
  renderStaff();
  bindNav();
  show(1);
}

function show(step) {
  state.step = step;
  $$('[data-panel]').forEach((p) => p.classList.toggle('hidden', Number(p.dataset.panel) !== step));
  $$('#steps li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('active', n === step);
    li.classList.toggle('done', n < step && step <= 4);
  });
  $('#steps').classList.toggle('hidden', step === 5);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function bindNav() {
  $$('[data-back]').forEach((b) => b.addEventListener('click', () => show(state.step - 1)));
  $$('#steps li').forEach((li) =>
    li.addEventListener('click', () => {
      const n = Number(li.dataset.step);
      if (n < state.step && state.step <= 4) show(n);
    })
  );
  $('#prev-month').addEventListener('click', () => shiftMonth(-1));
  $('#next-month').addEventListener('click', () => shiftMonth(1));
  $('#details').addEventListener('submit', submit);
}

function renderServices() {
  const groups = {};
  for (const s of state.info.services) (groups[s.category] ||= []).push(s);
  $('#services').innerHTML = Object.entries(groups)
    .map(([cat, list]) => `<div class="cat">${esc(cat)}</div>` + list.map((s) => `
      <button class="choice" data-service="${s.id}">
        <div><div class="title">${esc(s.name)}</div>
        <div class="sub">${duration(s.duration_min)}${s.description ? ` · ${esc(s.description)}` : ''}</div></div>
        <div class="price">${euro(s.price_cents)}</div>
      </button>`).join(''))
    .join('');
  $$('[data-service]').forEach((b) =>
    b.addEventListener('click', () => {
      state.service = state.info.services.find((s) => s.id === Number(b.dataset.service));
      $$('[data-service]').forEach((x) => x.classList.toggle('selected', x === b));
      show(2);
    })
  );
}

function renderStaff() {
  const opts = [{ id: '', name: 'Geen voorkeur', sub: 'Eerste beschikbare medewerker', color: '#a89a90' }]
    .concat(state.info.staff.map((s) => ({ ...s, sub: workDaysText(s.work_days) })));
  $('#staff').innerHTML = opts.map((s) => `
    <button class="choice" data-staff="${s.id}">
      <div class="left"><span class="avatar" style="background:${esc(s.color)}">${s.id ? esc(initials(s.name)) : '?'}</span>
      <div><div class="title">${esc(s.name)}</div><div class="sub">${esc(s.sub)}</div></div></div>
    </button>`).join('');
  $$('[data-staff]').forEach((b) =>
    b.addEventListener('click', () => {
      state.staffId = b.dataset.staff ? Number(b.dataset.staff) : null;
      $$('[data-staff]').forEach((x) => x.classList.toggle('selected', x === b));
      state.date = null;
      state.time = null;
      show(3);
      loadMonth();
    })
  );
}

function workDaysText(wd) {
  const days = String(wd).split(',').filter(Boolean).map(Number);
  return 'Werkt op ' + [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => DAYS_SHORT[d]).join(', ');
}

function shiftMonth(delta) {
  const [y, m] = state.month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  state.month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  loadMonth();
}

async function loadMonth() {
  const today = state.info.today;
  const first = `${state.month}-01`;
  const from = first < today ? today : first;
  const lastDay = addDaysISO(addDaysISO(first, 31).slice(0, 7) + '-01', -1);
  const maxDate = addDaysISO(today, state.info.max_days_ahead);
  renderCalendar(); // direct tonen (leeg), daarna vullen
  if (from <= lastDay && from <= maxDate) {
    const days = Math.round((parseDate(lastDay) - parseDate(from)) / 864e5) + 1;
    const q = new URLSearchParams({ from, days, service_id: state.service.id });
    if (state.staffId) q.set('staff_id', state.staffId);
    const { available } = await api(`/api/days?${q}`);
    state.available = new Set(available);
  } else {
    state.available = new Set();
  }
  renderCalendar();
  // Automatisch de eerste vrije dag kiezen als er nog niets gekozen is
  if (!state.date && state.available.size) selectDate([...state.available].sort()[0]);
}

function renderCalendar() {
  const [y, m] = state.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  $('#month-label').textContent = `${MONTHS[m - 1]} ${y}`;
  const todayMonth = state.info.today.slice(0, 7);
  const maxMonth = addDaysISO(state.info.today, state.info.max_days_ahead).slice(0, 7);
  $('#prev-month').disabled = state.month <= todayMonth;
  $('#next-month').disabled = state.month >= maxMonth;

  const offset = (first.getDay() + 6) % 7; // maandag als eerste dag
  const daysInMonth = new Date(y, m, 0).getDate();
  let html = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'].map((d) => `<div class="dow">${d}</div>`).join('');
  html += '<div></div>'.repeat(offset);
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${state.month}-${String(d).padStart(2, '0')}`;
    const cls = [state.available.has(iso) && 'avail', iso === state.date && 'sel', iso === state.info.today && 'today'].filter(Boolean).join(' ');
    html += `<button class="${cls}" data-date="${iso}" ${state.available.has(iso) ? '' : 'disabled'}>${d}</button>`;
  }
  $('#cal').innerHTML = html;
  $$('#cal [data-date]').forEach((b) => b.addEventListener('click', () => selectDate(b.dataset.date)));
}

async function selectDate(date) {
  state.date = date;
  state.time = null;
  renderCalendar();
  $('#day-label').className = '';
  $('#day-label').innerHTML = `<strong>${longDate(date)}</strong>`;
  $('#times').innerHTML = '<div class="empty">Tijden laden…</div>';
  const q = new URLSearchParams({ date, service_id: state.service.id });
  if (state.staffId) q.set('staff_id', state.staffId);
  const { slots } = await api(`/api/slots?${q}`);
  if (state.date !== date) return; // ondertussen een andere dag gekozen
  if (!slots.length) {
    $('#times').innerHTML = '<div class="empty">Geen tijden meer vrij op deze dag.</div>';
    return;
  }
  const part = (t) => (t.minutes < 720 ? 'Ochtend' : t.minutes < 1020 ? 'Middag' : 'Avond');
  let last = '';
  $('#times').innerHTML = slots.map((s) => {
    const p = part(s);
    const head = p !== last ? `<div class="daypart">${p}</div>` : '';
    last = p;
    return `${head}<button data-time="${s.time}">${s.time}</button>`;
  }).join('');
  $$('#times [data-time]').forEach((b) =>
    b.addEventListener('click', () => {
      state.time = b.dataset.time;
      renderSummary($('#summary'));
      $('#form-msg').innerHTML = '';
      show(4);
      $('#details [name=first_name]').focus();
    })
  );
}

function renderSummary(el, extra = {}) {
  const staff = extra.staff_name || (state.staffId ? state.info.staff.find((s) => s.id === state.staffId).name : 'Eerste beschikbare');
  const end = toHHMM(toMin(state.time) + state.service.duration_min);
  el.innerHTML = `<dl>
    <dt>Behandeling</dt><dd>${esc(state.service.name)}</dd>
    <dt>Bij</dt><dd>${esc(staff)}</dd>
    <dt>Datum</dt><dd>${longDate(state.date)}</dd>
    <dt>Tijd</dt><dd>${state.time} – ${end}</dd>
    <dt>Prijs</dt><dd>${euro(state.service.price_cents)}</dd>
  </dl>`;
}

async function submit(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const btn = $('#submit');
  btn.disabled = true;
  $('#form-msg').innerHTML = '';
  try {
    const r = await api('/api/bookings', {
      method: 'POST',
      body: {
        service_id: state.service.id,
        staff_id: state.staffId,
        date: state.date,
        time: state.time,
        ...Object.fromEntries(f),
      },
    });
    renderSummary($('#done-summary'), { staff_name: r.appointment.staff_name });
    const url = new URL(`afspraak.html?t=${encodeURIComponent(r.token)}`, APP_BASE).href;
    $('#manage-link').href = url;
    $('#manage-link').textContent = url;
    show(5);
  } catch (err) {
    $('#form-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
    if (err.status === 409) {
      // Slot is weg: terug naar tijden en opnieuw laden
      setTimeout(() => { show(3); selectDate(state.date); loadMonth(); }, 1800);
    }
  } finally {
    btn.disabled = false;
  }
}

init().catch((e) => {
  document.querySelector('main').innerHTML = `<div class="msg err">Kan de gegevens niet laden: ${esc(e.message)}</div>`;
});
