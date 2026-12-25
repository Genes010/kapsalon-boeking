// Instellingen → Import: alle imports op één plek (behandelingen, klanten, producten, prijzen),
// en de import van behandelingen zelf. Bedoeld voor bestanden die ergens anders gemaakt zijn:
// kolommen, tussenkopjes, "vanaf"-prijzen en allerlei schrijfwijzen van de duur worden zelf herkend.

const SIMP = { opts: { group: true, allSheets: false, priceExcl: false, duration: 30 } };

/** Vanaf een andere pagina naar Instellingen → Import */
function goImport() {
  SET.tab = 'import';
  switchTab('instellingen');
}

let importTabBound = false;
function renderImportTab() {
  if (importTabBound) return;
  importTabBound = true;
  $('#imp-svc-btn').onclick = () => openImportChooser('services');
  $('#imp-svc-template').onclick = downloadServiceTemplate;
  $('#imp-svc-history').onclick = () => openServiceImportHistory();
  $('#imp-cust-btn').onclick = () => openImportChooser('customers');
  $('#imp-cust-history').onclick = openCustomerImportHistory;
  $('#imp-cust-template').onclick = () => downloadExample('customers');
  $('#imp-prod-template').onclick = () => downloadExample('products');
  $('#imp-price-template').onclick = () => downloadPriceList(['service', 'product']);
  $('#imp-prod-btn').onclick = () => openImportChooser('products');
  $('#imp-prod-history').onclick = openImportHistory;
  $('#imp-prices').onclick = () => showSettingsTab('prijzen');
}

const IMPORT_KINDS = {
  services: { title: 'Behandelingen importeren', accept: '.xlsx,.xls,.csv,.txt,.pdf', what: 'je prijslijst',
    example: 'Dames\nKnippen kort haar      € 35,-\nKnippen lang haar (45 min)   € 42,50\nHeren\nKnippen heren   € 27,50',
    file: (f) => startServiceImport(f), text: (t) => servicePasted(t) },
  customers: { title: 'Klanten importeren', accept: '.xlsx,.xls,.csv,.txt,.pdf', what: 'je klantenlijst',
    example: 'Voornaam\tAchternaam\tMobiel\tE-mail\nEva\tvan Velzen\t06 12345678\teva@voorbeeld.nl',
    file: (f) => startCustomerImport(f, $('#imp-cust-btn')), text: (t) => startCustomerImport(textFile(t), $('#imp-cust-btn')) },
  products: { title: 'Producten importeren', accept: '.xlsx,.xls,.csv,.txt,.pdf,image/*', what: 'de prijslijst of pakbon',
    example: 'Artikelnummer\tProductnaam\tInhoud\tVerkoopprijs\n12345\tRepair Shampoo\t300 ml\t24,95',
    file: (f) => startImport(f, $('#imp-prod-btn')), text: (t) => startImport(textFile(t), $('#imp-prod-btn')) },
};
/** Geplakte tekst als bestand, zodat de gewone import hem leest (tabs uit Excel, of ; en ,) */
const textFile = (t) => new File([t], 'geplakte tekst.txt', { type: 'text/plain' });

