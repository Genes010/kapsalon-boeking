// Online betalen (Mollie): betaalverzoek sturen vanaf de klantpagina, en vooraf betaalde
// bedragen (aanbetaling, betaalverzoek) verrekenen in de kassa.

const PAY_STATUS = { open: 'open', paid: 'betaald', failed: 'mislukt', canceled: 'afgebroken', revoked: 'ingetrokken', expired: 'verlopen' };

async function openPayRequest(c) {
  const ch = S.boot.channels || {};
  const online = !!(ch.mollie || ch.demo);
  const list = await api(`/api/admin/payments?customer_id=${c.id}`).catch(() => []);
  const canMail = !!c.email;
  const canWa = !!waNumber(c.phone);
  openModal('Betaalverzoek sturen', `
    <form id="pr-form" class="stack">
      <p class="hint" style="margin-top:0">${esc(fullName(c))} krijgt een bericht met een betaallink. ${online
        ? 'Laat je het veld <em>Eigen betaallink</em> leeg, dan maken we een iDEAL-link via Mollie en zie je vanzelf wanneer er betaald is.'
        : 'Er is geen Mollie gekoppeld: plak hieronder een betaallink die je in je bank-app hebt gemaakt (bijvoorbeeld Rabo Smart Pay of Tikkie). Zet het verzoek op betaald zodra het geld binnen is.'}</p>
      <div class="row2">
        <label><span>Bedrag</span><input name="amount" inputmode="decimal" placeholder="25,00" required></label>
        <label><span>Versturen via</span><select name="channel">
          ${canMail ? '<option value="email">E-mail</option>' : ''}${canWa ? '<option value="whatsapp">WhatsApp</option>' : ''}</select></label>
      </div>
      <label><span>Omschrijving</span><input name="description" maxlength="200" placeholder="Bijvoorbeeld: haarproducten, of aanbetaling bruidskapsel" required></label>
      <label><span>Eigen betaallink${online ? ' (optioneel)' : ''}</span><input name="link" inputmode="url" placeholder="https://… uit Rabo Smart Pay, Tikkie of je bank-app" ${online ? '' : 'required'}></label>
      ${!canMail && !canWa ? '<div class="msg err">Van deze klant is geen e-mailadres of mobiel nummer bekend.</div>' : ''}
      <div id="pr-msg"></div>
      <div class="actions"><span></span><button class="btn" ${canMail || canWa ? '' : 'disabled'}>Betaalverzoek sturen</button></div>
    </form>
    ${list.length ? `<h3 style="margin-top:1.2rem">Eerdere online betalingen</h3>
      <table class="tbl plain">${list.map((p) => `<tr>
        <td>${dmyDate(p.created_at.slice(0, 10))}</td>
        <td>${p.kind === 'deposit' ? 'Aanbetaling' : esc(p.description)}${p.provider === 'link' ? ' <small class="muted-txt">eigen link</small>' : ''}</td>
        <td class="num">${euro(p.amount_cents)}</td>
        <td><span class="pill ${p.status === 'paid' ? 'ok' : ''}">${PAY_STATUS[p.status] || p.status}</span>${p.sale_number ? ` <small>bon ${esc(p.sale_number)}</small>` : ''}</td>
        <td>${['open', 'failed', 'canceled'].includes(p.status) ? `<button class="linkish" data-copy="${esc(p.url)}">link kopiëren</button> ${p.provider === 'link' ? ` <button class="linkish" data-linkpaid="${p.id}">betaald</button>` : ''} <button class="linkish" data-revoke="${p.id}">intrekken</button>` : ''}</td>
      </tr>`).join('')}</table>` : ''}`);
  $$('[data-copy]').forEach((b) => (b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copy); toast('Betaallink gekopieerd'); }));
  $$('[data-linkpaid]').forEach((b) => (b.onclick = async () => {
    if (!confirm('Is dit bedrag binnen op je rekening? Dan zetten we het op betaald en kun je het in de kassa verrekenen.')) return;
    try { await api(`/api/admin/payments/${b.dataset.linkpaid}/paid`, { method: 'POST' }); toast('Op betaald gezet'); openPayRequest(c); } catch (err) { toast(err.message); }
  }));
  $$('[data-revoke]').forEach((b) => (b.onclick = async () => {
    if (!confirm('Dit betaalverzoek intrekken? De link werkt dan niet meer.')) return;
    await api(`/api/admin/payments/${b.dataset.revoke}`, { method: 'DELETE' });
    openPayRequest(c);
  }));
  $('#pr-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const cents = parseEuro(f.amount.value);
    if (!(cents >= 100)) { $('#pr-msg').innerHTML = '<div class="msg err">Vul een bedrag in van minimaal € 1,00</div>'; return; }
    const link = f.link.value.trim();
    if (link && !/^https:\/\/\S+$/.test(link)) { $('#pr-msg').innerHTML = '<div class="msg err">De betaallink moet beginnen met https://</div>'; return; }
    try {
      const r = await api('/api/admin/payment-requests', { method: 'POST', body: { customer_id: c.id, amount_cents: cents, description: f.description.value.trim(), channel: f.channel.value, ...(link ? { link } : {}) } });
      if (r.message.status === 'manual') await sendManual(r.message);
      closeModal();
      toast(r.message.status === 'manual' ? 'Betaalverzoek klaargezet in je mail/WhatsApp' : 'Betaalverzoek verstuurd');
      showCustomer(c.id);
    } catch (err) { $('#pr-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

/** Online betaalde, nog niet verrekende bedragen van de klant op de bon (voor de kassa) */
async function loadOnlineCredits() {
  const t = K.ticket;
  const cid = t.customer?.id;
  if (!cid) { t.online = []; return; }
  if (t.onlineFor === cid) return;
  t.onlineFor = cid;
  const rows = await api(`/api/admin/payments?customer_id=${cid}`).catch(() => []);
  t.online = rows.filter((p) => p.status === 'paid' && !p.used_sale_id);
  if (K.ticket === t && t.online.length) renderTicket();
}

function onlinePayButtons() {
  const t = K.ticket;
  const avail = (t.online || []).filter((o) => !t.payments.some((p) => p.payment_id === o.id));
  return avail.map((o) => `<button class="btn ghost" data-online="${o.id}" ${!t.lines.length ? 'disabled' : ''} title="${esc(o.description)}">Online betaald ${euro(o.amount_cents)}</button>`).join('');
}

function addOnlinePayment(id) {
  const t = K.ticket;
  const o = (t.online || []).find((x) => x.id === Number(id));
  if (!o) return;
  t.payments.unshift({ method: 'online', payment_id: o.id, amount_cents: o.amount_cents, label: o.kind === 'deposit' ? 'aanbetaling' : o.description });
  // Al met pin/contant afgerekend: dat bedrag verlagen met wat online al betaald is
  let over = -ticketTotals().rest;
  for (const p of [...t.payments].reverse()) {
    if (over <= 0) break;
    if (p.method !== 'pin' && p.method !== 'cash') continue;
    const take = Math.min(over, p.amount_cents);
    p.amount_cents -= take;
    over -= take;
  }
  t.payments = t.payments.filter((p) => p.amount_cents > 0 || p.method === 'online');
  renderTicket();
}
