// Klanten: lijst, klantpagina met tabbladen (overzicht, gegevens, afspraken, aankopen, behandelingen,
// facturen, kleurrecepten, geschiedenis), WhatsApp, en klanten importeren uit een bestand.
// Gebruikt helpers uit common.js, admin.js en kassa.js.
const CU = { id: null, data: null, tab: 'overzicht' };

const fullName = (c) => `${c.first_name || ''} ${c.last_name || ''}`.trim();
const dmyDate = (iso) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');
const dmyTime = (ts) => (ts ? `${dmyDate(ts.slice(0, 10))} ${ts.slice(11, 16)}` : '');
const avatarHtml = (c, size = 44) => c.photo
  ? `<img class="cust-photo" src="${esc(c.photo)}" alt="" style="width:${size}px;height:${size}px">`
  : `<span class="avatar" style="width:${size}px;height:${size}px;background:var(--accent);font-size:${Math.round(size / 2.7)}px">${esc(initials(fullName(c) || '?'))}</span>`;
const ageOf = (bd) => {
  if (!bd) return null;
  const t = parseDate(S.boot.today), b = parseDate(bd);
  return t.getFullYear() - b.getFullYear() - (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate()) ? 1 : 0);
};
const STATUS = { booked: 'Gepland', no_show: 'No-show', cancelled: 'Geannuleerd' };

// ---------- WhatsApp ----------
/** Mobiel nummer naar het internationale formaat dat WhatsApp wil (06... → 316...) */
function waNumber(phone) {
  let d = String(phone || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = `31${d.slice(1)}`;
  return d.length >= 10 ? d : '';
}
const waLink = (phone, text = '') => {
  const n = waNumber(phone);
  return n ? `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}` : '';
};
/** Herinneringstekst uit het sjabloon bij Instellingen */
function reminderText(a, firstName) {
  const tpl = S.boot.settings.whatsapp_template || 'Hoi {voornaam}, ter herinnering: je afspraak bij {salon} is op {datum} om {tijd}.';
  const vals = {
    voornaam: firstName || '', naam: a.customer_name || firstName || '', datum: longDate(a.date), tijd: a.start,
    behandeling: a.service_name || 'je afspraak', medewerker: a.staff_name || '', salon: S.boot.settings.salon_name,
  };
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vals ? vals[k] : m));
}
/** Opent WhatsApp en zet in de klantgeschiedenis dat er een bericht is klaargezet */
function openWhatsApp(customerId, phone, text, what, appointmentId) {
  const url = waLink(phone, text);
  if (!url) return toast('Geen geldig mobiel nummer');
  window.open(url, '_blank', 'noopener');
  if (customerId) api(`/api/admin/customers/${customerId}/whatsapp`, { method: 'POST', body: { what, appointment_id: appointmentId || null } }).catch(() => {});
}

// ---------- Lijst ----------
let custBound = false;
function bindCustomers() {
  if (custBound) return;
  custBound = true;
  $('#cust-q').oninput = debounce(loadCustomers, 200);
  $('#cust-add').onclick = () => openCustomerForm({});
  $('#cust-import').onclick = () => $('#cust-file').click();
  $('#cust-imports').onclick = openCustomerImportHistory;
  $('#cust-mailing').onclick = openMailing;
  $('#cust-file').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) startCustomerImport(f);
  };
  $('#cust-back').onclick = () => { CU.id = null; showCustomerList(); loadCustomers(); };
}

function showCustomerList() {
  $('#cust-list-view').classList.remove('hidden');
  $('#cust-page').classList.add('hidden');
}

const CUST_PAGE = 100;
const custRow = (c) => `<tr data-id="${c.id}">
        <td style="width:40px">${avatarHtml(c, 30)}</td>
        <td><strong>${esc(fullName(c))}</strong>${c.blocked ? ' <span class="tag blocked-tag">zwarte lijst</span>' : ''}${c.no_shows ? ` <span class="tag noshow-tag">${c.no_shows} no-show</span>` : ''}</td>
        <td>${esc(c.phone)}</td><td>${esc(c.email)}</td><td>${esc(c.city || '')}</td>
        <td style="text-align:right">${c.visits}</td><td>${c.last_visit ? dmyDate(c.last_visit) : ''}</td></tr>`;

async function loadCustomers() {
  bindCustomers();
  if (CU.id) return showCustomer(CU.id);
  showCustomerList();
  const q = $('#cust-q').value.trim();
  const run = (CU.listRun = (CU.listRun || 0) + 1);
  const [rows, { total }] = await Promise.all([
    api(`/api/admin/customers?q=${encodeURIComponent(q)}&limit=${CUST_PAGE}&offset=0`),
    api(`/api/admin/customers/count?q=${encodeURIComponent(q)}`),
  ]);
  if (run !== CU.listRun) return; // er is intussen verder getypt
  CU.list = { q, total, count: rows.length, loading: false, run };
  $('#cust-table').innerHTML = rows.length
    ? `<tr><th></th><th>Naam</th><th>Telefoon</th><th>E-mail</th><th>Plaats</th><th style="text-align:right">Afspraken</th><th>Laatste afspraak</th></tr>` + rows.map(custRow).join('')
    : '<tr><td class="empty" style="padding:1rem">Geen klanten gevonden.</td></tr>';
  bindCustRows();
  renderCustMore();
}

function bindCustRows() {
  $$('#cust-table [data-id]').forEach((tr) => (tr.onclick = () => showCustomer(Number(tr.dataset.id))));
}

function renderCustMore() {
  const L = CU.list;
  $('#cust-count').textContent = L.total ? (L.q ? `${L.total} gevonden` : `${L.total} klanten`) + (L.count < L.total ? ` · ${L.count} getoond` : '') : '';
  const more = $('#cust-more');
  if (L.count >= L.total) { more.innerHTML = ''; CU.moreObs?.disconnect(); return; }
  more.innerHTML = `<button class="btn ghost" id="cust-more-btn">Meer laden (nog ${L.total - L.count})</button>`;
  $('#cust-more-btn').onclick = loadMoreCustomers;
  // vanzelf bijladen als je onderaan de lijst komt
  if (!CU.moreObs && 'IntersectionObserver' in window) {
    CU.moreObs = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadMoreCustomers(); }, { rootMargin: '300px' });
  }
  CU.moreObs?.disconnect();
  CU.moreObs?.observe(more);
}

