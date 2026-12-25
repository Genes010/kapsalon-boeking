// Kassa: afrekenen, bonnen, dagafsluiting, cadeaubonnen en producten.
// Gebruikt helpers uit common.js en admin.js (S, api, openModal, toast, ...).
const K = {
  sub: 'verkoop',
  cat: 'service',
  ticket: null,
};

const newTicket = () => ({ customer: null, appts: [], lines: [], discount: { type: 'eur', value: 0 }, tip: 0, tip_staff_id: null, payments: [] });
K.ticket = newTicket();

const parseEuro = (s) => {
  const n = Number(String(s ?? '').trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
const euroInput = (c) => (c / 100).toFixed(2).replace('.', ',');
const METHODS = { cash: 'Contant', pin: 'Pin', giftcard: 'Cadeaubon', online: 'Online betaald' };

function bindKassa() {
  $$('#kassa-seg [data-sub]').forEach((b) => (b.onclick = () => showKassaSub(b.dataset.sub)));
  $('#sales-from').onchange = $('#sales-to').onchange = loadSales;
  $('#report-date').onchange = loadReport;
  $('#gc-q').oninput = debounce(loadGiftcards, 200);
  bindProducts();
}

function showKassa() {
  showKassaSub(K.sub);
}

function showKassaSub(sub) {
  K.sub = sub;
  $$('#kassa-seg [data-sub]').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $$('[data-kassa]').forEach((v) => v.classList.toggle('hidden', v.dataset.kassa !== sub));
  if (sub === 'verkoop') renderPOS();
  if (sub === 'bonnen') {
    if (!$('#sales-from').value) $('#sales-from').value = $('#sales-to').value = S.boot.today;
    loadSales();
  }
  if (sub === 'dag') {
    if (!$('#report-date').value) $('#report-date').value = S.boot.today;
    loadReport();
  }
  if (sub === 'cadeaubonnen') loadGiftcards();
  if (sub === 'facturen') loadInvoices();
}

/** Afspraak afrekenen: vanuit de agenda naar de kassa */
function checkoutAppointment(a) {
  closeModal();
  const svc = S.boot.services.find((s) => s.id === a.service_id);
  obSave(K.ticket); // de bon die openstond blijft bewaard bij de open bonnen
  // Staat deze afspraak al op een open bon (bv. op een ander apparaat begonnen)? Dan die bon
  const open = obWithAppt(a.id);
  if (open) { obAdopt(open); K.sub = 'verkoop'; switchTab('kassa'); return; }
  K.ticket = newTicket();
  if (a.customer_id) K.ticket.customer = { id: a.customer_id, name: a.customer_name, email: a.email, phone: a.phone };
  addApptToTicket(a, svc);
  K.sub = 'verkoop';
  switchTab('kassa');
}

/** Afspraak op de bon zetten, met de behandeling als regel (ook een tweede klant: samen afrekenen) */
function addApptToTicket(a, svc = S.boot.services.find((s) => s.id === a.service_id)) {
  const t = K.ticket;
  if (t.appts.some((x) => x.id === a.id)) return;
  t.appts.push({ id: a.id, date: a.date, start: a.start, start_min: a.start_min, customer_id: a.customer_id, customer_name: a.customer_name || '', label: `${a.service_name || 'Afspraak'} · ${a.start} · ${a.staff_name}` });
  if (svc) t.lines.push({ ...lineFrom('service', svc, a.staff_id), appointment_id: a.id });
  t.payments = [];
}

function removeApptFromTicket(id) {
  const t = K.ticket;
  t.appts = t.appts.filter((x) => x.id !== id);
  t.lines = t.lines.filter((l) => l.appointment_id !== id);
  t.payments = [];
  renderTicket();
}

/** Andere afspraken van die dag die nog niet betaald zijn (om samen af te rekenen) */
async function openApptPicker(auto) {
  const t = K.ticket;
  const date = t.appts[0]?.date || S.boot.today;
  const box = $('#tk-appt-pick');
  if (!box) return;
  let rows;
  try { rows = (await api(`/api/admin/calendar?from=${date}&days=1`)).appointments; } catch { return; }
  const ref = t.appts[0]?.start_min ?? null;
  rows = rows.filter((a) => a.status === 'booked' && !a.sale_id && a.customer_id && !t.appts.some((x) => x.id === a.id));
  // Bij automatisch voorstellen: alleen afspraken rond dezelfde tijd (zelfde of opvolgend)
  if (auto) rows = rows.filter((a) => ref !== null && Math.abs(a.start_min - ref) <= 90);
  rows.sort((x, y) => (ref === null ? x.start_min - y.start_min : Math.abs(x.start_min - ref) - Math.abs(y.start_min - ref)));
  if (!rows.length) { box.innerHTML = auto ? '' : '<div class="meta-line">Geen andere openstaande afspraken op deze dag.</div>'; return; }
  box.innerHTML = `<div class="meta-line" style="margin:.3rem 0">${auto ? 'Samen afrekenen met:' : `Openstaande afspraken ${date === S.boot.today ? 'vandaag' : longDate(date)}:`}</div>
    <div class="chips">${rows.slice(0, auto ? 4 : 30).map((a) => `<button class="chip" data-addappt="${a.id}">+ ${esc(a.customer_name)} · ${a.start}${a.service_name ? ` · ${esc(a.service_name)}` : ''}</button>`).join('')}</div>`;
  $$('[data-addappt]', box).forEach((b) => (b.onclick = () => {
    addApptToTicket(rows.find((a) => a.id === Number(b.dataset.addappt)));
    renderTicket();
  }));
}

function lineFrom(kind, item, staffId) {
  return {
    kind, ref_id: item.id, description: item.name, qty: 1,
    unit_price_cents: item.price_cents, discount_cents: 0,
    vat_rate: item.vat_rate, staff_id: staffId ?? null, appointment_id: null,
  };
}

/** Korting invoeren als bedrag ('5' of '5,00') of als percentage ('10%') van het regelbedrag */
function parseDiscount(raw, gross) {
  const s = String(raw || '').trim();
  if (!s) return 0;
  if (s.includes('%')) {
    const pct = Number(s.replace(/%/g, '').trim().replace(',', '.'));
    return Number.isFinite(pct) ? Math.round((gross * Math.min(100, Math.max(0, pct))) / 100) : NaN;
  }
  return parseEuro(s);
}

// ---------- Afrekenen ----------
function ticketTotals(t = K.ticket) {
  let base = 0, sub = 0;
  for (const l of t.lines) {
    const net = Math.max(0, l.qty * l.unit_price_cents - (l.discount_cents || 0));
    sub += net;
    if (l.kind !== 'giftcard') base += net;
  }
  const d = t.discount.type === 'pct' ? Math.round((base * (Number(t.discount.value) || 0)) / 100) : t.discount.value || 0;
  const discount = Math.max(0, Math.min(d, base));
  const total = sub - discount;
  const tip = total >= 0 ? t.tip || 0 : 0;
  const paid = t.payments.reduce((s, p) => s + (p.amount_cents || 0), 0);
  return { sub, discount, total, tip, due: total + tip, paid, rest: total + tip - paid };
}

function renderPOS() {
  renderCatalog();
  renderTicket();
}

function renderCatalog() {
  const box = $('#pos-catalog');
  // Zoekveld en knoppen één keer opbouwen en laten staan: alleen de lijst eronder wordt ververst.
  // (Het zoekveld opnieuw opbouwen haalt de cursor eruit, op tablets ook het toetsenbord.)
  if (!$('#pos-q', box)) {
    box.innerHTML = `
    <div class="pos-qrow"><input id="pos-q" class="search" placeholder="Zoeken of barcode scannen" autocomplete="off">
    <button type="button" class="btn" id="pos-scan" title="Barcode scannen met de camera">📷 Scan product</button></div>
    <div class="seg" style="margin:.6rem 0">
      <button data-cat="service" class="${K.cat === 'service' ? 'on' : ''}">Behandelingen</button>
      <button data-cat="product" class="${K.cat === 'product' ? 'on' : ''}">Producten</button>
      <button data-cat="other" class="${K.cat === 'other' ? 'on' : ''}">Cadeaubon / overig</button>
    </div><div class="pos-scroll"></div>`;
    const qi = $('#pos-q', box);
    $('#pos-scan', box).onclick = () => openScanner();
    qi.oninput = debounce(renderCatalog, 150);
    qi.onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      // Barcodescanner: exacte barcode toevoegen
      const p = S.boot.products.find((x) => x.barcode && x.barcode === qi.value.trim() && !x.consumable);
      if (p) { addLine(lineFrom('product', p)); qi.value = ''; qi.dispatchEvent(new Event('input')); renderCatalog(); }
    };
    $$('[data-cat]', box).forEach((b) => (b.onclick = () => { K.cat = b.dataset.cat; renderCatalog(); }));
  }
  $$('[data-cat]', box).forEach((b) => b.classList.toggle('on', b.dataset.cat === K.cat));
  const q = ($('#pos-q', box).value || '').trim().toLowerCase();
  let body = '';
  if (K.cat === 'other') {
    body = `<div class="pos-other">
      <h3>Cadeaubon verkopen</h3>
      <div class="row-inline"><input id="gc-amount" placeholder="Bedrag, bv. 25,00" inputmode="decimal">
        <button class="btn small" id="gc-add">Toevoegen</button></div>
      <div class="chips">${[2500, 5000, 7500, 10000].map((c) => `<button class="chip" data-gc="${c}">${euro(c)}</button>`).join('')}</div>
      <h3 style="margin-top:1.25rem">Vrije regel</h3>
      <input id="free-desc" placeholder="Omschrijving">
      <div class="row-inline" style="margin-top:.5rem"><input id="free-price" placeholder="Prijs" inputmode="decimal">
        <select id="free-vat" style="width:auto"><option value="21">21% btw</option><option value="9">9% btw</option><option value="0">0% btw</option></select>
        <button class="btn small" id="free-add">Toevoegen</button></div>
    </div>`;
  } else {
    const list = (K.cat === 'service' ? S.boot.services : S.boot.products)
      .filter((x) => x.active && !x.variant_count && !x.consumable)
      .filter((x) => !q || x.name.toLowerCase().includes(q) || (x.barcode && x.barcode === q) || (x.sku && x.sku.toLowerCase() === q) || x.category.toLowerCase().includes(q));
    const groups = {};
    for (const x of list) (groups[x.category] ||= []).push(x);
    body = Object.entries(groups).map(([cat, items]) => `<div class="cat">${esc(cat)}</div><div class="tiles">${items.map((x) => `
      <button class="tile" data-add="${x.id}">
        <span class="tile-name">${esc(x.name)}${x.size ? ` <small>${esc(x.size)}</small>` : ''}</span>
        <span class="tile-price">${euro(x.price_cents)}</span>
        ${K.cat === 'product' ? `<span class="tile-sub ${x.stock <= 2 ? 'low' : ''}">voorraad ${x.stock}</span>` : `<span class="tile-sub">${duration(x.duration_min)}</span>`}
      </button>`).join('')}</div>`).join('') || '<div class="empty">Niets gevonden.</div>';
  }
  $('.pos-scroll', box).innerHTML = body;
  $$('[data-add]', box).forEach((b) => (b.onclick = () => {
    const id = Number(b.dataset.add);
    if (K.cat === 'service') {
      const s = S.boot.services.find((x) => x.id === id);
      addLine(lineFrom('service', s, defaultStaffForLine()));
    } else {
      addLine(lineFrom('product', S.boot.products.find((x) => x.id === id), defaultStaffForLine()));
    }
  }));
  const addGift = (cents) => {
    if (!(cents >= 500)) return toast('Een cadeaubon is minimaal € 5');
    addLine({ kind: 'giftcard', ref_id: null, description: 'Cadeaubon', qty: 1, unit_price_cents: cents, discount_cents: 0, vat_rate: 0, staff_id: null });
  };
  $('#gc-add')?.addEventListener('click', () => addGift(parseEuro($('#gc-amount').value)));
  $$('[data-gc]', box).forEach((b) => (b.onclick = () => addGift(Number(b.dataset.gc))));
  $('#free-add')?.addEventListener('click', () => {
    const desc = $('#free-desc').value.trim(), price = parseEuro($('#free-price').value);
    if (!desc || !(price >= 0)) return toast('Vul omschrijving en prijs in');
    addLine({ kind: 'custom', ref_id: null, description: desc, qty: 1, unit_price_cents: price, discount_cents: 0, vat_rate: Number($('#free-vat').value), staff_id: defaultStaffForLine() });
    $('#free-desc').value = $('#free-price').value = '';
  });
}

function defaultStaffForLine() {
  const withStaff = K.ticket.lines.find((l) => l.staff_id);
  return withStaff ? withStaff.staff_id : null;
}

function addLine(line) {
  const t = K.ticket;
  const same = t.lines.find((l) => l.kind === 'product' && line.kind === 'product' && l.ref_id === line.ref_id);
  if (same) same.qty++;
  else t.lines.push(line);
  t.payments = [];
  renderTicket();
}

function renderTicket() {
  const t = K.ticket;
  const tot = ticketTotals();
  const staffOpts = (sel) => `<option value="">—</option>` + S.boot.staff.filter((s) => s.active || s.id === sel)
    .map((s) => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('');

  $('#pos-ticket').innerHTML = `
    <div class="tk-cust" id="tk-cust"></div>
    ${t.appts.map((a) => `<div class="tk-appt">Afspraak${a.customer_id && a.customer_id !== t.customer?.id ? ` <strong>${esc(a.customer_name)}</strong>` : ''}: ${esc(a.label)} <button class="linkish" data-unlink="${a.id}">verwijderen</button></div>`).join('')}
    ${planSourceFromTicket(t) ? planButtonsHtml('tk-plan') : ''}
    <div class="tk-appt-add"><button class="linkish" id="tk-appt-btn">+ Afspraak toevoegen (samen afrekenen)</button><div id="tk-appt-pick"></div></div>
    <div class="tk-lines">
      ${t.lines.length ? t.lines.map((l, i) => `
        <div class="tk-line" data-i="${i}">
          <div class="tk-desc"><strong>${esc(l.description)}</strong>${l.appointment_id && t.appts.length > 1 ? `<span class="tk-who">${esc((t.appts.find((a) => a.id === l.appointment_id)?.customer_name || '').split(' ')[0])}</span>` : ''}
            <span class="tk-vat">${l.kind === 'giftcard' ? 'geen btw' : `${l.vat_rate}% btw`}</span>
            ${l.kind !== 'giftcard' ? `<select class="tk-staff" title="Medewerker">${staffOpts(l.staff_id)}</select>` : ''}
          </div>
          <div class="tk-qty">${l.kind === 'giftcard' ? '' : `<button class="iconbtn sm" data-q="-1">−</button><span>${l.qty}</span><button class="iconbtn sm" data-q="1">+</button>`}</div>
          <input class="tk-price" value="${euroInput(l.unit_price_cents)}" inputmode="decimal" title="Prijs per stuk">
          <input class="tk-disc" value="${l.discount_cents ? euroInput(l.discount_cents) : ''}" placeholder="korting" title="Korting op deze regel: bedrag (5,00) of percentage (10%)" ${l.kind === 'giftcard' ? 'disabled' : ''}>
          <div class="tk-sum">${euro(l.qty * l.unit_price_cents - (l.discount_cents || 0))}</div>
          <button class="iconbtn sm tk-del" title="Verwijderen">×</button>
        </div>`).join('') : '<div class="empty" style="padding:1rem 0">Kies links een behandeling of product.</div>'}
    </div>
    <div class="tk-totals">
      <div class="row-inline"><span class="grow">Korting op bon</span>
        <input id="tk-disc" value="${t.discount.value ? (t.discount.type === 'pct' ? t.discount.value : euroInput(t.discount.value)) : ''}" placeholder="0" inputmode="decimal" style="width:90px;text-align:right">
        <select id="tk-disc-type" style="width:auto"><option value="eur" ${t.discount.type === 'eur' ? 'selected' : ''}>€</option><option value="pct" ${t.discount.type === 'pct' ? 'selected' : ''}>%</option></select></div>
      <div class="chips tk-disc-chips">${[5, 10, 15, 20, 25].map((p) => `<button class="chip ${t.discount.type === 'pct' && Number(t.discount.value) === p ? 'on' : ''}" data-pct="${p}">${p}%</button>`).join('')}${t.discount.value ? '<button class="chip" data-pct="0">geen korting</button>' : ''}</div>
      ${tot.discount ? `<div class="row-inline"><span class="grow">Subtotaal</span><span>${euro(tot.sub)}</span></div><div class="row-inline"><span class="grow">Korting${t.discount.type === 'pct' ? ` ${t.discount.value}%` : ''}</span><span>−${euro(tot.discount)}</span></div>` : ''}
      <div class="row-inline tk-total"><span class="grow">Totaal</span><span>${euro(tot.total)}</span></div>
      <div class="tk-tip">
        <div class="row-inline"><span class="grow">Fooi <small class="muted-txt">(geen omzet, geen btw)</small></span>
          <input id="tk-tip" value="${t.tip ? euroInput(t.tip) : ''}" placeholder="0,00" inputmode="decimal" style="width:90px;text-align:right" ${tot.total < 0 ? 'disabled' : ''}></div>
        <div class="row-inline" style="flex-wrap:wrap">
          <div class="chips grow">${[100, 200, 500].map((c) => `<button class="chip" data-tip="${c}">+${euro(c)}</button>`).join('')}${tot.total > 0 && tot.total % 500 ? `<button class="chip" data-tipround="1" title="Afronden naar ${euro(Math.ceil(tot.total / 500) * 500)}">afronden</button>` : ''}${t.tip ? '<button class="chip" data-tip="0">geen</button>' : ''}</div>
          ${t.tip ? `<select id="tk-tip-staff" style="width:auto" title="Voor wie is de fooi?"><option value="">Hele salon</option>${S.boot.staff.filter((s) => s.active || s.id === t.tip_staff_id).map((s) => `<option value="${s.id}" ${s.id === t.tip_staff_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}
        </div>
        ${t.tip ? `<div class="row-inline tk-total"><span class="grow">Te betalen</span><span>${euro(tot.due)}</span></div>` : ''}
      </div>
    </div>
    <div class="tk-pay">
      <div class="pay-btns">
        <button class="btn ghost" data-pay="pin" ${!t.lines.length ? 'disabled' : ''}>Pin</button>
        <button class="btn ghost" data-pay="cash" ${!t.lines.length ? 'disabled' : ''}>Contant</button>
        <button class="btn ghost" data-pay="giftcard" ${!t.lines.length ? 'disabled' : ''}>Cadeaubon</button>
        ${onlinePayButtons()}
      </div>
      ${t.payments.map((p, i) => `<div class="pay-row" data-p="${i}">
        <span class="grow">${METHODS[p.method]}${p.code ? ` <code>${esc(p.code)}</code>` : ''}${p.label ? ` <small>(${esc(p.label)})</small>` : ''}</span>
        ${p.method === 'cash' ? [500, 1000, 2000, 5000, 10000].filter((c) => c > tot.due - (tot.paid - p.amount_cents)).slice(0, 3).map((c) => `<button class="chip" data-cash="${c}">${euro(c)}</button>`).join('') : ''}
        <input class="pay-amt" value="${euroInput(p.amount_cents)}" inputmode="decimal" style="width:100px;text-align:right" ${p.method === 'online' ? 'disabled title="Een online betaling verreken je in één keer"' : ''}>
        <button class="iconbtn sm pay-del">×</button></div>`).join('')}
      <div class="row-inline pay-rest ${tot.rest < 0 ? 'change' : tot.rest > 0 ? 'due' : 'ok'}">
        <span class="grow">${tot.rest < 0 ? 'Wisselgeld' : tot.rest > 0 ? 'Nog te betalen' : 'Betaald'}</span><strong>${euro(Math.abs(tot.rest))}</strong></div>
      <div id="tk-msg"></div>
      <div class="actions">
        <button class="btn ghost" id="tk-clear">Leegmaken</button>
        <button class="btn" id="tk-pay" ${!t.lines.length || tot.rest > 0 ? 'disabled' : ''}>Afrekenen</button>
      </div>
    </div>`;

  renderTicketCustomer();
  const root = $('#pos-ticket');
  wirePlanButtons($('#tk-plan', root), planSourceFromTicket(t));
  $$('[data-unlink]', root).forEach((b) => (b.onclick = () => removeApptFromTicket(Number(b.dataset.unlink))));
  $('#tk-appt-btn').onclick = () => openApptPicker(false);
  if (t.appts.length === 1 && !t.autoPicked) { t.autoPicked = true; openApptPicker(true); }
  $$('.tk-line', root).forEach((row) => {
    const l = t.lines[Number(row.dataset.i)];
    $$('[data-q]', row).forEach((b) => (b.onclick = () => { l.qty = Math.max(1, l.qty + Number(b.dataset.q)); t.payments = []; renderTicket(); }));
    $('.tk-del', row).onclick = () => { t.lines.splice(Number(row.dataset.i), 1); t.payments = []; renderTicket(); };
    $('.tk-price', row).onchange = (e) => { const v = parseEuro(e.target.value); if (v >= 0) l.unit_price_cents = v; t.payments = []; renderTicket(); };
    $('.tk-disc', row).onchange = (e) => { const v = parseDiscount(e.target.value, l.qty * l.unit_price_cents); if (v >= 0) l.discount_cents = Math.min(v, l.qty * l.unit_price_cents); else toast('Vul een bedrag (5,00) of percentage (10%) in'); t.payments = []; renderTicket(); };
    const st = $('.tk-staff', row);
    if (st) st.onchange = () => { l.staff_id = st.value ? Number(st.value) : null; };
  });
  $('#tk-disc').onchange = (e) => {
    let raw = e.target.value.trim();
    // "40%" getypt terwijl € gekozen is: dan is het een percentage
    if (raw.includes('%')) { t.discount.type = 'pct'; raw = raw.replace(/%/g, '').trim(); }
    t.discount.value = !raw ? 0 : t.discount.type === 'pct' ? Math.min(100, Math.max(0, Number(raw.replace(',', '.')) || 0)) : Math.max(0, parseEuro(raw) || 0);
    t.payments = [];
    renderTicket();
  };
  $('#tk-disc-type').onchange = (e) => { t.discount = { type: e.target.value, value: 0 }; t.payments = []; renderTicket(); };
  $$('[data-pct]', root).forEach((b) => (b.onclick = () => { t.discount = { type: 'pct', value: Number(b.dataset.pct) }; t.payments = []; renderTicket(); }));
  const setTip = (c) => {
    t.tip = Math.max(0, c || 0);
    if (t.tip && t.tip_staff_id === null) t.tip_staff_id = defaultStaffForLine();
    t.payments = [];
    renderTicket();
  };
  $('#tk-tip').onchange = (e) => { const v = parseEuro(e.target.value || '0'); if (v >= 0) setTip(v); else renderTicket(); };
  $$('[data-tip]', root).forEach((b) => (b.onclick = () => setTip(Number(b.dataset.tip) ? t.tip + Number(b.dataset.tip) : 0)));
  $('[data-tipround]', root)?.addEventListener('click', () => setTip(Math.ceil(tot.total / 500) * 500 - tot.total));
  $('#tk-tip-staff')?.addEventListener('change', (e) => { t.tip_staff_id = e.target.value ? Number(e.target.value) : null; });
  $$('[data-pay]', root).forEach((b) => (b.onclick = () => addPayment(b.dataset.pay)));
  $$('[data-online]', root).forEach((b) => (b.onclick = () => addOnlinePayment(b.dataset.online)));
  loadOnlineCredits();
  $$('.pay-row', root).forEach((row) => {
    const p = t.payments[Number(row.dataset.p)];
    $('.pay-amt', row).onchange = (e) => {
      const v = parseEuro(e.target.value);
      if (v >= 0) p.amount_cents = p.method === 'giftcard' ? Math.min(v, p.balance) : v;
      renderTicket();
    };
    $('.pay-del', row).onclick = () => { t.payments.splice(Number(row.dataset.p), 1); renderTicket(); };
    // Snelknop: de klant geeft dit bedrag contant
    $$('[data-cash]', row).forEach((b) => (b.onclick = () => { p.amount_cents = Number(b.dataset.cash); renderTicket(); }));
  });
  $('#tk-clear').onclick = () => { if (!t.lines.length || confirm('Bon leegmaken?')) { obDiscard(t); K.ticket = newTicket(); renderTicket(); } };
  $('#tk-pay').onclick = () => submitSale(false);
  renderOpenBar();
}

function renderTicketCustomer() {
  const t = K.ticket;
  const box = $('#tk-cust');
  if (t.customer) {
    box.innerHTML = `<div class="row-inline"><span class="grow">Klant: <strong>${esc(t.customer.name)}</strong></span><button class="linkish" id="tk-cust-x">wijzigen</button></div>`;
    $('#tk-cust-x').onclick = () => { t.customer = null; renderTicketCustomer(); $('#tk-cust-q').focus(); };
    return;
  }
  box.innerHTML = `<input id="tk-cust-q" data-clear placeholder="Klant zoeken of klik om door de lijst te scrollen (optioneel)" autocomplete="off"><div id="tk-cust-sugg" class="tk-cust-sugg"></div>`;
  customerBrowser($('#tk-cust-q'), $('#tk-cust-sugg'), (c) => {
    t.customer = { id: c.id, name: `${c.first_name} ${c.last_name}`.trim(), email: c.email, phone: c.phone };
    renderTicketCustomer();
  }, { onFocus: true });
}

async function addPayment(method) {
  const t = K.ticket;
  const tot = ticketTotals();
  const rest = Math.max(0, tot.rest);
  if (method === 'giftcard') {
    const code = prompt('Code van de cadeaubon:');
    if (!code) return;
    try {
      const g = await api(`/api/admin/giftcards/code/${encodeURIComponent(code.trim())}`);
      if (!g.active || g.balance_cents <= 0) return toast('Deze cadeaubon heeft geen saldo');
      if (t.payments.some((p) => p.code === g.code)) return toast('Deze cadeaubon is al toegevoegd');
      t.payments.push({ method, code: g.code, balance: g.balance_cents, amount_cents: Math.min(g.balance_cents, rest) });
      toast(`Saldo ${g.code}: ${euro(g.balance_cents)}`);
    } catch (e) { return toast(e.message); }
  } else {
    const existing = t.payments.find((p) => p.method === method);
    if (existing) existing.amount_cents += rest;
    else t.payments.push({ method, amount_cents: rest });
  }
  renderTicket();
  if (method === 'cash') { const inp = $$('.pay-row .pay-amt').pop(); inp?.focus(); inp?.select(); }
}

async function submitSale(allowNegative) {
  const t = K.ticket;
  const tot = ticketTotals();
  const body = {
    customer_id: t.customer?.id ?? null,
    appointment_ids: t.appts.map((a) => a.id),
    lines: t.lines.map(({ kind, ref_id, description, qty, unit_price_cents, discount_cents, vat_rate, staff_id, appointment_id }) =>
      ({ kind, ref_id, description, qty, unit_price_cents, discount_cents, vat_rate, staff_id, appointment_id })),
    discount_cents: tot.discount,
    tip_cents: tot.tip,
    tip_staff_id: tot.tip ? t.tip_staff_id : null,
    payments: t.payments.map(({ method, amount_cents, code, payment_id }) => ({ method, amount_cents, code, payment_id })),
    allow_negative_stock: allowNegative,
    open_ticket_id: t.oid || null,
  };
  $('#tk-pay').disabled = true;
  try {
    const sale = await api('/api/admin/sales', { method: 'POST', body });
    K.lastPlan = planSourceFromTicket(t); // voor de knoppen "Volgende afspraak" na het afrekenen
    OB.list = OB.list.filter((x) => x.id !== t.oid);
    K.ticket = newTicket();
    await loadBoot(); // voorraad bijwerken
    renderPOS();
    showSaleDone(sale);
  } catch (e) {
    if (e.status === 409 && confirm(e.message)) return submitSale(true);
    $('#tk-msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    $('#tk-pay').disabled = false;
  }
}

function showSaleDone(sale) {
  const st = S.boot.settings;
  const gifts = sale.lines.filter((l) => l.giftcard_code);
  const autoMail = !!(st.receipt_auto_email && sale.email && S.boot.channels?.email);
  openModal('Betaald', `
    <div class="done-box">
      <div class="success-icon">✓</div>
      <div>Bon ${esc(sale.number)} · ${euro(sale.total_cents)}${sale.tip_cents ? ` + fooi ${euro(sale.tip_cents)}` : ''}</div>
      ${sale.change_cents ? `<div class="change-big">Wisselgeld ${euro(sale.change_cents)}</div>` : ''}
      ${gifts.map((g) => `<div class="gift-code">Cadeaubon ${euro(g.total_cents)}<br><strong>${esc(g.giftcard_code)}</strong></div>`).join('')}
    </div>
    <div class="actions" style="justify-content:center;gap:.5rem;flex-wrap:wrap">
      <a class="btn ghost" href="bon.html?id=${sale.id}&print=1" target="_blank">Bon printen</a>
      ${autoMail ? `<span class="btn ghost" aria-live="polite" id="auto-mail">Bon mailen naar ${esc(sale.email)}…</span>` : receiptMailButton(sale, st, sale.email ? `Mailen naar ${sale.email}` : 'Bon mailen')}
      <button class="btn" onclick="closeModal()">Nieuwe verkoop</button>
    </div>
    ${K.lastPlan ? planButtonsHtml('done-plan') : ''}`);
  wireReceiptMail(sale, st);
  wirePlanButtons($('#done-plan'), K.lastPlan);
  if (autoMail) emailReceipt(sale, st).then((r) => { const el = $('#auto-mail'); if (el) el.textContent = r ? `✓ Bon gemaild naar ${r.sent_to}` : 'Mailen lukte niet'; });
}

// ---------- Bonnen ----------
async function loadSales() {
  const from = $('#sales-from').value, to = $('#sales-to').value || from;
  const rows = await api(`/api/admin/sales?from=${from}&to=${to}`);
  const total = rows.reduce((s, r) => s + r.total_cents, 0);
  $('#sales-list').innerHTML = rows.length ? `
    <table class="tbl"><tr><th>Bon</th><th>Datum</th><th>Klant</th><th>Omschrijving</th><th>Betaald met</th><th style="text-align:right">Bedrag</th></tr>
    ${rows.map((r) => `<tr data-id="${r.id}" class="${r.credit_of || r.credited_by_number ? 'muted' : ''}">
      <td>${esc(r.number)}${r.credit_of ? ' <span class="tag">credit</span>' : ''}${r.credited_by_number ? ' <span class="tag">gecrediteerd</span>' : ''}</td>
      <td>${fmtStamp(r.created_at)}</td><td>${esc(r.customer_name || '')}</td>
      <td class="ellip">${esc(r.items || '')}</td>
      <td>${[...new Set((r.methods || '').split(',').filter(Boolean))].map((m) => METHODS[m]).join(', ')}</td>
      <td style="text-align:right">${euro(r.total_cents)}</td></tr>`).join('')}
    <tr><td colspan="5"><strong>${rows.length} bonnen</strong></td><td style="text-align:right"><strong>${euro(total)}</strong></td></tr></table>`
    : '<div class="empty">Geen bonnen in deze periode.</div>';
  $$('#sales-list [data-id]').forEach((tr) => (tr.onclick = () => openSale(Number(tr.dataset.id))));
}

async function openSale(id) {
  const { sale, settings } = await api(`/api/admin/sales/${id}`);
  const canCredit = !sale.credit_of && !sale.credited_by;
  openModal(`Bon ${sale.number}`, `
    <style>${RECEIPT_CSS}</style>
    <div class="receipt-wrap">${receiptHTML(sale, settings)}</div>
    <div id="sale-msg"></div>
    <div class="actions" style="flex-wrap:wrap;gap:.5rem">
      ${canCredit ? '<button class="btn ghost danger-ghost" id="sale-credit">Creditbon maken</button>' : '<span></span>'}
      <span style="display:flex;gap:.5rem">
        ${receiptMailButton(sale, settings)}
        <a class="btn" href="bon.html?id=${sale.id}&print=1" target="_blank">Printen</a>
      </span>
    </div>
    ${sale.credit_of ? `<p class="meta-line"><button class="linkish" id="sale-orig">Bekijk originele bon ${esc(sale.credit_of_number)}</button></p>` : ''}
    ${sale.credited_by ? `<p class="meta-line"><button class="linkish" id="sale-cred">Bekijk creditbon ${esc(sale.credited_by_number)}</button></p>` : ''}`);
  wireReceiptMail(sale, settings);
  $('#sale-orig')?.addEventListener('click', () => openSale(sale.credit_of));
  $('#sale-cred')?.addEventListener('click', () => openSale(sale.credited_by));
  $('#sale-credit')?.addEventListener('click', async () => {
    const reason = prompt('Reden voor de creditbon (verplicht):\nHet geld gaat terug via dezelfde betaalwijze, producten gaan terug op voorraad.');
    if (!reason) return;
    try {
      const c = await api(`/api/admin/sales/${id}/credit`, { method: 'POST', body: { reason } });
      await loadBoot();
      toast(`Creditbon ${c.number} gemaakt`);
      openSale(c.id);
      if (K.sub === 'bonnen') loadSales();
    } catch (e) { $('#sale-msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  });
}

// ---------- Dagafsluiting ----------
async function loadReport() {
  const date = $('#report-date').value;
  const r = await api(`/api/admin/report?date=${date}`);
  const c = r.closing;
  const row = (label, cents, strong) => `<tr><td>${label}</td><td style="text-align:right">${strong ? `<strong>${euro(cents)}</strong>` : euro(cents)}</td></tr>`;
  $('#report').innerHTML = `
    <div class="two-eq">
      <div class="card">
        <h3>Omzet ${longDate(date)}</h3>
        <table class="tbl plain">
          ${row('Behandelingen', r.services_cents)}
          ${row('Producten', r.products_cents)}
          ${r.custom_cents ? row('Overig', r.custom_cents) : ''}
          ${row('Cadeaubonnen verkocht', r.giftcards_sold_cents)}
          ${row('Totaal bonnen', r.total_cents, true)}
          <tr><td colspan="2" class="meta-line">${r.count} bonnen${r.credits ? `, ${r.credits} creditbon(nen)` : ''}${r.discount_cents ? ` · korting op bonnen ${euro(r.discount_cents)}` : ''}</td></tr>
        </table>
        <h3>Betaalwijzen</h3>
        <table class="tbl plain">${row('Pin', r.payments.pin)}${row('Contant', r.payments.cash)}${row('Cadeaubon ingewisseld', r.payments.giftcard)}${r.payments.online ? row('Online vooraf betaald', r.payments.online) : ''}
          ${r.tips_cents ? `<tr><td colspan="2" class="meta-line">Inclusief ${euro(r.tips_cents)} fooi</td></tr>` : ''}</table>
        ${r.tips_cents ? `<h3>Fooi</h3><table class="tbl plain">${r.tips.map((x) => row(esc(x.name), x.cents)).join('')}${row('Totaal fooi', r.tips_cents, true)}
          <tr><td colspan="2" class="meta-line">Fooi telt niet mee in de omzet en de btw, maar zit wel in de kas en in het pintotaal.</td></tr></table>` : ''}
        <h3>Btw</h3>
        <table class="tbl plain"><tr><th>Tarief</th><th style="text-align:right">Omzet excl.</th><th style="text-align:right">Btw</th><th style="text-align:right">Incl.</th></tr>
          ${r.vat.map((v) => `<tr><td>${v.rate}%</td><td style="text-align:right">${euro(v.net_cents)}</td><td style="text-align:right">${euro(v.vat_cents)}</td><td style="text-align:right">${euro(v.gross_cents)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Geen omzet</td></tr>'}
        </table>
        ${r.staff.length ? `<h3>Per medewerker</h3><table class="tbl plain">${r.staff.map((s) => row(esc(s.name), s.cents)).join('')}</table>` : ''}
      </div>
      <div class="card">
        <h3>Kas opmaken</h3>
        ${c ? `
          <div class="msg ok">Afgesloten op ${fmtStamp(c.closed_at)}</div>
          <div class="check-block">
            <h4>Contant</h4>
            <table class="tbl plain">
              ${row('Wisselgeld begin', c.float_cents)}
              ${row('Contant ontvangen', c.expected_cash_cents - c.float_cents)}
              ${row('Verwacht in kas', c.expected_cash_cents, true)}
              ${row('Geteld in kas', c.counted_cash_cents, true)}
              ${diffRow(c.counted_cash_cents - c.expected_cash_cents)}
            </table>
          </div>
          <div class="check-block">
            <h4>Pin</h4>
            <table class="tbl plain">
              ${row('Gepind volgens kassa', c.expected_pin_cents, true)}
              ${c.counted_pin_cents === null ? '<tr><td colspan="2" class="meta-line">Niet gecontroleerd</td></tr>'
                : `${row('Totaal pinautomaat', c.counted_pin_cents, true)}${diffRow(c.counted_pin_cents - c.expected_pin_cents)}`}
            </table>
          </div>
          ${c.notes ? `<p><em>${esc(c.notes)}</em></p>` : ''}
          ${r.sales_after_closing ? `<div class="msg err">Let op: na het afsluiten zijn nog ${r.sales_after_closing} bon(nen) gemaakt. Die staan wel in de omzet links, niet in de controle.</div>` : ''}`
        : `
          <div class="check-block">
            <h4>Contant</h4>
            <label><span>Wisselgeld aan het begin van de dag</span><input id="cl-float" value="${euroInput(r.float_cents)}" inputmode="decimal"></label>
            <table class="tbl plain">
              ${row(`Contant ontvangen${r.tips_cents ? ' (incl. fooi)' : ''}`, r.payments.cash)}
              <tr><td><strong>Verwacht in kas</strong></td><td style="text-align:right"><strong id="cl-expected"></strong></td></tr>
            </table>
            <label style="margin-top:.75rem"><span>Geteld in kas</span><input id="cl-counted" inputmode="decimal" placeholder="0,00"></label>
            <div class="row-inline"><span class="grow">Verschil contant</span><strong id="cl-diff">–</strong></div>
          </div>
          <div class="check-block">
            <h4>Pin</h4>
            <table class="tbl plain">
              <tr><td><strong>Gepind volgens kassa${r.tips_cents ? ' (incl. fooi)' : ''}</strong></td><td style="text-align:right"><strong>${euro(r.payments.pin)}</strong></td></tr>
            </table>
            <label style="margin-top:.75rem"><span>Totaal volgens pinautomaat (dagtotaal of totaalbon)</span><input id="cl-pin" inputmode="decimal" placeholder="0,00"></label>
            <div class="row-inline"><span class="grow">Verschil pin</span><strong id="cl-pin-diff">–</strong></div>
            <div class="meta-line" id="cl-pin-hint"></div>
          </div>
          <label><span>Opmerking (bv. verklaring van een verschil)</span><textarea id="cl-notes" rows="2"></textarea></label>
          <div id="cl-msg"></div>
          <button class="btn" id="cl-save" ${date > S.boot.today ? 'disabled' : ''}>Dag afsluiten</button>`}
        <div class="actions"><span></span><button class="btn ghost" onclick="window.print()">Rapport printen</button></div>
      </div>
    </div>`;
  if (!c) {
    const showDiff = (el, input, expected) => {
      const v = parseEuro(input.value);
      const has = input.value.trim() !== '' && Number.isFinite(v);
      el.textContent = has ? signedEuro(v - expected) : '–';
      el.className = has ? (v - expected ? 'neg' : 'ok-txt') : '';
      return has ? v - expected : null;
    };
    const upd = () => {
      const exp = (parseEuro($('#cl-float').value) || 0) + r.payments.cash;
      $('#cl-expected').textContent = euro(exp);
      showDiff($('#cl-diff'), $('#cl-counted'), exp);
      const pd = showDiff($('#cl-pin-diff'), $('#cl-pin'), r.payments.pin);
      $('#cl-pin-hint').textContent = pd > 0
        ? 'Er is meer gepind dan in de kassa staat: is een pinbetaling als contant of niet afgerekend?'
        : pd < 0 ? 'Er is minder gepind dan in de kassa staat: is een betaling als pin geregistreerd die contant was, of is een pinbetaling mislukt?' : '';
    };
    $('#cl-float').oninput = $('#cl-counted').oninput = $('#cl-pin').oninput = upd;
    upd();
    $('#cl-save').onclick = async () => {
      const counted = parseEuro($('#cl-counted').value);
      const pin = parseEuro($('#cl-pin').value);
      if (!$('#cl-counted').value.trim() || !Number.isFinite(counted)) return ($('#cl-msg').innerHTML = '<div class="msg err">Vul het getelde bedrag in de kas in.</div>');
      if (!$('#cl-pin').value.trim() || !Number.isFinite(pin)) return ($('#cl-msg').innerHTML = '<div class="msg err">Vul het totaal van de pinautomaat in (€ 0,00 als er niet gepind is).</div>');
      if (!confirm('Dag afsluiten? Dit kan niet ongedaan gemaakt worden.')) return;
      try {
        await api('/api/admin/closings', { method: 'POST', body: {
          date, counted_cash_cents: counted, counted_pin_cents: pin,
          float_cents: parseEuro($('#cl-float').value) || 0, notes: $('#cl-notes').value,
        } });
        toast('Dag afgesloten');
        loadReport();
      } catch (e) { $('#cl-msg').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
    };
  }
}

/** Verschil met teken: +€ 7,50 (te veel), −€ 0,50 (te weinig), € 0,00 ✓ */
const signedEuro = (d) => (d === 0 ? '€ 0,00 ✓' : `${d > 0 ? '+' : '−'}${euro(Math.abs(d))}`);

function diffRow(d) {
  return `<tr><td>Verschil</td><td style="text-align:right" class="${d ? 'neg' : 'ok-txt'}"><strong>${signedEuro(d)}</strong></td></tr>`;
}

// ---------- Cadeaubonnen ----------
async function loadGiftcards() {
  const rows = await api(`/api/admin/giftcards?q=${encodeURIComponent($('#gc-q').value.trim())}`);
  $('#gc-list').innerHTML = rows.length ? `<table class="tbl"><tr><th>Code</th><th>Verkocht</th><th>Bon</th><th style="text-align:right">Waarde</th><th style="text-align:right">Saldo</th><th></th></tr>
    ${rows.map((g) => `<tr class="${!g.active || !g.balance_cents ? 'muted' : ''}"><td><code>${esc(g.code)}</code></td><td>${fmtStamp(g.created_at)}</td>
      <td>${g.sale_id ? `<button class="linkish" data-sale="${g.sale_id}">${esc(g.sale_number)}</button>` : ''}</td>
      <td style="text-align:right">${euro(g.initial_cents)}</td><td style="text-align:right"><strong>${euro(g.balance_cents)}</strong></td>
      <td>${!g.active ? 'ingetrokken' : !g.balance_cents ? 'opgebruikt' : ''}</td></tr>`).join('')}</table>`
    : '<div class="empty">Nog geen cadeaubonnen. Verkoop er een via Afrekenen → Cadeaubon / overig.</div>';
  $$('#gc-list [data-sale]').forEach((b) => (b.onclick = () => openSale(Number(b.dataset.sale))));
}
