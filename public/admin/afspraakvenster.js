// Afspraakvenster (bestaande afspraak met klant): eerst een rustig overzicht, links de afspraak
// (behandelingen, kleurrecepten, geschiedenis), rechts de klant en de acties. Het invulformulier
// (openAppt in admin.js) komt pas bij "Bewerken". Alle acties gebruiken de bestaande functies:
// verplaatsen in de agenda (startMoveMode), afrekenen, volgende afspraak (planner.js), gemist (gemist.js), herhalen.

const AV_STATUS = { booked: ['Gepland', 'ok'], no_show: ['No-show', 'err'], cancelled: ['Geannuleerd', 'muted'] };

/** "over 2 uur", "morgen", "3 dagen geleden" */
function avRelative(a) {
  const start = new Date(`${a.date}T${a.start}:00`), now = new Date();
  const min = Math.round((start - now) / 60000);
  const days = Math.round((parseDate(a.date) - parseDate(S.boot.today)) / 86400000);
  if (days === 0) return min > 0 ? (min < 60 ? `over ${min} min` : `over ${Math.round(min / 60)} uur`) : 'vandaag';
  if (days === 1) return 'morgen';
  if (days === -1) return 'gisteren';
  return days > 0 ? `over ${days} dagen` : `${-days} dagen geleden`;
}
function avAgo(date) {
  const d = Math.round((parseDate(S.boot.today) - parseDate(date)) / 86400000);
  if (d < 1) return 'vandaag';
  if (d < 14) return `${d} ${d === 1 ? 'dag' : 'dagen'} geleden`;
  if (d < 60) return `${Math.round(d / 7)} weken geleden`;
  const m = Math.round(d / 30.4);
  return m < 24 ? `${m} maanden geleden` : `${Math.round(m / 12)} jaar geleden`;
}
const avInitials = (name) => (name || '?').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function openApptView(a) {
  const st = AV_STATUS[a.status] || [a.status, 'muted'];
  const open = !a.sale_id && a.status === 'booked';
  const svc = S.boot.services.find((s) => s.id === a.service_id);
  const dur = a.end_min - a.start_min;
  const act = (id, ic, t, sub = '', cls = '') => `<button type="button" class="av-act ${cls}" id="${id}"><span class="ic">${ic}</span><span class="t">${t}${sub ? `<small>${sub}</small>` : ''}</span><span class="chev">›</span></button>`;

  openModal('Afspraak', `
    <div class="av">
      <div class="av-main">
        <div class="card av-when">
          <div class="av-date">${esc(longDate(a.date))} · <span id="av-time">${a.start}–${a.end}</span></div>
          <div class="av-sub">${esc(avRelative(a))} · <span id="av-dur">${duration(dur)}</span> · <span class="av-status ${st[1]}">${esc(st[0])}</span>${a.source === 'online' ? ' · <span class="av-status">online geboekt</span>' : ''}</div>
        </div>
        <div class="card">
          <h3>Behandelingen</h3>
          <div id="av-svcs">${avSvcRow(a, svc)}</div>
          ${a.notes ? `<div class="av-note">📝 ${esc(a.notes)}</div>` : ''}
          ${a.series_id ? `<div class="meta-line">🔁 Onderdeel van een reeks${open ? ' · <button type="button" class="linkish" id="appt-cancel-following">deze en alle volgende annuleren</button>' : ''}</div>` : ''}
        </div>
        <div id="av-alerts"></div>
        <div class="card av-late"><h3>🎨 Kleurrecepten</h3><div id="av-recipes"><p class="muted-txt">Laden…</p></div></div>
        <div class="card av-late"><h3>Geschiedenis</h3><div id="av-events"><p class="muted-txt">Laden…</p></div></div>
      </div>
      <div class="av-side">
        <div class="av-lbl">Klant</div>
        <div class="card av-who">
          <div class="av-person">
            <div class="av-avatar">${esc(avInitials(a.customer_name))}</div>
            <div><div class="av-name">${esc(a.customer_name)}</div>
              <div class="av-contact">${a.phone ? `<a href="tel:${esc(a.phone)}">${esc(a.phone)}</a>` : ''}${a.email ? `<br><a href="mailto:${esc(a.email)}">${esc(a.email)}</a>` : ''}</div></div>
          </div>
          <div class="av-icons">
            <button type="button" id="appt-cust" title="Klantpagina">👤<span>Klant</span></button>
            ${waNumber(a.phone) ? '<button type="button" id="appt-wa" class="wa" title="WhatsApp">💬<span>WhatsApp</span></button>' : ''}
            ${a.email ? `<a class="av-iconlink" href="mailto:${esc(a.email)}" title="Mail">✉️<span>Mail</span></a>` : ''}
          </div>
          ${a.customer_blocked ? `<div class="msg err" style="margin:.6rem 0 0">🚫 Zwarte lijst${a.customer_blocked_reason ? `: ${esc(a.customer_blocked_reason)}` : ''}</div>` : ''}
          <div class="av-chips" id="av-chips"></div>
        </div>
        ${a.sale_id
          ? `<div class="msg ok" style="margin:0">✓ Afgerekend · <button type="button" class="linkish" id="appt-sale">bon ${esc(a.sale_number)}</button></div>`
          : a.status !== 'cancelled' ? `<button type="button" class="av-pay ${a.status === 'no_show' ? 'ghost' : ''}" id="appt-checkout">🛒 ${a.status === 'no_show' ? 'No-show afrekenen (bv. kosten)' : 'Afrekenen'} <small id="av-total">${a.price_cents ? euro(a.price_cents) : ''}</small></button>` : ''}
        ${avDepositHtml(a)}
        ${a.missed ? missedLine(a) : a.status === 'no_show' ? `<div class="msg err" style="margin:0">No-show: de klant is niet gekomen. ${a.email ? '<button type="button" class="linkish" id="appt-ns-mail">Mail sturen</button> · ' : ''}<button type="button" class="linkish" id="appt-ns-undo">Ongedaan maken</button></div>` : ''}
        <div class="av-lbl">Acties</div>
        <div class="av-acts">
          ${act('av-edit', '✏️', 'Bewerken', 'Behandeling, tijd, duur, inwerktijd, notitie')}
          ${open ? act('appt-move', '↔️', 'Verplaatsen', 'Kies een nieuwe plek in de agenda') : ''}
          ${act('av-recipe', '🎨', 'Kleurrecept schrijven')}
          ${a.status !== 'cancelled' && a.service_id ? `${act('av-next', '📅', 'Volgende afspraak plannen', 'Kies over hoeveel weken, daarna een plek in de agenda')}<div id="av-plan" class="hidden"></div>` : ''}
          ${a.status !== 'cancelled' && a.service_id ? act('appt-repeat', '🔁', 'Herhalen…', 'Reeks of vaste tussenperiode') : ''}
          ${a.status === 'booked' && a.date >= S.boot.today ? act('appt-overview', '📋', 'Afsprakenoverzicht sturen', 'Alle komende afspraken in één bericht') : ''}
          ${canMarkMissed(a) ? act('appt-missed', '⚠️', 'Gemist / te laat', 'Te laat, no-show, te laat afgezegd, coulance') : ''}
          ${open ? act('appt-cancel', '✖', 'Afspraak annuleren', '', 'danger') : ''}
        </div>
        <div class="meta-line" style="text-align:center">${a.source === 'online' ? 'Online geboekt door de klant' : `Ingepland door ${a.created_by ? esc(a.created_by) : 'de salon'}`} op ${esc(dmyTime(a.created_at))}</div>
        <div id="appt-msg"></div>
      </div>
    </div>`, { wide: true, xwide: true });

  const afterChange = () => { if (S.tab === 'agenda') loadCalendar(); else if (S.tab === 'klanten') showCustomer(a.customer_id); };
  const on = (id, fn) => $(`#${id}`)?.addEventListener('click', fn);
  on('av-edit', () => openAppt({ ...a, _edit: true }));
  on('appt-move', () => startMoveMode(a));
  on('appt-checkout', () => checkoutAppointment(a));
  on('appt-cust', () => { closeModal(); showCustomer(a.customer_id); });
  on('appt-wa', () => openWhatsApp(a.customer_id, a.phone, reminderText(a, (a.customer_name || '').split(' ')[0]), `afspraakherinnering ${dmyDate(a.date)} ${a.start}`, a.id));
  on('appt-sale', () => openSale(a.sale_id));
  on('appt-refund', () => refundDeposit(a));
  on('appt-repeat', () => openRepeat(a));
  on('appt-overview', () => openCompose({ kind: 'overview', customer_id: a.customer_id }));
  on('appt-missed', () => openMissed(a));
  on('appt-missed-go', () => openMissed(a));
  on('appt-missed-undo', () => undoMissed(a));
  on('appt-ns-mail', () => openCompose({ kind: 'noshow', appointment_id: a.id }));
  on('appt-ns-undo', async () => {
    try {
      await api(`/api/admin/appointments/${a.id}/no_show`, { method: 'POST', body: { no_show: false } });
      closeModal(); toast('No-show ongedaan gemaakt'); afterChange();
    } catch (err) { $('#appt-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  });
  on('appt-cancel', async () => {
    if (!confirm('Deze afspraak annuleren?')) return;
    try {
      await api(`/api/admin/appointments/${a.id}`, { method: 'DELETE' });
      closeModal(); toast('Afspraak geannuleerd'); afterChange();
    } catch (err) { $('#appt-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  });
  on('appt-cancel-following', async () => {
    if (!confirm('Deze afspraak en alle volgende afspraken van deze reeks annuleren?')) return;
    try {
      const r = await api(`/api/admin/appointments/${a.id}?following=1`, { method: 'DELETE' });
      closeModal(); toast(`${r.cancelled} ${r.cancelled === 1 ? 'afspraak' : 'afspraken'} geannuleerd`); refreshAfterAppt(a.customer_id);
    } catch (err) { $('#appt-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  });

  // Volgende afspraak: dezelfde knoppen als na het afrekenen (+2 … +10 weken, ★ vaste termijn, zelf kiezen)
  let planSrc = { customer_id: a.customer_id, customer_name: a.customer_name || '', appt_ids: [a.id], date: a.date };
  on('av-next', () => {
    const box = $('#av-plan');
    if (!box.innerHTML) { box.innerHTML = planButtonsHtml('av-plan-btns'); wirePlanButtons($('#av-plan-btns'), planSrc); }
    box.classList.toggle('hidden');
  });

  // Klantgegevens erbij: andere behandelingen van hetzelfde bezoek, kleurrecepten, geschiedenis, labels
  api(`/api/admin/customers/${a.customer_id}`).then((c) => {
    if (!$('#av-svcs')) return; // venster al dicht
    // Aansluitende afspraken van dezelfde klant op die dag horen bij hetzelfde bezoek
    const same = c.appointments.filter((x) => x.date === a.date && x.status === a.status && x.id !== a.id).sort((x, y) => x.start_min - y.start_min);
    const visit = [a];
    for (let grew = true; grew;) {
      grew = false;
      for (const x of same) {
        if (visit.includes(x)) continue;
        if (visit.some((v) => x.start_min <= v.end_min && x.end_min >= v.start_min)) { visit.push(x); grew = true; }
      }
    }
    visit.sort((x, y) => x.start_min - y.start_min);
    if (visit.length > 1) {
      $('#av-svcs').innerHTML = visit.map((x) => avSvcRow(x, S.boot.services.find((s) => s.id === x.service_id), x.id === a.id)).join('');
      const lo = visit[0], hi = visit.reduce((m, x) => (x.end_min > m.end_min ? x : m));
      $('#av-time').textContent = `${lo.start}–${hi.end}`;
      $('#av-dur').textContent = duration(hi.end_min - lo.start_min);
      const total = visit.reduce((n, x) => n + (x.price_cents || 0), 0);
      if ($('#av-total') && total) $('#av-total').textContent = euro(total);
      planSrc = { ...planSrc, appt_ids: visit.map((x) => x.id) };
      $$('#av-svcs [data-other]').forEach((el) => (el.onclick = () => openAppt(visit.find((x) => x.id === Number(el.dataset.other)))));
    }
    // Labels
    const past = c.appointments.filter((x) => x.status === 'booked' && x.date < a.date).map((x) => x.date).sort();
    const chips = [];
    if (past.length) chips.push(['', `Laatste bezoek ${avAgo(past[past.length - 1])}`]);
    else chips.push(['', 'Eerste bezoek']);
    if (c.rebook_weeks) chips.push(['', `Vaste termijn ${c.rebook_weeks} wk`]);
    if (c.missed?.count) chips.push(['warn', `${c.missed.count}× gemist (${c.missed.months} mnd)`]);
    if (c.birthday && c.birthday.slice(5) === a.date.slice(5)) chips.push(['', '🎂 Jarig']);
    $('#av-chips').innerHTML = chips.map(([cls, t]) => `<span class="av-chip ${cls}">${esc(t)}</span>`).join('');
    // Pending gemist
    const pend = (c.missed?.list || []).filter((x) => x.action === 'pending' && x.appointment_id !== a.id);
    if (pend.length) $('#av-alerts').innerHTML = pend.map((x) => `<div class="msg err" style="margin:0">⚠️ ${esc(x.label)} op ${dmyDate(x.date)} wacht op afhandeling. <button class="linkish" data-missed="${x.appointment_id}">Afhandelen</button></div>`).join('');
    $$('#av-alerts [data-missed]').forEach((el) => (el.onclick = () => openMissed({ id: Number(el.dataset.missed) })));
    // Kleurrecepten (laatste 3)
    const rc = c.recipes.slice(0, 3);
    $('#av-recipes').innerHTML = (rc.length ? `<div class="av-list">${rc.map((r) => `<button type="button" class="av-li" data-recipe="${r.id}">
        <span class="tx"><b>${esc(r.title || 'Kleurrecept')}</b> ${esc(r.mix || r.formula || '')}<small>${esc(r.staff_name || '')}${r.notes ? ` · ${esc(r.notes)}` : ''}</small></span>
        <span class="d">${dmyDate(r.date)}</span></button>`).join('')}</div>` : '<p class="muted-txt" style="margin:0">Nog geen kleurrecepten.</p>')
      + `<div class="av-links"><button type="button" class="linkish" id="av-rc-add">+ Kleurrecept toevoegen</button>${c.recipes.length > 3 ? ` · <button type="button" class="linkish" id="av-rc-all">Alle ${c.recipes.length} recepten</button>` : ''}</div>`;
    const back = () => openApptView(a);
    $$('#av-recipes [data-recipe]').forEach((el) => (el.onclick = () => openRecipe(c, c.recipes.find((r) => r.id === Number(el.dataset.recipe)), { after: back })));
    $('#av-rc-add').onclick = () => openRecipe(c, { staff_id: a.staff_id }, { after: back });
    $('#av-recipe').onclick = () => openRecipe(c, { staff_id: a.staff_id }, { after: back });
    $('#av-rc-all')?.addEventListener('click', () => { closeModal(); showCustomer(c.id, 'recepten'); });
    // Geschiedenis van deze afspraak (of anders de laatste van de klant)
    const own = c.events.filter((e) => e.appointment_id === a.id);
    const evs = (own.length ? own : c.events).slice(0, 6);
    $('#av-events').innerHTML = (own.length ? '' : '<p class="meta-line" style="margin-top:0">Laatste van de klant:</p>') + historyList(evs)
      + '<div class="av-links"><button type="button" class="linkish" id="av-ev-all">Alle geschiedenis</button></div>';
    $('#av-ev-all').onclick = () => { closeModal(); showCustomer(c.id, 'geschiedenis'); };
  }).catch(() => {
    if ($('#av-recipes')) $('#av-recipes').innerHTML = $('#av-events').innerHTML = '<p class="muted-txt">Kon de klantgegevens niet laden.</p>';
  });
}

function avSvcRow(x, svc, current = true) {
  const gap = x.gap_min ? ` · inwerktijd ${x.gap_min} min` : '';
  return `<div class="av-svc ${current ? '' : 'other'}" ${current ? '' : `data-other="${x.id}" role="button" title="Deze afspraak openen"`}>
    <div><b>${esc(x.service_name || 'Afspraak')}</b><small>${esc(x.staff_name || '')} · ${x.start}–${x.end}${gap}</small></div>
    <div class="r"><b>${x.price_cents ? euro(x.price_cents) : ''}</b><small>${duration(x.end_min - x.start_min)}</small></div></div>`;
}

function avDepositHtml(a) {
  if (a.deposit_status === 'paid') return `<div class="msg ok" style="margin:0">✓ Aanbetaling van ${euro(a.deposit_cents)} online betaald${a.sale_id ? ' en verrekend' : '. Verreken die bij het afrekenen met de knop "Online betaald".'}${!a.sale_id && S.boot.channels?.mollie && isOwner() ? ` <button type="button" class="linkish" id="appt-refund">${a.status === 'cancelled' ? 'Terugstorten' : 'Terugstorten…'}</button>` : ''}</div>`;
  if (a.deposit_status === 'refunded') return `<div class="msg info" style="margin:0">Aanbetaling van ${euro(a.deposit_cents)} teruggestort via Mollie.</div>`;
  if (a.deposit_status === 'open' && a.status === 'booked') return `<div class="msg info" style="margin:0">Aanbetaling van ${euro(a.deposit_cents)} nog niet betaald. Zonder betaling vervalt de afspraak om ${(a.deposit_due || '').slice(11, 16)}.</div>`;
  if (a.deposit_status === 'expired') return '<div class="msg err" style="margin:0">Vervallen: de aanbetaling is niet op tijd betaald.</div>';
  return '';
}