async function loadMoreCustomers() {
  const L = CU.list;
  if (!L || L.loading || L.count >= L.total || CU.id) return;
  L.loading = true;
  try {
    const rows = await api(`/api/admin/customers?q=${encodeURIComponent(L.q)}&limit=${CUST_PAGE}&offset=${L.count}`);
    if (L !== CU.list) return;
    ($('#cust-table').tBodies[0] || $('#cust-table')).insertAdjacentHTML('beforeend', rows.map(custRow).join(''));
    L.count += rows.length;
    if (!rows.length) L.total = L.count;
    bindCustRows();
  } finally { L.loading = false; }
  renderCustMore();
}

// ---------- Klantpagina ----------
async function showCustomer(id, tab) {
  bindCustomers();
  if (S.tab !== 'klanten') { S.tab = 'klanten'; switchTab('klanten'); }
  CU.id = id;
  if (tab) CU.tab = tab;
  else if (CU.data?.id !== id) CU.tab = 'overzicht';
  try { CU.data = await api(`/api/admin/customers/${id}`); } catch (e) { CU.id = null; toast(e.message); return loadCustomers(); }
  $('#cust-list-view').classList.add('hidden');
  $('#cust-page').classList.remove('hidden');
  renderCustomerPage();
}

const CUST_TABS = [
  ['overzicht', 'Overzicht'], ['gegevens', 'Gegevens'], ['afspraken', 'Afspraken'], ['aankopen', 'Aankopen'],
  ['behandelingen', 'Behandelingen'], ['facturen', 'Facturen'], ['recepten', 'Kleurrecepten'], ['geschiedenis', 'Geschiedenis'],
];

function renderCustomerPage() {
  const c = CU.data;
  const count = { afspraken: c.appointments.length, aankopen: c.products.length, behandelingen: c.services.length, facturen: c.sales.length + (c.invoices?.length || 0), recepten: c.recipes.length };
  $('#cust-head').innerHTML = `
    <button class="cust-photo-btn" id="cust-photo-btn" title="Foto toevoegen of wijzigen">${avatarHtml(c, 56)}<span class="cam">📷</span></button>
    <div><h2>${esc(fullName(c))}</h2>
      <div class="meta-line" style="margin:0">${esc([c.phone, c.email].filter(Boolean).join(' · '))}</div>
      ${c.blocked ? `<div class="blocked-banner">🚫 Zwarte lijst${c.blocked_reason ? `: ${esc(c.blocked_reason)}` : ''} · kan niet online boeken <button class="linkish" id="cust-unblock">opheffen</button></div>` : ''}</div>
    <input type="file" id="cust-photo-file" accept="image/*" hidden>`;
  $('#cust-tabs').innerHTML = CUST_TABS.map(([k, l]) => `<button data-ctab="${k}" class="${k === CU.tab ? 'on' : ''}">${l}${count[k] ? ` <small>${count[k]}</small>` : ''}</button>`).join('');
  $$('#cust-tabs [data-ctab]').forEach((b) => (b.onclick = () => { CU.tab = b.dataset.ctab; renderCustomerPage(); }));
  $('#cust-photo-btn').onclick = () => $('#cust-photo-file').click();
  if ($('#cust-unblock')) $('#cust-unblock').onclick = () => toggleBlocked(c);
  $('#cust-photo-file').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const photo = await resizePhoto(f, 320);
      await api(`/api/admin/customers/${c.id}`, { method: 'PUT', body: { photo } });
      toast('Foto opgeslagen');
      showCustomer(c.id);
    } catch (err) { toast(err.message || 'Foto kon niet worden gelezen'); }
  };
  const body = $('#cust-body');
  ({
    overzicht: renderCustOverview, gegevens: renderCustDetails, afspraken: renderCustAppointments, aankopen: () => renderCustLines('product'),
    behandelingen: () => renderCustLines('service'), facturen: renderCustInvoices, recepten: renderCustRecipes, geschiedenis: renderCustHistory,
  })[CU.tab](body, c);
}

/** Foto verkleinen en bijsnijden tot een vierkant (JPEG), zodat hij klein in de database past */
function resizePhoto(file, size) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      cv.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Dit is geen afbeelding')); };
    img.src = url;
  });
}

const upcomingCount = (c) => c.appointments.filter((a) => a.status === 'booked' && a.date >= S.boot.today).length;
const nextAppt = (c) => c.appointments.filter((a) => a.status === 'booked' && (a.date > S.boot.today || (a.date === S.boot.today))).sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start))[0];

