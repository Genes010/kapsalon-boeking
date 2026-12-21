// Gemiste afspraak / te laat: keuzemenu in het afspraakvenster, telling per klant binnen de periode.
// 1e keer: waarschuwingsmail klaar (Verstuur of Sla over). 2e keer of vaker: conceptfactuur voor het
// volledige bedrag (Verstuur factuur of Alleen loggen / coulance). Gebruikt helpers uit common.js en admin.js.

const MISSED_HELP = {
  late: 'De klant kwam zo laat dat de afspraak niet meer door kon gaan.',
  no_show: 'De klant is niet op komen dagen.',
  late_cancel: 'De klant heeft binnen {uur} uur voor de afspraak afgezegd.',
  courtesy: 'Telt niet mee en er gaat geen mail.',
};
const MISSED_ACTION = {
  pending: 'wacht op afhandeling', warned: 'waarschuwing verstuurd', skipped: 'geen waarschuwing gestuurd',
  invoiced: 'factuur gemaakt', logged: 'alleen gelogd (geen factuur)', none: 'telt niet mee',
};
const nth = (n) => `${n}e keer`;

/** Regel in het afspraakvenster voor een afspraak die als gemist is vastgelegd */
function missedLine(a) {
  const m = a.missed;
  if (!m) return '';
  const label = { late: 'Te laat gekomen', no_show: 'Niet gekomen (no-show)', late_cancel: 'Te laat afgezegd', courtesy: 'Overmacht / coulance' }[m.reason];
  const what = m.action === 'invoiced' && m.invoice_number ? `factuur ${esc(m.invoice_number)}` : MISSED_ACTION[m.action] || '';
  return `<div class="msg ${m.action === 'pending' ? 'err' : 'info'}" style="flex:1;margin:0">⚠️ ${esc(label)}${m.counts ? ` · ${nth(m.strike)}` : ''} · ${what}.
    ${m.action === 'pending' ? '<button type="button" class="linkish" id="appt-missed-go">Afhandelen</button> · ' : ''}<button type="button" class="linkish" id="appt-missed-undo">Ongedaan maken</button></div>`;
}

/** Kan de knop "Gemist / te laat" bij deze afspraak? */
function canMarkMissed(a) {
  if (!a.customer_id || a.sale_id || a.missed) return false;
  if (a.status === 'no_show' || a.status === 'cancelled') return true;
  if (a.status !== 'booked') return false;
  if (apptStarted(a)) return true;
  const h = Number(S.boot.settings.missed_cancel_hours) || 24;
  const start = new Date(`${a.date}T${a.start}:00`);
  return start - new Date() <= h * 3600000;
}

const afterMissed = () => {
  if (S.tab === 'agenda') loadCalendar(true);
  else if (S.tab === 'klanten' && typeof CU !== 'undefined' && CU.id) showCustomer(CU.id);
};

