// Wachtlijst in de agenda: wie wacht er op een plek, vrije plekken die passen, en berichten die de salon zelf verstuurt.
// Gebruikt helpers uit common.js, admin.js en klant.js (waLink, dmyDate, dmyTime).

const WL = { tab: 'list', counts: { waiting: 0, manual: 0 } };
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const PART_LABEL = { morning: 'Ochtend (tot 12:00)', afternoon: 'Middag (12:00–17:00)', evening: 'Avond (vanaf 17:00)' };
const CHANNEL_LABEL = { email: 'E-mail', whatsapp: 'WhatsApp', both: 'E-mail en WhatsApp' };
const MSG_KIND = { waitlist: 'Wachtlijst', reminder: 'Herinnering', noshow: 'No-show', delay: 'Uitloop', overview: 'Overzicht', mailing: 'Mailing' };
const MSG_STATUS = { pending: 'wordt verstuurd', sent: 'verstuurd', failed: 'mislukt', manual: 'zelf versturen', skipped: 'overgeslagen' };

function updateWlBadge(c) {
  if (!c) return;
  WL.counts = c;
  const b = $('#wl-btn');
  if (!b) return;
  b.innerHTML = `Wachtlijst${c.waiting ? ` <span class="count">${c.waiting}</span>` : ''}${c.manual ? ` <span class="count warn" title="Berichten om zelf te versturen">✉ ${c.manual}</span>` : ''}`;
}

async function openWaitlist(tab = WL.tab) {
  WL.tab = tab;
  openModal('Wachtlijst', `
    <div class="seg" id="wl-seg" style="margin-bottom:1rem">
      <button data-wl="list">Wachtenden</button>
      <button data-wl="messages">Berichten</button>
      <button data-wl="add">+ Klant op de wachtlijst</button>
    </div>
    <div id="wl-body"><div class="empty">Laden…</div></div>`, { wide: true });
  $$('#wl-seg [data-wl]').forEach((b) => (b.onclick = () => { WL.tab = b.dataset.wl; renderWlTab(); }));
  renderWlTab();
}

async function renderWlTab() {
  $$('#wl-seg [data-wl]').forEach((b) => b.classList.toggle('on', b.dataset.wl === WL.tab));
  const box = $('#wl-body');
  if (WL.tab === 'list') return renderWlList(box);
  if (WL.tab === 'messages') return renderWlMessages(box);
  return renderWlForm(box);
}

const fmtDays = (days) => (days.length === 7 ? 'elke dag' : DAY_ORDER.filter((d) => days.includes(d)).map((d) => DAYS_SHORT[d]).join(', '));
const fmtParts = (parts) => (parts.length === 3 ? 'hele dag' : parts.map((p) => PART_LABEL[p].split(' ')[0].toLowerCase()).join(', '));

