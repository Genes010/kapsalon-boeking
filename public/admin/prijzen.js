// Prijzen wijzigen: per behandeling/product invullen, met een prijslijst (Excel/CSV) of alles met een percentage; direct of vanaf een datum.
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
  const svcs = S.boot.services.filter((s) => !s.variant_count);
  const prods = S.boot.products.filter((p) => p.active && !p.consumable);
  const row = (key, name, sub, cents) => `<tr data-row="${key}"><td>${esc(name)}${sub ? ` <small class="muted-txt">${esc(sub)}</small>` : ''}</td><td class="num">${euro(cents)}</td>
    <td><input data-price="${key}" inputmode="decimal" placeholder="${euroInput(cents)}"></td></tr>`;
  openModal('Prijzen wijzigen', `
    <form id="pc-form">
      <div class="row2">
        <label><span>Gaat in op</span><input type="date" name="start_date" value="${today}" min="${today}"></label>
        <label><span>Voor</span><select name="kind"><option value="service">Behandelingen</option><option value="product">Producten</option><option value="both">Behandelingen en producten</option></select></label>
      </div>
      <p class="meta-line" id="pc-when" style="margin:-.4rem 0 .9rem"></p>
      <div class="seg" id="pc-mode" style="margin-bottom:.9rem"><button type="button" data-mode="prices" class="on">Prijzen invullen</button><button type="button" data-mode="percent">Alles met een percentage</button></div>
      <div id="pc-percent" class="row2 hidden">
        <label><span>Percentage (%)</span><input name="percent" type="number" step="0.5" value="5"></label>
        <label><span>Afronden</span><select name="round"><option value="0">Op de cent</option><option value="10">Op 10 cent</option><option value="50" selected>Op 50 cent</option><option value="100">Op hele euro's</option></select></label>
      </div>
      <div id="pc-prices">
        <div class="pc-tools">
          <button type="button" class="btn small" id="pc-upload">📄 Prijslijst uploaden</button>
          <button type="button" class="btn small ghost" id="pc-download">Huidige prijzen downloaden</button>
          <input type="file" id="pc-file" accept=".xlsx,.xls,.csv,.txt" hidden>
          <input type="search" id="pc-q" placeholder="Zoeken" autocomplete="off">
        </div>
        <div id="pc-import-msg"></div>
        <div class="pc-scroll"><table class="tbl pc-tbl">
          <tbody data-kind="service"><tr class="pc-sec"><th>Behandeling</th><th class="num">Nu</th><th>Nieuwe prijs (€)</th></tr>
            ${svcs.map((s) => row(String(s.id), s.name, s.category, s.price_cents)).join('')}</tbody>
          <tbody data-kind="product"><tr class="pc-sec"><th>Product</th><th class="num">Nu</th><th>Nieuwe prijs (€)</th></tr>
            ${prods.map((p) => row(`p${p.id}`, p.name, [p.size, p.sku].filter(Boolean).join(' · '), p.price_cents)).join('') || '<tr><td colspan="3" class="empty">Nog geen producten.</td></tr>'}</tbody>
        </table></div>
        <p class="meta-line">Laat leeg wat gelijk blijft. Een prijslijst (Excel of CSV) met naam of artikelnummer en prijs vult de nieuwe prijzen in; kijk ze na en sla op.</p>
      </div>
      <h3>Voorbeeld</h3>
      <div id="pc-preview" class="pc-preview"><div class="empty">…</div></div>
      <div id="pc-msg"></div>
      <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="pc-save" disabled>Opslaan</button></div>
    </form>`, { wide: true });
  const f = $('#pc-form');
  let mode = 'prices';
  const kinds = () => (f.kind.value === 'both' ? ['service', 'product'] : [f.kind.value]);
  const body = (extra) => {
    const prices = {};
    for (const i of $$('[data-price]', f)) {
      if (!i.value.trim() || !kinds().includes(i.dataset.price.startsWith('p') ? 'product' : 'service')) continue;
      prices[i.dataset.price] = parseEuro(i.value);
    }
    return { start_date: f.start_date.value, kind: f.kind.value, mode, percent: Number(f.percent.value), round: Number(f.round.value), prices, ...extra };
  };
  const sync = () => {
    $$('#pc-mode [data-mode]').forEach((x) => x.classList.toggle('on', x.dataset.mode === mode));
    $('#pc-percent').classList.toggle('hidden', mode !== 'percent');
    $('#pc-prices').classList.toggle('hidden', mode !== 'prices');
    $$('tbody[data-kind]', f).forEach((tb) => tb.classList.toggle('hidden', !kinds().includes(tb.dataset.kind)));
    const q = pcNorm($('#pc-q').value);
    $$('tr[data-row]', f).forEach((tr) => tr.classList.toggle('hidden', !!q && !pcNorm(tr.textContent).includes(q) && !$('input', tr).value));
    const d = f.start_date.value;
    $('#pc-when').textContent = !d ? '' : d <= today ? 'De nieuwe prijzen gaan meteen in.' : `Vanaf ${dmyIso(d)} gelden de nieuwe prijzen; ze worden die dag vanzelf doorgevoerd in de lijsten en de kassa. Tot dan blijven de huidige prijzen.`;
  };
  const preview = async () => {
    try {
      const last = await api('/api/admin/price-changes', { method: 'POST', body: body({ dry_run: true }) });
      const n = last.changes.length;
      $('#pc-preview').innerHTML = n
        ? `<div class="pc-list">${last.changes.map((c) => `<div><span>${esc(c.name)}${kinds().length > 1 ? ` <small class="muted-txt">${c.kind === 'product' ? 'product' : 'behandeling'}</small>` : ''}</span><span>${euro(c.old_cents)} → <strong>${euro(c.price_cents)}</strong></span></div>`).join('')}</div>`
        : '<div class="empty">Er verandert nog niets.</div>';
      $('#pc-save').disabled = !n;
      $('#pc-save').textContent = !n ? 'Opslaan' : f.start_date.value <= today ? `${n} ${n === 1 ? 'prijs' : 'prijzen'} nu aanpassen` : `${n} ${n === 1 ? 'prijs' : 'prijzen'} plannen per ${dmyIso(f.start_date.value)}`;
      $('#pc-msg').innerHTML = '';
    } catch (e) { $('#pc-preview').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; $('#pc-save').disabled = true; }
  };
  const refresh = debounce(preview, 250);
  $$('#pc-mode [data-mode]').forEach((b) => (b.onclick = () => { mode = b.dataset.mode; sync(); refresh(); }));
  f.oninput = (e) => { if (e.target.id === 'pc-q') { sync(); return; } sync(); refresh(); };
  f.onchange = (e) => { if (e.target.id === 'pc-file') return; sync(); refresh(); };
  $('#pc-upload').onclick = () => $('#pc-file').click();
  $('#pc-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) await importPriceList(file, f, (k) => { f.kind.value = k; mode = 'prices'; sync(); refresh(); });
  };
  $('#pc-download').onclick = () => downloadPriceList(kinds());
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
  sync();
  preview();
}

