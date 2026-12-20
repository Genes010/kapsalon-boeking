// Rapportage: omzet en btw per maand/kwartaal/jaar, en inzichten over een gekozen periode
// (populairste behandelingen, drukste momenten, omzet per klant, producten, medewerkers).

const RP = { sub: 'omzet', group: 'month', year: null, preset: 'month', from: null, to: null, rev: null };

function showReports() {
  $$('#rp-seg [data-rpsub]').forEach((b) => {
    b.classList.toggle('on', b.dataset.rpsub === RP.sub);
    b.onclick = () => { RP.sub = b.dataset.rpsub; showReports(); };
  });
  $$('[data-rppage]').forEach((p) => p.classList.toggle('hidden', p.dataset.rppage !== RP.sub));
  if (RP.sub === 'omzet') loadRevenue(); else loadInsights();
}

// ---------- Omzet en btw ----------
const RP_GROUP = { month: 'Per maand', quarter: 'Per kwartaal', year: 'Per jaar' };
function rpPeriodLabel(key, group) {
  if (group === 'month') return `${MONTHS[Number(key.slice(5, 7)) - 1]}`;
  if (group === 'quarter') return `${key.slice(5)} (${['jan–mrt', 'apr–jun', 'jul–sep', 'okt–dec'][Number(key.slice(6)) - 1]})`;
  return key;
}