async function renderWlList(box) {
  const rows = await api('/api/admin/waitlist');
  if (!S.boot.settings.waitlist_enabled) box.insertAdjacentHTML('beforebegin', '');
  box.innerHTML = `${!S.boot.settings.waitlist_enabled ? '<div class="msg err">De online wachtlijst staat uit (Instellingen). Je kunt wel zelf klanten op de lijst zetten.</div>' : ''}
    ${rows.length ? rows.map((w) => `
      <div class="wl-item card" data-wl-id="${w.id}">
        <div class="wl-head">
          <div><strong><button class="linkish" data-wl-cust="${w.customer_id}">${esc(w.customer_name)}</button></strong>
            <span class="meta-line">${esc([w.phone, w.email].filter(Boolean).join(' · '))}</span></div>
          <div class="wl-acts">
            <button class="btn small ghost" data-wl-offer="${w.id}" ${w.matches.length ? '' : 'disabled'} title="Bericht sturen met de eerste vrije plek die past">Plek aanbieden</button>
            <button class="btn small ghost danger-ghost" data-wl-del="${w.id}">Verwijderen</button>
          </div>
        </div>
        <div class="wl-prefs"><strong>${esc(w.service_name)}</strong> · ${w.staff_name ? `bij ${esc(w.staff_name)}` : 'geen voorkeur medewerker'}
          · ${w.date_from === w.date_to ? `alleen ${dmyDate(w.date_from)}` : `${dmyDate(w.date_from)} t/m ${dmyDate(w.date_to)} · ${fmtDays(w.days)}`} · ${fmtParts(w.parts)} · bericht via ${CHANNEL_LABEL[w.channel].toLowerCase()}</div>
        ${w.notes ? `<div class="wl-notes">“${esc(w.notes)}”</div>` : ''}
        <div class="wl-matches">${w.matches.length
          ? `<span class="meta-line">Nu vrij en passend (klik om in te plannen):</span><div class="chips">${w.matches.map((m) => m.times.slice(0, 8).map((t) =>
              `<button class="chip" data-wl-book="${w.id}" data-date="${m.date}" data-time="${t}">${DAYS_SHORT[parseDate(m.date).getDay()]} ${dmyDate(m.date).slice(0, 5)} ${t}</button>`).join('')).join('')}</div>`
          : '<span class="meta-line">Op dit moment geen vrije plek die past. Zodra er een vrijkomt, krijgt de klant bericht.</span>'}</div>
        <div class="meta-line">${w.source === 'online' ? 'Online aangemeld' : `Door ${esc(w.created_by || 'de salon')} op de lijst gezet`} op ${dmyTime(w.created_at)}${w.last_offer_at ? ` · laatste aanbod ${dmyTime(w.last_offer_at)}` : ''}</div>
      </div>`).join('') : '<div class="empty">Niemand op de wachtlijst.</div>'}`;
  const find = (id) => rows.find((w) => w.id === Number(id));
  $$('[data-wl-cust]', box).forEach((b) => (b.onclick = () => { closeModal(); showCustomer(Number(b.dataset.wlCust)); }));
  $$('[data-wl-del]', box).forEach((b) => (b.onclick = async () => {
    if (!confirm('Van de wachtlijst halen?')) return;
    await api(`/api/admin/waitlist/${b.dataset.wlDel}`, { method: 'PUT', body: { status: 'removed' } });
    loadCalendar(true);
    renderWlTab();
  }));
  $$('[data-wl-offer]', box).forEach((b) => (b.onclick = async () => {
    try {
      const r = await api(`/api/admin/waitlist/${b.dataset.wlOffer}/offer`, { method: 'POST', body: {} });
      toast(`Aangeboden: ${longDate(r.date)}`);
      loadCalendar(true);
      WL.tab = 'messages';
      renderWlTab();
    } catch (e) { toast(e.message); }
  }));
  $$('[data-wl-book]', box).forEach((b) => (b.onclick = () => {
    const w = find(b.dataset.wlBook);
    const svc = S.boot.services.find((s) => s.id === w.service_id);
    const staffId = w.staff_id || S.boot.staff.find((s) => s.active)?.id;
    openAppt({
      date: b.dataset.date, start: b.dataset.time, start_min: toMin(b.dataset.time), end_min: toMin(b.dataset.time) + (svc?.duration_min || 30),
      staff_id: staffId, service_id: w.service_id, customer_id: w.customer_id, customer_name: w.customer_name, phone: w.phone, email: w.email,
      waitlist_id: w.id, from_waitlist: true,
    });
  }));
}

