// Instellingen in tabbladen: logo, online betalen (aanbetaling en betaalverzoek), categorieën en de export
// voor de boekhouder. De gewone velden laadt en bewaart admin.js (loadSettings / saveSettings).

const SET = { tab: 'salon', logo: undefined, bar: '' };
const BAR_DEFAULT = '#cdc5f6';
const BAR_PRESETS = ['#cdc5f6', '#f6c5d8', '#f9d3b4', '#f3e3a6', '#bfe6cf', '#b9e2ec', '#c3d6f7', '#e1e1ea', '#3b2a5e', '#23223a'];

function showSettingsTab(tab = SET.tab) {
  SET.tab = tab;
  $$('#set-tabs [data-set]').forEach((b) => b.classList.toggle('on', b.dataset.set === tab));
  $$('#settings-form .set-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== tab));
  // Categorieën en export hebben eigen knoppen; daar is Opslaan niet nodig
  $('#settings-form .set-save').classList.toggle('hidden', ['prijzen', 'import', 'export', 'accounts', 'beheer'].includes(tab));
  if (tab === 'accounts') renderAccounts();
  if (tab === 'privacy') renderPrivacy();
  if (tab === 'agenda') renderEmbedCodes();
  if (tab === 'klantenstop') renderIntakeStop();
  if (tab === 'berichten') { renderOwnMail(); renderMsgTabs(); }
  if (tab === 'beheer') { renderBackups(); renderAboInfo(); }
  if (tab === 'import') renderImportTab();
  if (tab === 'betalen') renderMollieKey();
  if (tab === 'export') initExport();
  if (tab === 'prijzen') { $('#set-prices').onclick = openPriceChange; renderPricesCard(); }
}

/** Na het laden van de instellingen: de extra velden vullen */
function fillSettingsExtra(s) {
  const f = $('#settings-form');
  $$('#set-tabs [data-set]').forEach((b) => (b.onclick = () => showSettingsTab(b.dataset.set)));
  SET.logo = undefined;
  drawLogo(s.logo);
  fillLook(s);
  fillIntakeStop(s);
  f.deposit_enabled.checked = !!s.deposit_enabled;
  f.deposit_who.value = s.deposit_who || 'new';
  f.deposit_type.value = s.deposit_type || 'fixed';
  f.deposit_minutes.value = s.deposit_minutes || 30;
  f.deposit_text.value = s.deposit_text || '';
  f.payment_request_subject.value = s.payment_request_subject || '';
  f.payment_request_template.value = s.payment_request_template || '';
  for (const k of ['iban', 'iban_name', 'invoice_footer', 'invoice_subject', 'invoice_template']) f[k].value = s[k] || '';
  f.invoice_due_days.value = s.invoice_due_days ?? 14;
  const depType = () => {
    const pct = f.deposit_type.value === 'percent';
    $('#dep-amount-lbl').textContent = pct ? 'Percentage (%)' : 'Bedrag (€)';
    f.deposit_value.value = pct ? String(s.deposit_percent ?? 25) : ((s.deposit_amount_cents ?? 1000) / 100).toFixed(2).replace('.', ',');
  };
  f.deposit_type.onchange = depType;
  depType();
  const ch = S.boot.channels || {};
  $('#pay-status').innerHTML = ch.mollie
    ? `Mollie is <strong>gekoppeld</strong>${ch.mollie_test ? ' in de <strong>testmodus</strong> (er wordt niet echt betaald)' : ''}. Klanten betalen met iDEAL, Bancontact, creditcard en meer.`
    : ch.demo ? '<strong>Demo:</strong> online betalen wordt hier nagebootst; op de betaalpagina kies je zelf of de betaling lukt. Op de echte server koppel je een Mollie-account (zie README, Online betalen met Mollie).'
    : 'Mollie is <strong>nog niet gekoppeld</strong>. Zonder koppeling worden er geen aanbetalingen gevraagd. Betaalverzoeken kun je wel sturen met een <strong>eigen betaallink</strong> uit je bank-app (bijvoorbeeld Rabo Smart Pay of Tikkie); die zet je zelf op betaald. Hoe je Mollie koppelt staat in de README (Online betalen met Mollie).';
  $('#logo-pick').onclick = () => $('#logo-file').click();
  $('#logo-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { SET.logo = await resizeLogo(file); drawLogo(SET.logo); toast('Logo gekozen; klik op Opslaan'); } catch (err) { toast(err.message); }
  };
  $('#logo-del').onclick = () => { SET.logo = ''; drawLogo(''); };
  showSettingsTab();
}

/** Uiterlijk: kleur van de menubalk kiezen; je ziet hem meteen, Opslaan bewaart hem */
function fillLook(s) {
  const set = (hex) => {
    SET.bar = hex;
    applyBarColor(hex);
    $('#look-color').value = hex || BAR_DEFAULT;
    $$('#look-sw button').forEach((b) => b.classList.toggle('on', b.dataset.c === (hex || BAR_DEFAULT)));
  };
  $('#look-prev').innerHTML = `${esc(s.salon_name)} ${$$('.topbar .tabs > [data-tab]').slice(0, 3).map((b, i) => `<span data-tab="${b.dataset.tab}" class="${i ? '' : 'on'}">${esc(b.textContent)}</span>`).join('')}`;
  $('#look-sw').innerHTML = BAR_PRESETS.map((c) => `<button type="button" data-c="${c}" style="--c:${c}" aria-label="${c}"></button>`).join('');
  $$('#look-sw button').forEach((b) => (b.onclick = () => set(b.dataset.c === BAR_DEFAULT ? '' : b.dataset.c)));
  $('#look-color').oninput = (e) => set(e.target.value);
  $('#look-reset').onclick = () => set('');
  set(/^#[0-9a-f]{6}$/i.test(s.bar_color || '') ? s.bar_color : '');
}

/** Bij opslaan: de extra velden meesturen */
function gatherSettingsExtra(f) {
  const pct = f.deposit_type.value === 'percent';
  const v = f.deposit_value.value.trim();
  return {
    ...(SET.logo !== undefined ? { logo: SET.logo } : {}),
    bar_color: SET.bar,
    deposit_enabled: f.deposit_enabled.checked, deposit_who: f.deposit_who.value, deposit_type: f.deposit_type.value,
    ...(pct ? { deposit_percent: Number(v.replace(',', '.')) } : { deposit_amount_cents: parseEuro(v) }),
    deposit_minutes: Number(f.deposit_minutes.value), deposit_text: f.deposit_text.value,
    payment_request_subject: f.payment_request_subject.value, payment_request_template: f.payment_request_template.value,
    iban: f.iban.value, iban_name: f.iban_name.value, invoice_due_days: Number(f.invoice_due_days.value), invoice_footer: f.invoice_footer.value,
    invoice_subject: f.invoice_subject.value, invoice_template: f.invoice_template.value,
    ...gatherIntakeStop(f),
  };
}

function drawLogo(src) {
  $('#logo-prev').innerHTML = src ? `<img src="${esc(src)}" alt="Logo">` : '<span class="meta-line">Geen logo</span>';
  $('#logo-del').classList.toggle('hidden', !src);
  $('#logo-pick').textContent = src ? 'Ander logo' : 'Logo kiezen';
}

/** Logo verkleinen tot max. 480×160 (PNG, zodat een transparante achtergrond blijft) */
function resizeLogo(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 480 / img.naturalWidth, 160 / img.naturalHeight);
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * k);
      cv.height = Math.round(img.naturalHeight * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      let out = cv.toDataURL('image/png');
      if (out.length > 380_000) out = cv.toDataURL('image/jpeg', 0.85);
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Dit is geen afbeelding')); };
    img.src = url;
  });
}


