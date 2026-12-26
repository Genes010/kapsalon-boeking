// Boekingsflow voor klanten: behandeling → medewerker → datum/tijd → gegevens
const state = { info: null, step: 1, service: null, staffId: null, month: null, available: new Set(), date: null, time: null, wlToken: null, me: null };
// Op dit apparaat onthouden: de link van de laatste afspraak (alleen in deze browser)
const ME_KEY = 'kapsalon-mijn-afspraak';
const ME_DATA = 'kapsalon-mijn-gegevens';
const PARTS = [['morning', 'Ochtend', 'tot 12:00'], ['afternoon', 'Middag', '12:00–17:00'], ['evening', 'Avond', 'vanaf 17:00']];

async function init() {
  state.info = await api('/api/info');
  const i = state.info;
  document.title = `Afspraak maken – ${i.salon_name}`;
  setSalonHeader(i);
  $('#salon-meta').textContent = [i.address, i.phone].filter(Boolean).join(' · ');
  $('#footer').innerHTML = `<span>Openingstijden: ${esc(openingHoursText(i.opening_hours).split(' · ').map((x) => x.replace(' ', '\u00a0')).join(' · '))}</span>${i.privacy_url ? ` · <a href="${esc(i.privacy_url)}" target="_blank" rel="noopener">Privacyverklaring</a>` : ''}`;
  $('#privacy-note').innerHTML = `<span>We gebruiken je gegevens alleen voor je afspraak en berichten daarover.</span>${i.privacy_url ? ` <a href="${esc(i.privacy_url)}" target="_blank" rel="noopener">Privacyverklaring</a>` : ''}`;
  state.month = i.today.slice(0, 7);
  renderServices();
  renderStaff();
  bindNav();
  const qs = new URLSearchParams(location.search);
  if (qs.get('vip')) await checkVip(qs.get('vip'));
  if (qs.get('wl')) { show(1); await openFromWaitlist(qs.get('wl'), qs.get('date')); }
  else if (!(await loadMe())) show(0); // eerst vragen: al klant of nieuw?
}

// ---------- Klantenstop: nieuwe klanten (tijdelijk) niet online ----------
/** Persoonlijke link van de salon: deze klant mag toch boeken */
async function checkVip(token) {
  try {
    const r = await api(`/api/vip/${encodeURIComponent(token)}`);
    if (r.valid) state.vip = token;
    $('#vip-note').innerHTML = r.valid
      ? '<div class="msg ok">Je boekt met een persoonlijke uitnodiging van de salon. Welkom!</div>'
      : '<div class="msg err">Deze persoonlijke link is verlopen of al gebruikt. Neem contact op met de salon voor een nieuwe.</div>';
  } catch { /* gewoon verder */ }
}
const stopInfo = () => (state.vip ? null : state.info.intake_stop);
/** Geldt de klantenstop voor deze behandeling (een variant hoort bij zijn hoofdbehandeling)? */
function stopForSvc(s) {
  const st = stopInfo();
  if (!st || !s) return false;
  return !st.service_ids.length || st.service_ids.includes(s.id) || (!!s.parent_id && st.service_ids.includes(s.parent_id));
}
const stoppedForMe = (s) => state.isNew && !state.me && stopForSvc(s);
/** Nieuwe klant: verder, of meteen de melding als de stop voor alles geldt */
function goNew() {
  state.isNew = true;
  renderServices();
  const st = stopInfo();
  if (st && !st.service_ids.length) return showStop();
  show(1);
}
function showStop(message) {
  const st = state.info.intake_stop;
  state.stopFrom = state.step === 9 ? state.stopFrom : state.step;
  $('#stop-msg').textContent = message || st?.message || 'Op dit moment kunnen nieuwe klanten niet online boeken.';
  const tel = String(state.info.phone || '').replace(/[^\d+]/g, '');
  const intl = tel.replace(/^\+/, '').replace(/^00/, '').replace(/^0/, '31');
  const a = $('#stop-contact');
  if (/^316\d{8}$/.test(intl)) { a.href = `https://wa.me/${intl}`; a.textContent = 'Stuur een WhatsApp'; a.classList.remove('hidden'); }
  else if (tel) { a.href = `tel:${tel}`; a.textContent = `Bel de salon (${state.info.phone})`; a.removeAttribute('target'); a.classList.remove('hidden'); }
  else a.classList.add('hidden');
  show(9);
}