function renderCustOverview(body, c) {
  const next = nextAppt(c);
  const wa = waNumber(c.phone);
  const age = ageOf(c.birthday);
  const addr = [c.address, [c.postcode, c.city].filter(Boolean).join(' ')].filter(Boolean);
  body.innerHTML = `
    <div class="cust-grid">
      <div class="cust-side">
        <div class="card cust-actions">
          <button data-act="book">📅 Afspraak toevoegen</button>
          <button data-act="sale">🛒 Afrekenen in de kassa</button>
          ${wa ? '<button data-act="wa">💬 Bericht op WhatsApp</button>' : ''}
          ${wa && next ? `<button data-act="wa-remind">⏰ Herinnering via WhatsApp<small>${esc(longDate(next.date))} ${next.start}</small></button>` : ''}
          ${c.rebook_weeks && lastApptOf(c) ? `<button data-act="next">🔁 Volgende afspraak over ${weeksTxt(c.rebook_weeks)}<small>zelfde tijd en behandeling als ${dmyDate(lastApptOf(c).date)}</small></button>` : ''}
          ${lastApptOf(c) ? '<button data-act="repeat">🔁 Afspraken herhalen…</button>' : ''}
          ${next ? `<button data-act="overview">📋 Afsprakenoverzicht sturen<small>${upcomingCount(c)} komende afspra${upcomingCount(c) === 1 ? 'ak' : 'ken'}</small></button>` : ''}
          <button data-act="payreq">💶 Betaalverzoek sturen<small>betaallink per e-mail of WhatsApp</small></button>
          <button data-act="recipe">🎨 Kleurrecept toevoegen</button>
          <button data-act="block" class="${c.blocked ? '' : 'danger-act'}">${c.blocked ? '✅ Van de zwarte lijst halen' : '🚫 Op de zwarte lijst'}</button>
          ${isOwner() ? '<button data-act="export">📦 Gegevens exporteren<small>inzageverzoek (AVG)</small></button>' : ''}
        </div>
        <div class="card cust-details">
          <h3>Details</h3>
          ${c.email ? `<dl><dt>E-mail</dt><dd><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></dd></dl>` : ''}
          ${c.phone ? `<dl><dt>Mobiel</dt><dd><a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>${wa ? `<br><button class="wa-link" data-act="wa">Bericht op WhatsApp</button>` : ''}</dd></dl>` : ''}
          ${addr.length ? `<dl><dt>Adres</dt><dd>${addr.map(esc).join('<br>')}<br><a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr.join(', '))}">Bekijk op kaart ↗</a></dd></dl>` : ''}
          ${c.birthday ? `<dl><dt>Geboortedatum</dt><dd>${dmyDate(c.birthday)}${age !== null ? ` (${age} jaar)` : ''}</dd></dl>` : ''}
          <dl><dt>Klant sinds</dt><dd>${dmyDate(String(c.created_at).slice(0, 10))}</dd></dl>
          <button class="linkish" data-act="edit">Gegevens wijzigen</button>
        </div>
      </div>
      <div class="cust-main">
        <div class="card cust-stats">
          <div><strong>${c.stats.appointments}</strong><span>Afspraken</span></div>
          <div><strong>${c.stats.sales}</strong><span>Verkopen</span></div>
          <div><strong>${c.stats.cancelled}</strong><span>Annuleringen</span></div>
          <div class="${c.stats.no_shows ? 'warn' : ''}"><strong>${c.stats.no_shows}</strong><span>No-shows</span></div>
          ${c.missed ? `<div class="${c.missed.count ? 'warn' : ''}" title="Te laat, no-show of te laat afgezegd; overmacht telt niet mee"><strong>${c.missed.count}</strong><span>Gemist (${c.missed.months} mnd)</span></div>` : ''}
          <div><strong>${euro(c.stats.revenue_cents)}</strong><span>Omzet</span></div>
        </div>
        ${(c.missed?.list || []).filter((x) => x.action === 'pending').map((x) => `<div class="msg err" style="margin:0 0 .8rem">⚠️ ${esc(x.label)} op ${dmyDate(x.date)} wacht op afhandeling. <button class="linkish" data-missed="${x.appointment_id}">Afhandelen</button></div>`).join('')}
        ${next ? `<div class="card next-appt" data-appt="${next.id}"><span class="meta-line" style="margin:0">Volgende afspraak</span><strong>${esc(longDate(next.date))} om ${next.start}</strong><span>${esc(next.service_name || '')} · ${esc(next.staff_name)}</span></div>` : ''}
        <div class="card"><h3>Geschiedenis</h3>${historyList(c.events.slice(0, 15))}
          ${c.events.length > 15 ? '<button class="linkish" data-act="history">Alle geschiedenis bekijken</button>' : ''}</div>
      </div>
      <div class="cust-notes card">
        <div class="notes-head"><h3>Notities</h3><button class="linkish" data-act="note">Notitie toevoegen</button></div>
        <div id="note-new"></div>
        ${c.notes.length ? c.notes.map((n) => `<div class="note" data-note="${n.id}">
          <div class="note-meta"><strong>${esc(n.author || 'Salon')}</strong> · ${dmyTime(n.created_at)}
            <span class="note-acts"><button class="linkish" data-edit-note="${n.id}">wijzigen</button> <button class="linkish" data-del-note="${n.id}">verwijderen</button></span></div>
          <div class="note-text">${esc(n.text)}</div></div>`).join('') : '<p class="muted-txt">Er zijn nog geen notities voor deze klant.</p>'}
      </div>
    </div>`;
  bindCustActions(body, c, next);
}

function bindCustActions(body, c, next) {
  const act = {
    book: () => {
      const today = S.boot.today;
      const sid = workingStaff(today)[0]?.id || S.boot.staff[0]?.id;
      openAppt({ date: today, start: hoursFor(today)?.open || '09:00', staff_id: sid, customer_id: c.id, customer_name: fullName(c), phone: c.phone, email: c.email });
    },
    sale: () => {
      K.ticket = newTicket();
      K.ticket.customer = { id: c.id, name: fullName(c), email: c.email, phone: c.phone };
      K.sub = 'verkoop';
      switchTab('kassa');
    },
    wa: () => openWhatsApp(c.id, c.phone, '', 'bericht'),
    'wa-remind': () => openWhatsApp(c.id, c.phone, reminderText(next, c.first_name), `afspraakherinnering ${dmyDate(next.date)} ${next.start}`, next.id),
    recipe: () => openRecipe(c, {}),
    payreq: () => openPayRequest(c),
    overview: () => openCompose({ kind: 'overview', customer_id: c.id }),
    block: () => toggleBlocked(c),
    next: () => quickNextAppt(lastApptOf(c), c.rebook_weeks),
    repeat: () => openRepeat({ ...lastApptOf(c), rebook_weeks: c.rebook_weeks }),
    edit: () => { CU.tab = 'gegevens'; renderCustomerPage(); },
    history: () => { CU.tab = 'geschiedenis'; renderCustomerPage(); },
    note: () => noteEditor(c, null),
    export: () => exportCustomer(c),
  };
  $$('[data-act]', body).forEach((b) => (b.onclick = () => act[b.dataset.act]()));
  $$('[data-appt]', body).forEach((el) => (el.onclick = () => openAppt(c.appointments.find((a) => a.id === Number(el.dataset.appt)))));
  $$('[data-missed]', body).forEach((el) => (el.onclick = () => openMissed({ id: Number(el.dataset.missed) })));
  $$('[data-edit-note]', body).forEach((b) => (b.onclick = () => noteEditor(c, c.notes.find((n) => n.id === Number(b.dataset.editNote)))));
  $$('[data-del-note]', body).forEach((b) => (b.onclick = async () => {
    if (!confirm('Deze notitie verwijderen?')) return;
    await api(`/api/admin/notes/${b.dataset.delNote}`, { method: 'DELETE' });
    showCustomer(c.id);
  }));
}

function noteEditor(c, note) {
  const box = note ? $(`[data-note="${note.id}"] .note-text`) : $('#note-new');
  box.innerHTML = `<textarea id="note-text" rows="4" placeholder="Bijv. voorkeuren, allergieën, afspraken voor de volgende keer">${esc(note?.text || '')}</textarea>
    <div class="actions" style="margin-top:.4rem"><button class="btn small ghost" id="note-cancel">Annuleren</button><button class="btn small" id="note-save">Opslaan</button></div>`;
  $('#note-text').focus();
  $('#note-cancel').onclick = () => renderCustomerPage();
  $('#note-save').onclick = async () => {
    try {
      await api(note ? `/api/admin/notes/${note.id}` : `/api/admin/customers/${c.id}/notes`, { method: note ? 'PUT' : 'POST', body: { text: $('#note-text').value } });
      showCustomer(c.id);
    } catch (e) { toast(e.message); }
  };
}

const EV_ICON = {
  appt_created: '📅', appt_online: '🌐', appt_moved: '↔️', appt_changed: '✏️', appt_cancelled: '✖️', no_show: '🚫', no_show_undo: '↩️',
  sale: '🛒', credit: '↩️', customer_created: '👤', customer_updated: '👤', recipe: '🎨', whatsapp: '💬', import: '📄', payment: '💶', invoice: '🧾',
};
function historyList(events) {
  if (!events.length) return '<p class="muted-txt">Nog geen geschiedenis.</p>';
  return `<ul class="ev-list">${events.map((e) => `<li class="ev-${e.kind}">
    <span class="ev-icon">${EV_ICON[e.kind] || '•'}</span>
    <span class="ev-text">${esc(e.text)}</span>
    <span class="ev-when">${dmyTime(e.created_at)}<small>${e.source === 'online' ? 'online · door klant' : e.source === 'import' ? `import${e.actor ? ` · ${esc(e.actor)}` : ''}` : esc(e.actor || 'salon')}</small></span></li>`).join('')}</ul>`;
}

function renderCustHistory(body, c) {
  body.innerHTML = `<div class="card"><h3>Geschiedenis</h3>
    <p class="meta-line" style="margin-top:0">Wie wat deed en wanneer: afspraken gemaakt (in de salon of online), verplaatst, geannuleerd, no-shows, verkopen en wijzigingen. De naam is wie er bovenin bij <em>Wie werkt er</em> gekozen was.</p>
    ${historyList(c.events)}</div>`;
}

function renderCustDetails(body, c) {
  body.innerHTML = `<form class="card" id="cust-form" style="max-width:640px">
    <div class="row2">
      <label><span>Voornaam *</span><input name="first_name" value="${esc(c.first_name)}" required></label>
      <label><span>Achternaam</span><input name="last_name" value="${esc(c.last_name)}"></label></div>
    <div class="row2">
      <label><span>Mobiel</span><input name="phone" type="tel" value="${esc(c.phone)}"></label>
      <label><span>E-mail</span><input name="email" type="email" value="${esc(c.email)}"></label></div>
    <label><span>Adres</span><input name="address" value="${esc(c.address || '')}" placeholder="Straat en huisnummer"></label>
    <div class="row2">
      <label><span>Postcode</span><input name="postcode" value="${esc(c.postcode || '')}"></label>
      <label><span>Plaats</span><input name="city" value="${esc(c.city || '')}"></label></div>
    <div class="row2">
      <label><span>Geboortedatum</span><input name="birthday" type="date" value="${esc(c.birthday || '')}"></label>
      <label><span>Vaste tussenperiode (weken)</span><input name="rebook_weeks" type="number" min="1" max="52" value="${c.rebook_weeks || ''}" placeholder="bv. 6"></label></div>
    <label class="radio"><input type="checkbox" name="no_mailing" ${c.no_mailing ? 'checked' : ''}> Geen mailings sturen (de klant wil geen nieuwsbrief of aanbiedingen)</label>
    <label class="radio"><input type="checkbox" name="blocked" ${c.blocked ? 'checked' : ''}> Zwarte lijst: kan niet online boeken</label>
    <label class="${c.blocked ? '' : 'hidden'}" id="cf-reason"><span>Reden zwarte lijst (alleen voor de salon)</span><input name="blocked_reason" value="${esc(c.blocked_reason || '')}"></label>
    <label><span>Foto</span></label>
    <div class="photo-row">${avatarHtml(c, 64)}<button type="button" class="btn small ghost" id="cf-photo">${c.photo ? 'Andere foto' : 'Foto kiezen'}</button>${c.photo ? '<button type="button" class="btn small ghost danger-ghost" id="cf-photo-del">Foto verwijderen</button>' : ''}</div>
    <div id="cust-msg"></div>
    <div class="actions"><button type="button" class="btn ghost danger-ghost" id="cust-del">Klant verwijderen</button><button class="btn">Opslaan</button></div>
  </form>`;
  $('#cf-photo').onclick = () => $('#cust-photo-file').click();
  $('#cust-form').blocked.onchange = (e) => $('#cf-reason').classList.toggle('hidden', !e.target.checked);
  if ($('#cf-photo-del')) $('#cf-photo-del').onclick = async () => { await api(`/api/admin/customers/${c.id}`, { method: 'PUT', body: { photo: '' } }); showCustomer(c.id); };
  $('#cust-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const body = Object.fromEntries(new FormData(e.target));
      body.no_mailing = e.target.no_mailing.checked;
      body.blocked = e.target.blocked.checked;
      await api(`/api/admin/customers/${c.id}`, { method: 'PUT', body });
      toast('Klant opgeslagen');
      showCustomer(c.id);
    } catch (err) { $('#cust-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  $('#cust-del').onclick = async () => {
    if (!confirm(`${fullName(c)} verwijderen?\n\nNotities, kleurrecepten en geschiedenis worden verwijderd. Afspraken en bonnen blijven bewaard (zonder naam) voor de administratie.`)) return;
    try {
      await api(`/api/admin/customers/${c.id}`, { method: 'DELETE' });
      CU.id = null;
      toast('Klant verwijderd');
      loadCustomers();
    } catch (err) { $('#cust-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

function renderCustAppointments(body, c) {
  const today = S.boot.today;
  const up = c.appointments.filter((a) => a.date >= today && a.status === 'booked').reverse();
  const past = c.appointments.filter((a) => !up.includes(a));
  const row = (a) => `<tr data-appt="${a.id}" class="st-${a.status}">
    <td>${DAYS_SHORT[parseDate(a.date).getDay()]} ${dmyDate(a.date)}</td><td>${a.start}–${a.end}</td>
    <td>${esc(a.service_name || 'Blokkade')}</td><td>${esc(a.staff_name)}</td>
    <td>${a.sale_id ? `<span class="pill new">afgerekend</span>` : `<span class="pill st ${a.status}">${STATUS[a.status] || a.status}</span>`}</td>
    <td class="meta-line">${a.source === 'online' ? 'online door klant' : `salon${a.created_by ? ` · ${esc(a.created_by)}` : ''}`}<br>${dmyTime(a.created_at)}</td></tr>`;
  const head = '<tr><th>Datum</th><th>Tijd</th><th>Behandeling</th><th>Medewerker</th><th>Status</th><th>Gemaakt</th></tr>';
  body.innerHTML = `
    <div class="toolbar" style="padding:0"><span class="grow"></span><button class="btn small" id="ca-book">+ Afspraak toevoegen</button></div>
    <div class="card"><h3>Komende afspraken</h3>${up.length ? `<table class="tbl">${head}${up.map(row).join('')}</table>` : '<p class="muted-txt">Geen komende afspraken.</p>'}</div>
    <div class="card"><h3>Eerdere afspraken</h3>${past.length ? `<table class="tbl">${head}${past.map(row).join('')}</table>` : '<p class="muted-txt">Nog geen eerdere afspraken.</p>'}</div>`;
  $('#ca-book').onclick = () => bindCustActionsOnce(c).book();
  $$('[data-appt]', body).forEach((tr) => (tr.onclick = () => {
    const a = c.appointments.find((x) => x.id === Number(tr.dataset.appt));
    if (a.status === 'cancelled') return toast('Deze afspraak is geannuleerd');
    openAppt(a);
  }));
}
function bindCustActionsOnce(c) {
  return {
    book: () => {
      const today = S.boot.today;
      openAppt({ date: today, start: hoursFor(today)?.open || '09:00', staff_id: workingStaff(today)[0]?.id || S.boot.staff[0]?.id, customer_id: c.id, customer_name: fullName(c), phone: c.phone, email: c.email });
    },
  };
}

function renderCustLines(kind) {
  const c = CU.data;
  const lines = kind === 'product' ? c.products : c.services;
  const total = lines.reduce((n, l) => n + l.total_cents, 0);
  $('#cust-body').innerHTML = `<div class="card"><h3>${kind === 'product' ? 'Gekochte producten' : 'Behandelingen'}${lines.length ? ` · ${euro(total)}` : ''}</h3>
    ${lines.length ? `<table class="tbl"><tr><th>Datum</th><th>${kind === 'product' ? 'Product' : 'Behandeling'}</th><th style="text-align:right">Aantal</th><th style="text-align:right">Bedrag</th><th>Medewerker</th><th>Bon</th></tr>
      ${lines.map((l) => `<tr data-sale="${l.sale_id}" class="${l.qty < 0 ? 'muted' : ''}"><td>${dmyDate(l.date)}</td><td>${esc(l.description)}</td><td style="text-align:right">${l.qty}</td>
        <td style="text-align:right">${euro(l.total_cents)}</td><td>${esc(l.staff_name || '')}</td><td><code>${esc(l.number)}</code></td></tr>`).join('')}</table>`
      : `<p class="muted-txt">${kind === 'product' ? 'Nog geen producten gekocht.' : 'Nog geen behandelingen afgerekend.'}</p>`}
    <p class="meta-line">${kind === 'product' ? 'Alle producten die op een bon van deze klant stonden.' : 'Alle behandelingen die bij deze klant zijn afgerekend.'} Klik op een regel om de bon te openen.</p></div>`;
  $$('#cust-body [data-sale]').forEach((tr) => (tr.onclick = () => openSale(Number(tr.dataset.sale))));
}

function renderCustInvoices(body, c) {
  const inv = c.invoices || [];
  body.innerHTML = `<div class="card"><div class="toolbar" style="padding:0"><h3 style="margin:0">Facturen</h3><span class="grow"></span><button class="btn small" id="ci-new">+ Factuur maken</button></div>
    ${inv.length ? `<table class="tbl"><tr><th>Datum</th><th>Nummer</th><th>Status</th><th style="text-align:right">Bedrag</th></tr>
      ${inv.map((x) => `<tr data-inv="${x.id}" class="clickable"><td>${dmyDate(x.date)}</td><td><code>${esc(x.number)}</code></td><td>${invPill(x)}</td>
        <td style="text-align:right"><strong>${euro(x.total_cents)}</strong></td></tr>`).join('')}</table>` : '<p class="muted-txt">Nog geen facturen voor deze klant.</p>'}</div>
    <div class="card"><h3>Kassabonnen${c.sales.length ? ` · ${euro(c.stats.revenue_cents)}` : ''}</h3>
    ${c.sales.length ? `<table class="tbl"><tr><th>Datum</th><th>Nummer</th><th></th><th style="text-align:right">Bedrag</th></tr>
      ${c.sales.map((s) => `<tr data-sale="${s.id}"><td>${dmyTime(s.created_at)}</td><td><code>${esc(s.number)}</code></td><td>${s.credit_of ? '<span class="tag">creditbon</span>' : ''}</td>
        <td style="text-align:right"><strong>${euro(s.total_cents)}</strong></td></tr>`).join('')}</table>`
      : '<p class="muted-txt">Nog geen bonnen.</p>'}</div>`;
  $('#ci-new').onclick = () => openInvoiceEditor({ customer: c });
  $$('[data-inv]', body).forEach((tr) => (tr.onclick = () => openInvoice(Number(tr.dataset.inv))));
  $$('[data-sale]', body).forEach((tr) => (tr.onclick = () => openSale(Number(tr.dataset.sale))));
}

function renderCustRecipes(body, c) {
  body.innerHTML = `
    <div class="toolbar" style="padding:0"><span class="grow"></span><button class="btn small" id="rc-add">+ Kleurrecept</button></div>
    ${c.recipes.length ? c.recipes.map((r) => `<div class="card recipe" data-recipe="${r.id}">
      <div class="recipe-head"><strong>${esc(r.title || 'Kleurrecept')}</strong><span class="meta-line" style="margin:0">${dmyDate(r.date)}${r.staff_name ? ` · ${esc(r.staff_name)}` : ''}</span></div>
      ${recipeMixHtml(r)}
      ${r.formula ? `<pre class="recipe-formula">${esc(r.formula)}</pre>` : ''}
      ${r.notes ? `<div class="recipe-notes">${esc(r.notes)}</div>` : ''}</div>`).join('')
      : '<div class="card"><p class="muted-txt">Nog geen kleurrecepten. Leg vast welke kleuren, verhoudingen en inwerktijd je gebruikt hebt, zodat je het de volgende keer precies zo kunt doen.</p></div>'}`;
  $('#rc-add').onclick = () => openRecipe(c, {});
  $$('[data-recipe]', body).forEach((el) => (el.onclick = () => openRecipe(c, c.recipes.find((r) => r.id === Number(el.dataset.recipe)))));
}

/** Verf op een recept: gelezen regels en of het al van de voorraad is */
function recipeMixHtml(r) {
  if (!r.mix) return '';
  const lines = r.mix_lines || [];
  const chips = lines.length
    ? lines.map((l) => `<span class="mixchip"><code>${esc(l.code)}</code> ${l.amount} ${esc(l.unit)}</span>`).join('')
    : `<span class="mixchip">${esc(r.mix)}</span>`;
  const st = !lines.length ? '<span class="muted-txt">niet van de voorraad afgeboekt</span>'
    : r.deducted_at ? `<span class="mix-ok">✓ van de voorraad${r.deducted_sale_number ? ` (bon ${esc(r.deducted_sale_number)})` : ''}</span>`
    : '<span class="mix-wait">⏳ gaat bij afrekenen van de voorraad</span>';
  return `<div class="recipe-mix">🎨 ${chips} ${st}</div>`;
}

function openRecipe(c, r, { after = null } = {}) {
  const edit = !!r.id;
  const staff = S.boot.staff.filter((s) => s.active || s.id === r.staff_id);
  const last = c.recipes[0];
  openModal(edit ? 'Kleurrecept' : 'Kleurrecept toevoegen', `
    <form id="rc-form">
      <p class="muted-txt" style="margin-top:0">${esc(fullName(c))}</p>
      <div class="row2">
        <label><span>Datum</span><input type="date" name="date" value="${esc(r.date || S.boot.today)}" required></label>
        <label><span>Medewerker</span><select name="staff_id"><option value="">—</option>${staff.map((s) => `<option value="${s.id}" ${s.id === r.staff_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      </div>
      <label><span>Omschrijving</span><input name="title" value="${esc(r.title || '')}" placeholder="Bijv. uitgroei, highlights, toner"></label>
      <label><span>Verf en oxidant <small class="muted-txt">(code en gram/ml, gescheiden door +)</small></span>
        <textarea name="mix" id="rc-mix" rows="2" autocomplete="off" spellcheck="false" placeholder="Bijv. 7.1 30 + 7.0 30 + OX6 60">${esc(r.mix || '')}</textarea></label>
      <div id="rc-sugg" class="rc-sugg"></div>
      <div id="rc-parse" class="rc-parse"></div>
      ${r.deducted_at ? `<p class="meta-line">✓ Al van de voorraad afgeboekt${r.deducted_sale_number ? ` bij bon ${esc(r.deducted_sale_number)}` : ''}. Pas je de verf aan, dan wordt alleen het verschil bijgewerkt.</p>` : ''}
      <label><span>Werkwijze</span><textarea name="formula" rows="4" placeholder="Bijv. 1:1, 35 min inwerken, eerst de uitgroei">${esc(r.formula || '')}</textarea></label>
      ${!edit && last ? '<button type="button" class="linkish" id="rc-copy">Vorig recept overnemen</button>' : ''}
      <label style="margin-top:.6rem"><span>Notities</span><textarea name="notes" rows="3" placeholder="Bijv. resultaat, volgende keer anders">${esc(r.notes || '')}</textarea></label>
      <div id="rc-msg"></div>
      <div class="actions">${edit ? '<button type="button" class="btn ghost danger-ghost" id="rc-del">Verwijderen</button>' : '<span></span>'}<button class="btn">Opslaan</button></div>
    </form>`);
  const f = $('#rc-form');
  // Live lezen wat er staat, en codes voorstellen tijdens het typen
  let parsed = { parts: [], errors: 0 };
  const verf = S.boot.products.filter((p) => p.consumable && p.code);
  const readMix = async () => {
    try { parsed = await api('/api/admin/recipes/parse', { method: 'POST', body: { mix: f.mix.value } }); } catch { return parsed; }
    drawParse();
    return parsed;
  };
  const drawParse = () => {
    if (!$('#rc-parse')) return;
    // Het deel waar je nog aan typt (laatste, cursor erin) nog niet als fout tonen
    const typing = document.activeElement === f.mix && !/[+\n;]\s*$/.test(f.mix.value);
    const parts = parsed.parts.filter((x, i) => !(typing && x.error && i === parsed.parts.length - 1));
    $('#rc-parse').innerHTML = parts.map((x) => x.error
      ? `<span class="mixchip bad">⚠️ ${esc(x.text)} <small>${esc(x.error)}</small></span>`
      : `<span class="mixchip good">✓ <code>${esc(x.code)}</code> ${esc(x.name)} · ${x.amount} ${esc(x.unit)}</span>`).join('')
      + (!verf.length && f.mix.value.trim() ? '<p class="meta-line">Nog geen verf met een code. Zet bij Producten een product op <em>Verf of oxidant</em> met een code.</p>' : '');
  };
  const suggest = () => {
    const ta = f.mix;
    const before = ta.value.slice(0, ta.selectionStart);
    const seg = before.split(/[+\n;]/).pop();
    const word = seg.trimStart().split(/\s+/)[0] || '';
    const typingFirst = !/\s/.test(seg.trimStart());
    const w = word.toLowerCase();
    const hits = w && typingFirst ? verf.filter((p) => (p.code.toLowerCase().startsWith(w) || p.name.toLowerCase().includes(w)) && p.code.toLowerCase() !== w).slice(0, 6) : [];
    $('#rc-sugg').innerHTML = hits.map((p) => `<button type="button" class="chip" data-code="${esc(p.code)}"><code>${esc(p.code)}</code> ${esc(p.name)} <small class="muted-txt">${verfStockTxt(p)}</small></button>`).join('');
    $$('#rc-sugg [data-code]').forEach((b) => (b.onmousedown = (e) => {
      e.preventDefault();
      const start = before.length - seg.trimStart().length;
      ta.value = ta.value.slice(0, start) + b.dataset.code + ' ' + ta.value.slice(ta.selectionStart);
      const pos = start + b.dataset.code.length + 1;
      ta.setSelectionRange(pos, pos);
      ta.focus();
      $('#rc-sugg').innerHTML = '';
      readMix();
    }));
  };
  const readSoon = debounce(readMix, 150);
  f.mix.oninput = () => { suggest(); readSoon(); };
  f.mix.onclick = f.mix.onkeyup = (e) => { if (!e.key || e.key.startsWith('Arrow')) suggest(); };
  f.mix.onblur = () => setTimeout(() => { if ($('#rc-sugg')) $('#rc-sugg').innerHTML = ''; drawParse(); }, 150);
  if (f.mix.value) readMix();
  if ($('#rc-copy')) $('#rc-copy').onclick = () => { f.title.value = last.title; f.formula.value = last.formula; f.mix.value = last.mix || ''; readMix(); };
  let deduct = true;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(f));
    if (deduct && body.mix.trim() && (await readMix()).errors) {
      $('#rc-msg').innerHTML = `<div class="msg err">Niet alle verf is herkend (zie ⚠️ hierboven). Pas de code aan, of
        <button type="button" class="linkish" id="rc-nodeduct">toch opslaan zonder van de voorraad af te boeken</button>.</div>`;
      $('#rc-nodeduct').onclick = () => { deduct = false; f.requestSubmit(); };
      return;
    }
    body.deduct = deduct;
    try {
      await api(edit ? `/api/admin/recipes/${r.id}` : `/api/admin/customers/${c.id}/recipes`, { method: edit ? 'PUT' : 'POST', body });
      closeModal();
      toast('Kleurrecept opgeslagen');
      if (after) after(); else showCustomer(c.id, 'recepten');
    } catch (err) { $('#rc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  if (edit) $('#rc-del').onclick = async () => {
    if (!confirm('Dit kleurrecept verwijderen?')) return;
    await api(`/api/admin/recipes/${r.id}`, { method: 'DELETE' });
    closeModal();
    if (after) after(); else showCustomer(c.id, 'recepten');
  };
}

