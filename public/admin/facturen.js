// Facturen (Kassa → Facturen): factuur maken voor een klant of bedrijf, bekijken/printen, mailen,
// betaald zetten en crediteren. De factuur zelf staat op factuur.html (ook voor de klant, via een link).

const INV = { status: 'open', q: '' };
const INV_STATUS = { draft: 'concept', open: 'open', paid: 'betaald', credited: 'gecrediteerd' };
const INV_METHOD = { bank: 'Bankoverschrijving', pin: 'Pin', cash: 'Contant', link: 'Betaallink (bank-app / Tikkie)', online: 'Online (Mollie)' };
const invUrl = (inv, print) => `${new URL('../factuur.html', location.href).href}?t=${encodeURIComponent(inv.token)}${print ? '&print=1' : ''}`;

let invBound = false;
function bindInvoices() {
  if (invBound) return;
  invBound = true;
  $$('#inv-filter [data-st]').forEach((b) => (b.onclick = () => {
    INV.status = b.dataset.st;
    $$('#inv-filter [data-st]').forEach((x) => x.classList.toggle('on', x === b));
    loadInvoices();
  }));
  $('#inv-q').oninput = debounce(() => { INV.q = $('#inv-q').value.trim(); loadInvoices(); }, 200);
  $('#inv-new').onclick = () => openInvoiceEditor({});
}

async function loadInvoices() {
  bindInvoices();
  try {
    const r = await api(`/api/admin/invoices?status=${INV.status}&q=${encodeURIComponent(INV.q)}`);
    $('#inv-sum').innerHTML = (r.open_count
      ? `${r.open_count} openstaand${r.open_count === 1 ? 'e factuur' : 'e facturen'}: <strong>${euro(r.open_cents)}</strong>${r.overdue_count ? ` · <span class="inv-late">${r.overdue_count} over de vervaldatum</span>` : ''}`
      : 'Geen openstaande facturen.')
      + (r.draft_count && INV.status !== 'draft' ? ` · <button class="linkish" id="inv-drafts">${r.draft_count} concept${r.draft_count === 1 ? '' : 'en'} nog af te maken</button>` : '');
    $('#inv-drafts')?.addEventListener('click', () => $('#inv-filter [data-st="draft"]').click());
    const cnt = $('#inv-filter [data-st="draft"] .cnt');
    if (cnt) cnt.textContent = r.draft_count ? ` (${r.draft_count})` : '';
    $('#inv-list').innerHTML = r.invoices.length ? `<table class="tbl">
      <tr><th>Nummer</th><th>Datum</th><th>Klant</th><th class="num">Bedrag</th><th>Vervaldatum</th><th>Status</th></tr>
      ${r.invoices.map((x) => `<tr data-inv="${x.id}" class="clickable">
        <td>${x.status === 'draft' ? '<em class="muted-txt">Concept</em> <small class="muted-txt">✎ verder bewerken</small>' : `<strong>${esc(x.number)}</strong>`}${x.credit_of ? ' <small class="muted-txt">credit</small>' : ''}</td><td>${dmyDate(x.date)}</td>
        <td>${esc(x.to_company || x.to_name) || '<span class="muted-txt">(nog geen naam)</span>'}${x.to_company ? ` <small class="muted-txt">${esc(x.to_name)}</small>` : ''}</td>
        <td class="num">${euro(x.total_cents)}</td><td>${x.total_cents > 0 && x.status !== 'draft' ? dmyDate(x.due_date) : ''}</td>
        <td>${invPill(x)}</td></tr>`).join('')}</table>`
      : `<div class="empty">${INV.status === 'open' ? 'Geen openstaande facturen.' : INV.status === 'draft' ? 'Geen concepten. Met <em>Concept opslaan</em> bewaar je een factuur om later af te maken.' : 'Nog geen facturen.'} Maak er een met <em>+ Nieuwe factuur</em>.</div>`;
    $$('#inv-list [data-inv]').forEach((tr) => (tr.onclick = () => openInvoice(Number(tr.dataset.inv))));
  } catch (e) { toast(e.message); }
}