/** Stap 0: al klant of nieuw */
function bindWho() {
  if (!state.info?.lookup_code) $('[data-panel="0"] .lead').textContent = 'Zo weten we of we je al kennen.';
  $('#who-new').onclick = () => { state.asked = true; goNew(); };
  $('#stop-back').onclick = () => show(state.stopFrom ?? 0);
  $('#stop-known').onclick = () => openLookup();
  $('#who-known').onclick = () => { state.asked = true; openLookup(); };
  $('#lookup-back').onclick = () => (state.codeFor ? lookupStep(false) : show(0));
  $('#lookup-again').onclick = () => { lookupStep(false); $('#lookup-msg').innerHTML = ''; };
  $('#p1-back').onclick = () => show(0);
  $('#lookup-form').addEventListener('submit', lookup);
}

function openLookup() {
  // Zonder code vult de klant zelf alles in: meteen door naar de behandelingen
  if (!state.info.lookup_code) return knownNoCode();
  $('#lookup-msg').innerHTML = '';
  lookupStep(false);
  show(8);
  $('#lookup-form').email.focus();
}
/** Stap 1: e-mailadres, stap 2: code uit de mail */
function lookupStep(code) {
  state.codeFor = code ? $('#lookup-form').email.value.trim() : null;
  $('#lookup-email-row').classList.toggle('hidden', code);
  $('#lookup-code-row').classList.toggle('hidden', !code);
  $('#lookup-code-help').classList.toggle('hidden', !code);
  $('#lookup-lead').textContent = code
    ? `Als ${state.codeFor} bij ons bekend is, krijg je binnen een minuut een mail met een code van 6 cijfers. Vul die hieronder in.`
    : 'Vul het e-mailadres in waarmee je eerder een afspraak hebt gemaakt. We sturen je een code om in te loggen.';
  $('#lookup-submit').textContent = code ? 'Inloggen' : 'Code sturen';
  if (code) { $('#lookup-form').code.value = ''; $('#lookup-form').code.focus(); }
}
function knownNoCode(email) {
  state.isNew = false;
  if (email) { prefill($('#details'), { email }); prefill($('#wl-form'), { email }); }
  renderServices();
  show(1);
}
function asNewCustomer(email) {
  const v = { email };
  prefill($('#details'), v);
  prefill($('#wl-form'), v);
  goNew();
}