async function renderWlMessages(box) {
  const rows = await api('/api/admin/messages');
  const ch = S.boot.channels || {};
  box.innerHTML = `
    <div class="meta-line" style="margin-top:0">Automatisch versturen: e-mail <strong>${ch.email ? 'aan' : 'uit'}</strong>, WhatsApp <strong>${ch.whatsapp ? 'aan' : 'uit'}</strong>.
      ${ch.email && ch.whatsapp ? '' : 'Wat niet automatisch kan, staat hier klaar om zelf te versturen met één klik (zie README: berichten instellen).'}</div>
    ${rows.some((m) => ['manual', 'failed'].includes(m.status)) ? '<div style="text-align:right;margin-bottom:.4rem"><button class="linkish" id="msg-skip-all">alles wat klaarstaat overslaan</button></div>' : ''}
    ${rows.length ? `<table class="tbl wl-msgs"><tr><th>Klant</th><th>Soort</th><th>Via</th><th>Bericht</th><th>Status</th><th></th></tr>
      ${rows.map((m) => `<tr class="st-${m.status}">
        <td>${esc(m.customer_name || '')}<div class="meta-line">${dmyTime(m.created_at)}</div></td>
        <td>${esc(MSG_KIND[m.kind] || m.kind)}</td>
        <td>${m.channel === 'email' ? 'E-mail' : 'WhatsApp'}<div class="meta-line">${esc(m.to_addr)}</div></td>
        <td class="wl-msg-body">${esc(m.body)}</td>
        <td><span class="pill ms-${m.status}">${MSG_STATUS[m.status] || m.status}</span>${m.error ? `<div class="meta-line neg">${esc(m.error)}</div>` : ''}${m.sent_at ? `<div class="meta-line">${dmyTime(m.sent_at)}</div>` : ''}</td>
        <td class="wl-msg-acts">${['manual', 'failed'].includes(m.status) ? `
          <button class="btn small ${m.channel === 'whatsapp' ? 'wa-btn ghost' : ''}" data-msg-send="${m.id}">${m.channel === 'whatsapp' ? '💬 Open WhatsApp' : '✉ Open e-mail'}</button>
          ${m.status === 'failed' && ch[m.channel] ? `<button class="linkish" data-msg-retry="${m.id}">opnieuw proberen</button>` : ''}
          <button class="linkish" data-msg-skip="${m.id}">overslaan</button>` : ''}</td></tr>`).join('')}</table>`
      : '<div class="empty">Nog geen berichten.</div>'}`;
  const done = async (id, what) => { await api(`/api/admin/messages/${id}/${what}`, { method: 'POST' }); loadCalendar(true); renderWlTab(); };
  $$('[data-msg-send]', box).forEach((b) => (b.onclick = () => {
    sendManual(rows.find((x) => x.id === Number(b.dataset.msgSend))).then(() => { loadCalendar(true); renderWlTab(); });
  }));
  if ($('#msg-skip-all')) $('#msg-skip-all').onclick = async () => {
    const open = rows.filter((m) => ['manual', 'failed'].includes(m.status));
    if (!confirm(`${open.length} bericht${open.length === 1 ? '' : 'en'} overslaan? Ze worden dan niet meer verstuurd.`)) return;
    for (const m of open) await api(`/api/admin/messages/${m.id}/skip`, { method: 'POST' });
    loadCalendar(true);
    renderWlTab();
  };
  $$('[data-msg-skip]', box).forEach((b) => (b.onclick = () => done(b.dataset.msgSkip, 'skip')));
  $$('[data-msg-retry]', box).forEach((b) => (b.onclick = () => done(b.dataset.msgRetry, 'retry')));
}