const pcNorm = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

/** Huidige prijzen als Excel, met een lege kolom Nieuwe prijs: invullen en weer uploaden */
function downloadPriceList(kinds) {
  const rows = [['Soort', 'Artikelnummer', 'Naam', 'Huidige prijs', 'Nieuwe prijs']];
  if (kinds.includes('service')) for (const s of S.boot.services.filter((x) => !x.variant_count)) rows.push(['Behandeling', '', s.name, s.price_cents / 100, null]);
  if (kinds.includes('product')) for (const p of S.boot.products.filter((x) => x.active && !x.consumable)) rows.push(['Product', p.sku || '', p.name, p.price_cents / 100, null]);
  download(window.XLSXLite.writeXlsx(rows, { sheetName: 'Prijzen', widths: [14, 16, 40, 14, 14], numFmt: [null, null, null, '0.00', '0.00'] }), `prijslijst-${S.boot.today}.xlsx`);
}

/** Prijslijst (Excel/CSV) lezen en de nieuwe prijzen invullen. Herkent naam, artikelnummer of barcode en de prijs. */
async function importPriceList(file, f, setKind) {
  const X = window.XLSXLite;
  const msg = $('#pc-import-msg');
  msg.innerHTML = '<div class="meta-line">Bestand lezen…</div>';
  let sheets;
  try { sheets = await X.readBook(file); } catch (e) { msg.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return; }
  let rows = null, hi = -1, map = null, header = null;
  for (const sh of sheets) {
    const h = X.findHeaderRow(sh.rows || []);
    if (h < 0) continue;
    const hd = sh.rows[h].map((v) => (v === null || v === undefined ? '' : String(v)));
    const m = X.guessColumns(hd);
    // Een kolom "Nieuwe prijs" gaat voor (bv. in de gedownloade lijst)
    const nw = hd.findIndex((v) => /nieuw|new/i.test(v) && /prijs|price/i.test(v));
    if (nw >= 0) m.price = nw;
    if (m.price !== undefined && (m.name !== undefined || m.sku !== undefined || m.barcode !== undefined)) { rows = sh.rows; hi = h; map = m; header = hd; break; }
  }
  if (!rows) { msg.innerHTML = '<div class="msg err">Geen kolommen gevonden met een naam (of artikelnummer) en een prijs.</div>'; return; }
  const soort = header.findIndex((v) => /soort|type/i.test(v));
  const svcs = S.boot.services.filter((s) => !s.variant_count);
  const prods = S.boot.products.filter((p) => p.active && !p.consumable);
  const filled = new Set(), missing = [], kindsHit = new Set();
  let same = 0;
  for (const r of rows.slice(hi + 1)) {
    if (!r) continue;
    const cell = (k) => (map[k] === undefined ? '' : r[map[k]]);
    const price = X.parseMoney(cell('price'));
    const name = String(cell('name') ?? '').trim();
    if (price === null || Number.isNaN(price)) continue;
    const sk = pcNorm(cell('sku')), bc = pcNorm(cell('barcode')), nm = pcNorm(name);
    const want = soort >= 0 ? (/behandel|dienst|service/i.test(String(r[soort] ?? '')) ? 'service' : /product|artikel/i.test(String(r[soort] ?? '')) ? 'product' : null) : null;
    let hit = null;
    if (want !== 'service') {
      const p = (sk && prods.find((x) => pcNorm(x.sku) === sk)) || (bc && prods.find((x) => pcNorm(x.barcode) === bc)) || (nm && prods.find((x) => pcNorm(x.name) === nm));
      if (p) hit = { key: `p${p.id}`, kind: 'product', cur: p.price_cents };
    }
    if (!hit && want !== 'product' && nm) {
      const s = svcs.find((x) => pcNorm(x.name) === nm) || svcs.find((x) => x.name_en && pcNorm(x.name_en) === nm);
      if (s) hit = { key: String(s.id), kind: 'service', cur: s.price_cents };
    }
    if (!hit) { if (name || sk) missing.push(name || String(cell('sku'))); continue; }
    kindsHit.add(hit.kind);
    if (price === hit.cur) { same++; continue; }
    const inp = $(`[data-price="${hit.key}"]`, f);
    if (inp) { inp.value = euroInput(price); filled.add(hit.key); }
  }
  if (kindsHit.size) setKind(kindsHit.size > 1 ? 'both' : [...kindsHit][0]);
  msg.innerHTML = `<div class="msg ${filled.size ? 'ok' : 'info'}">${filled.size} ${filled.size === 1 ? 'nieuwe prijs' : 'nieuwe prijzen'} ingevuld uit ${esc(file.name)}${same ? `; ${same} ongewijzigd` : ''}.
    ${missing.length ? `<br>Niet gevonden (${missing.length}): ${esc(missing.slice(0, 12).join(', '))}${missing.length > 12 ? ', …' : ''}` : ''}</div>`;
}