async function lookup(e) {
  e.preventDefault();
  const f = e.target;
  const btn = $('#lookup-submit');
  $('#lookup-msg').innerHTML = '';
  btn.disabled = true;
  try {
    if (!state.codeFor) {
      const s = await api('/api/customers/lookup', { method: 'POST', body: { email: f.email.value.trim() } });
      if (s.no_code) return knownNoCode(f.email.value.trim());
      if (s.no_email) {
        // Deze salon verstuurt geen mail: gegevens zelf invullen
        $('#lookup-msg').innerHTML = `<div class="msg">Vul je gegevens even zelf in. <button type="button" class="linkish" id="lookup-new">Verder</button></div>`;
        $('#lookup-new').onclick = () => asNewCustomer(f.email.value.trim());
        return;
      }
      lookupStep(true);
      if (s.demo_code) $('#lookup-msg').innerHTML = `<div class="msg">Demo: er gaat geen mail weg. Je code is <strong>${esc(s.demo_code)}</strong>.</div>`;
      return;
    }
    let r;
    try { r = await api('/api/customers/lookup/verify', { method: 'POST', body: { email: state.codeFor, code: f.code.value } }); } catch (err) {
      $('#lookup-msg').innerHTML = `<div class="msg err">${esc(err.message)} <button type="button" class="linkish" id="lookup-new">Of ga verder als nieuwe klant</button>.</div>`;
      $('#lookup-new').onclick = () => asNewCustomer(state.codeFor);
      return;
    }
    state.codeFor = null;
    state.isNew = false;
    renderMe(r);
    renderServices();
    show(1);
  } catch (err) {
    $('#lookup-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
  }
}

/** Terugkerende klant: laatste behandeling tonen om die opnieuw te kiezen */
async function loadMe() {
  let token = null;
  try { token = localStorage.getItem(ME_KEY); } catch { /* privé-modus */ }
  if (!token) return false;
  let me;
  try { me = await api(`/api/bookings/${encodeURIComponent(token)}/last`); } catch (e) {
    if (e.status === 404) forgetMe();
    return false;
  }
  // Naam en contactgegevens staan alleen op dit apparaat, zoals de klant ze zelf invulde
  try { me = { ...me, ...JSON.parse(localStorage.getItem(ME_DATA) || '{}') }; } catch { /* beschadigd of privé-modus */ }
  renderMe(me);
  show(1);
  return true;
}

function forgetMe() {
  try { localStorage.removeItem(ME_KEY); localStorage.removeItem(ME_DATA); } catch { /* privé-modus */ }
}

/** Bekende klant: welkom, gegevens invullen en vorige behandelingen om opnieuw te kiezen */
function renderMe(me) {
  state.me = me;
  prefill($('#details'), me);
  prefill($('#wl-form'), me);
  const today = state.info.today;
  const recent = (me.recent || (me.last ? [me.last] : []))
    .map((r) => ({ ...r, svc: state.info.services.find((s) => s.id === r.service_id) }))
    .filter((r) => r.svc);
  const label = (r) => (r.date <= today ? 'vorige keer' : 'laatst geboekt');
  const last = recent[0];
  $('#welcome').innerHTML = `<div class="card welcome">
    <div class="grow"><h2 style="margin:0 0 .3rem">${me.first_name ? `Welkom terug, ${esc(me.first_name)}!` : 'Welkom terug'}</h2>
      ${last ? `<div>${last.date <= today ? 'Vorige keer' : 'Laatst geboekt'}: <strong>${esc(last.svc.name)}</strong>${last.staff_name ? ` bij ${esc(last.staff_name)}` : ''} <span class="muted">(${longDate(last.date)})</span></div>` : '<div class="muted">Kies hieronder een behandeling.</div>'}
      ${me.upcoming ? `<div class="muted">Je volgende afspraak: ${longDate(me.upcoming.date)} om ${me.upcoming.start}${me.upcoming.service_name ? ` (${esc(me.upcoming.service_name)})` : ''}</div>` : ''}
      ${recent.length > 1 ? `<div class="recent-row"><span class="muted">Eerder:</span> ${recent.slice(1).map((r, i) => `<button class="chip-btn" data-again="${i + 1}">${esc(r.svc.name)}</button>`).join(' ')}</div>` : ''}
    </div>
    <div class="welcome-acts">
      ${last ? '<button class="btn" id="again" data-again="0">Dezelfde behandeling boeken</button>' : ''}
      <button class="linkish" id="forget">${me.first_name ? `Niet ${esc(me.first_name)}? Vergeet mij` : 'Vergeet mij'}</button>
    </div></div>`;
  $$('.tag-last').forEach((t) => t.remove());
  for (const r of recent) {
    $(`[data-service="${r.svc.id}"]`)?.querySelector('.title')?.insertAdjacentHTML('beforeend', ` <span class="tag-last">${label(r)}</span>`);
    if (r.svc.parent_id) $(`[data-group="${r.svc.parent_id}"] .title`)?.insertAdjacentHTML('beforeend', ` <span class="tag-last">${label(r)}</span>`);
  }
  $$('[data-again]').forEach((b) => (b.onclick = () => bookAgain(recent[Number(b.dataset.again)])));
  $('#forget').onclick = () => {
    forgetMe();
    state.me = null;
    $('#welcome').innerHTML = '';
    $$('.tag-last').forEach((t) => t.remove());
    for (const form of [$('#details'), $('#wl-form'), $('#lookup-form')]) {
      for (const k of ['first_name', 'last_name', 'email', 'phone']) if (form[k]) form[k].value = '';
    }
    show(0);
  };
}

function bookAgain(r) {
  const svc = r.svc;
  state.service = svc;
  markService();
  renderStaff();
  const st = r.staff_id && staffForService().find((s) => s.id === r.staff_id);
  state.staffId = st ? st.id : null;
  $$('[data-staff]').forEach((x) => x.classList.toggle('selected', (x.dataset.staff ? Number(x.dataset.staff) : null) === state.staffId));
  state.date = null;
  state.time = null;
  show(3);
  loadMonth();
}

function prefill(form, p) {
  for (const k of ['first_name', 'last_name', 'email', 'phone']) {
    const v = p[k] && typeof p[k] === 'object' ? p[k].value : p[k];
    if (v && !form[k].value) form[k].value = v;
  }
}

/** Link uit een wachtlijstbericht: meteen naar de vrijgekomen dag */
async function openFromWaitlist(token, date) {
  let r;
  try { r = await api(`/api/waitlist/${encodeURIComponent(token)}`); } catch {
    $('#welcome').innerHTML = '<div class="msg err">Deze wachtlijstlink is niet (meer) geldig. Kies hieronder zelf een tijd.</div>';
    return;
  }
  const w = r.waitlist;
  const svc = state.info.services.find((s) => s.id === w.service_id);
  prefill($('#details'), r);
  prefill($('#wl-form'), r);
  if (!svc) return;
  state.service = svc;
  state.staffId = w.staff_id && state.info.staff.some((s) => s.id === w.staff_id) ? w.staff_id : null;
  renderStaff();
  if (w.status === 'waiting') state.wlToken = token;
  $('#welcome').innerHTML = w.status === 'waiting'
    ? `<div class="msg ok">Hoi${r.first_name ? ` ${esc(r.first_name)}` : ''}, er is een plek vrijgekomen voor <strong>${esc(svc.name)}</strong>. Kies hieronder een tijd. Is hij al weg? Dan blijf je gewoon op de wachtlijst.</div>`
    : `<div class="msg info">${w.status === 'booked' ? 'Je hebt al een afspraak gemaakt via de wachtlijst.' : 'Je staat niet meer op de wachtlijst.'} Je kunt hieronder wel een andere tijd kiezen.</div>`;
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) state.month = date.slice(0, 7);
  show(3);
  await loadMonth();
  if (date && state.available.has(date)) selectDate(date);
}