// ---------- Export voor de boekhouder ----------
function initExport() {
  const t = parseDate(S.boot.today);
  const iso = (y, m, d) => fmtISO(new Date(y, m, d));
  const y = t.getFullYear(), mo = t.getMonth(), q = Math.floor(mo / 3);
  const ranges = [
    ['Vorige maand', iso(y, mo - 1, 1), iso(y, mo, 0)],
    ['Deze maand', iso(y, mo, 1), iso(y, mo + 1, 0)],
    ['Vorig kwartaal', iso(y, q * 3 - 3, 1), iso(y, q * 3, 0)],
    ['Dit kwartaal', iso(y, q * 3, 1), iso(y, q * 3 + 3, 0)],
    ['Vorig jaar', iso(y - 1, 0, 1), iso(y - 1, 11, 31)],
    ['Dit jaar', iso(y, 0, 1), iso(y, 11, 31)],
  ];
  $('#exp-chips').innerHTML = ranges.map(([l, a, b], i) => `<button type="button" data-a="${a}" data-b="${b}" class="${i === 0 && !$('#exp-from').value ? 'on' : ''}">${l}</button>`).join('');
  if (!$('#exp-from').value) { $('#exp-from').value = ranges[0][1]; $('#exp-to').value = ranges[0][2]; }
  const sum = debounce(async () => {
    try {
      const r = await api(`/api/admin/export?from=${$('#exp-from').value}&to=${$('#exp-to').value}`);
      const tot = r.sales.reduce((s, x) => s + x.total_cents, 0);
      $('#exp-sum').innerHTML = `${r.sales.length} bon${r.sales.length === 1 ? '' : 'nen'} · omzet ${euro(tot)} incl. btw${r.vat.map((v) => ` · btw ${v.rate}%: ${euro(v.vat_cents)}`).join('')}${r.invoices?.length ? `<br>${r.invoices.length} factu${r.invoices.length === 1 ? 'ur' : 'ren'} · ${euro(r.invoices.reduce((s, x) => s + x.total_cents, 0))} incl. btw (eigen tabblad in Excel)` : ''}`;
    } catch (e) { $('#exp-sum').textContent = e.message; }
  }, 200);
  $$('#exp-chips button').forEach((b) => (b.onclick = () => {
    $('#exp-from').value = b.dataset.a; $('#exp-to').value = b.dataset.b;
    $$('#exp-chips button').forEach((x) => x.classList.toggle('on', x === b));
    sum();
  }));
  $('#exp-from').onchange = $('#exp-to').onchange = () => { $$('#exp-chips button').forEach((x) => x.classList.remove('on')); sum(); };
  $('#exp-xlsx').onclick = () => downloadExport('xlsx');
  $('#exp-csv').onclick = () => downloadExport('csv');
  sum();
}