function afterPriceChange() {
  if (S.tab === 'behandelingen') renderServices();
  if (S.tab === 'producten' && typeof renderProducts === 'function') renderProducts();
  if (S.tab === 'instellingen') renderPricesCard();
}

/** Instellingen → Prijswijzigingen: gepland, huidige en komende prijzen, en wat er al doorgevoerd is */
async function renderPricesCard() {
  renderPricePlans();
  const svcs = S.boot.services.filter((s) => !s.variant_count && s.active !== 0);
  const prods = S.boot.products.filter((p) => p.active && !p.consumable);
  $('#set-price-table').innerHTML = `<table class="tbl plain pc-tbl"><tr><th>Behandeling</th><th>Categorie</th><th class="num">Prijs</th></tr>
    ${svcs.map((s) => `<tr><td>${esc(s.name)}</td><td class="muted-txt">${esc(s.category || '')}</td><td class="num">${priceCell(s)}</td></tr>`).join('')}
    ${prods.length ? `<tr><th>Product</th><th>Categorie</th><th class="num">Prijs</th></tr>
    ${prods.map((p) => `<tr><td>${esc(p.name)}</td><td class="muted-txt">${esc(p.category || '')}</td><td class="num">${priceCell(p, 'product')}</td></tr>`).join('')}` : ''}</table>`;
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