function show(step) {
  state.step = step;
  if (step === 4) depositNote();
  $$('[data-panel]').forEach((p) => p.classList.toggle('hidden', Number(p.dataset.panel) !== step));
  $$('#steps li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('active', n === step);
    li.classList.toggle('done', n < step && step <= 4);
  });
  $('#steps').classList.toggle('hidden', step >= 5 || step === 0 || step === 8);
  $('#welcome').classList.toggle('hidden', step === 0 || step >= 5);
  $('#p1-actions').classList.toggle('hidden', !(step === 1 && state.asked && !state.me));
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
  $('#wl-form').addEventListener('submit', submitWaitlist);
  $('#wl-back').addEventListener('click', () => show(3));
  bindWho();
}

function renderServices() {
  const all = state.info.services;
  const groups = {};
  for (const s of all) if (!s.parent_id) (groups[s.category] ||= []).push(s);
  const range = (lo, hi, fmt) => (hi && hi !== lo ? `${fmt(lo)} – ${fmt(hi)}` : fmt(lo));
  $('#services').innerHTML = Object.entries(groups)
    .map(([cat, list]) => `<div class="cat">${esc(cat)}</div>` + list.map((s) => s.is_group
      ? `<button class="choice group${stoppedForMe(s) ? ' stopped' : ''}" data-group="${s.id}" aria-expanded="false">
          <div><div class="title">${esc(s.name)}</div>
          <div class="sub">${range(s.duration_min, s.duration_max, duration)}${s.description ? ` · <span>${esc(s.description)}</span>` : ''}${stoppedForMe(s) ? ' · <span class="stop-tag">nu niet voor nieuwe klanten</span>' : ''}</div></div>
          <div class="price">${s.price_max && s.price_max !== s.price_cents ? `<small>vanaf</small> ` : ''}${euro(s.price_cents)} <span class="chev">▾</span></div>
        </button>
        <div class="variants hidden" data-variants="${s.id}">
          <div class="variants-lead">Kies wat bij je past:</div>
          ${all.filter((v) => v.parent_id === s.id).map((v) => `<button class="choice variant" data-service="${v.id}">
            <div><div class="title">${esc(v.variant_name)}</div><div class="sub">${duration(v.duration_min)}</div></div>
            <div class="price">${euro(v.price_cents)}</div></button>`).join('')}
        </div>`
      : `<button class="choice${stoppedForMe(s) ? ' stopped' : ''}" data-service="${s.id}">
          <div><div class="title">${esc(s.name)}</div>
          <div class="sub">${duration(s.duration_min)}${s.description ? ` · <span>${esc(s.description)}</span>` : ''}${stoppedForMe(s) ? ' · <span class="stop-tag">nu niet voor nieuwe klanten</span>' : ''}</div></div>
          <div class="price">${euro(s.price_cents)}</div>
        </button>`).join(''))
    .join('');
  $$('[data-group]').forEach((b) =>
    b.addEventListener('click', () => {
      const open = b.getAttribute('aria-expanded') !== 'true';
      openGroup(open ? Number(b.dataset.group) : null);
    })
  );
  $$('[data-service]').forEach((b) =>
    b.addEventListener('click', () => {
      const svc = all.find((s) => s.id === Number(b.dataset.service));
      if (stoppedForMe(svc)) return showStop();
      state.service = svc;
      markService();
      renderStaff();
      show(2);
    })
  );
}