const cents = (c) => (c == null ? null : Math.round(c) / 100);

async function downloadExport(kind) {
  const from = $('#exp-from').value, to = $('#exp-to').value;
  let r;
  try { r = await api(`/api/admin/export?from=${from}&to=${to}`); } catch (e) { return toast(e.message); }
  const rates = [...new Set(r.sales.flatMap((x) => x.vat.map((v) => v.rate)))].sort((a, b) => a - b);
  const methods = [...new Set(r.sales.flatMap((x) => Object.keys(x.payments)))];
  const mName = (m) => r.methods[m] || m;
  const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
  // Bonnen
  const salesRows = [['Bonnummer', 'Datum', 'Tijd', 'Klant', 'Totaal incl. btw', 'Excl. btw', ...rates.map((x) => `Btw ${x}%`), 'Korting', 'Fooi',
    'Cadeaubonnen verkocht', ...methods.map((m) => `Betaald ${mName(m)}`), 'Creditbon van', 'Reden']];
  for (const x of r.sales) {
    salesRows.push([x.number, dmy(x.date), x.time, x.customer, cents(x.total_cents), cents(x.net_cents),
      ...rates.map((rt) => cents(x.vat.find((v) => v.rate === rt)?.vat_cents || 0)), cents(x.discount_cents), cents(x.tip_cents),
      cents(x.giftcards_sold_cents), ...methods.map((m) => cents(x.payments[m] || 0)), x.credit_of, x.reason]);
  }
  if (kind === 'csv') {
    const csv = salesRows.map((row) => row.map((v) => (typeof v === 'number' ? String(v).replace('.', ',') : `"${String(v ?? '').replace(/"/g, '""')}"`)).join(';')).join('\r\n');
    return saveBlob(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), `bonnen ${from} tm ${to}.csv`);
  }
  const money = '#,##0.00';
  const sheets = [];
  // Overzicht
  const tot = (f) => r.sales.reduce((s, x) => s + f(x), 0);
  const ov = [[`${r.salon}: export ${dmy(from)} t/m ${dmy(to)}`, ''], ['', ''],
    ['Aantal bonnen', r.sales.length], ['Omzet incl. btw', cents(tot((x) => x.total_cents))], ['Omzet excl. btw', cents(tot((x) => x.net_cents))],
    ...r.vat.map((v) => [`Btw ${v.rate}% (over ${euro(v.gross_cents)} incl.)`, cents(v.vat_cents)]),
    ['Korting gegeven', cents(tot((x) => x.discount_cents))], ['Fooi (geen omzet)', cents(tot((x) => x.tip_cents))],
    ['Cadeaubonnen verkocht (btw bij inwisselen)', cents(tot((x) => x.giftcards_sold_cents))], ['', ''],
    ['Ontvangen per betaalwijze', ''], ...methods.map((m) => [mName(m), cents(tot((x) => x.payments[m] || 0))])];
  sheets.push({ name: 'Overzicht', rows: ov, widths: [44, 16], numFmt: [null, money] });
  sheets.push({ name: 'Bonnen', rows: salesRows, widths: [14, 11, 7, 24, 14, 12, ...rates.map(() => 11), 10, 9, 14, ...methods.map(() => 14), 14, 24],
    numFmt: [null, null, null, null, money, money, ...rates.map(() => money), money, money, money, ...methods.map(() => money), null, null] });
  const lineRows = [['Bonnummer', 'Datum', 'Soort', 'Omschrijving', 'Aantal', 'Stukprijs incl.', 'Korting', 'Totaal incl.', 'Btw %', 'Medewerker']];
  for (const l of r.lines) lineRows.push([l.number, dmy(l.date), l.kind, l.description, l.qty, cents(l.unit_price_cents), cents(l.discount_cents), cents(l.total_cents), l.vat_rate, l.staff]);
  sheets.push({ name: 'Bonregels', rows: lineRows, widths: [14, 11, 12, 36, 8, 13, 10, 12, 7, 16], numFmt: [null, null, null, null, null, money, money, money, null, null] });
  const dayRows = [['Datum', 'Bonnen', 'Omzet incl. btw', ...rates.flatMap((x) => [`Excl. ${x}%`, `Btw ${x}%`]), 'Fooi', 'Cadeaubonnen verkocht', ...methods.map(mName)]];
  for (const d of r.days) {
    dayRows.push([dmy(d.date), d.count, cents(d.total_cents), ...rates.flatMap((x) => [cents(d.vat[x]?.net_cents || 0), cents(d.vat[x]?.vat_cents || 0)]),
      cents(d.tip_cents), cents(d.giftcards_sold_cents), ...methods.map((m) => cents(d.payments[m] || 0))]);
  }
  sheets.push({ name: 'Per dag', rows: dayRows, widths: [11, 8, 14, ...rates.flatMap(() => [11, 10]), 9, 14, ...methods.map(() => 13)],
    numFmt: [null, null, money, ...rates.flatMap(() => [money, money]), money, money, ...methods.map(() => money)] });
  const clRows = [['Datum', 'Wisselgeld', 'Kas verwacht', 'Kas geteld', 'Verschil kas', 'Pin verwacht', 'Pin volgens automaat', 'Verschil pin', 'Notitie']];
  for (const c of r.closings) {
    clRows.push([dmy(c.date), cents(c.float_cents), cents(c.expected_cash_cents), cents(c.counted_cash_cents), cents(c.counted_cash_cents - c.expected_cash_cents),
      cents(c.expected_pin_cents), cents(c.counted_pin_cents), c.counted_pin_cents == null ? null : cents(c.counted_pin_cents - c.expected_pin_cents), c.notes]);
  }
  const INV_ST = { open: 'open', paid: 'betaald', credited: 'gecrediteerd' };
  const INV_PM = { bank: 'bank', pin: 'pin', cash: 'contant', online: 'online', link: 'betaallink' };
  const invRates = [...new Set((r.invoices || []).flatMap((x) => x.vat.map((v) => v.rate)))].sort((a, b) => a - b);
  const invRows = [['Factuurnummer', 'Datum', 'Vervaldatum', 'Klant', 'Totaal incl. btw', 'Excl. btw', ...invRates.map((x) => `Btw ${x}%`), 'Status', 'Betaald op', 'Betaald via', 'Creditfactuur van']];
  for (const x of r.invoices || []) {
    invRows.push([x.number, dmy(x.date), dmy(x.due_date), x.customer, cents(x.total_cents), cents(x.net_cents), ...invRates.map((rt) => cents(x.vat.find((v) => v.rate === rt)?.vat_cents || 0)),
      INV_ST[x.status] || x.status, x.paid_at ? dmy(x.paid_at) : '', INV_PM[x.paid_method] || '', x.credit_of || '']);
  }
  if ((r.invoices || []).length) sheets.push({ name: 'Facturen', rows: invRows, widths: [14, 11, 11, 28, 14, 12, ...invRates.map(() => 11), 12, 11, 12, 16],
    numFmt: [null, null, null, null, money, money, ...invRates.map(() => money), null, null, null, null] });
  sheets.push({ name: 'Dagafsluitingen', rows: clRows, widths: [11, 11, 12, 11, 11, 12, 18, 11, 30], numFmt: [null, money, money, money, money, money, money, money, null] });
  const data = window.XLSXLite.writeXlsxBook(sheets);
  saveBlob(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${r.salon} export ${from} tm ${to}.xlsx`);
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Inbouwcodes voor de website van de salon (embed.js) */
function renderEmbedCodes() {
  const base = new URL('..', location.href).href;
  const src = `${base}embed.js`;
  const codes = [
    ['Boekingspagina in je site', 'Op de plek waar je de code zet', `<script src="${src}" async></script>`],
    ['Knop rechtsonder', 'Op elke pagina; opent het boeken in een venster', `<script src="${src}" data-button="Afspraak maken" async></script>`],
    ['Mijn afspraken', 'Klanten zien, verzetten of annuleren hun afspraken', `<script src="${src}" data-page="mijn-afspraken" async></script>`],
    ['Gewone link', 'Bijvoorbeeld onder een knop of in je Instagram-bio', base],
  ];
  $('#embed-codes').innerHTML = codes.map(([t, sub, code], i) => `
    <div class="embed-code"><div><strong>${esc(t)}</strong> <span class="meta-line">${esc(sub)}</span></div>
      <div class="copy-row"><input readonly value="${esc(code)}" id="emb-${i}"><button type="button" class="btn small" data-copy="emb-${i}">Kopiëren</button></div></div>`).join('')
    + `<p class="meta-line">Meer opties (licht of donker, Engels, kleur van de knop): <code>data-theme="light"</code>, <code>data-lang="en"</code>, <code>data-color="#9c5f4a"</code>. Zie de README.</p>`;
  $$('#embed-codes [data-copy]').forEach((b) => (b.onclick = async () => {
    const inp = $('#' + b.dataset.copy);
    inp.select();
    try { await navigator.clipboard.writeText(inp.value); } catch { document.execCommand('copy'); }
    toast('Gekopieerd');
  }));
}

/** Berichten: elk bericht een eigen tabblad, zodat je er één tegelijk ziet (alle velden blijven in het formulier) */
const MSG_LABELS = { 'eigen-mail': 'Eigen e-mailadres', bevestiging: 'Bevestiging', verplaatst: 'Verplaatst', 'mijn-afspraken': 'Mijn afspraken', 'herinnering-mail': 'Herinnering e-mail', 'herinnering-wa': 'Herinnering WhatsApp', gemist: 'Gemiste afspraak', noshow: 'No-show', uitloop: 'Uitloop', overzicht: 'Afsprakenoverzicht', mailing: 'Mailing' };
function renderMsgTabs() {
  const nav = $('#msg-tabs');
  if (!nav) return;
  let cur = 'bevestiging';
  try { cur = sessionStorage.getItem('msg-tab') || cur; } catch { /* */ }
  const secs = $$('#settings-form .msg-sec');
  if (!secs.some((x) => x.dataset.msg === cur)) cur = secs[0].dataset.msg;
  nav.innerHTML = secs.map((x) => `<button type="button" data-msg="${x.dataset.msg}">${esc(MSG_LABELS[x.dataset.msg] || $('h3', x)?.textContent || x.dataset.msg)}</button>`).join('');
  const show = (k) => {
    cur = k;
    try { sessionStorage.setItem('msg-tab', k); } catch { /* */ }
    $$('button', nav).forEach((b) => b.classList.toggle('on', b.dataset.msg === k));
    secs.forEach((x) => x.classList.toggle('hidden', x.dataset.msg !== k));
    $('#msg-help').classList.toggle('hidden', k === 'eigen-mail');
  };
  $$('button', nav).forEach((b) => (b.onclick = () => show(b.dataset.msg)));
  show(cur);
}