function invPill(x) {
  if (x.status === 'draft') return '<span class="pill inv-st draft">concept</span>';
  if (x.overdue) return '<span class="pill inv-st late">te laat</span>';
  if (x.total_cents < 0) return '<span class="pill inv-st credited">creditfactuur</span>';
  return `<span class="pill inv-st ${x.status}">${INV_STATUS[x.status] || x.status}</span>${x.sent_at ? ' <small class="muted-txt" title="Gemaild">✉</small>' : ''}`;
}

// ---------- Factuur maken ----------
/** Nieuwe factuur, of (met invoice) een opgeslagen concept verder bewerken */
function openInvoiceEditor({ customer = null, lines = [], invoice = null }) {
  const st = S.boot.settings;
  const inv = invoice;
  const pick = (l) => ({ kind: l.kind, ref_id: l.ref_id ?? null, description: l.description, qty: l.qty, unit_price_cents: l.unit_price_cents, discount_cents: l.discount_cents || 0, vat_rate: l.vat_rate });
  const data = {
    id: inv?.id || null,
    customer: inv ? (inv.customer_id ? { id: inv.customer_id, first_name: inv.to_name, last_name: '' } : null) : customer,
    lines: (inv ? inv.lines : lines).map(pick),
  };
  const today = S.boot.today;
  // Een concept van een eerdere dag krijgt bij afmaken de datum van vandaag
  const startDate = inv ? (inv.date < today ? today : inv.date) : today;
  const dueDays = inv ? Math.max(0, Math.round((new Date(inv.due_date) - new Date(inv.date)) / 864e5)) : (st.invoice_due_days ?? 14);
  const svcs = S.boot.services.filter((s) => s.active !== 0 && !s.variant_count);
  const prods = (S.boot.products || []).filter((p) => p.active !== 0 && !p.consumable);
  openModal(inv ? 'Conceptfactuur' : 'Nieuwe factuur', `
    <form id="inv-form" class="inv-form">
      ${inv ? `<p class="inv-draftnote">✎ Concept van ${dmyDate(inv.date)}. Het krijgt pas een factuurnummer als je op <em>Factuur maken</em> klikt; daarna kun je hem versturen.</p>` : ''}
      <h3 style="margin-top:0">Aan</h3>
      <div id="inv-cust"></div>
      <div class="row2">
        <label><span>Bedrijf (optioneel)</span><input name="to_company" maxlength="200"></label>
        <label><span>Naam *</span><input name="to_name" maxlength="200" required></label>
      </div>
      <div class="row2">
        <label><span>Adres</span><textarea name="to_address" rows="2" placeholder="Straat 1&#10;1234 AB Plaats"></textarea></label>
        <div><label><span>E-mail</span><input name="to_email" type="email"></label>
          <label><span>Kenmerk of btw-nummer klant (optioneel)</span><input name="to_extra" maxlength="200"></label></div>
      </div>
      <h3>Regels</h3>
      <div id="inv-lines"></div>
      <div class="inv-add">
        <input id="inv-find" type="search" class="inv-find" placeholder="+ Regel toevoegen: typ om te zoeken…" autocomplete="off" aria-label="Regel toevoegen">
        <div id="inv-drop" class="inv-drop hidden" role="listbox"></div>
        <select id="inv-pick" data-nosearch hidden><option value="">+ Regel toevoegen…</option>
          <optgroup label="Behandelingen">${svcs.map((s) => `<option value="service:${s.id}">${esc(s.name)} · ${euro(s.price_cents)}</option>`).join('')}</optgroup>
          ${prods.length ? `<optgroup label="Producten">${prods.map((p) => `<option value="product:${p.id}">${esc(p.name)}${p.size ? ` ${esc(p.size)}` : ''} · ${euro(p.price_cents)}</option>`).join('')}</optgroup>` : ''}
          <option value="custom">Vrije regel (eigen omschrijving en prijs)</option>
        </select>
      </div>
      <div id="inv-total" class="inv-total"></div>
      <h3>Betaling</h3>
      <div class="row3">
        <label><span>Factuurdatum</span><input type="date" name="date" value="${startDate}"></label>
        <label><span>Betalen binnen (dagen)</span><input type="number" name="due_days" min="0" max="120" value="${dueDays}"></label>
        <label><span>Eigen betaallink (optioneel)</span><input name="pay_url" placeholder="https://… (Rabo Smart Pay, Tikkie)"></label>
      </div>
      <p class="meta-line" style="margin-top:-.4rem"><span>${st.iban ? `Op de factuur staat: overmaken naar ${esc(st.iban)} o.v.v. het factuurnummer.` : 'Tip: vul bij Instellingen → Kassa je IBAN in, dan staat dat op de factuur.'}</span>${S.boot.channels?.mollie || S.boot.channels?.demo ? ' <span>De klant kan ook online betalen (iDEAL) via de link in de factuur.</span>' : ''}</p>
      <label><span>Opmerking op de factuur (optioneel)</span><textarea name="note" rows="2"></textarea></label>
      <label class="radio"><input type="checkbox" name="ask_save" ${localStorage.getItem('inv_ask_save') === '0' ? '' : 'checked'}> Na het maken vragen waar ik de pdf wil opslaan</label>
      <div id="inv-msg"></div>
      <div class="actions inv-edacts">
        ${inv ? '<button type="button" class="linkish" style="color:var(--err)" id="inv-del">Concept verwijderen</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn ghost" onclick="closeModal()">Annuleren</button>
        <button type="button" class="btn ghost" id="inv-draft" title="Bewaren en later verder gaan">Concept opslaan</button>
        <button class="btn" id="inv-save">Factuur maken</button>
      </div>
      <p class="meta-line">Een concept kun je later afmaken via Facturen → Concepten. Producten op een concept gaan wel meteen van de voorraad.</p>
    </form>`, { wide: true });
  const f = $('#inv-form');
  const fillFrom = (c) => {
    f.to_name.value = [c.first_name, c.last_name].filter(Boolean).join(' ');
    f.to_email.value = c.email || '';
    f.to_address.value = [c.address, [c.postcode, c.city].filter(Boolean).join(' ')].filter(Boolean).join('\n');
  };
  const drawCust = () => {
    const box = $('#inv-cust');
    if (data.customer) {
      box.innerHTML = `<div class="inv-custsel">👤 <strong>${esc(fullName(data.customer))}</strong> <span class="muted-txt">(komt bij de klant onder Facturen)</span> <button type="button" class="linkish" id="inv-cust-x">andere klant</button></div>`;
      $('#inv-cust-x').onclick = () => { data.customer = null; drawCust(); };
      return;
    }
    box.innerHTML = `<label><span>Klant zoeken of door de lijst scrollen (of hieronder zelf invullen)</span><input id="inv-cs" data-clear placeholder="Naam, telefoon of e-mail"></label><div id="inv-cs-res"></div>`;
    customerBrowser($('#inv-cs'), $('#inv-cs-res'), (c) => { data.customer = c; fillFrom(c); drawCust(); }, { onFocus: true });
  };
  const lineTotal = (l) => Math.max(0, l.qty * l.unit_price_cents - (l.discount_cents || 0));
  const drawTotal = () => {
    const tot = data.lines.reduce((s, l) => s + lineTotal(l), 0);
    $('#inv-total').innerHTML = data.lines.length ? `Totaal <strong>${euro(tot)}</strong> incl. btw` : '';
  };
  const drawLines = () => {
    $('#inv-lines').innerHTML = data.lines.length ? `<table class="tbl plain inv-ltbl"><tr><th>Omschrijving</th><th>Aantal</th><th>Prijs incl. btw</th><th>Korting</th><th>Btw</th><th class="num">Totaal</th><th></th></tr>
      ${data.lines.map((l, i) => `<tr data-i="${i}">
        <td>${l.kind === 'custom' ? `<input data-k="description" value="${esc(l.description || '')}" placeholder="Omschrijving">` : esc(l.description)}</td>
        <td><input data-k="qty" type="number" min="1" max="999" value="${l.qty}" style="width:64px"></td>
        <td><input data-k="price" inputmode="decimal" value="${euroInput(l.unit_price_cents)}" style="width:90px"></td>
        <td><input data-k="discount" value="${l.discount_cents ? euroInput(l.discount_cents) : ''}" placeholder="€ of %" title="Korting: bedrag (5,00) of percentage (10%)" style="width:74px"></td>
        <td>${l.kind === 'custom' ? `<select data-k="vat">${[21, 9, 0].map((r) => `<option ${r === l.vat_rate ? 'selected' : ''}>${r}</option>`).join('')}</select>` : `${l.vat_rate}%`}</td>
        <td class="num">${euro(lineTotal(l))}</td><td><button type="button" class="iconbtn sm" data-del>×</button></td></tr>`).join('')}</table>`
      : '<p class="muted-txt">Nog geen regels.</p>';
    drawTotal();
    $$('#inv-lines [data-i]').forEach((tr) => {
      const l = data.lines[Number(tr.dataset.i)];
      // Bij typen alleen de bedragen bijwerken (niet de tabel opnieuw opbouwen, dan blijft de cursor staan)
      $$('[data-k]', tr).forEach((inp) => (inp.oninput = inp.onchange = (ev) => {
        const k = inp.dataset.k;
        if (k === 'description') l.description = inp.value;
        if (k === 'qty') l.qty = Math.max(1, Math.round(Number(inp.value) || 1));
        if (k === 'price') { const v = parseEuro(inp.value); if (v >= 0) l.unit_price_cents = v; }
        if (k === 'discount') {
          // Bedrag (5,00) of percentage (10%); een percentage blijft kloppen als aantal of prijs verandert
          l._pct = inp.value.includes('%') ? inp.value : null;
          const v = parseDiscount(inp.value, l.qty * l.unit_price_cents);
          if (v >= 0) l.discount_cents = Math.min(v, l.qty * l.unit_price_cents);
          else if (ev?.type === 'change') toast('Vul bij korting een bedrag (5,00) of percentage (10%) in');
        } else if ((k === 'qty' || k === 'price') && l._pct) {
          l.discount_cents = parseDiscount(l._pct, l.qty * l.unit_price_cents) || 0;
        }
        if (k === 'vat') l.vat_rate = Number(inp.value);
        $('td.num', tr).textContent = euro(lineTotal(l));
        drawTotal();
      }));
      $('[data-del]', tr).onclick = () => { data.lines.splice(Number(tr.dataset.i), 1); drawLines(); };
    });
  };
  // Zoekveld als knop: bij klikken alle behandelingen en producten eronder, typen filtert live
  {
    const find = $('#inv-find'), drop = $('#inv-drop'), pick = $('#inv-pick');
    const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    let hits = [], cur = 0;
    const choose = (v) => { pick.value = v; pick.dispatchEvent(new Event('change')); find.value = ''; drop.classList.add('hidden'); };
    const draw = () => {
      const words = norm(find.value).split(/\s+/).filter(Boolean);
      const html = [];
      hits = [];
      for (const node of pick.children) {
        const opts = node.tagName === 'OPTGROUP' ? [...node.children] : [node];
        const ok = opts.filter((o) => o.value && (!words.length || words.every((w) => norm(o.textContent).includes(w)) || o.value === 'custom'));
        if (!ok.length) continue;
        if (node.tagName === 'OPTGROUP') html.push(`<div class="inv-drop-h">${esc(node.label)}</div>`);
        for (const o of ok) { html.push(`<div class="inv-drop-i" data-n="${hits.length}">${esc(o.textContent)}</div>`); hits.push(o.value); }
      }
      cur = Math.min(cur, Math.max(0, hits.length - 1));
      drop.innerHTML = html.join('') || '<div class="inv-drop-h">Niets gevonden</div>';
      $$('.inv-drop-i', drop).forEach((d) => {
        d.classList.toggle('on', Number(d.dataset.n) === cur);
        d.onmousedown = (e) => { e.preventDefault(); choose(hits[Number(d.dataset.n)]); };
      });
      drop.classList.remove('hidden');
    };
    find.onfocus = find.onclick = () => { cur = 0; draw(); };
    find.oninput = () => { cur = 0; draw(); };
    find.onblur = () => setTimeout(() => drop.classList.add('hidden'), 120);
    find.onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        cur = Math.max(0, Math.min(hits.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)));
        draw();
        $('.inv-drop-i.on', drop)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') { e.preventDefault(); if (hits[cur]) choose(hits[cur]); }
      else if (e.key === 'Escape' && !drop.classList.contains('hidden')) { e.preventDefault(); e.stopPropagation(); drop.classList.add('hidden'); }
    };
  }
  $('#inv-pick').onchange = (e) => {
    const v = e.target.value;
    e.target.value = '';
    if (!v) return;
    if (v === 'custom') data.lines.push({ kind: 'custom', description: '', qty: 1, unit_price_cents: 0, vat_rate: 21 });
    else {
      const [kind, id] = v.split(':');
      const it = kind === 'service' ? S.boot.services.find((s) => s.id === Number(id)) : S.boot.products.find((p) => p.id === Number(id));
      data.lines.push({ kind, ref_id: it.id, description: kind === 'product' && it.size ? `${it.name} ${it.size}` : it.name, qty: 1, unit_price_cents: it.price_cents, vat_rate: it.vat_rate });
    }
    drawLines();
    const last = $$('#inv-lines [data-k="description"]').pop();
    if (v === 'custom' && last) last.focus();
  };
  if (inv) {
    for (const k of ['to_company', 'to_name', 'to_address', 'to_email', 'to_extra', 'pay_url', 'note']) f[k].value = inv[k] || '';
  } else if (customer) fillFrom(customer);
  drawCust();
  drawLines();
  const body = () => ({
    customer_id: data.customer?.id ?? null, to_company: f.to_company.value, to_name: f.to_name.value, to_address: f.to_address.value,
    to_email: f.to_email.value, to_extra: f.to_extra.value, date: f.date.value, due_days: Number(f.due_days.value), pay_url: f.pay_url.value.trim(), note: f.note.value,
    lines: data.lines.map(pick),
  });
  // Bewaking: niet zomaar weg als je naast het venster klikt, op × of Esc drukt of op Annuleren
  let snapshot = JSON.stringify(body());
  const dirty = () => JSON.stringify(body()) !== snapshot || (!data.id && data.lines.length > 0);
  const refresh = () => { if (S.tab === 'kassa' && K.sub === 'facturen') loadInvoices(); if (S.tab === 'klanten' && CU.id) showCustomer(CU.id); };
  const showErr = (t) => { $('#inv-msg').innerHTML = `<div class="msg err">${esc(t)}</div>`; };
  const saveDraft = async () => {
    const r = data.id
      ? await api(`/api/admin/invoices/${data.id}`, { method: 'PUT', body: body() })
      : await api('/api/admin/invoices', { method: 'POST', body: { ...body(), draft: true } });
    data.id = r.invoice.id;
    snapshot = JSON.stringify(body());
    toast('Concept opgeslagen. Je vindt hem onder Facturen → Concepten');
    refresh();
    loadBoot(); // voorraad
    return r;
  };
  $('#inv-draft').onclick = async () => {
    try { await saveDraft(); closeModal(true); } catch (err) { showErr(err.message); }
  };
  $('#inv-del')?.addEventListener('click', async () => {
    if (!confirm('Dit concept verwijderen? De producten erop gaan terug op voorraad.')) return;
    try {
      await api(`/api/admin/invoices/${data.id}`, { method: 'DELETE' });
      toast('Concept verwijderd');
      closeModal(true);
      refresh();
      loadBoot();
    } catch (err) { showErr(err.message); }
  });
  S.modalDirty = dirty;
  S.modalGuard = () => {
    if (!dirty()) return true;
    const open = $('#inv-leave');
    if (open) { open.remove(); return false; } // nog een keer Esc: gewoon verder bewerken
    const box = document.createElement('div');
    box.id = 'inv-leave';
    box.className = 'inv-leave';
    box.innerHTML = `<div class="inv-leave-card" role="dialog" aria-modal="true">
      <h3>${data.id ? 'Wijzigingen opslaan?' : 'Factuur opslaan?'}</h3>
      <p>${data.id ? 'Je hebt dit concept aangepast.' : 'Deze factuur is nog niet gemaakt of opgeslagen.'} Wat wil je ermee doen?</p>
      <div class="inv-leave-btns">
        <button type="button" class="btn" data-a="save">Opslaan als concept</button>
        <button type="button" class="btn ghost danger-ghost" data-a="drop">${data.id ? 'Wijzigingen weggooien' : 'Weggooien'}</button>
        <button type="button" class="btn ghost" data-a="stay">Verder bewerken</button>
      </div></div>`;
    $('#modal-body').appendChild(box);
    box.onclick = async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (e.target === box || a === 'stay') return box.remove();
      if (a === 'drop') return closeModal(true);
      if (a === 'save') {
        try { await saveDraft(); closeModal(true); } catch (err) { box.remove(); showErr(err.message); }
      }
    };
    $('[data-a="save"]', box).focus();
    return false;
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = data.id
        ? await api(`/api/admin/invoices/${data.id}/finalize`, { method: 'POST', body: body() })
        : await api('/api/admin/invoices', { method: 'POST', body: body() });
      S.modalGuard = S.modalDirty = null;
      toast(`Factuur ${r.invoice.number} gemaakt`);
      localStorage.setItem('inv_ask_save', f.ask_save.checked ? '1' : '0');
      // Meteen het "Opslaan als"-venster (lukt alleen vlak na de klik; anders staat de knop klaar in het venster)
      const saved = f.ask_save.checked ? await saveInvoicePdf(r, { fallback: false }).catch(() => 'needclick') : 'skip';
      if (saved === 'saved') toast(`Factuur ${r.invoice.number} opgeslagen als pdf`);
      refresh();
      await loadBoot(); // voorraad
      openInvoice(r.invoice.id, { askSave: saved === 'needclick' || saved === 'cancelled' });
    } catch (err) { showErr(err.message); }
  };
}

