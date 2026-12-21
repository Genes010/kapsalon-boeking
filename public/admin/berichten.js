// Berichten aan klanten: no-show-mail, afsprakenoverzicht, uitloop melden, mailing en de zwarte lijst.
// Wat niet automatisch verstuurd kan worden (geen SMTP of WhatsApp-koppeling), opent de site in je
// eigen mailprogramma of WhatsApp. Gebruikt helpers uit common.js, admin.js en klant.js.

const CH_NL = { email: 'e-mail', whatsapp: 'WhatsApp' };
const KIND_TITLE = { moved: 'Klant laten weten dat de afspraak is verplaatst', noshow: 'No-show mail', overview: 'Afsprakenoverzicht sturen', reminder: 'Herinnering sturen', delay: 'Uitloop melden', mailing: 'Mailing' };

/** Eén klaargezet bericht zelf versturen: mail of WhatsApp openen met de tekst erin, en als verstuurd markeren */
function sendManual(m) {
  if (m.channel === 'whatsapp') window.open(`https://wa.me/${m.to_addr}?text=${encodeURIComponent(m.body)}`, '_blank', 'noopener');
  else window.location.href = `mailto:${encodeURIComponent(m.to_addr)}?subject=${encodeURIComponent(m.subject || '')}&body=${encodeURIComponent(m.body)}`;
  return api(`/api/admin/messages/${m.id}/sent`, { method: 'POST' }).catch(() => {});
}

const afterMessage = () => {
  if (S.tab === 'klanten' && CU.id) showCustomer(CU.id);
  else if (S.tab === 'agenda') loadCalendar(true);
};

/**
 * Bericht opstellen met het sjabloon uit de instellingen, nog aan te passen voor het versturen.
 * opts: { kind: noshow|overview|reminder, appointment_id, customer_id, channel }
 */
