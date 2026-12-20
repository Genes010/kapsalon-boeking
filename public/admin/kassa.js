// Kassa: afrekenen, bonnen, dagafsluiting, cadeaubonnen en producten.
// Gebruikt helpers uit common.js en admin.js (S, api, openModal, toast, ...).
const K = {
  sub: 'verkoop',
  cat: 'service',
  ticket: null,
};

const newTicket = () => ({ customer: null, appointment_id: null, appointment_label: '', lines: [], discount: { type: 'eur', value: 0 }, payments: [] });
K.ticket = newTicket();

const parseEuro = (s) => {
  const n = Number(String(s ?? '').trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
const euroInput = (c) => (c / 100).toFixed(2).replace('.', ',');
const METHODS = { cash: 'Contant', pin: 'Pin', giftcard: 'Cadeaubon' };

function bindKassa() {
  $$('#kassa-seg [data-sub]').forEach((b) => (b.onclick = () => showKassaSub(b.dataset.sub)));
  $('#sales-from').onchange = $('#sales-to').onchange = loadSales;
  $('#report-date').onchange = loadReport;
  $('#gc-q').oninput = debounce(loadGiftcards, 200);
  $('#add-product').onclick = () => openProduct({});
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
}

/** Afspraak afrekenen: vanuit de agenda naar de kassa */
function checkoutAppointment(a) {
  closeModal();
  const svc = S.boot.services.find((s) => s.id === a.service_id);
  K.ticket = newTicket();
  if (a.customer_id) K.ticket.customer = { id: a.customer_id, name: a.customer_name, email: a.email, phone: a.phone };
  K.ticket.appointment_id = a.id;
  K.ticket.appointment_label = `${a.service_name || 'Afspraak'} · ${longDate(a.date)} ${a.start} · ${a.staff_name}`;
  if (svc) K.ticket.lines.push(lineFrom('service', svc, a.staff_id));
  K.sub = 'verkoop';
  switchTab('kassa');
}

function lineFrom(kind, item, staffId) {
  return {
    kind, ref_id: item.id, description: item.name, qty: 1,
    unit_price_cents: item.price_cents, discount_cents: 0,
    vat_rate: item.vat_rate, staff_id: staffId ?? null,
  };
}

// ---------- Afrekenen ----------
function ticketTotals() {
  const t = K.ticket;
  let base = 0, sub = 0;
  for (const l of t.lines) {
    const net = Math.max(0, l.qty * l.unit_price_cents - (l.discount_cents || 0));
    sub += net;
    if (l.kind !== 'giftcard') base += net;
  }
  const d = t.discount.type === 'pct' ? Math.round((base * (Number(t.discount.value) || 0)) / 100) : t.discount.value || 0;
  const discount = Math.max(0, Math.min(d, base));
  const total = sub - discount;
  const paid = t.payments.reduce((s, p) => s + (p.amount_cents || 0), 0);
  return { sub, discount, total, paid, rest: total - paid };
}

function renderPOS() {
  renderCatalog();
  renderTicket();
}

function renderCatalog() {
  const box = $('#pos-catalog');
  const q = ($('#pos-q')?.value || '').toLowerCase();
  const head = `
    <input id="pos-q" class="search" placeholder="Zoeken of barcode scannen" value="${esc(q)}" autocomplete="off">
    <div class="seg" style="margin:.6rem 0">
      <button data-cat="service" class="${K.cat === 'service' ? 'on' : ''}">Behandelingen</button>
      <button data-cat="product" class="${K.cat === 'product' ? 'on' : ''}">Producten</button>
      <button data-cat="other" class="${K.cat === 'other' ? 'on' : ''}">Cadeaubon / overig</button>
    </div>`;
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
      .filter((x) => x.active)
      .filter((x) => !q || x.name.toLowerCase().includes(q) || (x.barcode && x.barcode === q) || x.category.toLowerCase().includes(q));
    const groups = {};
    for (const x of list) (groups[x.category] ||= []).push(x);
    body = Object.entries(groups).map(([cat, items]) => `<div class="cat">${esc(cat)}</div><div class="tiles">${items.map((x) => `
      <button class="tile" data-add="${x.id}">
        <span class="tile-name">${esc(x.name)}</span>
        <span class="tile-price">${euro(x.price_cents)}</span>
        ${K.cat === 'product' ? `<span class="tile-sub ${x.stock <= 2 ? 'low' : ''}">voorraad ${x.stock}</span>` : `<span class="tile-sub">${duration(x.duration_min)}</span>`}
      </button>`).join('')}</div>`).join('') || '<div class="empty">Niets gevonden.</div>';
  }
  box.innerHTML = head + `<div class="pos-scroll">${body}</div>`;

  const qi = $('#pos-q');
  qi.oninput = debounce(() => { renderCatalog(); const n = $('#pos-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 150);
  qi.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    // Barcodescanner: exacte barcode toevoegen
    const p = S.boot.products.find((x) => x.barcode && x.barcode === qi.value.trim());
    if (p) { addLine(lineFrom('product', p)); qi.value = ''; renderCatalog(); $('#pos-q').focus(); }
  };
  $$('[data-cat]', box).forEach((b) => (b.onclick = () => { K.cat = b.dataset.cat; renderCatalog(); }));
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
    ${t.appointment_id ? `<div class="tk-appt">Afspraak: ${esc(t.appointment_label)} <button class="linkish" id="tk-unlink">loskoppelen</button></div>` : ''}
    <div class="tk-lines">
      ${t.lines.length ? t.lines.map((l, i) => `
        <div class="tk-line" data-i="${i}">
          <div class="tk-desc"><strong>${esc(l.description)}</strong>
            <span class="tk-vat">${l.kind === 'giftcard' ? 'geen btw' : `${l.vat_rate}% btw`}</span>
            ${l.kind !== 'giftcard' ? `<select class="tk-staff" title="Medewerker">${staffOpts(l.staff_id)}</select>` : ''}
          </div>
          <div class="tk-qty">${l.kind === 'giftcard' ? '' : `<button class="iconbtn sm" data-q="-1">−</button><span>${l.qty}</span><button class="iconbtn sm" data-q="1">+</button>`}</div>
          <input class="tk-price" value="${euroInput(l.unit_price_cents)}" inputmode="decimal" title="Prijs per stuk">
          <input class="tk-disc" value="${l.discount_cents ? euroInput(l.discount_cents) : ''}" placeholder="korting" inputmode="decimal" title="Korting op deze regel" ${l.kind === 'giftcard' ? 'disabled' : ''}>
          <div class="tk-sum">${euro(l.qty * l.unit_price_cents - (l.discount_cents || 0))}</div>
          <button class="iconbtn sm tk-del" title="Verwijderen">×</button>
        </div>`).join('') : '<div class="empty" style="padding:1rem 0">Kies links een behandeling of product.</div>'}
    </div>
    <div class="tk-totals">
      <div class="row-inline"><span class="grow">Korting op bon</span>
        <input id="tk-disc" value="${t.discount.value ? (t.discount.type === 'pct' ? t.discount.value : euroInput(t.discount.value)) : ''}" placeholder="0" inputmode="decimal" style="width:90px;text-align:right">
        <select id="tk-disc-type" style="width:auto"><option value="eur" ${t.discount.type === 'eur' ? 'selected' : ''}>€</option><option value="pct" ${t.discount.type === 'pct' ? 'selected' : ''}>%</option></select></div>
      ${tot.discount ? `<div class="row-inline"><span class="grow">Subtotaal</span><span>${euro(tot.sub)}</span></div><div class="row-inline"><span class="grow">Korting</span><span>−${euro(tot.discount)}</span></div>` : ''}
      <div class="row-inline tk-total"><span class="grow">Totaal</span><span>${euro(tot.total)}</span></div>
    </div>
    <div class="tk-pay">
      <div class="pay-btns">
        <button class="btn ghost" data-pay="pin" ${!t.lines.length ? 'disabled' : ''}>Pin</button>
        <button class="btn ghost" data-pay="cash" ${!t.lines.length ? 'disabled' : ''}>Contant</button>
        <button class="btn ghost" data-pay="giftcard" ${!t.lines.length ? 'disabled' : ''}>Cadeaubon</button>
      </div>
      ${t.payments.map((p, i) => `<div class="pay-row" data-p="${i}">
        <span class="grow">${METHODS[p.method]}${p.code ? ` <code>${esc(p.code)}</code>` : ''}</span>
        ${p.method === 'cash' ? [500, 1000, 2000, 5000, 10000].filter((c) => c > tot.total - (tot.paid - p.amount_cents)).slice(0, 3).map((c) => `<button class="chip" data-cash="${c}">${euro(c)}</button>`).join('') : ''}
        <input class="pay-amt" value="${euroInput(p.amount_cents)}" inputmode="decimal" style="width:100px;text-align:right">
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
  $('#tk-unlink')?.addEventListener('click', () => { t.appointment_id = null; renderTicket(); });
  $$('.tk-line', root).forEach((row) => {
    const l = t.lines[Number(row.dataset.i)];
    $$('[data-q]', row).forEach((b) => (b.onclick = () => { l.qty = Math.max(1, l.qty + Number(b.dataset.q)); t.payments = []; renderTicket(); }));
    $('.tk-del', row).onclick = () => { t.lines.splice(Number(row.dataset.i), 1); t.payments = []; renderTicket(); };
    $('.tk-price', row).onchange = (e) => { const v = parseEuro(e.target.value); if (v >= 0) l.unit_price_cents = v; t.payments = []; renderTicket(); };
    $('.tk-disc', row).onchange = (e) => { const v = parseEuro(e.target.value || '0'); if (v >= 0) l.discount_cents = Math.min(v, l.qty * l.unit_price_cents); t.payments = []; renderTicket(); };
    const st = $('.tk-staff', row);
    if (st) st.onchange = () => { l.staff_id = st.value ? Number(st.value) : null; };
  });
  $('#tk-disc').onchange = (e) => {
    const raw = e.target.value.trim();
    t.discount.value = !raw ? 0 : t.discount.type === 'pct' ? Math.min(100, Math.max(0, Number(raw.replace(',', '.')) || 0)) : Math.max(0, parseEuro(raw) || 0);
    t.payments = [];
    renderTicket();
  };
  $('#tk-disc-type').onchange = (e) => { t.discount = { type: e.target.value, value: 0 }; t.payments = []; renderTicket(); };
  $$('[data-pay]', root).forEach((b) => (b.onclick = () => addPayment(b.dataset.pay)));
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
  $('#tk-clear').onclick = () => { if (!t.lines.length || confirm('Bon leegmaken?')) { K.ticket = newTicket(); renderTicket(); } };
  $('#tk-pay').onclick = () => submitSale(false);
}

function renderTicketCustomer() {
  const t = K.ticket;
  const box = $('#tk-cust');
  if (t.customer) {
    box.innerHTML = `<div class="row-inline"><span class="grow">Klant: <strong>${esc(t.customer.name)}</strong></span><button class="linkish" id="tk-cust-x">wijzigen</button></div>`;
    $('#tk-cust-x').onclick = () => { t.customer = null; renderTicketCustomer(); $('#tk-cust-q').focus(); };
    return;
  }
  box.innerHTML = `<input id="tk-cust-q" placeholder="Klant zoeken (optioneel)" autocomplete="off"><div id="tk-cust-sugg"></div>`;
  const input = $('#tk-cust-q');
  input.oninput = debounce(async () => {
    const q = input.value.trim();
    if (!q) return ($('#tk-cust-sugg').innerHTML = '');
    const rows = await api(`/api/admin/customers?q=${encodeURIComponent(q)}`);
    $('#tk-cust-sugg').innerHTML = rows.length ? `<div class="suggest" style="margin-top:.25rem">${rows.slice(0, 6).map((c, i) =>
      `<button type="button" data-i="${i}">${esc(c.first_name)} ${esc(c.last_name)}<div class="sub">${esc([c.phone, c.email].filter(Boolean).join(' · '))}</div></button>`).join('')}</div>` : '';
    $$('#tk-cust-sugg [data-i]').forEach((b) => (b.onclick = () => {
      const c = rows[Number(b.dataset.i)];
      t.customer = { id: c.id, name: `${c.first_name} ${c.last_name}`.trim(), email: c.email, phone: c.phone };
      renderTicketCustomer();
    }));
  }, 200);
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
    appointment_id: t.appointment_id,
    lines: t.lines.map(({ kind, ref_id, description, qty, unit_price_cents, discount_cents, vat_rate, staff_id }) =>
      ({ kind, ref_id, description, qty, unit_price_cents, discount_cents, vat_rate, staff_id })),
    discount_cents: tot.discount,
    payments: t.payments.map(({ method, amount_cents, code }) => ({ method, amount_cents, code })),
    allow_negative_stock: allowNegative,
  };
  $('#tk-pay').disabled = true;
  try {
    const sale = await api('/api/admin/sales', { method: 'POST', body });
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
  openModal('Betaald', `
    <div class="done-box">
      <div class="success-icon">✓</div>
      <div>Bon ${esc(sale.number)} · ${euro(sale.total_cents)}</div>
      ${sale.change_cents ? `<div class="change-big">Wisselgeld ${euro(sale.change_cents)}</div>` : ''}
      ${gifts.map((g) => `<div class="gift-code">Cadeaubon ${euro(g.total_cents)}<br><strong>${esc(g.giftcard_code)}</strong></div>`).join('')}
    </div>
    <div class="actions" style="justify-content:center;gap:.5rem;flex-wrap:wrap">
      <a class="btn ghost" href="bon.html?id=${sale.id}&print=1" target="_blank">Bon printen</a>
      ${sale.email ? `<a class="btn ghost" href="${receiptMailto(sale, st)}">Mailen naar ${esc(sale.email)}</a>` : ''}
      <button class="btn" onclick="closeModal()">Nieuwe verkoop</button>
    </div>`);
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
        ${sale.email ? `<a class="btn ghost" href="${receiptMailto(sale, settings)}">Mailen</a>` : ''}
        <a class="btn" href="bon.html?id=${sale.id}&print=1" target="_blank">Printen</a>
      </span>
    </div>
    ${sale.credit_of ? `<p class="meta-line"><button class="linkish" id="sale-orig">Bekijk originele bon ${esc(sale.credit_of_number)}</button></p>` : ''}
    ${sale.credited_by ? `<p class="meta-line"><button class="linkish" id="sale-cred">Bekijk creditbon ${esc(sale.credited_by_number)}</button></p>` : ''}`);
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
        <table class="tbl plain">${row('Pin', r.payments.pin)}${row('Contant', r.payments.cash)}${row('Cadeaubon ingewisseld', r.payments.giftcard)}</table>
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
              ${row('Contant ontvangen', r.payments.cash)}
              <tr><td><strong>Verwacht in kas</strong></td><td style="text-align:right"><strong id="cl-expected"></strong></td></tr>
            </table>
            <label style="margin-top:.75rem"><span>Geteld in kas</span><input id="cl-counted" inputmode="decimal" placeholder="0,00"></label>
            <div class="row-inline"><span class="grow">Verschil contant</span><strong id="cl-diff">–</strong></div>
          </div>
          <div class="check-block">
            <h4>Pin</h4>
            <table class="tbl plain">
              <tr><td><strong>Gepind volgens kassa</strong></td><td style="text-align:right"><strong>${euro(r.payments.pin)}</strong></td></tr>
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
      el.className = has ? (v - expected ? 'neg' : 'pos') : '';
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
  return `<tr><td>Verschil</td><td style="text-align:right" class="${d ? 'neg' : 'pos'}"><strong>${signedEuro(d)}</strong></td></tr>`;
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

// ---------- Producten ----------
function renderProducts() {
  $('#prod-table').innerHTML = `<tr><th>Product</th><th>Categorie</th><th style="text-align:right">Prijs</th><th>Btw</th><th style="text-align:right">Voorraad</th><th></th></tr>` +
    S.boot.products.map((p) => `<tr data-id="${p.id}" class="${p.active ? '' : 'inactive'}">
      <td>${esc(p.name)}</td><td>${esc(p.category)}</td><td style="text-align:right">${euro(p.price_cents)}</td><td>${p.vat_rate}%</td>
      <td style="text-align:right" class="${p.stock <= 2 ? 'neg' : ''}"><strong>${p.stock}</strong></td><td>${p.active ? '' : 'niet in kassa'}</td></tr>`).join('');
  $$('#prod-table [data-id]').forEach((tr) => (tr.onclick = () => openProduct(S.boot.products.find((p) => p.id === Number(tr.dataset.id)))));
}

async function openProduct(p) {
  const vatSel = (v) => [21, 9, 0].map((r) => `<option value="${r}" ${r === v ? 'selected' : ''}>${r}%</option>`).join('');
  openModal(p.id ? 'Product bewerken' : 'Nieuw product', `
    <form id="prod-form">
      <label><span>Naam</span><input name="name" value="${esc(p.name || '')}" required></label>
      <div class="row2">
        <label><span>Categorie</span><input name="category" value="${esc(p.category || '')}" list="pcats"></label>
        <label><span>Barcode (optioneel)</span><input name="barcode" value="${esc(p.barcode || '')}"></label>
      </div>
      <datalist id="pcats">${[...new Set(S.boot.products.map((x) => x.category))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="row3">
        <label><span>Prijs incl. btw (€)</span><input name="price" inputmode="decimal" value="${euroInput(p.price_cents || 0)}"></label>
        <label><span>Btw</span><select name="vat_rate">${vatSel(p.vat_rate ?? 21)}</select></label>
        ${p.id ? `<label><span>Voorraad</span><input value="${p.stock}" disabled></label>` : '<label><span>Beginvoorraad</span><input name="stock" type="number" value="0"></label>'}
      </div>
      <div class="row2">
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
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      name: f.name.value, category: f.category.value, barcode: f.barcode.value, price_cents: parseEuro(f.price.value),
      vat_rate: Number(f.vat_rate.value), sort: Number(f.sort.value), active: f.active.checked,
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