// ---------- Factuur bekijken en afhandelen ----------
async function openInvoice(id, { askSave = false } = {}) {
  let r;
  try { r = await api(`/api/admin/invoices/${id}`); } catch (e) { return toast(e.message); }
  const inv = r.invoice;
  if (inv.status === 'draft') return openInvoiceEditor({ invoice: inv });
  const credit = inv.total_cents < 0;
  const open = inv.status === 'open' && !credit;
  openModal(`${credit ? 'Creditfactuur' : 'Factuur'} ${inv.number}`, `
    <div class="inv-detail">
      <div class="inv-dhead">
        <div><strong>${esc(inv.to_company || inv.to_name)}</strong>${inv.to_company ? `<br><span class="muted-txt">t.a.v. ${esc(inv.to_name)}</span>` : ''}
          ${inv.to_email ? `<br><span class="muted-txt">${esc(inv.to_email)}</span>` : ''}</div>
        <div class="inv-damount">${euro(inv.total_cents)}<br>${invPill(inv)}</div>
      </div>
      <dl class="inv-ddl"><dt>Datum</dt><dd>${dmyDate(inv.date)}</dd>${credit ? `<dt>Voor factuur</dt><dd>${esc(inv.credit_of_number || '')}</dd>` : `<dt>Vervaldatum</dt><dd>${dmyDate(inv.due_date)}</dd>`}
        ${inv.paid_at ? `<dt>Betaald</dt><dd>${dmyDate(inv.paid_at)} · ${esc(INV_METHOD[inv.paid_method] || inv.paid_method || '')}</dd>` : ''}
        ${inv.credited_by ? `<dt>Gecrediteerd</dt><dd>met ${esc(inv.credited_by)}</dd>` : ''}
        ${inv.sent_at ? `<dt>Gemaild</dt><dd>${dmyTime(inv.sent_at)}</dd>` : ''}</dl>
      <table class="tbl plain">${inv.lines.map((l) => `<tr><td>${l.qty} × ${esc(l.description)}</td><td class="muted-txt">${l.vat_rate}%</td><td class="num">${euro(l.total_cents)}</td></tr>`).join('')}
        ${inv.vat.map((v) => `<tr class="muted"><td>btw ${v.rate}%</td><td></td><td class="num">${euro(v.vat_cents)}</td></tr>`).join('')}</table>
      ${askSave ? `<div class="inv-saveask">💾 Waar wil je de factuur opslaan? <button class="btn small" id="inv-pdf2">Pdf opslaan…</button></div>` : ''}
      <div class="inv-acts">
        <button class="btn ghost" id="inv-pdf">⬇ Pdf opslaan…</button>
        <a class="btn ghost" href="${invUrl(inv)}" target="_blank" rel="noopener">Bekijken</a>
        <a class="btn ghost" href="${invUrl(inv, true)}" target="_blank" rel="noopener">Printen</a>
        ${credit ? '' : '<button class="btn ghost" id="inv-mail">✉ Mailen</button>'}
        <button class="btn ghost" id="inv-copy">Link kopiëren</button>
      </div>
      ${open ? `<div class="inv-paybox"><h3>Betaald?</h3>
        <div class="row3"><label><span>Hoe</span><select id="inv-pm">${Object.entries(INV_METHOD).filter(([k]) => k !== 'online').map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label><span>Datum</span><input type="date" id="inv-pd" value="${S.boot.today}"></label>
        <div style="align-self:end"><button class="btn" id="inv-paid">Op betaald zetten</button></div></div></div>` : ''}
      <div id="inv-dmsg"></div>
      <div class="actions">
        ${inv.status === 'paid' && !credit && inv.paid_method !== 'online' ? '<button class="linkish" id="inv-unpaid">Toch niet betaald</button>' : '<span></span>'}
        ${!credit && inv.status !== 'credited' ? '<button class="btn ghost danger-ghost" id="inv-credit">Creditfactuur maken</button>' : ''}
      </div>
    </div>`);
  const msg = (t, cls = 'err') => { $('#inv-dmsg').innerHTML = `<div class="msg ${cls}">${esc(t)}</div>`; };
  const after = () => { if (S.tab === 'kassa' && K.sub === 'facturen') loadInvoices(); if (S.tab === 'klanten' && CU.id) showCustomer(CU.id); };
  const savePdf = async () => {
    try {
      const res = await saveInvoicePdf(r);
      if (res === 'saved') toast('Pdf opgeslagen');
      if (res === 'downloaded') toast('Pdf staat in je map Downloads');
      if (res !== 'cancelled') $('.inv-saveask')?.remove();
    } catch (e) { toast(`Pdf opslaan lukte niet: ${e.message}`); }
  };
  $('#inv-pdf').onclick = savePdf;
  $('#inv-pdf2')?.addEventListener('click', savePdf);
  $('#inv-copy').onclick = () => { navigator.clipboard?.writeText(invUrl(inv)); toast('Link naar de factuur gekopieerd'); };
  $('#inv-mail')?.addEventListener('click', async () => {
    const to = prompt('Factuur mailen naar:', inv.to_email || '');
    if (!to) return;
    try {
      const x = await api(`/api/admin/invoices/${inv.id}/send`, { method: 'POST', body: { to } });
      if (x.message.status === 'manual') await sendManual(x.message);
      toast(x.message.status === 'manual' ? 'Mail klaargezet in je mailprogramma' : 'Factuur gemaild');
      after();
      openInvoice(inv.id);
    } catch (e) { msg(e.message); }
  });
  $('#inv-paid')?.addEventListener('click', async () => {
    try {
      await api(`/api/admin/invoices/${inv.id}/paid`, { method: 'POST', body: { method: $('#inv-pm').value, date: $('#inv-pd').value } });
      toast('Factuur op betaald gezet');
      after();
      openInvoice(inv.id);
    } catch (e) { msg(e.message); }
  });
  $('#inv-unpaid')?.addEventListener('click', async () => {
    if (!confirm('Deze factuur weer op open zetten?')) return;
    try { await api(`/api/admin/invoices/${inv.id}/unpaid`, { method: 'POST' }); after(); openInvoice(inv.id); } catch (e) { msg(e.message); }
  });
  $('#inv-credit')?.addEventListener('click', async () => {
    const reason = prompt(`Creditfactuur maken voor ${inv.number}? Een factuur wordt nooit gewijzigd of verwijderd; een creditfactuur draait hem terug${inv.status === 'paid' ? ' (het geld stort je zelf terug)' : ''}.\n\nReden (optioneel):`, '');
    if (reason === null) return;
    try {
      const c = await api(`/api/admin/invoices/${inv.id}/credit`, { method: 'POST', body: { reason } });
      toast(`Creditfactuur ${c.number} gemaakt`);
      await loadBoot();
      after();
      openInvoice(c.id);
    } catch (e) { msg(e.message); }
  });
}
