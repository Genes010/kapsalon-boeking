// Terugkerende afspraken: de volgende afspraak met één klik, of een reeks tot een einddatum.
// Gebruikt helpers uit common.js, admin.js en klant.js.

const weeksTxt = (n) => `${n} ${n === 1 ? 'week' : 'weken'}`;

/** Na een wijziging de juiste weergave verversen */
function refreshAfterAppt(customerId) {
  if (S.tab === 'agenda') loadCalendar();
  else if (S.tab === 'klanten' && customerId) showCustomer(customerId);
}

/** Eén klik: volgende afspraak over de vaste tussenperiode van de klant. Is die plek niet vrij, dan het venster met de keuze. */
async function quickNextAppt(a, weeks) {
  const url = `/api/admin/appointments/${a.id}/repeat`;
  try {
    const p = await api(url, { method: 'POST', body: { every_weeks: weeks, count: 1, dry_run: true } });
    if (!p.dates[0].ok) return openRepeat(a, { weeks, mode: 'next', note: `Over ${weeksTxt(weeks)} lukt niet zomaar: ${p.dates[0].reason}.` });
    const r = await api(url, { method: 'POST', body: { every_weeks: weeks, count: 1, dates: [p.dates[0].date] } });
    closeModal();
    const n = r.created[0];
    toast(`Volgende afspraak ingepland: ${longDate(n.date)} om ${n.start}`);
    refreshAfterAppt(a.customer_id);
  } catch (e) { toast(e.message); }
}

/** Venster: elke N weken, alleen de volgende of een reeks tot een einddatum, met een voorbeeld per datum */
function openRepeat(a, { weeks = a.rebook_weeks || 6, mode = 'series', note = '' } = {}) {
  const until = addDaysISO(a.date, 365);
  openModal('Afspraak herhalen', `
    <div class="meta-line" style="margin-top:0">${esc(a.customer_name)} · ${esc(a.service_name || 'Afspraak')} · ${esc(a.staff_name)} · ${a.start}–${a.end}, vanaf ${longDate(a.date)}</div>
    ${note ? `<div class="msg err">${esc(note)}</div>` : ''}
    <form id="rep-form">
      <div class="row-inline" style="gap:.5rem;align-items:center"><span>Elke</span>
        <input type="number" name="weeks" min="1" max="52" value="${weeks}" style="width:80px"><span>weken</span></div>
      <div class="rep-modes">
        <label class="radio"><input type="radio" name="mode" value="next" ${mode === 'next' ? 'checked' : ''}> Alleen de volgende afspraak</label>
        <label class="radio"><input type="radio" name="mode" value="series" ${mode === 'series' ? 'checked' : ''}> Een reeks tot en met
          <input type="date" name="until" value="${until}" style="width:auto;margin-left:.3rem"></label>
      </div>
      <label class="radio"><input type="checkbox" name="remember" checked> Onthouden als vaste tussenperiode van ${esc((a.customer_name || '').split(' ')[0] || 'deze klant')}</label>
      <div id="rep-preview" class="rep-preview"><div class="empty">Datums berekenen…</div></div>
      <div id="rep-msg"></div>
      <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="rep-go" disabled>Inplannen</button></div>
    </form>`);
  const f = $('#rep-form');
  let dates = [];
  const body = () => {
    const w = Number(f.weeks.value);
    return f.mode.value === 'next' ? { every_weeks: w, count: 1 } : { every_weeks: w, until: f.until.value };
  };
  const updateBtn = () => {
    const n = $$('[data-rd]:checked', f).length;
    $('#rep-go').disabled = !n;
    $('#rep-go').textContent = n === 1 ? '1 afspraak inplannen' : `${n} afspraken inplannen`;
  };
  const preview = debounce(async () => {
    $('#rep-msg').innerHTML = '';
    try {
      const p = await api(`/api/admin/appointments/${a.id}/repeat`, { method: 'POST', body: { ...body(), dry_run: true } });
      dates = p.dates;
      const bad = dates.filter((d) => !d.ok).length;
      $('#rep-preview').innerHTML = `
        <div class="meta-line">${dates.length} ${dates.length === 1 ? 'datum' : 'datums'}${bad ? ` · <span class="neg">${bad} niet vrij</span>: vink aan om toch in te plannen (dubbel), of plan die later zelf in` : ' · alles is vrij'}</div>
        <ul class="rep-list">${dates.map((d) => `<li class="${d.ok ? '' : 'bad'}"><label><input type="checkbox" data-rd="${d.date}" ${d.ok ? 'checked' : ''}>
          <span class="grow">${longDate(d.date)} · ${p.start}–${p.end}</span>${d.ok ? '<span class="ok-txt">vrij</span>' : `<span class="neg">${esc(d.reason)}</span>`}</label></li>`).join('')}</ul>`;
      $$('[data-rd]', f).forEach((c) => (c.onchange = updateBtn));
      updateBtn();
    } catch (e) {
      dates = [];
      $('#rep-preview').innerHTML = '';
      $('#rep-msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
      updateBtn();
    }
  }, 250);
  f.oninput = (e) => { if (!e.target.dataset.rd && e.target.name !== 'remember') preview(); };
  preview();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const chosen = $$('[data-rd]:checked', f).map((c) => c.dataset.rd);
    try {
      const r = await api(`/api/admin/appointments/${a.id}/repeat`, { method: 'POST', body: { ...body(), dates: chosen, remember: f.remember.checked } });
      closeModal();
      toast(r.created.length === 1 ? `Afspraak ingepland op ${longDate(r.created[0].date)}` : `${r.created.length} afspraken ingepland`);
      refreshAfterAppt(a.customer_id);
    } catch (err) { $('#rep-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

/** Basis voor "volgende afspraak" vanaf de klantpagina: de laatste afspraak met een behandeling */
function lastApptOf(c) {
  return c.appointments.filter((a) => a.status !== 'cancelled' && a.service_id).sort((x, y) => (y.date + y.start).localeCompare(x.date + x.start))[0] || null;
}
