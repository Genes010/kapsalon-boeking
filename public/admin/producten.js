// Producten: overzicht, bewerken, voorraad, en import/export met Excel.
// Gebruikt helpers uit common.js, admin.js en kassa.js (parseEuro, euroInput).

const XL_HEADERS = ['Artikelnummer', 'Productnaam', 'Categorie / lijn', 'Inhoud', 'Inkoopprijs (excl. btw)', 'Verkoopprijs (incl. btw)', 'Btw %', 'Voorraad', 'Barcode'];

function bindProducts() {
  $('#add-product').onclick = () => openProduct({});
  $('#prod-q').oninput = debounce(renderProducts, 120);
  $('#prod-q').onkeydown = (e) => { if (e.key === 'Escape') { e.target.value = ''; renderProducts(); } };
  // "/" springt naar de zoekbalk (als je niet al ergens typt)
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && S.tab === 'producten' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && $('#overlay').classList.contains('hidden')) { e.preventDefault(); $('#prod-q').focus(); }
  });
  $('#prod-export').onclick = exportProducts;
  $('#prod-history').onclick = openImportHistory;
  $('#prod-import').onclick = () => $('#prod-file').click();
  $('#prod-photo-btn').onclick = () => $('#prod-photo').click();
  $('#prod-photo').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) startImport(f, $('#prod-photo-btn'));
  };
  $('#prod-file').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) startImport(f);
  };
}

/** Verf/oxidant: voorraad in gram/ml, getoond als tubes/flessen + rest */
function verfStockTxt(p) {
  const u = p.unit || 'g', pack = p.pack_amount || 0, s = p.stock;
  if (!pack || s < 0) return `${s} ${u}`;
  const full = Math.floor(s / pack), rest = s - full * pack;
  const word = u === 'ml' ? (full === 1 ? 'fles' : 'flessen') : (full === 1 ? 'tube' : 'tubes');
  return `${full} ${word}${rest ? ` + ${rest} ${u}` : ''}`;
}
/** Bijna op: minder dan 2 tubes/flessen (verf) of 2 stuks (verkoop) */
const prodLow = (p) => (p.consumable ? p.stock < 2 * (p.pack_amount || 1) : p.stock <= 2);

/** Marge op de verkoopprijs excl. btw, in procent */
function margin(p) {
  if (p.purchase_price_cents === null || p.purchase_price_cents === undefined || !p.price_cents) return null;
  const net = p.price_cents / (1 + p.vat_rate / 100);
  return ((net - p.purchase_price_cents) / net) * 100;
}