/** Eén knop per soort import: een bestand kiezen of slepen, of tekst plakken */
function openImportChooser(kind) {
  const k = IMPORT_KINDS[kind];
  openModal(k.title, `
    <label class="imp-drop" id="ic-drop">
      <input type="file" id="ic-file" accept="${k.accept}" hidden>
      <strong>Kies een bestand</strong> of sleep het hierheen
      <span class="meta-line">Excel (.xlsx of .xls), CSV, pdf${kind === 'products' ? ' of een foto' : ''}. Uit elk systeem: kolommen worden zelf herkend.</span>
    </label>
    <div class="imp-or"><span>of plak ${k.what}</span></div>
    <textarea id="ic-text" rows="8" placeholder="${esc(k.example)}"></textarea>
    <p class="meta-line">Kopieer een stuk uit Excel, Word, een pdf of je oude website en plak het hierboven.${kind === 'services' ? ' Een regel zonder prijs (bv. <em>Heren</em>) wordt de categorie van wat eronder staat.' : ' Neem de regel met de kolomnamen mee als die er is.'}</p>
    <p class="meta-line">Geen bestand bij de hand? <button type="button" class="linkish" id="ic-example">Download het voorbeeldbestand</button>, vul het in en kies het hierboven.</p>
    <div class="actions"><button class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="ic-go" disabled>Verder</button></div>`, { wide: true });
  $('#ic-example').onclick = () => downloadExample(kind);
  const go = (fn) => { closeModal(); fn(); };
  $('#ic-file').onchange = (e) => { const f = e.target.files[0]; if (f) go(() => k.file(f)); };
  const drop = $('#ic-drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) go(() => k.file(f)); };
  $('#ic-text').oninput = (e) => { $('#ic-go').disabled = !e.target.value.trim(); };
  $('#ic-go').onclick = () => { const t = $('#ic-text').value; if (t.trim()) go(() => k.text(t)); };
}

/** Waar de "Import klaar … terugdraaien"-balk komt: in het importtabblad of op de pagina zelf */
const importBox = (own) => $(S.tab === 'instellingen' ? '#imp-last' : own);

/**
 * Voorbeeldbestanden: een tabblad om in te vullen (met een paar voorbeeldregels) en een tabblad Uitleg per kolom.
 * Het tabblad Uitleg wordt bij het importeren vanzelf overgeslagen.
 */
function downloadExample(kind) {
  const X = window.XLSXLite;
  const uitleg = (lines, extra) => ({ name: 'Uitleg', rows: [['Kolom', 'Nodig?', 'Uitleg', 'Voorbeeld'], ...lines, [], ...extra.map((t) => [t])], widths: [24, 10, 70, 24] });
  const books = {
    services: () => [{ name: 'Behandelingen', rows: [X.SERVICE_TEMPLATE_HEADERS,
      ['Dames', 'Knippen', 'Kort haar', 30, '', 35, 'Wassen, knippen en föhnen'],
      ['Dames', 'Knippen', 'Lang haar', 45, '', 42.5, ''],
      ['Dames', 'Kleuren uitgroei', '', 90, 30, 55, 'Inclusief föhnen'],
      ['Heren', 'Knippen heren', '', 30, '', 27.5, ''],
      ['Kinderen', 'Knippen t/m 12 jaar', '', 20, '', 17.5, ''],
    ], widths: [14, 24, 14, 11, 16, 10, 34], numFmt: [null, null, null, null, null, '0.00', null] },
    uitleg([
      ['Categorie', 'nee', 'Groep op de boekingspagina, bv. Dames, Heren, Kleuren. Leeg = Overig.', 'Dames'],
      ['Behandeling', 'ja', 'Naam zoals de klant hem ziet.', 'Knippen'],
      ['Variatie', 'nee', 'Alleen als dezelfde behandeling in varianten bestaat (bv. haarlengte). Zet de naam dan op elke regel hetzelfde.', 'Kort haar'],
      ['Duur (min)', 'aanrader', 'In minuten, of als 1:30 / 1u30 / 1,5 uur. Leeg = 30 minuten (later aan te passen).', '45'],
      ['Inwerktijd (min)', 'nee', 'Alleen bij behandelingen met inwerktijd (kleuren, permanent). In die tijd kan er een andere klant tussendoor. Hoort bij de duur, niet erbij optellen. Het vinkje "Met inwerktijd" gaat dan vanzelf aan.', '30'],
      ['Prijs', 'ja', 'Inclusief btw. Ook "€ 35,-" of "vanaf 35" mag.', '35'],
      ['Omschrijving', 'nee', 'Korte uitleg op de boekingspagina.', 'Wassen, knippen en föhnen'],
    ], ['Tip: je eigen lijst hoeft niet precies zo te zijn. Andere kolomnamen of een andere volgorde worden ook herkend.',
      'Een behandeling die al bestaat (zelfde naam), wordt bijgewerkt in plaats van dubbel aangemaakt.'])],
    customers: () => [{ name: 'Klanten', rows: [X.CUSTOMER_TEMPLATE_HEADERS,
      ['Eva', 'van Velzen', '06 12345678', 'eva@voorbeeld.nl', 'Schiekade 109 A', '3013 BV', 'Rotterdam', '12-04-1985', 'Gevoelige hoofdhuid'],
      ['Mark', 'de Jong', '06 87654321', 'mark@voorbeeld.nl', '', '', 'Delft', '', ''],
    ], widths: [14, 18, 16, 26, 24, 10, 16, 14, 30] },
    uitleg([
      ['Voornaam', 'ja', 'Staan voor- en achternaam in één kolom? Noem die kolom dan "Naam"; hij wordt vanzelf gesplitst.', 'Eva'],
      ['Achternaam', 'nee', 'Inclusief tussenvoegsel, of een aparte kolom "Tussenvoegsel".', 'van Velzen'],
      ['Mobiel', 'aanrader', 'Mag met of zonder spaties of streepje. Een 0 die Excel weghaalt, komt er vanzelf weer voor.', '06 12345678'],
      ['E-mail', 'aanrader', 'Nodig voor bevestigingen en herinneringen per mail.', 'eva@voorbeeld.nl'],
      ['Adres, Postcode, Plaats', 'nee', 'Huisnummer mag ook in een eigen kolom.', 'Schiekade 109 A'],
      ['Geboortedatum', 'nee', 'Als 12-04-1985, 12/4/85 of 1985-04-12.', '12-04-1985'],
      ['Notitie', 'nee', 'Komt bij de notities van de klant.', 'Gevoelige hoofdhuid'],
    ], ['Bestaande klanten worden herkend aan e-mailadres of telefoonnummer en bijgewerkt, niet dubbel aangemaakt.',
      'Lege cellen laten wat er al staat ongemoeid.'])],
    products: () => [{ name: 'Producten', rows: [
      ['Artikelnummer', 'Productnaam', 'Categorie / lijn', 'Inhoud', 'Inkoopprijs (excl. btw)', 'Verkoopprijs (incl. btw)', 'Btw %', 'Voorraad', 'Barcode'],
      ['VZ-100', 'Repair Shampoo', 'Verzorging', '250 ml', 7.95, 18.95, 21, 12, '8712345678901'],
      ['VZ-101', 'Repair Conditioner', 'Verzorging', '250 ml', 8.45, 19.95, 21, 8, ''],
      ['ST-100', 'Matte Wax', 'Styling', '75 ml', 6.9, 16.5, 21, 5, ''],
    ], widths: [16, 30, 20, 12, 22, 22, 8, 10, 16], numFmt: [null, null, null, null, '0.00', '0.00', '0', '0', null] },
    uitleg([
      ['Artikelnummer', 'aanrader', 'Nummer van de leverancier. Hiermee wordt een product bij een volgende import herkend.', 'VZ-100'],
      ['Productnaam', 'ja', 'De inhoud mag ook achter de naam staan ("Repair Shampoo 250 ml").', 'Repair Shampoo'],
      ['Categorie / lijn', 'nee', 'Merk of productlijn. Een regel met alleen een naam erop (tussenkopje) werkt ook.', 'Verzorging'],
      ['Inhoud', 'nee', 'Bv. 250 ml.', '250 ml'],
      ['Inkoopprijs', 'nee', 'Wat jij betaalt, exclusief btw.', '7,95'],
      ['Verkoopprijs', 'ja', 'Wat de klant betaalt, inclusief btw.', '18,95'],
      ['Btw %', 'nee', '21 of 9. Leeg = 21.', '21'],
      ['Voorraad', 'nee', 'Aantal op voorraad. Bij het importeren kies je of dit de nieuwe voorraad is of erbij komt (levering).', '12'],
      ['Barcode', 'nee', 'EAN-code, voor de scanner in de kassa.', '8712345678901'],
    ], ['Een prijslijst of pakbon van de leverancier kun je meestal direct importeren, zonder hem om te bouwen.'])],
  };
  const names = { services: 'behandelingen', customers: 'klanten', products: 'producten' };
  download(X.writeXlsxBook(books[kind]()), `voorbeeld-${names[kind]}.xlsx`);
}
const downloadServiceTemplate = () => downloadExample('services');

// ---------- Inlezen ----------
async function startServiceImport(file, btn = $('#imp-svc-btn')) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Bestand lezen…';
  try {
    const sheets = await window.XLSXLite.readBook(file, { onProgress: (t) => { btn.textContent = t; } });
    SIMP.file = { name: file.name };
    SIMP.sheets = sheets.map((sh) => ({ name: sh.name, rows: sh.rows || [] }));
    prepareServiceSheets();
  } catch (e) { toast(e.message); } finally { btn.disabled = false; btn.textContent = label; }
}