// Nieuwe klant
function openCustomerForm() {
  openModal('Nieuwe klant', `
    <form id="nc-form">
      <div class="row2"><label><span>Voornaam *</span><input name="first_name" required></label><label><span>Achternaam</span><input name="last_name"></label></div>
      <div class="row2"><label><span>Mobiel</span><input name="phone" type="tel"></label><label><span>E-mail</span><input name="email" type="email"></label></div>
      <label><span>Adres</span><input name="address"></label>
      <div class="row2"><label><span>Postcode</span><input name="postcode"></label><label><span>Plaats</span><input name="city"></label></div>
      <label><span>Geboortedatum</span><input name="birthday" type="date" style="max-width:220px"></label>
      <div id="nc-msg"></div>
      <div class="actions"><span></span><button class="btn">Opslaan</button></div>
    </form>`);
  $('#nc-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const c = await api('/api/admin/customers', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      closeModal();
      showCustomer(c.id);
    } catch (err) { $('#nc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

// ---------- Klanten importeren ----------
const CIMP = {};
async function startCustomerImport(file) {
  const btn = $('#cust-import');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Bestand lezen…';
  try {
    const X = window.XLSXLite;
    const sheets = await X.readBook(file);
    if (sheets.isPhoto) throw new Error('Kies een Excel-, CSV- of pdf-bestand met klanten');
    Object.assign(CIMP, { file, sheets });
    const first = sheets.findIndex((sh) => {
      const hi = X.findHeaderRow(sh.rows, X.CUSTOMER_FIELDS);
      const m = hi >= 0 ? X.guessColumns(sh.rows[hi].map((h) => (h === null ? '' : String(h))), X.CUSTOMER_FIELDS) : {};
      return m.first_name !== undefined || m.name !== undefined || m.last_name !== undefined;
    });
    selectCustomerSheet(Math.max(0, first));
  } catch (e) { toast(e.message); } finally { btn.disabled = false; btn.textContent = label; }
}

function selectCustomerSheet(i) {
  const X = window.XLSXLite;
  const rows = CIMP.sheets[i].rows;
  const hi = X.findHeaderRow(rows, X.CUSTOMER_FIELDS);
  const width = Math.max(0, ...rows.map((r) => (r ? r.length : 0)));
  const header = hi < 0 ? [] : Array.from({ length: width }, (_, c) => (rows[hi][c] == null ? '' : String(rows[hi][c]).trim()));
  Object.assign(CIMP, { sheet: i, header, rows: hi < 0 ? [] : rows.slice(hi + 1), headerRow: hi + 1 });
  CIMP.map = hi < 0 ? {} : X.guessColumns(header, X.CUSTOMER_FIELDS);
  renderCustomerImport();
}

function renderCustomerImport() {
  const X = window.XLSXLite;
  const items = X.rowsToCustomers(CIMP.rows, CIMP.map, CIMP.headerRow + 1);
  const ok = items.filter((i) => !i.errors.length);
  const bad = items.filter((i) => i.errors.length);
  const colOpts = (key) => `<option value="">— niet gebruiken —</option>` +
    CIMP.header.map((h, i) => `<option value="${i}" ${CIMP.map[key] === i ? 'selected' : ''}>${esc(h || `Kolom ${i + 1}`)}</option>`).join('');
  openModal('Klanten importeren', `
    <p class="meta-line" style="margin-top:0">${esc(CIMP.file.name)} · ${items.length} klanten gevonden${CIMP.headerRow ? ` (koprij is rij ${CIMP.headerRow})` : ''} · <button class="linkish" id="cimp-template">sjabloon downloaden</button></p>
    ${CIMP.sheets.length > 1 ? `<label><span>Tabblad</span><select id="cimp-sheet">${CIMP.sheets.map((sh, i) => `<option value="${i}" ${i === CIMP.sheet ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>` : ''}
    <h3>Kolommen</h3>
    <div class="map-grid">${X.CUSTOMER_FIELDS.map((f) => `<label><span>${f.label}</span><select data-cmap="${f.key}">${colOpts(f.key)}</select></label>`).join('')}</div>
    <p class="meta-line">Gebruik <em>Volledige naam</em> als voor- en achternaam in één kolom staan. Bestaande klanten worden herkend aan het e-mailadres of het telefoonnummer. Lege cellen laten bestaande gegevens staan; een notitie wordt toegevoegd aan de notities van de klant.</p>
    ${bad.length ? `<div class="msg err"><strong>${bad.length} ${bad.length === 1 ? 'regel wordt' : 'regels worden'} overgeslagen:</strong><br>${bad.slice(0, 8).map((i) => `Rij ${i.row}${i.label ? ` (${esc(i.label)})` : ''}: ${i.errors.join(', ')}`).join('<br>')}${bad.length > 8 ? `<br>… en nog ${bad.length - 8}` : ''}</div>` : ''}
    <div id="cimp-preview"><div class="empty">Voorbeeld laden…</div></div>
    <div id="cimp-msg"></div>
    <div class="actions"><button class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="cimp-go" disabled>Importeren</button></div>`, { wide: true });
  $('#cimp-template').onclick = () => {
    const blob = X.writeXlsx([X.CUSTOMER_TEMPLATE_HEADERS, ['Eva', 'van Velzen', '06 12345678', 'eva@voorbeeld.nl', 'Schiekade 109 A', '3013 BV', 'Rotterdam', '12-04-1985', 'Gevoelige hoofdhuid']], { sheetName: 'Klanten', widths: [14, 18, 16, 26, 24, 10, 16, 14, 30] });
    download(blob, 'klanten-sjabloon.xlsx');
  };
  if ($('#cimp-sheet')) $('#cimp-sheet').onchange = (e) => selectCustomerSheet(Number(e.target.value));
  $$('[data-cmap]').forEach((sel) => (sel.onchange = () => {
    if (sel.value === '') delete CIMP.map[sel.dataset.cmap];
    else CIMP.map[sel.dataset.cmap] = Number(sel.value);
    renderCustomerImport();
  }));
  $('#cimp-go').onclick = () => runCustomerImport(ok);
  if (CIMP.map.first_name === undefined && CIMP.map.name === undefined && CIMP.map.last_name === undefined) {
    $('#cimp-preview').innerHTML = '<div class="msg err">Kies welke kolom de naam bevat.</div>';
    return;
  }
  previewCustomers(ok);
}

const custPayload = (items) => items.map((i) => ({ row: i.row, ...i.data }));
async function previewCustomers(ok) {
  if (!ok.length) { $('#cimp-preview').innerHTML = '<div class="msg err">Geen geldige regels om te importeren.</div>'; return; }
  try {
    const r = await api('/api/admin/customers/import', { method: 'POST', body: { rows: custPayload(ok), dry_run: true } });
    const label = { new: 'nieuw', update: 'bijwerken', same: 'ongewijzigd' };
    const byRow = new Map(ok.map((i) => [i.row, i.data]));
    $('#cimp-preview').innerHTML = `<h3>Voorbeeld</h3>
      <div class="imp-sum"><span class="pill new">${r.summary.created} nieuw</span><span class="pill upd">${r.summary.updated} bijwerken</span><span class="pill same">${r.summary.unchanged} ongewijzigd</span></div>
      <div class="imp-table"><table class="tbl"><tr><th>Rij</th><th></th><th>Naam</th><th>Mobiel</th><th>E-mail</th><th>Plaats</th><th>Geboren</th><th>Wijzigingen</th></tr>
      ${r.rows.map((x) => { const d = byRow.get(x.row) || {}; return `<tr><td>${x.row}</td>
        <td><span class="pill ${x.action === 'new' ? 'new' : x.action === 'update' ? 'upd' : 'same'}">${label[x.action]}</span></td>
        <td>${esc(x.name)}</td><td>${esc(d.phone || '')}</td><td>${esc(d.email || '')}</td><td>${esc(d.city || '')}</td><td>${d.birthday ? dmyDate(d.birthday) : ''}</td>
        <td class="meta-line">${x.action === 'update' ? esc(x.changes.join(', ')) : ''}</td></tr>`; }).join('')}</table></div>`;
    $('#cimp-go').disabled = !(r.summary.created + r.summary.updated);
    $('#cimp-go').textContent = `Importeren (${r.summary.created + r.summary.updated})`;
  } catch (e) { $('#cimp-preview').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
}

async function runCustomerImport(ok) {
  $('#cimp-go').disabled = true;
  try {
    const r = await api('/api/admin/customers/import', { method: 'POST', body: { rows: custPayload(ok), file_name: CIMP.file?.name || '' } });
    closeModal();
    loadCustomers();
    const box = $('#cust-last-import');
    box.innerHTML = `<div class="msg ok last-import"><span>Import klaar: ${esc(importCounts(r.summary))}. Klopt er iets niet?</span>
      <button class="btn small ghost" id="cundo-last">Import terugdraaien</button><button class="iconbtn" id="cundo-hide" title="Sluiten">×</button></div>`;
    $('#cundo-hide').onclick = () => (box.innerHTML = '');
    $('#cundo-last').onclick = () => undoCustomerImport({ id: r.import_id, ...r.summary }, () => (box.innerHTML = ''));
  } catch (e) {
    $('#cimp-msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    $('#cimp-go').disabled = false;
  }
}

async function undoCustomerImport(imp, done) {
  const what = [imp.created && `${imp.created} nieuwe klanten worden verwijderd`, imp.updated && `${imp.updated} bijgewerkte klanten krijgen hun oude gegevens terug`].filter(Boolean).join(' en ');
  if (!confirm(`Import terugdraaien?\n\n${what}.`)) return;
  try {
    const r = await api(`/api/admin/imports/${imp.id}/undo`, { method: 'POST' });
    done?.();
    loadCustomers();
    toast(`Import teruggedraaid${r.removed || r.restored ? `: ${[r.removed && `${r.removed} verwijderd`, r.restored && `${r.restored} hersteld`].filter(Boolean).join(', ')}` : ''}`);
    if (r.kept.length) alert(`Deze nieuwe klanten hebben sinds de import al een afspraak of bon. Ze blijven bestaan:\n\n${r.kept.join('\n')}`);
  } catch (e) { alert(e.message); }
}

async function openCustomerImportHistory() {
  let list;
  try { list = await api('/api/admin/imports?kind=customers'); } catch (e) { return toast(e.message); }
  openModal('Klantimports', list.length ? `
    <p class="muted-txt" style="margin-top:0">Draai een import terug als er iets mis ging: nieuwe klanten worden verwijderd (behalve als ze inmiddels een afspraak of bon hebben), bijgewerkte klanten krijgen hun oude gegevens terug. Draai bij meerdere imports de nieuwste eerst terug.</p>
    <table class="tbl" id="cimp-history">${list.map((i) => `<tr class="${i.undone ? 'muted' : ''}">
      <td>${dmyTime(i.created_at)}</td><td>${esc(i.file_name || '')}<br><small class="muted-txt">${esc(importCounts(i))}</small></td>
      <td style="text-align:right">${i.undone ? '<span class="tag">teruggedraaid</span>' : `<button class="btn small ghost" data-cundo="${i.id}">Terugdraaien</button>`}</td></tr>`).join('')}</table>`
    : '<p class="muted-txt">Nog geen klantimports.</p>', { wide: true });
  $$('#cimp-history [data-cundo]').forEach((b) => (b.onclick = () => undoCustomerImport(list.find((i) => i.id === Number(b.dataset.cundo)), () => { $('#cust-last-import').innerHTML = ''; openCustomerImportHistory(); })));
}

/** Inzageverzoek: alles wat er van de klant is vastgelegd als bestand */
async function exportCustomer(c) {
  try {
    const data = await api(`/api/admin/customers/${c.id}/export`);
    const name = `gegevens-${fullName(c).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || c.id}-${S.boot.today}.json`;
    saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
    toast('Bestand gedownload. Stuur het de klant op een veilige manier (niet als open bijlage in een gedeelde mailbox).');
  } catch (e) { toast(e.message); }
}