async function openCompose(opts) {
  const q = new URLSearchParams(Object.entries(opts).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  let d;
  try { d = await api(`/api/admin/messages/compose?${q}`); } catch (e) { return toast(e.message); }
  const manualLabel = d.channel === 'email' ? '✉ Open in je mail' : '💬 Open WhatsApp';
  openModal(KIND_TITLE[d.kind] || 'Bericht', `
    <form id="cm-form">
      ${opts.kind === 'moved' ? '<p style="margin-top:0"><strong>De afspraak is verplaatst.</strong> Wil je de klant dit bericht sturen? Je kunt het eerst nog aanpassen.</p>' : ''}
      ${opts.kind === 'overview' || opts.kind === 'moved' ? `<div class="seg" id="cm-ch" style="margin-bottom:.8rem">
        <button type="button" data-ch="email" class="${d.channel === 'email' ? 'on' : ''}">E-mail</button>
        <button type="button" data-ch="whatsapp" class="${d.channel === 'whatsapp' ? 'on' : ''}">WhatsApp</button></div>` : ''}
      <div class="meta-line" style="margin-top:0">Aan: <strong>${esc(d.to || '—')}</strong> via ${CH_NL[d.channel]}</div>
      ${d.to ? '' : `<div class="msg err">Van deze klant is geen ${d.channel === 'email' ? 'e-mailadres' : 'mobiel nummer'} bekend. Vul het aan bij de klantgegevens.</div>`}
      ${d.channel === 'email' ? `<label><span>Onderwerp</span><input id="cm-subject" value="${esc(d.subject)}"></label>` : ''}
      <label><span>Bericht</span><textarea id="cm-body" rows="10">${esc(d.body)}</textarea></label>
      <p class="meta-line" style="margin-top:-.4rem">${d.auto
        ? 'Wordt meteen automatisch verstuurd.'
        : d.channel === 'email' ? 'Automatisch mailen is niet ingesteld: je mailprogramma opent met dit bericht klaar.' : 'WhatsApp opent met dit bericht klaar; je drukt daar zelf op versturen.'}
        Het standaardbericht pas je aan onder Instellingen → Berichten aan klanten.</p>
      <div id="cm-msg"></div>
      <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Niet sturen</button>
        <button class="btn" ${d.to ? '' : 'disabled'}>${d.auto ? 'Versturen' : manualLabel}</button></div>
    </form>`);
  $$('#cm-ch [data-ch]').forEach((b) => (b.onclick = () => openCompose({ ...opts, channel: b.dataset.ch })));
  $('#cm-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const m = await api('/api/admin/messages/compose', {
        method: 'POST', body: { ...opts, channel: d.channel, body: $('#cm-body').value, ...(d.channel === 'email' ? { subject: $('#cm-subject').value } : {}) },
      });
      if (m.status === 'manual') await sendManual(m);
      closeModal();
      toast(m.status === 'pending' ? 'Bericht verstuurd' : 'Bericht klaargezet in je ' + CH_NL[m.channel]);
      afterMessage();
    } catch (err) { $('#cm-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

/**
 * Na verplaatsen in de agenda (slepen, kalender of het afspraakvenster): vragen of de klant bericht krijgt.
 * Alleen bij een geplande afspraak met klant die nog moet komen, en als datum of tijd echt veranderd is.
 */
function askMovedMessage(before, after) {
  if (!before?.customer_id || before.status !== 'booked') return;
  if (after.date === before.date && after.start === before.start) return;
  if (after.date < S.boot.today) return;
  openCompose({ kind: 'moved', appointment_id: before.id, old_date: before.date, old_start: before.start });
}

// ---------- Uitloop ----------
function openDelay() {
  const today = S.boot.today;
  const date = S.date || today;
  const n = new Date();
  const nowHHMM = `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`;
  const staffSel = S.staffFilter && S.staffFilter !== 'all' ? Number(S.staffFilter) : '';
  openModal('Uitloop melden', `
    <form id="dl-form">
      <p class="meta-line" style="margin-top:0">Loop je uit? Laat de klanten die nog komen met één bericht weten dat ze wat later kunnen komen.</p>
      <div class="row3">
        <label><span>Datum</span><input type="date" name="date" value="${date}"></label>
        <label><span>Medewerker</span><select name="staff_id"><option value="">Iedereen</option>
          ${S.boot.staff.filter((s) => s.active).map((s) => `<option value="${s.id}" ${s.id === staffSel ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label><span>Afspraken vanaf</span><input type="time" name="from" step="300" value="${date === today ? nowHHMM : (hoursFor(date)?.open || '09:00')}"></label>
      </div>
      <label><span>Hoeveel later?</span></label>
      <div class="chips" id="dl-mins">${[10, 15, 20, 30, 45, 60].map((m) => `<button type="button" data-min="${m}" class="${m === 15 ? 'on' : ''}">${m} min</button>`).join('')}
        <input type="number" name="minutes" min="5" max="240" step="5" value="15" style="width:5.5rem"></div>
      <label style="margin-top:.8rem"><span>Bericht</span><textarea name="body" rows="3">${esc(S.boot.settings.delay_template || '')}</textarea></label>
      <p class="meta-line" style="margin-top:-.4rem">Je kunt {voornaam} {tijd} {minuten} {nieuwe_tijd} {medewerker} {salon} gebruiken; iedereen krijgt zijn eigen tijden.</p>
      <div id="dl-list"><div class="empty">Laden…</div></div>
      <div id="dl-msg"></div>
      <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="dl-send" disabled>Versturen</button></div>
    </form>`, { wide: true });
  const f = $('#dl-form');
  let list = [];
  const payload = (extra) => ({ date: f.date.value, staff_id: f.staff_id.value || null, from: f.from.value, minutes: Number(f.minutes.value), body: f.body.value, ...extra });
  const preview = async () => {
    try {
      const r = await api('/api/admin/messages/delay', { method: 'POST', body: payload({ dry_run: true }) });
      list = r.list;
      const withPhone = list.filter((x) => x.to).length;
      $('#dl-list').innerHTML = list.length ? `
        <table class="tbl dl-tbl"><tr><th><input type="checkbox" id="dl-all" checked></th><th>Klant</th><th>Afspraak</th><th>Nieuwe tijd</th><th>Mobiel</th></tr>
        ${list.map((x) => `<tr title="${esc(x.body)}"><td>${x.to ? `<input type="checkbox" data-dl="${x.appointment_id}" checked>` : ''}</td>
          <td>${esc(x.name)}<div class="meta-line">${esc(x.staff_name)}</div></td><td>${x.time}</td><td><strong>±${x.new_time}</strong></td>
          <td>${x.to ? esc('+' + x.to) : '<span class="meta-line neg">geen mobiel nummer</span>'}</td></tr>`).join('')}</table>
        <p class="meta-line">${r.auto ? 'Gaat automatisch via WhatsApp.' : `WhatsApp is niet gekoppeld: na versturen open je de berichten één voor één in WhatsApp (${withPhone}× een klik). Tip: met een <em>verzendlijst</em> in WhatsApp kun je ook één bericht aan iedereen tegelijk sturen.`}</p>`
        : '<div class="empty">Geen afspraken met een klant vanaf deze tijd.</div>';
      $('#dl-send').disabled = !withPhone;
      $('#dl-send').textContent = withPhone ? `${withPhone} klant${withPhone === 1 ? '' : 'en'} een bericht sturen` : 'Versturen';
      const all = $('#dl-all');
      if (all) all.onchange = () => { $$('[data-dl]').forEach((cb) => (cb.checked = all.checked)); countChecked(); };
      $$('[data-dl]').forEach((cb) => (cb.onchange = countChecked));
      $('#dl-msg').innerHTML = '';
    } catch (e) { $('#dl-list').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  };
  const countChecked = () => {
    const n = $$('[data-dl]').filter((cb) => cb.checked).length;
    $('#dl-send').disabled = !n;
    $('#dl-send').textContent = n ? `${n} klant${n === 1 ? '' : 'en'} een bericht sturen` : 'Niemand gekozen';
  };
  const refresh = debounce(preview, 250);
  $$('#dl-mins [data-min]').forEach((b) => (b.onclick = () => { f.minutes.value = b.dataset.min; markMins(); refresh(); }));
  const markMins = () => $$('#dl-mins [data-min]').forEach((b) => b.classList.toggle('on', b.dataset.min === String(f.minutes.value)));
  f.minutes.oninput = () => { markMins(); refresh(); };
  for (const k of ['date', 'staff_id', 'from']) f[k].onchange = refresh;
  f.body.oninput = refresh;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const ids = $$('[data-dl]').filter((cb) => cb.checked).map((cb) => Number(cb.dataset.dl));
    try {
      const r = await api('/api/admin/messages/delay', { method: 'POST', body: payload({ appointment_ids: ids }) });
      const manual = r.messages.filter((m) => m.status === 'manual');
      if (!manual.length) { closeModal(); toast(`${r.messages.length} bericht${r.messages.length === 1 ? '' : 'en'} verstuurd`); return afterMessage(); }
      showManualQueue(manual, 'Uitloop: berichten versturen');
    } catch (err) { $('#dl-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  preview();
}

/** Lijst met klaargezette berichten om één voor één te openen (WhatsApp of mail) */
function showManualQueue(msgs, title) {
  openModal(title, `
    <p class="meta-line" style="margin-top:0">Klik per klant op de knop: het bericht staat klaar, jij drukt op versturen. Wat je nu niet doet, blijft staan onder Wachtlijst → Berichten.</p>
    <table class="tbl"><tr><th>Klant</th><th>Bericht</th><th></th></tr>
    ${msgs.map((m) => `<tr><td>${esc(m.customer_name || '')}<div class="meta-line">${esc(m.to_addr)}</div></td><td class="wl-msg-body">${esc(m.body)}</td>
      <td style="text-align:right"><button type="button" class="btn small ${m.channel === 'whatsapp' ? 'wa-btn ghost' : ''}" data-mq="${m.id}">${m.channel === 'whatsapp' ? '💬 Open WhatsApp' : '✉ Open e-mail'}</button></td></tr>`).join('')}</table>
    <div class="actions"><span></span><button type="button" class="btn" onclick="closeModal()">Klaar</button></div>`, { wide: true });
  $$('[data-mq]').forEach((b) => (b.onclick = async () => {
    await sendManual(msgs.find((m) => m.id === Number(b.dataset.mq)));
    b.outerHTML = '<span class="pill ms-sent">verstuurd</span>';
    afterMessage();
  }));
}

// ---------- Mailing ----------
function openMailing() {
  const s = S.boot.settings;
  const auto = !!(S.boot.channels || {}).email;
  const services = S.boot.services.filter((x) => x.active && !x.variant_count);
  openModal('Mailing', `
    <form id="ml-form">
      <h3 style="margin-top:0">Wie krijgt de mail?</h3>
      <div class="row3">
        <label><span>Laatste bezoek</span><select name="last">
          <option value="any">Maakt niet uit</option><option value="before" selected>Langer geleden dan</option>
          <option value="within">Korter geleden dan</option><option value="never">Nog nooit geweest</option></select></label>
        <label class="ml-weeks"><span>Weken</span><input name="weeks" type="number" min="1" max="520" value="8"></label>
        <label><span>Minimaal aantal bezoeken</span><input name="min_visits" type="number" min="0" value="0"></label>
      </div>
      <div class="row2">
        <label><span>Behandeling gehad</span><select name="service_id"><option value="">Maakt niet uit</option>
          ${services.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>
        <label class="radio" style="align-self:end;margin-bottom:1rem"><input type="checkbox" name="no_upcoming" checked> Alleen klanten zonder geplande afspraak</label>
      </div>
      <div id="ml-preview" class="ml-preview"><div class="empty">Laden…</div></div>
      <h3>Bericht</h3>
      <label><span>Onderwerp</span><input name="subject" value="${esc(s.mailing_subject || '')}"></label>
      <label><span>Bericht</span><textarea name="body" rows="8">${esc(s.mailing_template || '')}</textarea></label>
      <p class="meta-line" style="margin-top:-.4rem">Onderaan komt automatisch een afmeldlink (wettelijk verplicht bij mailings). Wie zich afmeldt, krijgt geen mailings meer; berichten over eigen afspraken wel.</p>
      <p class="meta-line" style="margin-top:-.4rem">Je kunt {voornaam} {naam} {salon} {telefoon} {boeken} gebruiken. Klanten met <em>geen mailings</em> en klanten op de zwarte lijst krijgen niets.
        Stuur mailings alleen aan klanten die daar toestemming voor hebben gegeven (AVG).</p>
      <div id="ml-msg"></div>
      <div class="actions ml-actions"><button type="button" class="btn ghost" onclick="closeModal()">Annuleren</button>
        ${auto ? '<button class="btn" id="ml-send" disabled>Versturen</button>'
          : `<button type="button" class="btn ghost" id="ml-copy" disabled>Kopieer e-mailadressen</button>
             <button type="button" class="btn ghost" id="ml-bcc" disabled>Open in je mail (BCC)</button>
             <button class="btn" id="ml-send" disabled title="Elke klant een eigen bericht, met naam">Klaarzetten per klant</button>`}</div>
    </form>`, { wide: true });
  const f = $('#ml-form');
  let pre = null;
  const filter = () => ({
    last: f.last.value, weeks: Number(f.weeks.value), min_visits: Number(f.min_visits.value),
    no_upcoming: f.no_upcoming.checked, service_id: f.service_id.value ? Number(f.service_id.value) : null,
  });
  const preview = async () => {
    $('.ml-weeks').classList.toggle('hidden', !['before', 'within'].includes(f.last.value));
    try {
      pre = await api('/api/admin/mailing/preview', { method: 'POST', body: { filter: filter() } });
      const n = pre.with_email;
      $('#ml-preview').innerHTML = `<div class="ml-count"><strong>${n}</strong> klant${n === 1 ? '' : 'en'} krijg${n === 1 ? 't' : 'en'} de mail
        <span class="meta-line">${[pre.without_email ? `${pre.without_email} zonder e-mailadres` : '', pre.opted_out ? `${pre.opted_out} willen geen mailings of staan op de zwarte lijst` : ''].filter(Boolean).join(' · ')}</span></div>
        ${n ? `<div class="ml-list">${pre.customers.map((c) => `<div><span>${esc(c.name)}</span><span class="meta-line">${esc(c.email)}${c.last_visit ? ` · laatst ${dmyDate(c.last_visit)}` : ' · nog nooit geweest'}</span></div>`).join('')}
          ${n > pre.customers.length ? `<div class="meta-line">… en nog ${n - pre.customers.length}</div>` : ''}</div>` : ''}`;
      for (const id of ['ml-send', 'ml-copy', 'ml-bcc']) if ($('#' + id)) $('#' + id).disabled = !n;
      $('#ml-send').textContent = auto ? `Versturen aan ${n} klant${n === 1 ? '' : 'en'}` : `Klaarzetten per klant (${n})`;
    } catch (e) { $('#ml-preview').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  };
  const refresh = debounce(preview, 250);
  for (const el of f.querySelectorAll('[name=last],[name=weeks],[name=min_visits],[name=service_id],[name=no_upcoming]')) el.onchange = el.oninput = refresh;
  const emails = () => pre.customers.map((c) => c.email);
  /** Zonder persoonlijke woorden: in BCC krijgt iedereen dezelfde tekst */
  const generic = (t) => t.replace(/ ?\{(voornaam|achternaam|naam)\}/g, '')
    .replace(/\{salon\}/g, s.salon_name || '').replace(/\{telefoon\}/g, s.phone || '').replace(/\{boeken\}/g, new URL('../', location.href).href);
  if ($('#ml-copy')) $('#ml-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(emails().join(', ')); toast(`${emails().length} e-mailadressen gekopieerd`); } catch { prompt('Kopieer de e-mailadressen:', emails().join(', ')); }
  };
  if ($('#ml-bcc')) $('#ml-bcc').onclick = () => {
    const url = `mailto:?bcc=${encodeURIComponent(emails().join(','))}&subject=${encodeURIComponent(generic(f.subject.value))}&body=${encodeURIComponent(generic(f.body.value))}`;
    if (url.length > 1900 || pre.with_email > pre.customers.length) {
      $('#ml-msg').innerHTML = '<div class="msg err">Te veel adressen om in één keer door te geven aan je mailprogramma. Kopieer de e-mailadressen en plak ze zelf in het BCC-veld.</div>';
      return;
    }
    window.location.href = url;
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const n = pre?.with_email || 0;
    if (!confirm(auto ? `De mailing nu versturen aan ${n} klant${n === 1 ? '' : 'en'}?` : `Voor ${n} klant${n === 1 ? '' : 'en'} een eigen mail klaarzetten? Je verstuurt ze daarna één voor één onder Agenda → Wachtlijst → Berichten.`)) return;
    try {
      const r = await api('/api/admin/mailing/send', { method: 'POST', body: { filter: filter(), subject: f.subject.value, body: f.body.value } });
      closeModal();
      toast(r.auto ? `Mailing verstuurd aan ${r.queued} klanten` : `${r.queued} mails klaargezet`);
    } catch (err) { $('#ml-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  preview();
}

// ---------- Zwarte lijst ----------
async function toggleBlocked(c) {
  if (c.blocked) {
    if (!confirm(`${fullName(c)} van de zwarte lijst halen? De klant kan dan weer online boeken.`)) return;
    await api(`/api/admin/customers/${c.id}`, { method: 'PUT', body: { blocked: false } });
    toast('Van de zwarte lijst gehaald');
  } else {
    const reason = prompt(`${fullName(c)} op de zwarte lijst zetten? De klant kan dan niet meer online boeken of zich op de wachtlijst zetten. Je krijgt een melding als je zelf een afspraak voor deze klant maakt.\n\nReden (optioneel, alleen voor de salon):`, '');
    if (reason === null) return;
    await api(`/api/admin/customers/${c.id}`, { method: 'PUT', body: { blocked: true, blocked_reason: reason } });
    toast('Op de zwarte lijst gezet');
  }
  showCustomer(c.id);
}
