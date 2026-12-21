// Bon weergeven als HTML (scherm/print) en als platte tekst (e-mail).
/** 'YYYY-MM-DD HH:MM:SS' → 'DD-MM-YYYY HH:MM' */
const fmtStamp = (ts) => `${ts.slice(8, 10)}-${ts.slice(5, 7)}-${ts.slice(0, 4)} ${ts.slice(11, 16)}`;

const METHOD_NL = { cash: 'Contant', pin: 'Pin', giftcard: 'Cadeaubon', online: 'Online betaald' };

function receiptHTML(sale, st) {
  const credit = !!sale.credit_of;
  const lineHTML = sale.lines.map((l) => {
    const disc = l.discount_cents + l.alloc_discount_cents;
    return `<tr><td>${l.qty !== 1 ? `${l.qty} × ` : ''}${esc(l.description)}${l.giftcard_code ? `<div class="r-sub">Code: <strong>${esc(l.giftcard_code)}</strong></div>` : ''}${l.staff_name ? `<div class="r-sub">${esc(l.staff_name)}</div>` : ''}</td>
      <td class="r-amt">${euro(l.qty * l.unit_price_cents)}${disc ? `<div class="r-sub">korting −${euro(Math.abs(disc))}</div>` : ''}</td></tr>`;
  }).join('');
  const vat = sale.vat.map((v) => `<tr><td>${v.rate}% over ${euro(v.net_cents)}</td><td class="r-amt">${euro(v.vat_cents)}</td></tr>`).join('');
  const pays = sale.payments.map((p) => `<tr><td>${METHOD_NL[p.method] || p.method}${p.giftcard_code ? ` ${esc(p.giftcard_code)}` : ''}</td><td class="r-amt">${euro(p.amount_cents + (p.method === 'cash' ? sale.change_cents : 0))}</td></tr>`).join('');
  const giftLeft = sale.payments.filter((p) => p.giftcard_code).map((p) => `<div class="r-sub">Restsaldo ${esc(p.giftcard_code)}: ${euro(p.giftcard_balance)}</div>`).join('');
  return `<div class="receipt">
    <div class="r-head"><strong>${esc(st.salon_name)}</strong><br>${esc(st.address)}<br>${esc(st.phone)}
      ${st.kvk_number ? `<br>KvK ${esc(st.kvk_number)}` : ''}${st.vat_number ? `<br>Btw ${esc(st.vat_number)}` : ''}</div>
    <div class="r-meta">${credit ? '<strong>CREDITBON</strong><br>' : ''}Bon ${esc(sale.number)}<br>${fmtStamp(sale.created_at)}
      ${sale.customer_name ? `<br>Klant: ${esc(sale.customer_name)}` : ''}
      ${credit ? `<br>Correctie op bon ${esc(sale.credit_of_number)}<br>Reden: ${esc(sale.reason)}` : ''}</div>
    <table class="r-lines">${lineHTML}</table>
    <table class="r-tot">
      ${sale.discount_cents ? `<tr><td>Subtotaal</td><td class="r-amt">${euro(sale.subtotal_cents)}</td></tr><tr><td>Korting</td><td class="r-amt">−${euro(Math.abs(sale.discount_cents))}</td></tr>` : ''}
      <tr class="r-total"><td>Totaal</td><td class="r-amt">${euro(sale.total_cents)}</td></tr>
      ${sale.tip_cents ? `<tr><td>Fooi${sale.tip_staff_name ? ` (${esc(sale.tip_staff_name)})` : ''}</td><td class="r-amt">${euro(sale.tip_cents)}</td></tr><tr><td>Totaal betaald</td><td class="r-amt">${euro(sale.total_cents + sale.tip_cents)}</td></tr>` : ''}
      ${pays}
      ${sale.change_cents ? `<tr><td>Wisselgeld</td><td class="r-amt">${euro(sale.change_cents)}</td></tr>` : ''}
    </table>
    ${giftLeft}
    ${vat ? `<table class="r-vat"><tr><td colspan="2"><em>Btw</em></td></tr>${vat}</table>` : ''}
    ${sale.credited_by_number ? `<div class="r-note">Gecrediteerd met bon ${esc(sale.credited_by_number)}</div>` : ''}
    ${st.receipt_footer ? `<div class="r-foot">${esc(st.receipt_footer)}</div>` : ''}
  </div>`;
}

