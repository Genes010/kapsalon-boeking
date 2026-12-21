// Instellingen → Klantenstop: nieuwe klanten (tijdelijk) niet online laten boeken,
// eventueel alleen voor bepaalde behandelingen, met persoonlijke links als uitzondering.
// Laden/bewaren loopt mee met de gewone instellingen (fillSettingsExtra / gatherSettingsExtra).

function fillIntakeStop(s) {
  const f = $('#settings-form');
  f.intake_stop.checked = !!s.intake_stop;
  f.intake_stop_until.value = s.intake_stop_until || '';
  f.intake_stop_message.value = s.intake_stop_message || '';
  const ids = String(s.intake_stop_services || '').split(',').map(Number).filter(Boolean);
  $$('[name=is_scope]', f).forEach((r) => (r.checked = r.value === (ids.length ? 'some' : 'all')));
  $('#is-services').innerHTML = S.boot.services.filter((x) => !x.parent_id && x.active !== 0).map((x) =>
    `<label class="radio"><input type="checkbox" name="is_svc" value="${x.id}" ${ids.includes(x.id) ? 'checked' : ''}> ${esc(x.name)} <span class="muted">${esc(x.category || '')}</span></label>`).join('');
  const sync = () => {
    const some = $('[name=is_scope][value=some]', f).checked;
    $('#is-services').classList.toggle('hidden', !some);
    $('#is-status').innerHTML = intakeStopStatus(f);
  };
  $$('[name=is_scope]', f).forEach((r) => (r.onchange = sync));
  f.intake_stop.onchange = sync;
  f.intake_stop_until.onchange = sync;
  sync();
}

function intakeStopStatus(f) {
  if (!f.intake_stop.checked) return 'Nu: <strong>uit</strong>. Nieuwe klanten kunnen online boeken.';
  const until = f.intake_stop_until.value;
  if (until && until < S.boot.today) return `De einddatum (${longDate(until)}) is voorbij: de stop geldt <strong>niet meer</strong>. Zet hem uit of kies een nieuwe datum.`;
  return `Nu: <strong>aan</strong>${until ? ` tot en met ${longDate(until)}; daarna gaat hij vanzelf weer open` : ', tot je hem uitzet'}. Vergeet niet op te slaan.`;
}

function gatherIntakeStop(f) {
  const some = $('[name=is_scope][value=some]', f)?.checked;
  const ids = some ? $$('[name=is_svc]:checked', f).map((c) => Number(c.value)) : [];
  if (some && !ids.length && f.intake_stop.checked) throw new Error('Klantenstop: vink minstens één behandeling aan, of kies Alle behandelingen');
  return {
    intake_stop: f.intake_stop.checked, intake_stop_until: f.intake_stop_until.value,
    intake_stop_message: f.intake_stop_message.value, intake_stop_services: ids,
  };
}

function renderIntakeStop() {
  $('#vip-make').onclick = makeVipLink;
  loadVipLinks();
}

async function loadVipLinks() {
  const box = $('#vip-list');
  try {
    const rows = await api('/api/admin/vip-links');
    box.innerHTML = rows.length ? `<table class="tbl vip-tbl"><tr><th>Voor</th><th>Gemaakt</th><th>Geldig t/m</th><th>Status</th><th></th></tr>
      ${rows.map((v) => `<tr>
        <td>${esc(v.note || '—')}</td><td>${fmtStamp(v.created_at)}${v.created_by ? ` · ${esc(v.created_by)}` : ''}</td><td>${longDate(v.expires)}</td>
        <td>${v.used_at ? `<span class="tag">gebruikt</span> ${v.appointment ? `${esc(v.appointment.customer_name)}, ${longDate(v.appointment.date)} ${v.appointment.start}` : ''}` : 'open'}</td>
        <td style="text-align:right;white-space:nowrap">${v.used_at ? '' : `<button type="button" class="btn small ghost" data-vcopy="${esc(v.url)}">Kopiëren</button>
          <a class="btn small ghost" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(vipText(v.url))}">WhatsApp</a>
          <button type="button" class="btn small ghost" data-vdel="${v.id}">Intrekken</button>`}</td></tr>`).join('')}</table>`
      : '<p class="meta-line">Nog geen persoonlijke links.</p>';
    $$('[data-vcopy]', box).forEach((b) => (b.onclick = () => copyText(b.dataset.vcopy)));
    $$('[data-vdel]', box).forEach((b) => (b.onclick = async () => {
      if (!confirm('Deze link intrekken? Hij werkt dan niet meer.')) return;
      await api(`/api/admin/vip-links/${b.dataset.vdel}`, { method: 'DELETE' });
      loadVipLinks();
    }));
  } catch (e) { box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
}

const vipText = (url) => `Hoi! Via deze persoonlijke link kun je bij ${S.boot.settings.salon_name} online een afspraak maken: ${url}`;

async function makeVipLink() {
  try {
    const v = await api('/api/admin/vip-links', { method: 'POST', body: { note: $('#vip-note-in').value, days: Number($('#vip-days').value) || 14 } });
    $('#vip-note-in').value = '';
    await loadVipLinks();
    copyText(v.url, 'Link gemaakt en gekopieerd');
  } catch (e) { toast(e.message); }
}

async function copyText(text, msg = 'Gekopieerd') {
  try { await navigator.clipboard.writeText(text); toast(msg); } catch { prompt('Kopieer de link:', text); }
}
