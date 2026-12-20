// Prijzen wijzigen: per behandeling of alles met een percentage, direct of vanaf een datum (bv. 1 januari).
// Gebruikt helpers uit common.js en admin.js.

const dmyIso = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

/** Prijs in de lijst, met de geplande nieuwe prijs erachter */
function priceCell(s, kind = 'service') {
  const next = (S.boot.price_changes || []).filter((p) => p.kind === kind && p.ref_id === s.id);
  return `${euro(s.price_cents)}${next.map((p) => ` <span class="price-next" title="Gaat in op ${dmyIso(p.start_date)}">→ ${euro(p.price_cents)} <small>per ${dmyIso(p.start_date)}</small></span>`).join('')}`;
}

/** Blok boven de lijst met behandelingen: welke prijswijzigingen staan er gepland */
function renderPricePlans() {
  for (const id of ['#price-plans', '#set-price-plans']) renderPlansInto($(id));
}
function renderPlansInto(box) {
  if (!box) return;
  const by = {};
  for (const p of S.boot.price_changes || []) (by[p.start_date] ||= []).push(p);
  const dates = Object.keys(by).sort();
  box.innerHTML = dates.map((d) => {
    const notes = [...new Set(by[d].map((p) => p.note).filter(Boolean))];
    return `<div class="msg ok price-plan"><span>📅 Per <strong>${esc(longDate(d))}</strong> veranderen ${by[d].length} ${by[d].length === 1 ? 'prijs' : 'prijzen'}${notes.length ? ` (${esc(notes.join(', '))})` : ''}. In de lijst staat de nieuwe prijs achter de huidige.</span>
      <button class="linkish" data-plan-del="${d}">annuleren</button></div>`;
  }).join('') || (box.id === 'set-price-plans' ? '<p class="muted-txt">Er staan geen prijswijzigingen gepland.</p>' : '');
  $$('[data-plan-del]', box).forEach((b) => (b.onclick = async () => {
    if (!confirm(`De geplande prijswijziging per ${dmyIso(b.dataset.planDel)} annuleren? De huidige prijzen blijven dan gelden.`)) return;
    await api(`/api/admin/price-changes?start_date=${b.dataset.planDel}`, { method: 'DELETE' });
    await loadBoot();
    afterPriceChange();
    toast('Geplande prijzen geannuleerd');
  }));
}