/** Stap 1: wat is er gebeurd? */
async function openMissed(a) {
  let d;
  try { d = await api(`/api/admin/appointments/${a.id}/missed`); } catch (e) { return toast(e.message); }
  if (d.missed) return openMissedResolve(d);
  a = d.appointment;
  const keys = ['late', 'no_show', 'late_cancel', 'courtesy'];
  const first = keys.find((k) => d.options[k]);
  if (!first) return toast('Bij deze afspraak kan dit (nog) niet');
  const amount = d.amount_cents;
  const info = (k) => {
    if (k === 'courtesy') return 'Wordt vastgelegd, maar telt niet mee voor de teller. Er gaat geen mail.';
    const n = d.next_strike;
    if (n < 2) return `Dit wordt de <strong>1e keer</strong> binnen ${esc(d.periode)}. Er staat daarna een <strong>waarschuwingsmail</strong> klaar (kosteloos, maar de volgende keer wordt het volledige bedrag gerekend). Jij kiest Verstuur of Sla over.`;
    if (!amount) return `Dit wordt de <strong>${nth(n)}</strong> binnen ${esc(d.periode)}. De afspraak heeft geen bedrag, dus er komt geen factuur: alleen een mail.`;
    return `Dit wordt de <strong>${nth(n)}</strong> binnen ${esc(d.periode)}. Er staat daarna een <strong>conceptfactuur van ${euro(amount)}</strong> klaar (100% van de afspraak, met btw). Jij kiest Verstuur factuur of Alleen loggen / coulance.`;
  };
  openModal('Gemiste afspraak / te laat', `
    <form id="ms-form">
      <p class="meta-line" style="margin-top:0">${esc(a.customer_name)} · ${esc(longDate(a.date))} om ${a.start}${a.service_name ? ` · ${esc(a.service_name)}` : ''}</p>
      <div class="ms-opts">
        ${keys.map((k) => `<label class="radio ms-opt ${d.options[k] ? '' : 'off'}"><input type="radio" name="reason" value="${k}" ${k === first ? 'checked' : ''} ${d.options[k] ? '' : 'disabled'}>
          <span><strong>${esc(d.reasons[k])}</strong><small>${esc(MISSED_HELP[k].replace('{uur}', d.cancel_hours))}${d.options[k] ? '' : k === 'late_cancel' ? ` Kan alleen binnen ${d.cancel_hours} uur voor de afspraak.` : ' Kan pas als de afspraak begonnen is.'}</small></span></label>`).join('')}
      </div>
      <div class="msg info" id="ms-info" style="margin:.8rem 0"></div>
      ${!d.email ? '<div class="msg err" style="margin:0 0 .8rem">Van deze klant is geen e-mailadres bekend: mailen kan niet. Vul het aan bij de klantgegevens.</div>' : ''}
      <div id="ms-msg"></div>
      <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn">Vastleggen</button></div>
    </form>`);
  const upd = () => { $('#ms-info').innerHTML = info($('#ms-form').reason.value); };
  $$('#ms-form [name=reason]').forEach((r) => (r.onchange = upd));
  upd();
  $('#ms-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api(`/api/admin/appointments/${a.id}/missed`, { method: 'POST', body: { reason: e.target.reason.value } });
      afterMissed();
      if (!r.missed.counts) { closeModal(); return toast('Vastgelegd als overmacht / coulance'); }
      openMissedResolve(r);
    } catch (err) { $('#ms-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

/** Stap 2: waarschuwing of factuur versturen (of overslaan / alleen loggen) */
function openMissedResolve(d) {
  const a = d.appointment, m = d.missed;
  if (!m.counts || !d.mail) {
    closeModal();
    return toast(`${m.label}: ${MISSED_ACTION[m.action]}`);
  }
  const mail = d.mail;
  const inv = d.invoice?.invoice;
  const isInv = mail.kind === 'invoice' && inv;
  const done = m.action !== 'pending';
  const lines = isInv ? inv.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${l.vat_rate}% btw</td><td class="num">${euro(l.total_cents)}</td></tr>`).join('') : '';
  openModal(isInv ? `Factuur gemiste afspraak (${nth(m.strike)})` : `Waarschuwing gemiste afspraak (${nth(m.strike)})`, `
    <form id="mr-form">
      <p class="meta-line" style="margin-top:0">${esc(m.label)} · ${esc(a.customer_name)} · ${esc(longDate(a.date))} om ${a.start}</p>
      ${done ? `<div class="msg info" style="margin:0 0 .8rem">Al afgehandeld: ${esc(MISSED_ACTION[m.action])}. Je kunt het hieronder alsnog versturen.</div>` : ''}
      ${isInv ? `<div class="card" style="padding:.6rem .8rem;margin:0 0 .8rem">
          <div class="meta-line" style="margin:0 0 .3rem">${inv.status === 'draft' ? 'Conceptfactuur' : `Factuur ${esc(inv.number)}`} · datum ${esc(dmyDate(inv.date))} · betalen vóór ${esc(dmyDate(inv.due_date))}</div>
          <table class="tbl" style="margin:0"><tbody>${lines}<tr><td><strong>Totaal</strong></td><td></td><td class="num"><strong>${euro(inv.total_cents)}</strong></td></tr></tbody></table>
        </div>` : ''}
      <div class="meta-line">Aan: <strong>${esc(mail.to || '—')}</strong> via e-mail</div>
      ${mail.to ? '' : '<div class="msg err">Van deze klant is geen e-mailadres bekend. Vul het aan bij de klantgegevens.</div>'}
      <label><span>Onderwerp</span><input id="mr-subject" value="${esc(mail.subject)}"></label>
      <label><span>Bericht</span><textarea id="mr-body" rows="11">${esc(mail.body)}</textarea></label>
      <p class="meta-line" style="margin-top:-.4rem">${isInv && inv.status === 'draft' ? 'Bij versturen wordt de factuur definitief: [factuurnummer] en [link naar de factuur] worden dan vanzelf ingevuld. ' : ''}${mail.auto ? 'Wordt meteen automatisch verstuurd.' : 'Automatisch mailen is niet ingesteld: je mailprogramma opent met dit bericht klaar.'}
        De standaardtekst pas je aan onder Instellingen → Berichten → Gemiste afspraak.</p>
      <div id="mr-msg"></div>
      <div class="actions">
        ${done ? '<button type="button" class="btn ghost" onclick="closeModal()">Sluiten</button>'
          : isInv ? '<button type="button" class="btn ghost" id="mr-log">Alleen loggen / coulance</button>' : '<button type="button" class="btn ghost" id="mr-skip">Sla over</button>'}
        ${isInv && !mail.to && inv.status === 'draft' ? '<button type="button" class="btn ghost" id="mr-final">Factuur maken zonder mail</button>' : ''}
        <button class="btn" ${mail.to ? '' : 'disabled'}>${isInv ? 'Verstuur factuur' : 'Verstuur'}</button>
      </div>
    </form>`);
  const go = async (action, extra = {}) => {
    try {
      const r = await api(`/api/admin/appointments/${a.id}/missed/resolve`, { method: 'POST', body: { action, ...extra } });
      if (r.message?.status === 'manual') await sendManual(r.message);
      closeModal();
      toast({ send: isInv ? `Factuur ${r.invoice?.invoice?.number || ''} verstuurd` : 'Waarschuwing verstuurd', skip: 'Waarschuwing overgeslagen', log: 'Alleen gelogd, geen factuur', finalize: `Factuur ${r.invoice?.invoice?.number || ''} gemaakt` }[action]);
      afterMissed();
    } catch (err) { $('#mr-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  $('#mr-skip')?.addEventListener('click', () => go('skip'));
  $('#mr-log')?.addEventListener('click', () => go('log'));
  $('#mr-final')?.addEventListener('click', () => go('finalize'));
  $('#mr-form').onsubmit = (e) => { e.preventDefault(); go('send', { subject: $('#mr-subject').value, body: $('#mr-body').value }); };
}

async function undoMissed(a) {
  if (!confirm('Gemiste afspraak ongedaan maken? De afspraak staat dan weer zoals hij was en telt niet meer mee.')) return;
  try {
    await api(`/api/admin/appointments/${a.id}/missed`, { method: 'DELETE' });
    closeModal();
    toast('Ongedaan gemaakt');
    afterMissed();
  } catch (e) { toast(e.message); }
}