function servicePasted(text) {
  const p = window.XLSXLite.parsePastedText(text);
  SIMP.file = { name: 'geplakte tekst' };
  SIMP.sheets = [{ name: 'Geplakt', rows: p.rows }];
  prepareServiceSheets();
}

/** Per tabblad de koprij en kolommen zoeken; begin bij het tabblad dat het best op een prijslijst lijkt */
function prepareServiceSheets() {
  const X = window.XLSXLite;
  SIMP.info = SIMP.sheets.map((sh) => {
    // Het tabblad Uitleg uit het voorbeeldbestand (of een eigen instructieblad) overslaan
    if (/^(uitleg|instructie|toelichting|help|lees mij|readme)/i.test(String(sh.name).trim())) return { hi: -1, header: [], map: {}, ok: false };
    const hi = X.findHeaderRow(sh.rows, X.SERVICE_FIELDS);
    const width = Math.max(0, ...sh.rows.map((r) => (r ? r.length : 0)));
    const header = hi < 0 ? [] : Array.from({ length: width }, (_, c) => (sh.rows[hi][c] == null ? '' : String(sh.rows[hi][c]).trim()));
    const map = hi < 0 ? {} : X.guessColumns(header, X.SERVICE_FIELDS);
    // Geen kop met "naam": de eerste tekstkolom is waarschijnlijk de naam, de kolom met bedragen de prijs
    if (hi >= 0 && map.name === undefined) guessServiceColumns(sh.rows.slice(hi + 1), header, map);
    return { hi, header, map, ok: map.name !== undefined && (map.price !== undefined || map.duration !== undefined) };
  });
  const good = SIMP.info.filter((x) => x.ok).length;
  SIMP.opts.allSheets = good > 1;
  SIMP.sheet = Math.max(0, SIMP.info.findIndex((x) => x.ok));
  renderServiceImport();
}

