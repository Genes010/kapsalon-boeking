// Producten: overzicht, bewerken, voorraad, en import/export met Excel.
// Gebruikt helpers uit common.js, admin.js en kassa.js (parseEuro, euroInput).

const XL_HEADERS = ['Artikelnummer', 'Productnaam', 'Categorie / lijn', 'Inhoud', 'Inkoopprijs (excl. btw)', 'Verkoopprijs (incl. btw)', 'Btw %', 'Voorraad', 'Barcode'];

function bindProducts() {
  $('#add-product').onclick = () => openProduct({});
  $('#prod-q').oninput = debounce(renderProducts, 150);
  $('#prod-export').onclick = exportProducts;
  $('#prod-import').onclick = () => $('#prod-file').click();
  $('#prod-file').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) startImport(f);
  };
}

/** Marge op de verkoopprijs excl. btw, in procent */
function margin(p) {
  if (p.purchase_price_cents === null || p.purchase_price_cents === undefined || !p.price_cents) return null;
  const net = p.price_cents / (1 + p.vat_rate / 100);
  return ((net - p.purchase_price_cents) / net) * 100;
}

function renderProducts() {
  const q = ($('#prod-q').value || '').toLowerCase().trim();
  const list = S.boot.products.filter((p) => !q || [p.name, p.category, p.sku, p.barcode, p.size].some((x) => String(x || '').toLowerCase().includes(q)));
  const stockValue = S.boot.products.reduce((s, p) => s + Math.max(0, p.stock) * (p.purchase_price_cents || 0), 0);
  const low = S.boot.products.filter((p) => p.active && p.stock <= 2).length;
  $('#prod-summary').innerHTML = `
    <div><strong>${S.boot.products.length}</strong> producten</div>
    <div><strong>${S.boot.products.reduce((s, p) => s + Math.max(0, p.stock), 0)}</strong> stuks op voorraad</div>
    <div>Voorraadwaarde (inkoop) <strong>${euro(stockValue)}</strong></div>
    <div class="${low ? 'neg' : ''}"><strong>${low}</strong> bijna op</div>`;
  $('#prod-table').innerHTML = `<tr><th>Artikelnr.</th><th>Product</th><th>Inhoud</th><th>Categorie / lijn</th>
    <th style="text-align:right">Inkoop</th><th style="text-align:right">Verkoop</th><th style="text-align:right">Marge</th><th>Btw</th><th style="text-align:right">Voorraad</th></tr>` +
    (list.map((p) => {
      const m = margin(p);
      return `<tr data-id="${p.id}" class="${p.active ? '' : 'inactive'}">
        <td><code>${esc(p.sku || '')}</code></td><td>${esc(p.name)}${p.active ? '' : ' <span class="tag">niet in kassa</span>'}</td><td>${esc(p.size || '')}</td><td>${esc(p.category)}</td>
        <td style="text-align:right">${p.purchase_price_cents !== null && p.purchase_price_cents !== undefined ? euro(p.purchase_price_cents) : '<span class="muted-txt">–</span>'}</td>
        <td style="text-align:right">${euro(p.price_cents)}</td>
        <td style="text-align:right" class="${m !== null && m < 30 ? 'neg' : ''}">${m === null ? '<span class="muted-txt">–</span>' : `${Math.round(m)}%`}</td>
        <td>${p.vat_rate}%</td>
        <td style="text-align:right" class="${p.stock <= 2 ? 'neg' : ''}"><strong>${p.stock}</strong></td></tr>`;
    }).join('') || '<tr><td colspan="9" class="empty">Geen producten gevonden.</td></tr>');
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
      <div class="row2">
        <label><span>Categorie / lijn</span><input name="category" value="${esc(p.category || '')}" list="pcats"></label>
        <label><span>Inhoud (bv. 250 ml)</span><input name="size" value="${esc(p.size || '')}"></label>
      </div>
      <datalist id="pcats">${[...new Set(S.boot.products.map((x) => x.category))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="row3">
        <label><span>Inkoop excl. btw (€)</span><input name="purchase" inputmode="decimal" value="${purchase}" placeholder="optioneel"></label>
        <label><span>Verkoop incl. btw (€)</span><input name="price" inputmode="decimal" value="${euroInput(p.price_cents || 0)}"></label>
        <label><span>Btw</span><select name="vat_rate">${vatSel(p.vat_rate ?? 21)}</select></label>
      </div>
      <div class="meta-line" id="prod-margin" style="margin:-.4rem 0 .75rem"></div>
      <div class="row3">
        ${p.id ? `<label><span>Voorraad</span><input value="${p.stock}" disabled></label>` : '<label><span>Beginvoorraad</span><input name="stock" type="number" value="0"></label>'}
        <label><span>Volgorde</span><input name="sort" type="number" value="${p.sort || 0}"></label>
        <label style="display:flex;gap:.5rem;align-items:center;margin-top:1.4rem"><input type="checkbox" name="active" style="width:auto" ${p.active !== 0 ? 'checked' : ''}> In de kassa</label>
      </div>
      <div id="prod-msg"></div>
      <div class="actions"><span></span><button class="btn">Opslaan</button></div>
    </form>
    ${p.id ? `<h3 style="margin-top:1.5rem">Voorraad aanpassen</h3>
      <div class="row-inline"><input id="mv-delta" type="number" placeholder="+12 of -1" style="width:110px">
        <input id="mv-reason" placeholder="Reden, bv. levering of breuk"><button class="btn small" id="mv-save">Opslaan</button></div>
      <ul class="hist" id="mv-list" style="margin-top:.75rem"></ul>` : ''}`);
  const f = $('#prod-form');
  const showMargin = () => {
    const m = margin({ purchase_price_cents: f.purchase.value.trim() ? parseEuro(f.purchase.value) : null, price_cents: parseEuro(f.price.value), vat_rate: Number(f.vat_rate.value) });
    $('#prod-margin').textContent = m === null || !Number.isFinite(m) ? '' : `Marge: ${Math.round(m)}% van de verkoopprijs excl. btw`;
  };
  f.purchase.oninput = f.price.oninput = f.vat_rate.onchange = showMargin;
  showMargin();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      sku: f.sku.value, barcode: f.barcode.value, name: f.name.value, category: f.category.value, size: f.size.value,
      purchase_price_cents: f.purchase.value.trim() ? parseEuro(f.purchase.value) : null,
      price_cents: parseEuro(f.price.value), vat_rate: Number(f.vat_rate.value), sort: Number(f.sort.value), active: f.active.checked,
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
  const loadMoves = async () => {
    const moves = await api(`/api/admin/products/${p.id}/moves`);
    $('#mv-list').innerHTML = moves.map((m) => `<li><span style="width:8.5rem">${fmtStamp(m.created_at)}</span><span class="grow">${esc(m.reason)}${m.sale_number ? ` (bon ${esc(m.sale_number)})` : ''}</span><strong>${m.delta > 0 ? '+' : ''}${m.delta}</strong></li>`).join('') || '<li class="empty">Nog geen mutaties.</li>';
  };
  loadMoves();
  $('#mv-save').onclick = async () => {
    try {
      const np = await api(`/api/admin/products/${p.id}/stock`, { method: 'POST', body: { delta: Number($('#mv-delta').value), reason: $('#mv-reason').value } });
      await loadBoot();
      renderProducts();
      toast(`Voorraad ${np.name}: ${np.stock}`);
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
const IMP = { file: null, rows: [], header: [], map: {}, items: [], mode: 'set', plan: null };

async function startImport(file) {
  try {
    const table = await window.XLSXLite.readTable(file);
    // Koprij: eerste rij met minstens twee gevulde cellen
    const hi = table.findIndex((r) => r && r.filter((c) => c !== null && c !== '').length >= 2);
    if (hi < 0) throw new Error('Het bestand lijkt leeg te zijn');
    Object.assign(IMP, {
      file, mode: 'set', header: table[hi].map((h) => (h === null ? '' : String(h))), rows: table.slice(hi + 1), headerRow: hi + 1, plan: null,
    });
    IMP.map = window.XLSXLite.guessColumns(IMP.header);
    renderImport();
  } catch (e) {
    toast(e.message);
  }
}

function renderImport() {
  const X = window.XLSXLite;
  IMP.items = X.rowsToProducts(IMP.rows, IMP.map, IMP.header).map((it) => ({ ...it, row: it.row + IMP.headerRow - 1 }));
  const ok = IMP.items.filter((i) => !i.errors.length);
  const bad = IMP.items.filter((i) => i.errors.length);
  const colOpts = (key) => `<option value="">— niet gebruiken —</option>` +
    IMP.header.map((h, i) => `<option value="${i}" ${IMP.map[key] === i ? 'selected' : ''}>${esc(h || `Kolom ${i + 1}`)}</option>`).join('');
  const required = { name: true, price: true };
  openModal('Producten importeren', `
    <p class="meta-line" style="margin-top:0">${esc(IMP.file.name)} · ${IMP.items.length} regels gevonden · <button class="linkish" id="imp-template">sjabloon downloaden</button></p>
    <h3>Kolommen</h3>
    <div class="map-grid">${X.PRODUCT_FIELDS.slice().sort((a, b) => order(a.key) - order(b.key)).map((f) => `
      <label><span>${f.label}${required[f.key] ? ' *' : ''}</span><select data-map="${f.key}">${colOpts(f.key)}</select></label>`).join('')}</div>
    <h3>Voorraad</h3>
    <label class="radio"><input type="radio" name="imp-mode" value="set" ${IMP.mode === 'set' ? 'checked' : ''}> <span><strong>Overnemen</strong> — de voorraad in het bestand is wat er nu staat (telling)</span></label>
    <label class="radio"><input type="radio" name="imp-mode" value="add" ${IMP.mode === 'add' ? 'checked' : ''}> <span><strong>Optellen</strong> — het bestand is een levering die erbij komt</span></label>
    <p class="meta-line">Bestaande producten worden herkend aan het artikelnummer (of anders aan naam en inhoud). Lege cellen laten bestaande gegevens staan.</p>
    ${bad.length ? `<div class="msg err"><strong>${bad.length} ${bad.length === 1 ? 'regel wordt' : 'regels worden'} overgeslagen:</strong><br>${bad.slice(0, 8).map((i) => `Rij ${i.row}${i.data.name ? ` (${esc(i.data.name)})` : ''}: ${i.errors.join(', ')}`).join('<br>')}${bad.length > 8 ? `<br>… en nog ${bad.length - 8}` : ''}</div>` : ''}
    <div id="imp-preview"><div class="empty">Voorbeeld laden…</div></div>
    <div id="imp-msg"></div>
    <div class="actions"><button class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="imp-go" disabled>Importeren</button></div>`, { wide: true });
  $('#imp-template').onclick = downloadTemplate;
  $$('[data-map]').forEach((sel) => (sel.onchange = () => {
    if (sel.value === '') delete IMP.map[sel.dataset.map];
    else IMP.map[sel.dataset.map] = Number(sel.value);
    renderImport();
  }));
  $$('[name=imp-mode]').forEach((r) => (r.onchange = () => { IMP.mode = r.value; preview(ok); }));
  $('#imp-go').onclick = () => runImport(ok);
  if (IMP.map.name === undefined || IMP.map.price === undefined) {
    $('#imp-preview').innerHTML = '<div class="msg err">Kies welke kolom de productnaam en de verkoopprijs bevat.</div>';
    return;
  }
  preview(ok);
}

const order = (k) => ['sku', 'name', 'category', 'size', 'purchase', 'price', 'vat', 'stock', 'barcode'].indexOf(k);
const toPayload = (items) => items.map((i) => ({ row: i.row, ...i.data }));

async function preview(ok) {
  if (!ok.length) {
    $('#imp-preview').innerHTML = '<div class="msg err">Geen geldige regels om te importeren.</div>';
    $('#imp-go').disabled = true;
    return;
  }
  try {
    const r = await api('/api/admin/products/import', { method: 'POST', body: { rows: toPayload(ok), stock_mode: IMP.mode, dry_run: true } });
    IMP.plan = r;
    const label = { new: 'nieuw', update: 'bijwerken', same: 'ongewijzigd' };
    const byRow = new Map(ok.map((i) => [i.row, i.data]));
    $('#imp-preview').innerHTML = `
      <h3>Voorbeeld</h3>
      <div class="imp-sum"><span class="pill new">${r.summary.created} nieuw</span><span class="pill upd">${r.summary.updated} bijwerken</span><span class="pill same">${r.summary.unchanged} ongewijzigd</span></div>
      <div class="imp-table"><table class="tbl"><tr><th>Rij</th><th></th><th>Product</th><th style="text-align:right">Verkoop</th><th style="text-align:right">Voorraad</th><th>Wijzigingen</th></tr>
      ${r.rows.map((x) => {
        const d = byRow.get(x.row) || {};
        return `<tr><td>${x.row}</td><td><span class="pill ${x.action === 'new' ? 'new' : x.action === 'update' ? 'upd' : 'same'}">${label[x.action]}</span></td>
          <td>${esc(x.name)}${d.size ? ` <span class="muted-txt">${esc(d.size)}</span>` : ''}${d.sku ? `<div class="meta-line" style="margin:0"><code>${esc(d.sku)}</code></div>` : ''}</td>
          <td style="text-align:right">${euro(d.price_cents)}</td>
          <td style="text-align:right">${x.stock_from !== x.stock_to ? `${x.stock_from} → <strong>${x.stock_to}</strong>` : x.stock_to}</td>
          <td class="meta-line">${x.action === 'update' ? esc(x.changes.join(', ')) : ''}</td></tr>`;
      }).join('')}</table></div>`;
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
    const r = await api('/api/admin/products/import', { method: 'POST', body: { rows: toPayload(ok), stock_mode: IMP.mode } });
    await loadBoot();
    closeModal();
    renderProducts();
    toast(`Import klaar: ${r.summary.created} nieuw, ${r.summary.updated} bijgewerkt`);
  } catch (e) {
    $('#imp-msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    $('#imp-go').disabled = false;
  }
}