async function loadRevenue() {
  RP.year = RP.year || Number(S.boot.today.slice(0, 4));
  let r;
  try { r = await api(`/api/admin/reports/revenue?group=${RP.group}&year=${RP.year}`); } catch (e) { return toast(e.message); }
  RP.rev = r;
  const years = r.years.includes(RP.year) ? r.years : [RP.year, ...r.years];
  const max = Math.max(1, ...r.rows.map((x) => x.gross_cents));
  const todayKey = RP.group === 'month' ? S.boot.today.slice(0, 7) : RP.group === 'quarter' ? `${S.boot.today.slice(0, 4)}-K${Math.floor((Number(S.boot.today.slice(5, 7)) - 1) / 3) + 1}` : S.boot.today.slice(0, 4);
  const vatCell = (row, rate) => (row.vat[rate] ? euro(row.vat[rate].vat_cents) : '<span class="muted-txt">–</span>');
  $('#rp-omzet').innerHTML = `
    <div class="toolbar" style="padding-left:0">
      <div class="seg" id="rp-group">${Object.entries(RP_GROUP).map(([k, l]) => `<button data-g="${k}" class="${k === RP.group ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${RP.group !== 'year' ? `<select id="rp-year" class="small-select">${years.map((y) => `<option ${y === RP.year ? 'selected' : ''}>${y}</option>`).join('')}</select>` : ''}
      <span class="grow"></span><button class="btn small ghost" id="rp-xlsx">⬇ Excel</button>
    </div>
    <div class="rp-tiles">
      <div class="rp-tile"><span>Omzet incl. btw</span><strong>${euro(r.total.gross_cents)}</strong></div>
      <div class="rp-tile"><span>Omzet excl. btw</span><strong>${euro(r.total.net_cents)}</strong></div>
      <div class="rp-tile"><span>Btw (af te dragen)</span><strong>${euro(r.total.vat_cents)}</strong>
        <small>${r.rates.map((x) => `${x}%: ${euro(r.total.vat[x]?.vat_cents || 0)}`).join(' · ')}</small></div>
      <div class="rp-tile"><span>Bonnen / facturen</span><strong>${r.total.sales} / ${r.total.invoices}</strong></div>
    </div>
    <div class="card rp-table-wrap"><table class="tbl rp-rev">
      <tr><th>${RP.group === 'month' ? `Maand ${RP.year}` : RP.group === 'quarter' ? `Kwartaal ${RP.year}` : 'Jaar'}</th><th class="rp-barcol"></th><th class="num">Incl. btw</th><th class="num">Excl. btw</th>
        ${r.rates.map((x) => `<th class="num">Btw ${x}%</th>`).join('')}<th class="num">Btw totaal</th><th class="num">Waarvan facturen</th><th class="num">Fooi</th></tr>
      ${r.rows.map((x) => `<tr class="${x.key === todayKey ? 'rp-now' : ''} ${!x.sales && !x.invoices ? 'muted' : ''}">
        <td>${rpPeriodLabel(x.key, RP.group)}</td>
        <td class="rp-barcol"><span class="rp-bar" style="width:${(x.gross_cents / max) * 100}%" title="${rpPeriodLabel(x.key, RP.group)}: ${euro(x.gross_cents)} incl. btw"></span></td>
        <td class="num"><strong>${euro(x.gross_cents)}</strong></td><td class="num">${euro(x.net_cents)}</td>
        ${r.rates.map((rt) => `<td class="num">${vatCell(x, rt)}</td>`).join('')}<td class="num"><strong>${euro(x.vat_cents)}</strong></td>
        <td class="num">${x.invoice_cents ? euro(x.invoice_cents) : ''}</td><td class="num">${x.tip_cents ? euro(x.tip_cents) : ''}</td></tr>`).join('')}
      <tr class="rp-total"><td>Totaal</td><td></td><td class="num">${euro(r.total.gross_cents)}</td><td class="num">${euro(r.total.net_cents)}</td>
        ${r.rates.map((rt) => `<td class="num">${vatCell(r.total, rt)}</td>`).join('')}<td class="num">${euro(r.total.vat_cents)}</td>
        <td class="num">${r.total.invoice_cents ? euro(r.total.invoice_cents) : ''}</td><td class="num">${r.total.tip_cents ? euro(r.total.tip_cents) : ''}</td></tr>
    </table></div>
    <p class="meta-line">Omzet = kassabonnen en facturen (op factuurdatum), na korting en creditbonnen/-facturen. Verkochte cadeaubonnen tellen pas mee als ze besteed worden (dan zitten ze in de bon). Fooi is geen omzet en staat apart. De btw is per bon berekend, zoals op de bon zelf. Laat je aangifte altijd even nakijken door je boekhouder.${r.total.giftcards_cents ? ` Cadeaubonnen verkocht in deze periode: ${euro(r.total.giftcards_cents)}.` : ''}</p>`;
  $$('#rp-group [data-g]').forEach((b) => (b.onclick = () => { RP.group = b.dataset.g; loadRevenue(); }));
  $('#rp-year')?.addEventListener('change', (e) => { RP.year = Number(e.target.value); loadRevenue(); });
  $('#rp-xlsx').onclick = () => {
    const money = '#,##0.00';
    const c = (v) => Math.round(v) / 100;
    const rows = [[RP.group === 'month' ? 'Maand' : RP.group === 'quarter' ? 'Kwartaal' : 'Jaar', 'Omzet incl. btw', 'Omzet excl. btw', ...r.rates.flatMap((x) => [`Omzet ${x}% excl.`, `Btw ${x}%`]), 'Btw totaal', 'Waarvan facturen', 'Fooi', 'Bonnen', 'Facturen']];
    for (const x of [...r.rows, r.total]) {
      rows.push([x === r.total ? 'Totaal' : `${rpPeriodLabel(x.key, RP.group)}${RP.group !== 'year' ? ` ${RP.year}` : ''}`, c(x.gross_cents), c(x.net_cents),
        ...r.rates.flatMap((rt) => [c(x.vat[rt]?.net_cents || 0), c(x.vat[rt]?.vat_cents || 0)]), c(x.vat_cents), c(x.invoice_cents), c(x.tip_cents), x.sales, x.invoices]);
    }
    const data = window.XLSXLite.writeXlsxBook([{ name: 'Omzet en btw', rows, widths: [18, 14, 14, ...r.rates.flatMap(() => [14, 11]), 12, 14, 10, 9, 9],
      numFmt: [null, money, money, ...r.rates.flatMap(() => [money, money]), money, money, money, '0', '0'] }]);
    saveBlob(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `${S.boot.settings.salon_name} omzet en btw ${RP.group === 'year' ? 'per jaar' : `${RP_GROUP[RP.group].toLowerCase()} ${RP.year}`}.xlsx`);
  };
}

// ---------- Inzichten ----------
const RP_PRESETS = { week: 'Deze week', month: 'Deze maand', lastmonth: 'Vorige maand', quarter: 'Dit kwartaal', year: 'Dit jaar', lastyear: 'Vorig jaar', d30: 'Laatste 30 dagen', d90: 'Laatste 90 dagen', custom: 'Zelf kiezen' };
function rpPresetRange(p) {
  const t = S.boot.today, y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
  const iso = (yy, mm, dd) => `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  const lastDay = (yy, mm) => new Date(yy, mm, 0).getDate();
  if (p === 'week') { const d = parseDate(t); const back = (d.getDay() + 6) % 7; return [addDaysISO(t, -back), addDaysISO(t, 6 - back)]; }
  if (p === 'month') return [iso(y, m, 1), iso(y, m, lastDay(y, m))];
  if (p === 'lastmonth') { const yy = m === 1 ? y - 1 : y, mm = m === 1 ? 12 : m - 1; return [iso(yy, mm, 1), iso(yy, mm, lastDay(yy, mm))]; }
  if (p === 'quarter') { const q0 = Math.floor((m - 1) / 3) * 3 + 1; return [iso(y, q0, 1), iso(y, q0 + 2, lastDay(y, q0 + 2))]; }
  if (p === 'year') return [iso(y, 1, 1), iso(y, 12, 31)];
  if (p === 'lastyear') return [iso(y - 1, 1, 1), iso(y - 1, 12, 31)];
  if (p === 'd30') return [addDaysISO(t, -29), t];
  if (p === 'd90') return [addDaysISO(t, -89), t];
  return [RP.from || iso(y, m, 1), RP.to || t];
}