function openPriceChange() {
  const today = S.boot.today;
  const newYear = `${Number(today.slice(0, 4)) + 1}-01-01`;
  const svcs = S.boot.services.filter((s) => !s.variant_count);
  openModal('Prijzen wijzigen', `
    <form id="pc-form">
      <div class="row2">
        <label><span>Gaat in op</span><input type="date" name="start_date" value="${newYear}" min="${today}"></label>
        <label><span>Voor</span><select name="kind"><option value="service">Behandelingen</option><option value="product">Producten</option><option value="both">Behandelingen en producten</option></select></label>
      </div>
      <div class="chips" style="margin:-.3rem 0 .9rem"><button type="button" data-when="${today}">Vandaag</button><button type="button" data-when="${newYear}" class="on">1 januari</button></div>
      <div class="seg" id="pc-mode" style="margin-bottom:.9rem"><button type="button" data-mode="percent" class="on">Alles met een percentage</button><button type="button" data-mode="prices">Per behandeling</button></div>
      <div id="pc-percent" class="row2">
        <label><span>Percentage (%)</span><input name="percent" type="number" step="0.5" value="5"></label>
        <label><span>Afronden</span><select name="round"><option value="0">Op de cent</option><option value="10">Op 10 cent</option><option value="50" selected>Op 50 cent</option><option value="100">Op hele euro's</option></select></label>
      </div>
      <div id="pc-prices" class="hidden">
        <table class="tbl pc-tbl"><tr><th>Behandeling</th><th>Nu</th><th>Nieuwe prijs (€)</th></tr>
          ${svcs.map((s) => `<tr><td>${esc(s.name)}</td><td>${euro(s.price_cents)}</td><td><input data-price="${s.id}" inputmode="decimal" placeholder="${(s.price_cents / 100).toFixed(2).replace('.', ',')}"></td></tr>`).join('')}</table>
        <p class="meta-line">Laat leeg wat gelijk blijft. Producten wijzig je per stuk bij Producten, of hier met een percentage.</p>
      </div>
      <h3>Voorbeeld</h3>
      <div id="pc-preview" class="pc-preview"><div class="empty">…</div></div>
      <div id="pc-msg"></div>
      <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="pc-save" disabled>Opslaan</button></div>
    </form>`, { wide: true });
  const f = $('#pc-form');
  let mode = 'percent', last = null;
  const body = (extra) => {
    const prices = {};
    $$('[data-price]').forEach((i) => { if (i.value.trim()) prices[i.dataset.price] = parseEuro(i.value); });
    return { start_date: f.start_date.value, kind: mode === 'prices' ? 'service' : f.kind.value, mode, percent: Number(f.percent.value), round: Number(f.round.value), prices, ...extra };
  };
  const preview = async () => {
    try {
      last = await api('/api/admin/price-changes', { method: 'POST', body: body({ dry_run: true }) });
      const n = last.changes.length;
      $('#pc-preview').innerHTML = n
        ? `<div class="pc-list">${last.changes.map((c) => `<div><span>${esc(c.name)}</span><span>${euro(c.old_cents)} → <strong>${euro(c.price_cents)}</strong></span></div>`).join('')}</div>`
        : '<div class="empty">Er verandert nog niets.</div>';
      $('#pc-save').disabled = !n;
      $('#pc-save').textContent = !n ? 'Opslaan' : f.start_date.value <= today ? `${n} ${n === 1 ? 'prijs' : 'prijzen'} nu aanpassen` : `${n} ${n === 1 ? 'prijs' : 'prijzen'} plannen per ${dmyIso(f.start_date.value)}`;
      $('#pc-msg').innerHTML = '';
    } catch (e) { $('#pc-preview').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; $('#pc-save').disabled = true; }
  };
  const refresh = debounce(preview, 250);
  $$('#pc-mode [data-mode]').forEach((b) => (b.onclick = () => {
    mode = b.dataset.mode;
    $$('#pc-mode [data-mode]').forEach((x) => x.classList.toggle('on', x === b));
    $('#pc-percent').classList.toggle('hidden', mode !== 'percent');
    $('#pc-prices').classList.toggle('hidden', mode !== 'prices');
    f.kind.disabled = mode === 'prices';
    refresh();
  }));
  $$('[data-when]').forEach((b) => (b.onclick = () => { f.start_date.value = b.dataset.when; $$('[data-when]').forEach((x) => x.classList.toggle('on', x === b)); refresh(); }));
  f.oninput = refresh;
  f.onchange = refresh;
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/api/admin/price-changes', { method: 'POST', body: body() });
      await loadBoot();
      closeModal();
      toast(r.start_date <= today ? `${r.count} prijzen aangepast` : `${r.count} prijzen gepland per ${dmyIso(r.start_date)}`);
      afterPriceChange();
    } catch (err) { $('#pc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  preview();
}

function afterPriceChange() {
  if (S.tab === 'behandelingen') renderServices();
  if (S.tab === 'instellingen') renderPricesCard();
}

/** Instellingen → Prijswijzigingen: gepland, huidige en komende prijzen, en wat er al doorgevoerd is */
async function renderPricesCard() {
  renderPricePlans();
  const svcs = S.boot.services.filter((s) => !s.variant_count && s.active !== 0);
  $('#set-price-table').innerHTML = `<table class="tbl plain pc-tbl"><tr><th>Behandeling</th><th>Categorie</th><th class="num">Prijs</th></tr>
    ${svcs.map((s) => `<tr><td>${esc(s.name)}</td><td class="muted-txt">${esc(s.category || '')}</td><td class="num">${priceCell(s)}</td></tr>`).join('')}</table>`;
  try {
    const r = await api('/api/admin/price-changes');
    const by = {};
    for (const p of r.applied) (by[p.start_date] ||= []).push(p);
    const dates = Object.keys(by).sort().reverse();
    $('#set-price-hist').innerHTML = dates.length
      ? `<table class="tbl plain">${dates.map((d) => `<tr><td>${dmyIso(d)}</td><td>${by[d].length} ${by[d].length === 1 ? 'prijs' : 'prijzen'}</td><td class="muted-txt">${esc([...new Set(by[d].map((p) => p.note).filter(Boolean))].join(', '))}</td></tr>`).join('')}</table>`
      : '<p class="muted-txt">Nog geen prijswijzigingen doorgevoerd.</p>';
  } catch (e) { $('#set-price-hist').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
}