function receiptText(sale, st) {
  const pad = (a, b) => `${a}${' '.repeat(Math.max(1, 34 - a.length - b.length))}${b}`;
  const out = [st.salon_name, st.address, st.phone, ''];
  if (sale.credit_of) out.push('CREDITBON', `Correctie op bon ${sale.credit_of_number}`);
  out.push(`Bon ${sale.number}  ${fmtStamp(sale.created_at)}`, '');
  for (const l of sale.lines) {
    out.push(pad(`${l.qty !== 1 ? `${l.qty} x ` : ''}${l.description}`, euro(l.qty * l.unit_price_cents)));
    const disc = l.discount_cents + l.alloc_discount_cents;
    if (disc) out.push(pad('  korting', `-${euro(Math.abs(disc))}`));
    if (l.giftcard_code) out.push(`  Code: ${l.giftcard_code}`);
  }
  out.push('', pad('Totaal', euro(sale.total_cents)));
  if (sale.tip_cents) out.push(pad('Fooi', euro(sale.tip_cents)), pad('Totaal betaald', euro(sale.total_cents + sale.tip_cents)));
  for (const p of sale.payments) out.push(pad(METHOD_NL[p.method] || p.method, euro(p.amount_cents + (p.method === 'cash' ? sale.change_cents : 0))));
  if (sale.change_cents) out.push(pad('Wisselgeld', euro(sale.change_cents)));
  if (sale.vat.length) {
    out.push('', 'Btw');
    for (const v of sale.vat) out.push(pad(`${v.rate}% over ${euro(v.net_cents)}`, euro(v.vat_cents)));
  }
  if (st.kvk_number) out.push('', `KvK ${st.kvk_number}`);
  if (st.vat_number) out.push(`Btw ${st.vat_number}`);
  if (st.receipt_footer) out.push('', st.receipt_footer);
  return out.join('\n');
}

/** Knop om de bon te mailen: via de server als e-mail is ingesteld, anders met het eigen mailprogramma */
function receiptMailButton(sale, st, label = 'Mailen') {
  if (!sale.email && !S.boot.channels?.email) return '';
  if (!S.boot.channels?.email) return `<a class="btn ghost" href="${receiptMailto(sale, st)}">${esc(label)}</a>`;
  return `<button type="button" class="btn ghost" data-mail-sale="${sale.id}">${esc(label)}</button>`;
}
function wireReceiptMail(sale, st) {
  $$('[data-mail-sale]').forEach((b) => (b.onclick = () => emailReceipt(sale, st, b)));
}
async function emailReceipt(sale, st, btn) {
  let to = sale.email || '';
  if (!to || (btn && btn.dataset.ask)) { to = prompt('Naar welk e-mailadres?', to); if (!to) return; }
  try {
    if (btn) btn.disabled = true;
    const r = await api(`/api/admin/sales/${sale.id}/email`, {
      method: 'POST',
      body: { to, subject: `${sale.credit_of ? 'Creditbon' : 'Bon'} ${sale.number} – ${st.salon_name}`, body: receiptText(sale, st) },
    });
    toast(`Bon gemaild naar ${r.sent_to}`);
    if (btn) btn.textContent = `✓ Gemaild naar ${r.sent_to}`;
    return r;
  } catch (e) { toast(e.message); if (btn) btn.disabled = false; }
}

function receiptMailto(sale, st) {
  const subject = `${sale.credit_of ? 'Creditbon' : 'Bon'} ${sale.number} – ${st.salon_name}`;
  return `mailto:${encodeURIComponent(sale.email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(receiptText(sale, st))}`;
}

const RECEIPT_CSS = `
.receipt { font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace; font-size: 13px; max-width: 320px; margin: 0 auto; color: #111; background: #fff; padding: 1rem; line-height: 1.4; }
.receipt table { width: 100%; border-collapse: collapse; }
.receipt td { padding: .15rem 0; vertical-align: top; }
.receipt .r-amt { text-align: right; white-space: nowrap; padding-left: .5rem; }
.receipt .r-head, .receipt .r-foot { text-align: center; }
.receipt .r-meta { margin: .75rem 0; padding: .5rem 0; border-top: 1px dashed #999; border-bottom: 1px dashed #999; }
.receipt .r-sub { font-size: 11px; color: #555; }
.receipt .r-tot { border-top: 1px dashed #999; margin-top: .5rem; padding-top: .25rem; }
.receipt .r-total td { font-weight: 700; font-size: 15px; }
.receipt .r-vat { margin-top: .75rem; font-size: 12px; color: #333; }
.receipt .r-foot { margin-top: 1rem; border-top: 1px dashed #999; padding-top: .5rem; }
.receipt .r-note { margin-top: .5rem; font-weight: 700; }
`;