/** Horizontale staafjes: één kleur, met het getal ernaast */
function rpBars(items, { value, label = (x) => x.label, fmt = (v) => v, sub = () => '' }) {
  if (!items.length) return '<p class="muted-txt">Geen gegevens in deze periode.</p>';
  const max = Math.max(1, ...items.map(value));
  return `<ol class="rp-bars">${items.map((x, i) => `<li title="${esc(label(x))}: ${esc(String(fmt(value(x))))}">
    <span class="rp-rank">${i + 1}</span><span class="rp-lbl">${esc(label(x))}</span>
    <span class="rp-track"><span class="rp-bar" style="width:${(value(x) / max) * 100}%"></span></span><span class="rp-val">${sub(x) ? `<small>${sub(x)}</small> ` : ''}${fmt(value(x))}</span></li>`).join('')}</ol>`;
}

async function loadInsights() {
  const [from, to] = rpPresetRange(RP.preset);
  RP.from = from; RP.to = to;
  const box = $('#rp-inzichten');
  if (!$('#rp-preset')) {
    box.innerHTML = `<div class="toolbar" style="padding-left:0">
        <select id="rp-preset" class="small-select">${Object.entries(RP_PRESETS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <label class="inline">Van <input type="date" id="rp-from" class="datepick"></label>
        <label class="inline">t/m <input type="date" id="rp-to" class="datepick"></label>
      </div><div id="rp-ins-body"></div>`;
    $('#rp-preset').onchange = (e) => { RP.preset = e.target.value; loadInsights(); };
    const custom = () => { RP.preset = 'custom'; RP.from = $('#rp-from').value; RP.to = $('#rp-to').value; loadInsights(); };
    $('#rp-from').onchange = custom;
    $('#rp-to').onchange = custom;
  }
  $('#rp-preset').value = RP.preset;
  $('#rp-from').value = from;
  $('#rp-to').value = to;
  let r;
  try { r = await api(`/api/admin/reports/insights?from=${from}&to=${to}`); } catch (e) { $('#rp-ins-body').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return; }
  const a = r.appointments;
  const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '–');
  const order = [1, 2, 3, 4, 5, 6, 0];
  const hours = [];
  for (let h = 0; h < 24; h++) if (r.heat.some((row) => row[h])) hours.push(h);
  const hMin = hours.length ? Math.min(...hours) : 9, hMax = hours.length ? Math.max(...hours) : 17;
  const hourList = Array.from({ length: hMax - hMin + 1 }, (_, i) => hMin + i);
  const heatMax = Math.max(1, ...r.heat.flat());
  let peak = null;
  for (const d of order) for (const h of hourList) if (!peak || r.heat[d][h] > peak.n) peak = { d, h, n: r.heat[d][h] };
  const busiestDay = order.reduce((b, d) => (r.by_day[d] > r.by_day[b] ? d : b), order[0]);
  $('#rp-ins-body').innerHTML = `
    <p class="meta-line">${longDate(from)} t/m ${longDate(to)} (${r.days} ${r.days === 1 ? 'dag' : 'dagen'})</p>
    <div class="rp-tiles">
      <div class="rp-tile"><span>Afspraken</span><strong>${a.total}</strong><small>${pct(a.online, a.total)} online geboekt · ${Math.round(a.minutes / 60)} uur</small></div>
      <div class="rp-tile"><span>Omzet</span><strong>${euro(r.revenue.total_cents)}</strong><small>behandelingen ${euro(r.revenue.services_cents)} · producten ${euro(r.revenue.products_cents)}</small></div>
      <div class="rp-tile"><span>Gemiddeld per klant</span><strong>${euro(r.revenue.avg_customer_cents)}</strong><small>${r.customers.paying} betalende klanten</small></div>
      <div class="rp-tile"><span>Gemiddelde bon</span><strong>${euro(r.revenue.avg_doc_cents)}</strong><small>${r.revenue.docs} bonnen en facturen</small></div>
      <div class="rp-tile"><span>Klanten</span><strong>${r.customers.unique}</strong><small>${r.customers.new} nieuw · ${r.customers.returning} terugkerend</small></div>
      <div class="rp-tile"><span>Geannuleerd / no-show</span><strong>${a.cancelled} / ${a.no_show}</strong><small>${pct(a.cancelled, a.total + a.cancelled)} geannuleerd · ${pct(a.no_show, a.total)} no-show</small></div>
    </div>
    <div class="rp-grid">
      <div class="card"><h3>Meest geboekte behandelingen</h3>${rpBars(r.top_booked, { value: (x) => x.count, fmt: (v) => `${v}×` })}</div>
      <div class="card"><h3>Populairste behandelingen (omzet)</h3>${rpBars(r.top_service_revenue, { value: (x) => x.cents, fmt: euro, sub: (x) => `${x.count}×` })}</div>
      <div class="card"><h3>Meest verkochte producten</h3>${rpBars(r.top_products, { value: (x) => x.count, fmt: (v) => `${v}×`, sub: (x) => euro(x.cents) })}</div>
      <div class="card rp-wide"><h3>Drukste momenten</h3>
        <p class="meta-line" style="margin-top:0">${peak?.n ? `Het drukst op <strong>${DAYS[peak.d]} rond ${peak.h}:00</strong> · drukste dag van de week: <strong>${DAYS[busiestDay]}</strong>${r.busiest_date ? ` · drukste datum: <strong>${longDate(r.busiest_date.date)}</strong> (${r.busiest_date.count} afspraken)` : ''}` : 'Nog geen afspraken in deze periode.'}</p>
        <div class="rp-heat-wrap"><table class="rp-heat"><tr><th></th>${hourList.map((h) => `<th>${h}</th>`).join('')}<th class="num">Totaal</th></tr>
          ${order.map((d) => `<tr><th>${DAYS_SHORT[d]}</th>${hourList.map((h) => { const n = r.heat[d][h]; return `<td title="${DAYS[d]} ${h}:00–${h + 1}:00: ${n} afspraken" style="--v:${n ? 0.12 + (n / heatMax) * 0.88 : 0}">${n || ''}</td>`; }).join('')}<td class="num">${r.by_day[d]}</td></tr>`).join('')}
        </table></div>
        <p class="meta-line">Aantal afspraken per weekdag en beginuur; hoe donkerder, hoe drukker.</p></div>
      <div class="card"><h3>Omzet per medewerker</h3>${rpBars(r.staff_revenue, { value: (x) => x.cents, fmt: euro })}</div>
      <div class="card"><h3>Afspraken per medewerker</h3>${rpBars(a.per_staff, { value: (x) => x.count, fmt: (v) => `${v}` })}</div>
      <div class="card"><h3>Beste klanten (omzet)</h3>${rpBars(r.top_customers, { value: (x) => x.cents, fmt: euro })}</div>
    </div>`;
}