/** Groep met variaties open- of dichtklappen (één tegelijk). */
function openGroup(id) {
  $$('[data-group]').forEach((g) => {
    const on = Number(g.dataset.group) === id;
    g.setAttribute('aria-expanded', on ? 'true' : 'false');
    g.classList.toggle('open', on);
    $(`[data-variants="${g.dataset.group}"]`).classList.toggle('hidden', !on);
  });
}

/** Gekozen behandeling (of variatie) markeren. */
function markService() {
  const id = state.service?.id;
  $$('[data-service]').forEach((x) => x.classList.toggle('selected', Number(x.dataset.service) === id));
  $$('[data-group]').forEach((g) => g.classList.toggle('selected', Number(g.dataset.group) === state.service?.parent_id));
  if (state.service?.parent_id) openGroup(state.service.parent_id);
}

/** Medewerkers die de gekozen behandeling doen (variatie: zoals de behandeling erboven) */
const staffForService = () => {
  const ids = state.service?.staff_ids;
  return ids ? state.info.staff.filter((s) => ids.includes(s.id)) : state.info.staff;
};

function renderStaff() {
  const list = staffForService();
  if (state.staffId && !list.some((s) => s.id === state.staffId)) state.staffId = null;
  const opts = (list.length > 1 ? [{ id: '', name: 'Geen voorkeur', sub: 'Eerste beschikbare medewerker', color: '#a89a90' }] : [])
    .concat(list.map((s) => ({ ...s, sub: workDaysText(s.work_days) })));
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
  renderWaitlistCta();
  // Automatisch de eerste vrije dag kiezen als er nog niets gekozen is
  if (!state.date && state.available.size) selectDate([...state.available].sort()[0]);
}

function renderWaitlistCta() {
  const box = $('#wl-cta');
  if (!state.info.waitlist_enabled || !state.service) return (box.innerHTML = '');
  const none = !state.available.size;
  box.innerHTML = `<div class="wl-cta ${none ? 'strong' : ''}">
    <div>${none ? 'In deze maand is er geen plek meer vrij.' : 'Geen tijd die je uitkomt?'} Zet je op de wachtlijst: komt er iets vrij dat past, dan krijg je bericht.</div>
    <button class="btn ${none ? '' : 'ghost'} small" id="wl-open">Op de wachtlijst</button></div>`;
  $('#wl-open').onclick = openWaitlistForm;
}