/** Formulier voor de voorkeuren; ook gebruikt op de boekingspagina (zelfde velden) */
function renderWlForm(box) {
  const today = S.boot.today;
  const svcs = S.boot.services.filter((s) => s.active && !s.variant_count);
  box.innerHTML = `<form id="wl-form">
    <div class="cust-box" id="wl-cust"></div>
    <div class="row2">
      <label><span>Behandeling</span><select name="service_id">${groupedServiceOptions(svcs, svcs[0]?.id)}</select></label>
      <label><span>Medewerker</span><select name="staff_id"><option value="">Geen voorkeur</option>${S.boot.staff.filter((s) => s.active).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
    </div>
    <div class="row2">
      <label><span>Vanaf</span><input type="date" name="date_from" value="${today}" min="${today}"></label>
      <label><span>Tot en met</span><input type="date" name="date_to" value="${addDaysISO(today, 28)}" min="${today}"></label>
    </div>
    <label><span>Dagen</span></label>
    <div class="chips wl-checks">${DAY_ORDER.map((d) => `<label class="check-chip"><input type="checkbox" name="days" value="${d}" ${d ? 'checked' : ''}> ${DAYS_SHORT[d]}</label>`).join('')}</div>
    <label><span>Dagdelen</span></label>
    <div class="chips wl-checks">${Object.entries(PART_LABEL).map(([k, l]) => `<label class="check-chip"><input type="checkbox" name="parts" value="${k}" checked> ${l}</label>`).join('')}</div>
    <label><span>Bericht via</span><select name="channel">${Object.entries(CHANNEL_LABEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <label><span>Opmerking</span><input name="notes" placeholder="Bijv. liefst bij Sanne, kan ook op korte termijn"></label>
    <div id="wl-msg"></div>
    <div class="actions"><span></span><button class="btn">Op de wachtlijst zetten</button></div>
  </form>`;
  // Klant kiezen: zoeken of nieuw
  let customer = null;
  const cbox = $('#wl-cust');
  const renderCust = () => {
    if (customer) {
      cbox.innerHTML = `<div class="chosen"><div><strong>${esc(customer.name)}</strong><div class="sub">${esc([customer.phone, customer.email].filter(Boolean).join(' · '))}</div></div><button type="button" class="linkish" id="wl-cust-x">Wijzigen</button></div>`;
      $('#wl-cust-x').onclick = () => { customer = null; renderCust(); };
      return;
    }
    cbox.innerHTML = `<label><span>Klant</span><input id="wl-cust-q" data-clear placeholder="Zoek klant op naam of telefoon"></label><div id="wl-cust-sugg"></div>`;
    const q = $('#wl-cust-q');
    q.oninput = debounce(async () => {
      const v = q.value.trim();
      if (!v) return ($('#wl-cust-sugg').innerHTML = '');
      const rows = await api(`/api/admin/customers?q=${encodeURIComponent(v)}`);
      $('#wl-cust-sugg').innerHTML = rows.length ? `<div class="suggest">${rows.slice(0, 6).map((c, i) => `<button type="button" data-i="${i}">${esc(c.first_name)} ${esc(c.last_name)}<div class="sub">${esc([c.phone, c.email].filter(Boolean).join(' · '))}</div></button>`).join('')}</div>` : '<div class="meta-line">Geen klant gevonden. Maak eerst de klant aan bij Klanten.</div>';
      $$('#wl-cust-sugg [data-i]').forEach((b) => (b.onclick = () => { const c = rows[Number(b.dataset.i)]; customer = { id: c.id, name: `${c.first_name} ${c.last_name}`.trim(), phone: c.phone, email: c.email }; renderCust(); }));
    }, 200);
  };
  renderCust();
  const f = $('#wl-form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!customer) return ($('#wl-msg').innerHTML = '<div class="msg err">Kies een klant.</div>');
    const fd = new FormData(f);
    try {
      await api('/api/admin/waitlist', { method: 'POST', body: {
        customer_id: customer.id, service_id: Number(fd.get('service_id')), staff_id: fd.get('staff_id') ? Number(fd.get('staff_id')) : null,
        date_from: fd.get('date_from'), date_to: fd.get('date_to'), days: fd.getAll('days').map(Number), parts: fd.getAll('parts'),
        channel: fd.get('channel'), notes: fd.get('notes'),
      } });
      toast('Op de wachtlijst gezet');
      loadCalendar(true);
      WL.tab = 'list';
      renderWlTab();
    } catch (err) { $('#wl-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}
