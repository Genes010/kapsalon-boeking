// Agenda: maandweergave (wie werkt wanneer), vooruit springen, en een afspraak verplaatsen
// door in de agenda een nieuwe plek aan te klikken.

// ---------- Maand ----------
const monthStart = (d) => `${d.slice(0, 8)}01`;
/** Eerste maandag van het maandraster (6 weken) */
const monthGridStart = (d) => weekStart(monthStart(d));

function monthLabel(d) {
  const x = parseDate(d);
  return `${MONTHS[x.getMonth()]} ${x.getFullYear()}`;
}

async function loadMonth(quiet) {
  const from = monthGridStart(S.date);
  try {
    const r = await api(`/api/admin/calendar?from=${from}&days=42`);
    S.appts = r.appointments;
    S.breaks = r.breaks || [];
    S.roster = r.roster || {};
    updateWlBadge(r.waitlist);
    renderMonth(from);
  } catch (e) {
    if (e.status === 401) return location.reload();
    if (!quiet) toast(e.message);
  }
}

const hhShort = (m) => (m % 60 ? toHHMM(m) : String(m / 60));

function renderMonth(from) {
  const cal = $('#calendar');
  cal.dataset.key = 'month';
  const today = S.boot.today;
  const month = S.date.slice(0, 7);
  const staff = S.boot.staff.filter((s) => s.active && (!S.staffFilter || String(s.id) === S.staffFilter));
  let html = '<div class="month-grid">';
  for (let i = 1; i <= 7; i++) html += `<div class="mg-head">${DAYS_SHORT[i % 7]}</div>`;
  for (let i = 0; i < 42; i++) {
    const d = addDaysISO(from, i);
    const open = hoursFor(d);
    const working = staff.filter((s) => (rosterDay(s, d)?.work || []).length);
    const appts = S.appts.filter((a) => a.date === d && a.customer_id && (!S.staffFilter || String(a.staff_id) === S.staffFilter));
    const comp = companyAbsences(d).filter((a) => a.all_day);
    const off = staff.filter((s) => (rosterDay(s, d)?.absences || []).some((a) => a.all_day && !a.company));
    const cls = [d.slice(0, 7) !== month ? 'other' : '', d === today ? 'today' : '', d < today ? 'past' : '', !working.length ? 'closed' : ''].join(' ');
    html += `<button class="mg-day ${cls}" data-day="${d}">
      <span class="mg-date">${parseDate(d).getDate()}${parseDate(d).getDate() === 1 ? ` ${MONTHS[parseDate(d).getMonth()].slice(0, 3)}` : ''}</span>
      ${appts.length ? `<span class="mg-count" title="Afspraken">${appts.length}</span>` : ''}
      ${comp.length ? `<span class="mg-abs">${esc(comp.map((a) => a.description).join(', '))}</span>` : ''}
      ${working.length ? working.map((s) => {
        const w = rosterDay(s, d).work;
        return `<span class="mg-staff" style="--c:${esc(s.color)}"><i></i>${esc(s.name)} <small>${hhShort(w[0].start_min)}–${hhShort(w[w.length - 1].end_min)}</small></span>`;
      }).join('') : `<span class="mg-closed">${open ? 'niemand ingeroosterd' : 'gesloten'}</span>`}
      ${off.length ? `<span class="mg-off">${off.map((s) => esc(s.name)).join(', ')} vrij</span>` : ''}
    </button>`;
  }
  html += '</div>';
  cal.innerHTML = html;
  $$('.mg-day', cal).forEach((b) => (b.onclick = () => { S.date = b.dataset.day; S.mode = 'day'; saveView(); syncToolbar(); loadCalendar(); }));
}

// ---------- Vooruit springen ----------
function bindJump() {
  const sel = $('#jump');
  if (!sel) return;
  sel.innerHTML = '<option value="">&gt;&gt;</option>' + Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">+${i + 1} ${i ? 'weken' : 'week'}</option>`).join('');
  sel.onchange = () => {
    const n = Number(sel.value);
    sel.value = '';
    if (!n) return;
    S.date = addDaysISO(S.boot.today, n * 7);
    syncToolbar();
    loadCalendar();
    toast(`${n} ${n === 1 ? 'week' : 'weken'} vanaf vandaag: ${longDate(S.date)}`);
  };
}

// ---------- Verplaatsen door in de agenda te klikken ----------
function startMoveMode(a) {
  closeModal();
  S.moving = a;
  if (S.mode === 'month') { S.mode = 'week'; saveView(); }
  renderMoveBar();
  syncToolbar();
  loadCalendar();
}

function renderMoveBar() {
  const bar = $('#move-bar');
  const a = S.moving;
  bar.classList.toggle('hidden', !a);
  document.body.classList.toggle('moving', !!a);
  if (!a) { bar.innerHTML = ''; return; }
  bar.innerHTML = `<span class="mv-ico">↔</span>
    <span class="grow"><strong>Verplaatsen:</strong> ${esc(a.customer_name || 'blokkade')}${a.service_name ? ` · ${esc(a.service_name)}` : ''} (${longDate(a.date)} ${a.start}).
      Klik in de agenda op de nieuwe tijd. Met ‹ › of <em>&gt;&gt;</em> (naast de datum) ga je naar een andere week.</span>
    <button class="btn small ghost" id="mv-list">Vrije tijden in een lijst</button>
    <button class="btn small ghost" id="mv-stop">Stoppen</button>`;
  $('#mv-stop').onclick = stopMoveMode;
  $('#mv-list').onclick = () => { const x = S.moving; stopMoveMode(); openMove(x); };
}

function stopMoveMode() {
  S.moving = null;
  renderMoveBar();
  loadCalendar(true);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.moving && $('#overlay').classList.contains('hidden')) stopMoveMode();
});

async function moveHere(c, minute) {
  const a = S.moving;
  const staff = c.staff || staffById(a.staff_id);
  const dur = a.end_min - a.start_min;
  const sameStaff = staff.id === a.staff_id;
  const q = `Afspraak naar deze tijd verplaatsen?\n\n${a.customer_name || 'Blokkade'}${a.service_name ? ` · ${a.service_name}` : ''}\nVan: ${longDate(a.date)} ${a.start}\nNaar: ${longDate(c.date)} ${toHHMM(minute)}–${toHHMM(minute + dur)}${sameStaff ? '' : `\nBij: ${staff.name} (was ${a.staff_name})`}`;
  if (!confirm(q)) return;
  try {
    await saveWithOverlap((allow) => api(`/api/admin/appointments/${a.id}`, { method: 'PUT', body: { date: c.date, start: toHHMM(minute), staff_id: staff.id, allow_overlap: allow } }));
    S.moving = null;
    renderMoveBar();
    toast(`Verplaatst naar ${longDate(c.date)} ${toHHMM(minute)}`);
    askMovedMessage(a, { date: c.date, start: toHHMM(minute) });
  } catch (err) {
    if (err.message !== 'cancelled') toast(err.message);
  }
  loadCalendar();
}