function openWaitlistForm() {
  const f = $('#wl-form');
  const today = state.info.today;
  const max = addDaysISO(today, state.info.max_days_ahead);
  f.date_from.min = f.date_to.min = today;
  f.date_from.max = f.date_to.max = max;
  // Standaard alleen de dag die de klant probeerde te boeken; langer maken kan met de knoppen of de datums
  const day = state.date && state.date >= today ? state.date : today;
  f.date_from.value = day;
  f.date_to.value = day;
  const setLen = (days) => {
    const to = addDaysISO(f.date_from.value, days);
    f.date_to.value = to > max ? max : to;
    markLen();
  };
  const markLen = () => {
    // Eén dag gekozen: de vraag welke dagen is dan niet nodig
    $('#wl-days-box').classList.toggle('hidden', !f.date_to.value || f.date_from.value === f.date_to.value);
    $$('#wl-len [data-len]').forEach((b) => b.classList.toggle('on', addDaysISO(f.date_from.value, Number(b.dataset.len)) === f.date_to.value
      || (Number(b.dataset.len) > 0 && addDaysISO(f.date_from.value, Number(b.dataset.len)) > max && f.date_to.value === max)));
  };
  $('#wl-len').innerHTML = [[0, 'Alleen deze dag'], [6, '1 week'], [13, '2 weken'], [27, '4 weken'], [55, '8 weken']]
    .map(([n, l]) => `<button type="button" class="chip-btn" data-len="${n}">${l}</button>`).join('');
  $$('#wl-len [data-len]').forEach((b) => (b.onclick = () => setLen(Number(b.dataset.len))));
  f.date_from.onchange = () => {
    f.date_to.min = f.date_from.value || today;
    if (f.date_to.value < f.date_from.value) f.date_to.value = f.date_from.value;
    markLen();
  };
  f.date_to.onchange = markLen;
  markLen();
  // Dagen waarop de gekozen medewerker (of de salon) werkt staan aan
  const staff = state.staffId ? state.info.staff.filter((s) => s.id === state.staffId) : staffForService();
  const work = new Set(staff.flatMap((s) => String(s.work_days).split(',').filter(Boolean).map(Number)));
  if (!$('#wl-days').children.length) {
    $('#wl-days').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="check ${work.has(d) ? '' : 'off'}"><input type="checkbox" name="days" value="${d}" ${work.has(d) ? 'checked' : ''}> ${DAYS_SHORT[d]}</label>`).join('');
    $('#wl-parts').innerHTML = PARTS.map(([k, l, t]) => `<label class="check"><input type="checkbox" name="parts" value="${k}" checked> ${l} <small>${t}</small></label>`).join('');
  }
  prefill(f, $('#details'));
  if (state.me) prefill(f, state.me);
  const staffName = state.staffId ? state.info.staff.find((s) => s.id === state.staffId).name : 'Geen voorkeur';
  $('#wl-summary').innerHTML = `<dl><dt>Behandeling</dt><dd>${esc(state.service.name)}</dd><dt>Bij</dt><dd>${esc(staffName)}</dd><dt>Duur</dt><dd>${duration(state.service.duration_min)}</dd></dl>`;
  $('#wl-msg').innerHTML = '';
  show(6);
}

async function submitWaitlist(e) {
  e.preventDefault();
  const f = e.target;
  const fd = new FormData(f);
  $('#wl-submit').disabled = true;
  $('#wl-msg').innerHTML = '';
  try {
    const r = await api('/api/waitlist', { method: 'POST', body: {
      service_id: state.service.id, staff_id: state.staffId,
      date_from: fd.get('date_from'), date_to: fd.get('date_to'), days: fd.get('date_from') === fd.get('date_to') ? [new Date(fd.get('date_from') + 'T12:00:00Z').getUTCDay()] : fd.getAll('days').map(Number), parts: fd.getAll('parts'),
      first_name: fd.get('first_name'), last_name: fd.get('last_name'), email: fd.get('email'), phone: fd.get('phone'),
      channel: fd.get('channel'), notes: fd.get('notes'), vip: state.vip || undefined,
    } });
    const w = r.waitlist;
    $('#wl-done-summary').innerHTML = `<dl><dt>Behandeling</dt><dd>${esc(w.service_name)}</dd><dt>Bij</dt><dd>${esc(w.staff_name || 'Geen voorkeur')}</dd><dt>Wanneer</dt><dd>${esc(w.prefs)}</dd><dt>Bericht via</dt><dd>${{ email: 'e-mail', whatsapp: 'WhatsApp', both: 'e-mail en WhatsApp' }[w.channel]}</dd></dl>`;
    $('#wl-done-matches').innerHTML = r.matches.length ? `<div class="msg ok" style="margin-top:1rem"><strong>Goed nieuws:</strong> er is nu al plek die past. Meteen boeken?
      <div class="times" style="margin-top:.5rem">${r.matches.flatMap((m) => m.times.slice(0, 4).map((t) => `<button data-now="${m.date}|${t}">${DAYS_SHORT[parseDate(m.date).getDay()]} ${Number(m.date.slice(8))}-${Number(m.date.slice(5, 7))} ${t}</button>`)).join('')}</div></div>` : '';
    $$('[data-now]').forEach((b) => (b.onclick = async () => {
      const [d, t] = b.dataset.now.split('|');
      state.wlToken = r.token;
      state.month = d.slice(0, 7);
      state.date = d;
      state.time = t;
      prefill($('#details'), Object.fromEntries(fd));
      renderSummary($('#summary'));
      show(4);
    }));
    const url = new URL(`wachtlijst.html?t=${encodeURIComponent(r.token)}`, APP_BASE).href;
    $('#wl-link').href = url;
    $('#wl-link').textContent = url;
    show(7);
  } catch (err) {
    if (err.code === 'intake_stop') return showStop(err.message);
    $('#wl-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
  } finally {
    $('#wl-submit').disabled = false;
  }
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
  let html = DOW_MON.map((d) => `<div class="dow">${d}</div>`).join('');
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

/** Melding over de aanbetaling bij het bevestigen (alleen als de salon dat vraagt) */
function depositNote() {
  const d = state.info?.deposit;
  const box = $('#deposit-note');
  if (!box) return;
  const price = state.service?.price_cents || 0;
  let amount = d ? (d.type === 'percent' ? Math.round((price * d.percent) / 100) : d.amount_cents) : 0;
  if (price) amount = Math.min(amount, price);
  const show = d && amount >= 100 && (d.who === 'all' || !state.me);
  box.classList.toggle('hidden', !show);
  if (!show) return;
  box.innerHTML = `<strong>Aanbetaling ${euro(amount)}</strong>${d.who === 'all' ? '' : ' (voor nieuwe klanten)'}. Na het bevestigen betaal je die online, binnen ${d.minutes} minuten; anders vervalt de afspraak. <span>${esc(d.text || '')}</span>
    ${d.who === 'all' ? '' : '<br><small>Ben je al eerder bij ons geweest met hetzelfde e-mailadres? Dan hoef je niets aan te betalen.</small>'}`;
  $('#submit').textContent = 'Bevestigen en aanbetalen';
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
        waitlist_token: state.wlToken,
        vip: state.vip || undefined,
        ...Object.fromEntries(f),
      },
    });
    try {
      localStorage.setItem(ME_KEY, r.token);
      const { first_name, last_name, email, phone } = Object.fromEntries(f);
      localStorage.setItem(ME_DATA, JSON.stringify({ first_name, last_name, email, phone }));
    } catch { /* privé-modus */ }
    if (r.payment_url) {
      // Aanbetaling nodig: door naar de betaalpagina
      $('#form-msg').innerHTML = '<div class="msg ok">Je afspraak is vastgelegd. Je gaat nu naar de betaalpagina voor de aanbetaling…</div>';
      navigateTop(r.payment_url);
      return;
    }
    renderSummary($('#done-summary'), { staff_name: r.appointment.staff_name });
    const url = new URL(`afspraak.html?t=${encodeURIComponent(r.token)}`, APP_BASE).href;
    $('#manage-link').href = url;
    $('#manage-link').textContent = url;
    $('#portal-note').innerHTML = r.confirm_sent
      ? 'Je krijgt een bevestiging per mail, met een link naar <strong>Mijn afspraken</strong>. Daar kun je je afspraken bekijken, verzetten of annuleren.'
      : r.portal_url ? `Demo: normaal staat de link naar <strong>Mijn afspraken</strong> in de bevestigingsmail. <a href="${esc(r.portal_url)}">Naar mijn afspraken</a>` : '';
    show(5);
  } catch (err) {
    if (err.code === 'intake_stop') return showStop(err.message);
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