function guessServiceColumns(rows, header, map) {
  const used = new Set(Object.values(map));
  const sample = rows.filter(Boolean).slice(0, 40);
  const score = (c, test) => sample.filter((r) => r[c] !== null && r[c] !== undefined && r[c] !== '' && test(r[c])).length;
  const cols = header.map((_, c) => c).filter((c) => !used.has(c));
  const money = (v) => typeof v === 'number' || /€|\d[.,]\d{2}|,-/.test(String(v));
  const text = (v) => typeof v === 'string' && /\p{L}{3}/u.test(v) && !/^\d/.test(v);
  const best = (test) => cols.filter((c) => !used.has(c)).map((c) => [c, score(c, test)]).sort((a, b) => b[1] - a[1])[0];
  const n = best(text);
  if (n && n[1]) { map.name = n[0]; used.add(n[0]); }
  if (map.price === undefined) { const p = best(money); if (p && p[1]) { map.price = p[0]; used.add(p[0]); } }
}

function serviceItems() {
  const X = window.XLSXLite;
  const sheets = SIMP.opts.allSheets ? SIMP.sheets.map((_, i) => i).filter((i) => SIMP.info[i].ok) : [SIMP.sheet];
  const multi = sheets.length > 1;
  let items = [];
  for (const i of sheets) {
    const inf = i === SIMP.sheet ? SIMP.info[i] : SIMP.info[i];
    if (inf.hi < 0) continue;
    const list = X.rowsToServices(SIMP.sheets[i].rows.slice(inf.hi + 1), inf.map, inf.header, inf.hi + 2, {
      sheetName: multi ? SIMP.sheets[i].name : '', defaultDuration: SIMP.opts.duration, priceExcl: SIMP.opts.priceExcl,
    });
    if (multi) list.forEach((it) => { it.sheet = SIMP.sheets[i].name; });
    items = items.concat(list);
  }
  SIMP.grouped = SIMP.opts.group ? X.groupVariants(items) : 0;
  // Dubbel over tabbladen heen (zelfde naam en variatie): de eerste telt
  const seen = new Set();
  for (const it of items) {
    if (it.errors.length) continue;
    const k = `${it.data.name.toLowerCase()}|${it.data.variant.toLowerCase()}`;
    if (seen.has(k)) it.errors.push('staat al eerder in het bestand'); else seen.add(k);
  }
  return items;
}