function renderProducts() {
  // Elk woord moet ergens voorkomen (naam, artikelnummer, barcode, lijn, inhoud, verfcode, prijs); hoofdletters en accenten maken niet uit
  const norm = (x) => String(x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const words = norm($('#prod-q').value).split(/\s+/).filter(Boolean);
  const list = S.boot.products.filter((p) => {
    if (!words.length) return true;
    const hay = norm([p.name, p.category, p.sku, p.barcode, p.size, p.code, euroInput(p.price_cents || 0)].join(' '));
    return words.every((w) => hay.includes(w));
  });
  $('#prod-count').textContent = words.length ? `${list.length} van ${S.boot.products.length}` : '';
  const stockValue = S.boot.products.reduce((s, p) => s + Math.max(0, p.consumable ? p.stock / (p.pack_amount || 1) : p.stock) * (p.purchase_price_cents || 0), 0);
  const low = S.boot.products.filter((p) => p.active && p.stock > 0 && prodLow(p)).length;
  const none = S.boot.products.filter((p) => p.active && p.stock <= 0).length;
  const verf = S.boot.products.filter((p) => p.consumable).length;
  $('#prod-summary').innerHTML = `
    <div><strong>${S.boot.products.length - verf}</strong> producten${verf ? ` + <strong>${verf}</strong> verf/oxidant` : ''}</div>
    <div><strong>${S.boot.products.filter((p) => !p.consumable).reduce((s, p) => s + Math.max(0, p.stock), 0)}</strong> stuks op voorraad</div>
    <div>Voorraadwaarde (inkoop) <strong>${euro(stockValue)}</strong></div>
    <div class="${low ? 'neg' : ''}"><strong>${low}</strong> bijna op</div>
    <div><strong>${none}</strong> niet op voorraad</div>`;
  $('#prod-table').innerHTML = `<tr><th>Artikelnr.</th><th>Product</th><th>Inhoud</th><th>Categorie / lijn</th>
    <th style="text-align:right">Inkoop</th><th style="text-align:right">Verkoop</th><th style="text-align:right">Marge</th><th>Btw</th><th style="text-align:right">Voorraad</th></tr>` +
    (list.map((p) => {
      const m = margin(p);
      return `<tr data-id="${p.id}" class="${p.active ? '' : 'inactive'}">
        <td><code>${esc(p.sku || '')}</code></td><td>${esc(p.name)}${p.consumable ? ` <span class="tag verf" title="Code in het kleurrecept">🎨 ${esc(p.code)}</span>` : p.active ? '' : ' <span class="tag">niet in kassa</span>'}</td><td>${esc(p.size || '')}</td><td>${esc(p.category)}</td>
        <td style="text-align:right">${p.purchase_price_cents !== null && p.purchase_price_cents !== undefined ? euro(p.purchase_price_cents) : '<span class="muted-txt">–</span>'}</td>
        <td style="text-align:right">${p.consumable ? '<span class="muted-txt">verbruik</span>' : priceCell(p, 'product')}</td>
        <td style="text-align:right" class="${m !== null && m < 30 && !p.consumable ? 'neg' : ''}">${m === null || p.consumable ? '<span class="muted-txt">–</span>' : `${Math.round(m)}%`}</td>
        <td>${p.vat_rate}%</td>
        <td style="text-align:right" class="${prodLow(p) ? 'neg' : ''}"><strong>${p.consumable ? verfStockTxt(p) : p.stock}</strong></td></tr>`;
    }).join('') || `<tr><td colspan="9" class="empty">${words.length ? `Niets gevonden voor “${esc($('#prod-q').value.trim())}”.` : 'Nog geen producten. Voeg ze toe met <b>+ Product</b> of importeer een Excel-lijst.'}</td></tr>`);
  $$('#prod-table [data-id]').forEach((tr) => (tr.onclick = () => openProduct(S.boot.products.find((p) => p.id === Number(tr.dataset.id)))));
}

async function openProduct(p) {
  const vatSel = (v) => [21, 9, 0].map((r) => `<option value="${r}" ${r === v ? 'selected' : ''}>${r}%</option>`).join('');
  const purchase = p.purchase_price_cents === null || p.purchase_price_cents === undefined ? '' : euroInput(p.purchase_price_cents);
  openModal(p.id ? 'Product bewerken' : 'Nieuw product', `
    <form id="prod-form">
      <div class="row2">
        <label><span>Artikelnummer</span><input name="sku" value="${esc(p.sku || '')}"></label>
        <label><span>Barcode / EAN</span><input name="barcode" value="${esc(p.barcode || '')}"></label>
      </div>
      <label><span>Productnaam</span><input name="name" value="${esc(p.name || '')}" required></label>
      <label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="consumable" style="width:auto" ${p.consumable ? 'checked' : ''}> <span style="margin:0">🎨 Verf of oxidant (verbruik): niet te koop, gaat via het kleurrecept van de voorraad</span></label>
      <div class="row3" id="verf-box">
        <label><span>Code in het recept</span><input name="code" value="${esc(p.code || '')}" placeholder="bv. 7.1 of OX6" maxlength="20"></label>
        <label><span>Inhoud per stuk</span><input name="pack_amount" type="number" min="1" value="${p.pack_amount || 60}"></label>
        <label><span>Eenheid</span><select name="unit"><option value="g" ${p.unit !== 'ml' ? 'selected' : ''}>gram</option><option value="ml" ${p.unit === 'ml' ? 'selected' : ''}>ml</option></select></label>
      </div>
      <div class="row2">
        <label><span>Categorie / lijn</span><input name="category" value="${esc(p.category || '')}" list="pcats"></label>
        <label><span>Inhoud (bv. 250 ml)</span><input name="size" value="${esc(p.size || '')}"></label>
      </div>
      <datalist id="pcats">${[...new Set(S.boot.products.map((x) => x.category))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="row3">
        <label><span id="prod-buy-l">Inkoop excl. btw (€)</span><input name="purchase" inputmode="decimal" value="${purchase}" placeholder="optioneel"></label>
        <label id="prod-price-l"><span>Verkoop incl. btw (€)</span><input name="price" inputmode="decimal" value="${euroInput(p.price_cents || 0)}"></label>
        <label><span>Btw</span><select name="vat_rate">${vatSel(p.vat_rate ?? 21)}</select></label>
      </div>
      <div class="meta-line" id="prod-margin" style="margin:-.4rem 0 .75rem"></div>
      <div class="row3">
        ${p.id ? `<label><span>Voorraad</span><input value="${p.consumable ? verfStockTxt(p) : p.stock}" disabled></label>` : '<label><span id="prod-stock-l">Beginvoorraad</span><input name="stock" type="number" value="0"></label>'}
        <label><span>Volgorde</span><input name="sort" type="number" value="${p.sort || 0}"></label>
        <label style="display:flex;gap:.5rem;align-items:center;margin-top:1.4rem" id="prod-active-l"><input type="checkbox" name="active" style="width:auto" ${p.active !== 0 ? 'checked' : ''}> In de kassa</label>
      </div>
      <div id="prod-msg"></div>
      <div class="actions">${p.id ? `<button type="button" class="btn ghost" id="prod-del" style="color:var(--err);border-color:var(--err)">Verwijderen</button>` : '<span></span>'}<button class="btn">Opslaan</button></div>
    </form>
    ${p.id ? `<h3 style="margin-top:1.5rem">Voorraad aanpassen</h3>
      <div class="row-inline"><input id="mv-delta" type="number" placeholder="+12 of -1" style="width:110px">
        ${p.consumable ? `<select id="mv-unit" style="width:auto"><option value="pack">${p.unit === 'ml' ? 'flessen' : 'tubes'}</option><option value="unit">${p.unit || 'g'}</option></select>` : ''}
        <input id="mv-reason" placeholder="Reden, bv. levering of breuk"><button class="btn small" id="mv-save">Opslaan</button></div>
      <ul class="hist" id="mv-list" style="margin-top:.75rem"></ul>` : ''}`);
  const f = $('#prod-form');
  const showMargin = () => {
    const m = margin({ purchase_price_cents: f.purchase.value.trim() ? parseEuro(f.purchase.value) : null, price_cents: parseEuro(f.price.value), vat_rate: Number(f.vat_rate.value) });
    $('#prod-margin').textContent = m === null || !Number.isFinite(m) ? '' : `Marge: ${Math.round(m)}% van de verkoopprijs excl. btw`;
  };
  f.purchase.oninput = f.price.oninput = f.vat_rate.onchange = showMargin;
  showMargin();
  const verfToggle = () => {
    const v = f.consumable.checked;
    $('#verf-box').style.display = v ? '' : 'none';
    $('#prod-price-l').style.display = v ? 'none' : '';
    $('#prod-active-l').style.display = v ? 'none' : '';
    $('#prod-margin').style.display = v ? 'none' : '';
    $('#prod-buy-l').textContent = v ? 'Inkoop per stuk excl. btw (€)' : 'Inkoop excl. btw (€)';
    if ($('#prod-stock-l')) $('#prod-stock-l').textContent = v ? `Beginvoorraad (${f.unit.value === 'ml' ? 'flessen' : 'tubes'})` : 'Beginvoorraad';
  };
  f.consumable.onchange = f.unit.onchange = verfToggle;
  verfToggle();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      sku: f.sku.value, barcode: f.barcode.value, name: f.name.value, category: f.category.value, size: f.size.value,
      purchase_price_cents: f.purchase.value.trim() ? parseEuro(f.purchase.value) : null,
      price_cents: parseEuro(f.price.value), vat_rate: Number(f.vat_rate.value), sort: Number(f.sort.value), active: f.active.checked,
      consumable: f.consumable.checked, code: f.code.value.trim(), pack_amount: Number(f.pack_amount.value), unit: f.unit.value,
    };
    if (!p.id) body.stock = Number(f.stock.value) || 0;
    try {
      await api(p.id ? `/api/admin/products/${p.id}` : '/api/admin/products', { method: p.id ? 'PUT' : 'POST', body });
      await loadBoot();
      closeModal();
      renderProducts();
    } catch (err) { $('#prod-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  if (!p.id) return;
  $('#prod-del').onclick = async () => {
    if (!confirm(`${p.name} verwijderen?`)) return;
    try {
      const r = await api(`/api/admin/products/${p.id}`, { method: 'DELETE' });
      toast(r.deactivated ? `${p.name} is al eens verkocht: hij staat nu uit (niet meer in de kassa), zodat je omzetoverzicht klopt` : `${p.name} verwijderd`);
      await loadBoot();
      closeModal();
      renderProducts();
    } catch (err) { $('#prod-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  const loadMoves = async () => {
    const moves = await api(`/api/admin/products/${p.id}/moves`);
    $('#mv-list').innerHTML = moves.map((m) => `<li><span style="width:8.5rem">${fmtStamp(m.created_at)}</span><span class="grow">${esc(m.reason)}${m.sale_number ? ` (bon ${esc(m.sale_number)})` : ''}</span><strong>${m.delta > 0 ? '+' : ''}${m.delta}${p.consumable ? ` ${esc(p.unit || 'g')}` : ''}</strong></li>`).join('') || '<li class="empty">Nog geen mutaties.</li>';
  };
  loadMoves();
  $('#mv-save').onclick = async () => {
    try {
      const np = await api(`/api/admin/products/${p.id}/stock`, { method: 'POST', body: { delta: Number($('#mv-delta').value) * ($('#mv-unit')?.value === 'pack' ? p.pack_amount : 1), reason: $('#mv-reason').value } });
      await loadBoot();
      renderProducts();
      toast(`Voorraad ${np.name}: ${np.consumable ? verfStockTxt(np) : np.stock}`);
      openProduct(np);
    } catch (err) { $('#prod-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

// ---------- Export en sjabloon ----------
function download(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const XL_OPTS = { sheetName: 'Producten', widths: [16, 34, 20, 12, 22, 22, 8, 10, 16], numFmt: [null, null, null, null, '0.00', '0.00', '0', '0', null] };

function exportProducts() {
  const rows = [XL_HEADERS, ...S.boot.products.map((p) => [
    p.sku || '', p.name, p.category, p.size || '',
    p.purchase_price_cents === null || p.purchase_price_cents === undefined ? null : p.purchase_price_cents / 100,
    p.price_cents / 100, p.vat_rate, p.stock, p.barcode || '',
  ])];
  download(window.XLSXLite.writeXlsx(rows, XL_OPTS), `producten-${S.boot.today}.xlsx`);
}

function downloadTemplate() {
  const rows = [XL_HEADERS,
    ['VZ-100', 'Shampoo voorbeeld', 'Verzorging', '250 ml', 7.95, 18.95, 21, 12, ''],
    ['ST-100', 'Wax voorbeeld', 'Styling', '75 ml', 6.9, 16.5, 21, 5, '']];
  download(window.XLSXLite.writeXlsx(rows, XL_OPTS), 'producten-sjabloon.xlsx');
}

// ---------- Import ----------
const IMP = { file: null, sheets: [], sheet: 0, rows: [], header: [], map: {}, items: [], mode: 'set', plan: null, purchaseIncl: false, priceIncl: true, vat: null };

async function startImport(file, btn = $('#prod-import')) {
  const label = btn.textContent;
  $('#prod-import').disabled = $('#prod-photo-btn').disabled = true;
  btn.textContent = 'Bestand lezen…';
  try {
    const sheets = await window.XLSXLite.readBook(file, { onProgress: (t) => { btn.textContent = t; } });
    const isPhoto = !!sheets.isPhoto;
    if (IMP.photoUrl) URL.revokeObjectURL(IMP.photoUrl);
    Object.assign(IMP, {
      file, sheets, isPhoto, isPdf: !!sheets.isPdf,
      mode: isPhoto ? 'add' : 'set', // een pakbon is een levering
      photoUrl: isPhoto ? URL.createObjectURL(file) : null,
    });
    // Begin bij het eerste tabblad waarin een koprij met naam en verkoopprijs staat
    const first = sheets.findIndex((sh) => {
      const hi = window.XLSXLite.findHeaderRow(sh.rows);
      const m = hi >= 0 ? window.XLSXLite.guessColumns(sh.rows[hi].map((h) => (h === null ? '' : String(h)))) : {};
      return m.name !== undefined && m.price !== undefined;
    });
    selectSheet(Math.max(0, first));
  } catch (e) {
    toast(e.message);
  } finally {
    $('#prod-import').disabled = $('#prod-photo-btn').disabled = false;
    btn.textContent = label;
  }
}

function selectSheet(i) {
  const rows = IMP.sheets[i].rows;
  const hi = window.XLSXLite.findHeaderRow(rows);
  if (hi < 0) {
    Object.assign(IMP, { sheet: i, header: [], rows: [], headerRow: 0, map: {}, plan: null });
  } else {
    // Kolommen tot de breedste rij, zodat ook kolommen zonder kop te kiezen zijn
    const width = Math.max(...rows.map((r) => (r ? r.length : 0)));
    const header = Array.from({ length: width }, (_, c) => (rows[hi][c] === null || rows[hi][c] === undefined ? '' : String(rows[hi][c]).trim()));
    Object.assign(IMP, { sheet: i, header, rows: rows.slice(hi + 1), headerRow: hi + 1, plan: null });
    IMP.map = window.XLSXLite.guessColumns(header);
  }
  guessVatModes();
  renderImport();
}

/** Staat 'incl.' of 'excl.' in de kolomkop? Dan alvast zo instellen; anders: inkoop excl., verkoop incl. */
function guessVatModes() {
  const mode = (key) => (IMP.map[key] === undefined ? null : window.XLSXLite.vatModeOf(IMP.header[IMP.map[key]]));
  IMP.purchaseIncl = mode('purchase') === 'incl';
  IMP.priceIncl = mode('price') !== 'excl';
}

function computeItems() {
  IMP.items = window.XLSXLite.rowsToProducts(IMP.rows, IMP.map, IMP.header, IMP.headerRow + 1, {
    purchaseIncl: IMP.purchaseIncl, priceIncl: IMP.priceIncl, vat: IMP.map.vat === undefined ? IMP.vat : null,
  });
  return IMP.items.filter((i) => !i.errors.length);
}

function renderImport() {
  const X = window.XLSXLite;
  computeItems();
  const ok = IMP.items.filter((i) => !i.errors.length);
  const bad = IMP.items.filter((i) => i.errors.length);
  const colOpts = (key) => `<option value="">— niet gebruiken —</option>` +
    IMP.header.map((h, i) => `<option value="${i}" ${IMP.map[key] === i ? 'selected' : ''}>${esc(h || `Kolom ${i + 1}`)}</option>`).join('');
  const required = { name: true };
  openModal('Producten importeren', `
    <p class="meta-line" style="margin-top:0">${esc(IMP.file.name)} · ${IMP.items.length} producten gevonden${IMP.headerRow ? ` (koprij is rij ${IMP.headerRow})` : ''} · <button class="linkish" id="imp-template">sjabloon downloaden</button></p>
    ${IMP.sheets.length > 1 ? `<label><span>Tabblad</span><select id="imp-sheet">${IMP.sheets.map((sh, i) => `<option value="${i}" ${i === IMP.sheet ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>
      <p class="meta-line" style="margin-top:-.25rem">Dit bestand heeft ${IMP.sheets.length} tabbladen. Importeer ze één voor één.</p>` : ''}
    ${IMP.isPhoto ? `<div class="msg info imp-photo"><a href="${IMP.photoUrl}" target="_blank" rel="noopener"><img src="${IMP.photoUrl}" alt="Foto"></a>
      <div>De tekst is herkend uit een foto. Controleer vooral de <strong>artikelnummers</strong> en <strong>aantallen</strong> in het voorbeeld hieronder; klik op de foto om hem groot te bekijken.</div></div>` : ''}
    ${IMP.isPdf ? '<div class="msg info">Een pdf heeft geen echte tabel: de kolommen zijn afgeleid uit de opmaak. Kijk het voorbeeld hieronder goed na. Heb je de lijst ook als Excel-bestand, gebruik dat dan liever.</div>' : ''}
    ${IMP.map.category === undefined && IMP.items.some((i) => i.data.category) ? '<p class="meta-line">Er is geen kolom voor de lijn: de tussenkopjes in het bestand (zoals de naam van een productlijn boven een groep producten) worden als categorie / lijn gebruikt.</p>' : ''}
    <h3>Kolommen</h3>
    <div class="map-grid">${X.PRODUCT_FIELDS.slice().sort((a, b) => order(a.key) - order(b.key)).map((f) => `
      <label><span>${f.label}${required[f.key] ? ' *' : ''}</span><select data-map="${f.key}">${colOpts(f.key)}</select></label>`).join('')}</div>
    <h3>Prijzen</h3>
    <div class="price-opts">
      ${IMP.map.purchase !== undefined ? `<div><span>Inkoopprijs in het bestand is</span>${seg('imp-pincl', [['0', 'excl. btw'], ['1', 'incl. btw']], IMP.purchaseIncl ? '1' : '0')}</div>` : ''}
      ${IMP.map.price !== undefined ? `<div><span>Verkoopprijs in het bestand is</span>${seg('imp-sincl', [['1', 'incl. btw'], ['0', 'excl. btw']], IMP.priceIncl ? '1' : '0')}</div>` : ''}
      ${IMP.map.vat === undefined ? `<div><span>Btw-tarief</span><select id="imp-vat">
        <option value="">Niet wijzigen (nieuwe producten 21%)</option>
        ${[21, 9, 0].map((r) => `<option value="${r}" ${IMP.vat === r ? 'selected' : ''}>${r}% voor alle producten</option>`).join('')}</select></div>` : ''}
    </div>
    <p class="meta-line">De kassa bewaart de inkoopprijs excl. btw en de verkoopprijs incl. btw, en rekent zo nodig om met het btw-tarief van het product. Controleer de bedragen in het voorbeeld hieronder.</p>
    <h3>Voorraad</h3>
    <label class="radio"><input type="radio" name="imp-mode" value="set" ${IMP.mode === 'set' ? 'checked' : ''}> <span><strong>Overnemen</strong> — de voorraad in het bestand is wat er nu staat (telling)</span></label>
    <label class="radio"><input type="radio" name="imp-mode" value="add" ${IMP.mode === 'add' ? 'checked' : ''}> <span><strong>Optellen</strong> — het bestand is een levering die erbij komt</span></label>
    <p class="meta-line">Bestaande producten worden herkend aan het artikelnummer (of anders aan naam en inhoud). Lege cellen laten bestaande gegevens staan.</p>
    ${bad.length ? `<div class="msg err"><strong>${bad.length} ${bad.length === 1 ? 'regel wordt' : 'regels worden'} overgeslagen:</strong><br>${bad.slice(0, 8).map((i) => `Rij ${i.row}${i.data.name ? ` (${esc(i.data.name)})` : ''}: ${i.errors.join(', ')}`).join('<br>')}${bad.length > 8 ? `<br>… en nog ${bad.length - 8}` : ''}</div>` : ''}
    <div id="imp-preview"><div class="empty">Voorbeeld laden…</div></div>
    <div id="imp-msg"></div>
    <div class="actions"><button class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="imp-go" disabled>Importeren</button></div>`, { wide: true });
  $('#imp-template').onclick = downloadTemplate;
  if ($('#imp-sheet')) $('#imp-sheet').onchange = (e) => selectSheet(Number(e.target.value));
  $$('[data-map]').forEach((sel) => (sel.onchange = () => {
    if (sel.value === '') delete IMP.map[sel.dataset.map];
    else IMP.map[sel.dataset.map] = Number(sel.value);
    renderImport();
  }));
  $$('[name=imp-mode]').forEach((r) => (r.onchange = () => { IMP.mode = r.value; preview(ok); }));
  const recalc = () => { ok.splice(0, ok.length, ...computeItems()); preview(ok); };
  $$('[name=imp-pincl]').forEach((r) => (r.onchange = () => { IMP.purchaseIncl = r.value === '1'; recalc(); }));
  $$('[name=imp-sincl]').forEach((r) => (r.onchange = () => { IMP.priceIncl = r.value === '1'; recalc(); }));
  if ($('#imp-vat')) $('#imp-vat').onchange = (e) => { IMP.vat = e.target.value === '' ? null : Number(e.target.value); recalc(); };
  $('#imp-go').onclick = () => runImport(ok);
  if (IMP.map.name === undefined) {
    $('#imp-preview').innerHTML = `<div class="msg err">Kies welke kolom de productnaam bevat.${IMP.isPhoto ? ' Staat de pakbon helemaal en recht op de foto?' : ''}</div>`;
    return;
  }
  preview(ok);
}

const srcOf = () => (IMP.isPhoto ? 'foto' : IMP.isPdf ? 'pdf' : 'excel');
const seg = (name, opts, val) => `<span class="seg-radio">${opts.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}" ${v === val ? 'checked' : ''}><span>${l}</span></label>`).join('')}</span>`;
const order = (k) => ['sku', 'name', 'category', 'size', 'purchase', 'price', 'vat', 'stock', 'barcode'].indexOf(k);
const toPayload = (items) => items.map((i) => ({ row: i.row, ...i.data }));

async function preview(ok) {
  if (!ok.length) {
    $('#imp-preview').innerHTML = '<div class="msg err">Geen geldige regels om te importeren.</div>';
    $('#imp-go').disabled = true;
    return;
  }
  try {
    const r = await api('/api/admin/products/import', { method: 'POST', body: { rows: toPayload(ok), stock_mode: IMP.mode, dry_run: true, source: srcOf() } });
    IMP.plan = r;
    const label = { new: 'nieuw', update: 'bijwerken', same: 'ongewijzigd' };
    const byRow = new Map(ok.map((i) => [i.row, i.data]));
    $('#imp-preview').innerHTML = `
      <h3>Voorbeeld</h3>
      <div class="imp-sum"><span class="pill new">${r.summary.created} nieuw</span><span class="pill upd">${r.summary.updated} bijwerken</span><span class="pill same">${r.summary.unchanged} ongewijzigd</span></div>
      <div class="imp-table"><table class="tbl"><tr><th>Rij</th><th></th><th>Product</th><th style="text-align:right">Inkoop<br><small>excl. btw</small></th><th style="text-align:right">Verkoop<br><small>incl. btw</small></th><th>Btw</th><th style="text-align:right">Voorraad</th><th>Wijzigingen</th></tr>
      ${r.rows.map((x) => {
        const d = byRow.get(x.row) || {};
        return `<tr><td>${x.row}</td><td><span class="pill ${x.action === 'new' ? 'new' : x.action === 'update' ? 'upd' : 'same'}">${label[x.action]}</span></td>
          <td>${esc(x.name)}${d.size ? ` <span class="muted-txt">${esc(d.size)}</span>` : ''}${d.sku ? `<div class="meta-line" style="margin:0"><code>${esc(d.sku)}</code></div>` : ''}</td>
          <td style="text-align:right">${d.purchase_price_cents === null ? '<span class="muted-txt">–</span>' : euro(d.purchase_price_cents)}</td>
          <td style="text-align:right">${d.price_cents === null ? (x.no_price ? '<span class="tag" title="Vul later een prijs in; tot dan staat het product niet in de kassa">geen prijs</span>' : '<span class="muted-txt" title="Bestaande prijs blijft">–</span>') : euro(d.price_cents)}</td>
          <td>${d.vat_rate === null ? `<span class="muted-txt">${x.action === 'new' ? '21%' : '–'}</span>` : `${d.vat_rate}%`}</td>
          <td style="text-align:right">${x.stock_from !== x.stock_to ? `${x.stock_from} → <strong>${x.stock_to}</strong>` : x.stock_to}</td>
          <td class="meta-line">${x.action === 'update' ? esc(x.changes.join(', ')) : ''}</td></tr>`;
      }).join('')}</table></div>`;
    const noPrice = r.rows.filter((x) => x.no_price).length;
    if (noPrice) $('#imp-preview').insertAdjacentHTML('beforeend', `<p class="meta-line">${noPrice} ${noPrice === 1 ? 'nieuw product heeft' : 'nieuwe producten hebben'} nog geen verkoopprijs. ${noPrice === 1 ? 'Het wordt' : 'Ze worden'} wel aangemaakt met de voorraad, maar ${noPrice === 1 ? 'komt' : 'komen'} pas in de kassa als je een prijs invult (zie "niet in kassa" bij Producten).</p>`);
    $('#imp-go').disabled = !(r.summary.created + r.summary.updated);
    $('#imp-go').textContent = `Importeren (${r.summary.created + r.summary.updated})`;
    $('#imp-msg').innerHTML = '';
  } catch (e) {
    $('#imp-preview').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    $('#imp-go').disabled = true;
  }
}

async function runImport(ok) {
  $('#imp-go').disabled = true;
  try {
    const r = await api('/api/admin/products/import', { method: 'POST', body: { rows: toPayload(ok), stock_mode: IMP.mode, source: srcOf(), file_name: IMP.file?.name || '' } });
    await loadBoot();
    closeModal();
    renderProducts();
    showLastImport(r);
  } catch (e) {
    $('#imp-msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    $('#imp-go').disabled = false;
  }
}

// ---------- Importgeschiedenis en terugdraaien ----------
const SRC_LABEL = { excel: 'Excel', pdf: 'Pdf', foto: 'Foto pakbon' };
const importCounts = (i) => [i.created && `${i.created} nieuw`, i.updated && `${i.updated} bijgewerkt`].filter(Boolean).join(', ') || 'geen wijzigingen';

/** Balk boven de producten na een import, met meteen een knop om terug te draaien */
function showLastImport(r) {
  const box = $('#prod-last-import');
  box.innerHTML = `<div class="msg ok last-import"><span>Import klaar: ${esc(importCounts(r.summary))}. Klopt er iets niet?</span>
    <button class="btn small ghost" id="undo-last">Import terugdraaien</button><button class="iconbtn" id="undo-hide" title="Sluiten">×</button></div>`;
  $('#undo-hide').onclick = () => (box.innerHTML = '');
  $('#undo-last').onclick = () => undoImport({ id: r.import_id, ...r.summary }, () => (box.innerHTML = ''));
}

async function undoImport(imp, done) {
  const what = [imp.created && `${imp.created} nieuwe producten worden verwijderd`, imp.updated && `${imp.updated} bijgewerkte producten krijgen hun oude gegevens en voorraad terug`].filter(Boolean).join(' en ');
  if (!confirm(`Import terugdraaien?\n\n${what}.\nVerkopen sinds de import blijven gewoon staan.`)) return;
  try {
    const r = await api(`/api/admin/imports/${imp.id}/undo`, { method: 'POST' });
    await loadBoot();
    renderProducts();
    done?.();
    const parts = [r.removed && `${r.removed} verwijderd`, r.restored && `${r.restored} hersteld`].filter(Boolean).join(', ');
    toast(`Import teruggedraaid${parts ? `: ${parts}` : ''}`);
    if (r.kept.length) alert(`Deze nieuwe producten zijn sinds de import al verkocht of aangepast. Ze blijven bestaan (niet in de kassa), alleen de voorraad van de import is eraf gehaald:\n\n${r.kept.join('\n')}`);
  } catch (e) { alert(e.message); }
}

async function openImportHistory() {
  let list;
  try { list = await api('/api/admin/imports'); } catch (e) { return toast(e.message); }
  openModal('Importgeschiedenis', list.length ? `
    <p class="muted-txt" style="margin-top:0">Draai een import terug als er iets mis ging: nieuwe producten worden verwijderd, bestaande producten krijgen hun oude gegevens en voorraad terug. Verkopen sinds de import blijven kloppen. Draai bij meerdere imports de nieuwste eerst terug.</p>
    <table class="tbl" id="imp-history">${list.map((i) => `<tr class="${i.undone ? 'muted' : ''}">
      <td>${esc(i.created_at.slice(8, 10))}-${esc(i.created_at.slice(5, 7))}-${esc(i.created_at.slice(0, 4))} ${esc(i.created_at.slice(11, 16))}<br><small class="muted-txt">${esc(SRC_LABEL[i.source] || i.source)}${i.stock_mode === 'add' ? ' · levering' : ' · telling'}</small></td>
      <td>${esc(i.file_name || '')}<br><small class="muted-txt">${esc(importCounts(i))}</small></td>
      <td style="text-align:right">${i.undone ? `<span class="tag">teruggedraaid</span>` : `<button class="btn small ghost" data-undo="${i.id}">Terugdraaien</button>`}</td></tr>`).join('')}</table>`
    : '<p class="muted-txt">Nog geen imports.</p>', { wide: true });
  $$('#imp-history [data-undo]').forEach((b) => (b.onclick = () => undoImport(list.find((i) => i.id === Number(b.dataset.undo)), () => { $('#prod-last-import').innerHTML = ''; openImportHistory(); })));
}