function renderServiceImport() {
  const X = window.XLSXLite;
  const inf = SIMP.info[SIMP.sheet];
  const items = serviceItems();
  const ok = items.filter((i) => !i.errors.length);
  const bad = items.filter((i) => i.errors.length);
  const warn = ok.filter((i) => i.warnings.length);
  const okSheets = SIMP.info.filter((x) => x.ok).length;
  const colOpts = (key) => `<option value="">— niet gebruiken —</option>` +
    inf.header.map((h, i) => `<option value="${i}" ${inf.map[key] === i ? 'selected' : ''}>${esc(h || `Kolom ${i + 1}`)}</option>`).join('');
  const sheetLabel = (it) => (it.sheet ? `${esc(it.sheet)} r${it.row}` : `Rij ${it.row}`);
  openModal('Behandelingen importeren', `
    <p class="meta-line" style="margin-top:0">${esc(SIMP.file.name)} · ${items.length} behandelingen gevonden · <button class="linkish" id="si-template">voorbeeldbestand downloaden</button></p>
    ${SIMP.sheets.length > 1 ? `<div class="row2">
      <label><span>Tabblad</span><select id="si-sheet" ${SIMP.opts.allSheets ? 'disabled' : ''}>${SIMP.sheets.map((sh, i) => `<option value="${i}" ${i === SIMP.sheet ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>
      ${okSheets > 1 ? `<label class="si-check" style="align-self:end"><input type="checkbox" id="si-all" ${SIMP.opts.allSheets ? 'checked' : ''}> Alle ${okSheets} tabbladen (tabbladnaam wordt de categorie)</label>` : ''}</div>` : ''}
    <details class="si-cols" ${inf.ok ? '' : 'open'}><summary><strong>Kolommen</strong> <span class="meta-line">${inf.ok ? 'zelf herkend; klopt er iets niet, pas het hier aan' : 'kies welke kolom wat is'}</span></summary>
      <div class="map-grid">${X.SERVICE_FIELDS.map((f) => `<label><span>${f.label}</span><select data-smap="${f.key}">${colOpts(f.key)}</select></label>`).join('')}</div>
    </details>
    <div class="si-opts">
      <label class="si-check"><input type="checkbox" id="si-group" ${SIMP.opts.group ? 'checked' : ''}> Varianten samenvoegen <span class="meta-line">(bv. "Knippen - kort" en "Knippen - lang" worden één behandeling met twee variaties)${SIMP.grouped ? ` · ${SIMP.grouped} regels samengevoegd` : ''}</span></label>
      <label class="si-check"><input type="checkbox" id="si-excl" ${SIMP.opts.priceExcl ? 'checked' : ''}> Prijzen in het bestand zijn <b>exclusief</b> btw</label>
      <label class="inline">Duur als die ontbreekt <select id="si-dur">${[15, 20, 30, 45, 60].map((m) => `<option ${m === SIMP.opts.duration ? 'selected' : ''}>${m}</option>`).join('')}</select> min</label>
    </div>
    ${bad.length ? `<div class="msg err"><strong>${bad.length} ${bad.length === 1 ? 'regel wordt' : 'regels worden'} overgeslagen:</strong><br>${bad.slice(0, 8).map((i) => `${sheetLabel(i)}${i.label ? ` (${esc(i.label)})` : ''}: ${esc(i.errors.join(', '))}`).join('<br>')}${bad.length > 8 ? `<br>… en nog ${bad.length - 8}` : ''}</div>` : ''}
    ${warn.length ? `<div class="msg info"><strong>Even nakijken (${warn.length}):</strong> wordt wel geïmporteerd, maar controleer dit later bij Behandelingen.<br>${warn.slice(0, 6).map((i) => `${esc(i.label)}: ${esc(i.warnings.join(', '))}`).join('<br>')}${warn.length > 6 ? `<br>… en nog ${warn.length - 6}` : ''}</div>` : ''}
    <div id="si-preview"><div class="empty">Voorbeeld laden…</div></div>
    <div id="si-msg"></div>
    <div class="actions"><button class="btn ghost" onclick="closeModal()">Annuleren</button><button class="btn" id="si-go" disabled>Importeren</button></div>`, { wide: true });
  $('#si-template').onclick = downloadServiceTemplate;
  if ($('#si-sheet')) $('#si-sheet').onchange = (e) => { SIMP.sheet = Number(e.target.value); renderServiceImport(); };
  if ($('#si-all')) $('#si-all').onchange = (e) => { SIMP.opts.allSheets = e.target.checked; renderServiceImport(); };
  $('#si-group').onchange = (e) => { SIMP.opts.group = e.target.checked; renderServiceImport(); };
  $('#si-excl').onchange = (e) => { SIMP.opts.priceExcl = e.target.checked; renderServiceImport(); };
  $('#si-dur').onchange = (e) => { SIMP.opts.duration = Number(e.target.value); renderServiceImport(); };
  $$('[data-smap]').forEach((sel) => (sel.onchange = () => {
    if (sel.value === '') delete inf.map[sel.dataset.smap]; else inf.map[sel.dataset.smap] = Number(sel.value);
    inf.ok = inf.map.name !== undefined;
    renderServiceImport();
  }));
  $('#si-go').onclick = () => runServiceImport(ok);
  if (inf.map.name === undefined) { $('#si-preview').innerHTML = '<div class="msg err">Kies bij Kolommen welke kolom de naam van de behandeling bevat.</div>'; return; }
  previewServices(ok);
}

const svcPayload = (items) => items.map((i) => ({ row: i.row, ...i.data }));
async function previewServices(ok) {
  if (!ok.length) { $('#si-preview').innerHTML = '<div class="msg err">Geen behandelingen om te importeren.</div>'; return; }
  try {
    const r = await api('/api/admin/services/import', { method: 'POST', body: { rows: svcPayload(ok), dry_run: true } });
    const label = { new: 'nieuw', update: 'bijwerken', same: 'ongewijzigd' };
    const byKey = new Map(ok.map((i) => [i.label, i.data]));
    let cat = null;
    const lines = r.rows.map((x) => {
      const d = byKey.get(x.name) || {};
      const head = d.category !== cat ? `<tr class="pc-sec"><th colspan="5">${esc((cat = d.category) || 'Overig')}</th></tr>` : '';
      return `${head}<tr><td><span class="pill ${x.action === 'new' ? 'new' : x.action === 'update' ? 'upd' : 'same'}">${label[x.action]}</span></td>
        <td>${esc(d.variant ? `${d.name} · ${d.variant}` : x.name)}</td><td class="num">${d.duration_min ?? ''} min</td><td class="num">${d.price_cents !== undefined ? euro(d.price_cents) : ''}</td>
        <td class="meta-line">${x.action === 'update' ? esc(x.changes.join(', ')) : esc(x.note || '')}</td></tr>`;
    }).join('');
    $('#si-preview').innerHTML = `<h3>Voorbeeld</h3>
      <div class="imp-sum"><span class="pill new">${r.summary.created} nieuw</span><span class="pill upd">${r.summary.updated} bijwerken</span><span class="pill same">${r.summary.unchanged} ongewijzigd</span></div>
      <div class="imp-table"><table class="tbl">${lines}</table></div>
      <p class="meta-line">Bestaande behandelingen worden herkend aan de naam; hun prijs en duur worden bijgewerkt. Niets wordt verwijderd. Achteraf kun je de import met één klik terugdraaien.</p>`;
    const n = r.summary.created + r.summary.updated;
    $('#si-go').disabled = !n;
    $('#si-go').textContent = `Importeren (${n})`;
  } catch (e) { $('#si-preview').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
}

async function runServiceImport(ok) {
  $('#si-go').disabled = true;
  try {
    const r = await api('/api/admin/services/import', { method: 'POST', body: { rows: svcPayload(ok), file_name: SIMP.file?.name || '' } });
    await loadBoot();
    closeModal();
    const box = importBox('#svc-last-import');
    box.innerHTML = `<div class="msg ok last-import"><span>Behandelingen geïmporteerd: ${esc(importCounts(r.summary))}. Bekijk ze bij <a href="#" id="si-see">Behandelingen</a>. Klopt er iets niet?</span>
      <button class="btn small ghost" id="si-undo-last">Import terugdraaien</button><button class="iconbtn" id="si-hide" title="Sluiten">×</button></div>`;
    $('#si-hide').onclick = () => (box.innerHTML = '');
    $('#si-see').onclick = (e) => { e.preventDefault(); switchTab('behandelingen'); };
    $('#si-undo-last').onclick = () => undoServiceImport({ id: r.import_id, ...r.summary }, () => (box.innerHTML = ''));
  } catch (e) {
    $('#si-msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    $('#si-go').disabled = false;
  }
}

async function undoServiceImport(imp, done) {
  const what = [imp.created && `${imp.created} nieuwe behandelingen worden verwijderd`, imp.updated && `${imp.updated} bijgewerkte behandelingen krijgen hun oude prijs en duur terug`].filter(Boolean).join(' en ');
  if (!confirm(`Import terugdraaien?\n\n${what}.`)) return;
  try {
    const r = await api(`/api/admin/imports/${imp.id}/undo`, { method: 'POST' });
    await loadBoot();
    done?.();
    if (S.tab === 'behandelingen') renderServices();
    toast(`Import teruggedraaid${r.removed || r.restored ? `: ${[r.removed && `${r.removed} verwijderd`, r.restored && `${r.restored} hersteld`].filter(Boolean).join(', ')}` : ''}`);
    if (r.kept.length) alert(`Deze behandelingen zijn sinds de import al gebruikt in een afspraak of bon. Ze zijn uit de lijst gehaald, maar blijven in de geschiedenis bestaan:\n\n${r.kept.join('\n')}`);
  } catch (e) { alert(e.message); }
}

async function openServiceImportHistory() {
  let list;
  try { list = await api('/api/admin/imports?kind=services'); } catch (e) { return toast(e.message); }
  openModal('Imports van behandelingen', list.length ? `
    <p class="muted-txt" style="margin-top:0">Draai een import terug als er iets mis ging: nieuwe behandelingen worden verwijderd, bijgewerkte krijgen hun oude gegevens terug. Draai bij meerdere imports de nieuwste eerst terug.</p>
    <table class="tbl" id="si-history">${list.map((i) => `<tr class="${i.undone ? 'muted' : ''}">
      <td>${dmyTime(i.created_at)}</td><td>${esc(i.file_name || '')}<br><small class="muted-txt">${esc(importCounts(i))}</small></td>
      <td style="text-align:right">${i.undone ? '<span class="tag">teruggedraaid</span>' : `<button class="btn small ghost" data-siundo="${i.id}">Terugdraaien</button>`}</td></tr>`).join('')}</table>`
    : '<p class="muted-txt">Nog geen imports van behandelingen.</p>', { wide: true });
  $$('#si-history [data-siundo]').forEach((b) => (b.onclick = () => undoServiceImport(list.find((i) => i.id === Number(b.dataset.siundo)), openServiceImportHistory)));
}
$('#svc-import').onclick = goImport;
