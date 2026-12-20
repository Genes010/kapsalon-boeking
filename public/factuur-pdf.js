// Factuur als pdf-bestand (A4), met het logo van de salon, gemaakt in de browser zonder externe bibliotheek.
// saveInvoicePdf(view) vraagt waar het bestand moet komen (Chrome/Edge: "Opslaan als"-venster dat de laatst
// gekozen map onthoudt); andere browsers downloaden het naar de gewone downloadmap.
// view = antwoord van /api/invoice/:token of /api/admin/invoices/:id ({ invoice, salon, can_pay_online }).

const PDF_W = 595.28, PDF_H = 841.89, PDF_M = 50;
// Breedtes (per 1000) van Helvetica en Helvetica-Bold voor de tekens 32 t/m 126
const PDF_HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const PDF_HELVB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
// Tekens buiten Latin-1 die in WinAnsi wel bestaan
const PDF_WIN = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };

function pdfEnc(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    const c = ch.codePointAt(0);
    let b = PDF_WIN[ch] ?? (c >= 32 && c <= 126 ? c : c >= 160 && c <= 255 ? c : 63);
    if (ch === '\u00A0') b = 32;
    const t = String.fromCharCode(b);
    out += t === '(' || t === ')' || t === '\\' ? `\\${t}` : t;
  }
  return out;
}
function pdfWidth(s, size, bold) {
  const tbl = bold ? PDF_HELVB : PDF_HELV;
  let w = 0;
  for (const ch of String(s ?? '')) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c <= 126) w += tbl[c - 32];
    else if ('iìíîïı'.includes(ch)) w += bold ? 278 : 222;
    else w += 556;
  }
  return (w * size) / 1000;
}
function pdfWrap(text, size, bold, max) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && pdfWidth(next, size, bold) > max) { out.push(line); line = word; } else line = next;
    }
    out.push(line);
  }
  return out;
}
function pdfFit(text, size, bold, max) {
  let t = String(text || '');
  if (pdfWidth(t, size, bold) <= max) return t;
  while (t && pdfWidth(`${t}…`, size, bold) > max) t = t.slice(0, -1);
  return `${t}…`;
}

/** Logo (data-url) als JPEG met witte achtergrond, voor in de pdf */
function pdfLogo(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 900 / img.width);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      resolve({ w: c.width, h: c.height, data: atob(c.toDataURL('image/jpeg', 0.92).split(',')[1]) });
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function makeInvoicePdf(view) {
  const inv = view.invoice, s = view.salon;
  const credit = inv.total_cents < 0;
  const eur = (c) => `€ ${(c < 0 ? '-' : '')}${(Math.abs(c) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
  const dmyP = (iso) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');
  const ibanP = (v) => String(v || '').replace(/(.{4})/g, '$1 ').trim();
  const logo = await pdfLogo(s.logo);

  const pages = [];
  let ops = '';
  let y = PDF_M; // vanaf de bovenkant
  const color = (hex) => { const n = parseInt(hex.slice(1), 16); return `${((n >> 16) / 255).toFixed(3)} ${(((n >> 8) & 255) / 255).toFixed(3)} ${((n & 255) / 255).toFixed(3)}`; };
  const text = (str, x, yy, { size = 10, bold = false, col = '#222222', align = 'left' } = {}) => {
    const w = pdfWidth(str, size, bold);
    const xx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    ops += `BT ${color(col)} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${xx.toFixed(2)} ${(PDF_H - yy).toFixed(2)} Td (${pdfEnc(str)}) Tj ET\n`;
  };
  const line = (x1, yy, x2, { col = '#dddddd', w = 0.6 } = {}) => { ops += `${color(col)} RG ${w} w ${x1} ${(PDF_H - yy).toFixed(2)} m ${x2} ${(PDF_H - yy).toFixed(2)} l S\n`; };
  const rect = (x, yy, w, h, col) => { ops += `${color(col)} rg ${x} ${(PDF_H - yy - h).toFixed(2)} ${w} ${h.toFixed(2)} re f\n`; };
  const newPage = () => { pages.push(ops); ops = ''; y = PDF_M; };
  const need = (h) => { if (y + h > PDF_H - PDF_M) newPage(); };
  const R = PDF_W - PDF_M;

  // Kop: logo of naam links, gegevens van de salon rechts
  let headH = 24;
  if (logo) {
    const k = Math.min(170 / logo.w, 60 / logo.h);
    const w = logo.w * k, h = logo.h * k;
    ops += `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${PDF_M} ${(PDF_H - PDF_M - h).toFixed(2)} cm /Im1 Do Q\n`;
    headH = h;
  } else text(s.name, PDF_M, y + 16, { size: 16, bold: true });
  const salonLines = [s.address, s.phone ? `Tel. ${s.phone}` : '', s.kvk_number ? `KvK ${s.kvk_number}` : '', s.vat_number ? `Btw ${s.vat_number}` : '', s.iban ? `IBAN ${ibanP(s.iban)}` : ''].filter(Boolean);
  text(s.name, R, y + 10, { size: 10, bold: true, align: 'right' });
  salonLines.forEach((l, i) => text(l, R, y + 24 + i * 12, { size: 8.5, col: '#666666', align: 'right' }));
  y += Math.max(headH, 24 + salonLines.length * 12) + 34;

  // Stempel
  const stamp = inv.status === 'paid' && !credit ? ['BETAALD', '#1f7a3d'] : inv.status === 'credited' ? ['GECREDITEERD', '#888888'] : null;
  if (stamp) {
    const a = 12 * Math.PI / 180, c = Math.cos(a).toFixed(4), sn = Math.sin(a).toFixed(4);
    ops += `BT ${color(stamp[1])} rg /F2 26 Tf ${c} ${sn} ${-sn} ${c} ${R - pdfWidth(stamp[0], 26, true) - 10} ${(PDF_H - y - 6).toFixed(2)} Tm (${stamp[0]}) Tj ET\n`;
  }
  text(credit ? 'Creditfactuur' : 'Factuur', PDF_M, y + 4, { size: 22, bold: true });
  y += 30;

  // Aan en factuurgegevens
  const to = [inv.to_company, inv.to_company ? `t.a.v. ${inv.to_name}` : inv.to_name, ...String(inv.to_address || '').split('\n'), inv.to_extra].filter(Boolean);
  to.forEach((l, i) => text(pdfFit(l, 10, false, 260), PDF_M, y + 12 + i * 14, { size: 10 }));
  const meta = [['Factuurnummer', inv.number], ['Factuurdatum', dmyP(inv.date)], credit ? ['Voor factuur', inv.credit_of_number || ''] : ['Vervaldatum', dmyP(inv.due_date)]];
  meta.forEach(([k, v], i) => { text(k, 360, y + 12 + i * 15, { size: 9.5, col: '#777777' }); text(v, R, y + 12 + i * 15, { size: 10, bold: true, align: 'right' }); });
  y += Math.max(to.length * 14, meta.length * 15) + 32;

  // Regels
  const anyDisc = inv.lines.some((l) => l.discount_cents);
  const cols = anyDisc ? { qty: 300, price: 372, disc: 434, vat: 478 } : { qty: 330, price: 410, vat: 470 };
  const descMax = cols.qty - 40 - PDF_M;
  const head = () => {
    const h = { size: 7.5, bold: true, col: '#666666' };
    text('OMSCHRIJVING', PDF_M, y, h); text('AANTAL', cols.qty, y, { ...h, align: 'right' }); text('PRIJS', cols.price, y, { ...h, align: 'right' });
    if (anyDisc) text('KORTING', cols.disc, y, { ...h, align: 'right' });
    text('BTW', cols.vat, y, { ...h, align: 'right' }); text('TOTAAL', R, y, { ...h, align: 'right' });
    line(PDF_M, y + 6, R, { col: '#222222', w: 1 });
    y += 6;
  };
  head();
  for (const l of inv.lines) {
    if (y + 22 > PDF_H - PDF_M) { newPage(); head(); }
    const yy = y + 15;
    text(pdfFit(l.description, 10, false, descMax), PDF_M, yy);
    text(String(l.qty), cols.qty, yy, { align: 'right' });
    text(eur(l.unit_price_cents), cols.price, yy, { align: 'right' });
    if (anyDisc) text(l.discount_cents ? eur(l.discount_cents) : '', cols.disc, yy, { align: 'right' });
    text(`${l.vat_rate}%`, cols.vat, yy, { align: 'right' });
    text(eur(l.total_cents), R, yy, { align: 'right' });
    y += 22;
    line(PDF_M, y, R);
  }
  y += 10;

  // Totalen
  const vatTot = inv.vat.reduce((t, v) => t + v.vat_cents, 0);
  const tot = [['Totaal excl. btw', eur(inv.total_cents - vatTot)], ...inv.vat.map((v) => [`Btw ${v.rate}% over ${eur(v.net_cents)}`, eur(v.vat_cents)])];
  need(tot.length * 16 + 50);
  for (const [k, v] of tot) { text(k, 340, y + 12, { size: 9.5 }); text(v, R, y + 12, { size: 9.5, align: 'right' }); y += 16; }
  line(340, y + 4, R, { col: '#222222', w: 1 });
  y += 4;
  text(credit ? 'Totaal' : 'Totaal te betalen', 340, y + 16, { size: 11, bold: true });
  text(eur(inv.total_cents), R, y + 16, { size: 11, bold: true, align: 'right' });
  y += 30;
  text('Prijzen zijn inclusief btw.', R, y, { size: 7.5, col: '#888888', align: 'right' });
  y += 20;

  // Betaaltekst in een grijs vlak
  const METHOD_P = { bank: 'per bank', pin: 'met pin', cash: 'contant', online: 'online', link: 'via de betaallink' };
  const pay = credit ? 'Het bedrag van deze creditfactuur wordt verrekend of teruggestort.'
    : inv.status === 'paid' ? `Deze factuur is betaald${inv.paid_at ? ` op ${dmyP(inv.paid_at)}` : ''}${METHOD_P[inv.paid_method] ? ` ${METHOD_P[inv.paid_method]}` : ''}. Dank je wel!`
    : inv.status === 'credited' ? 'Deze factuur is vervallen (gecrediteerd).'
    : `Graag het bedrag van ${eur(inv.total_cents)} vóór ${dmyP(inv.due_date)} betalen${s.iban ? `: overmaken naar ${ibanP(s.iban)} t.n.v. ${s.iban_name} onder vermelding van ${inv.number}` : ''}.${inv.pay_url ? ` Online betalen kan via: ${inv.pay_url}` : ''}`;
  const pl = pdfWrap(pay, 9.5, false, R - PDF_M - 24);
  need(pl.length * 13 + 24);
  rect(PDF_M, y, R - PDF_M, pl.length * 13 + 16, '#f3f3f3');
  pl.forEach((l, i) => text(l, PDF_M + 12, y + 17 + i * 13, { size: 9.5 }));
  y += pl.length * 13 + 30;

  for (const [t, col] of [[inv.note, '#333333'], [s.footer, '#777777']]) {
    if (!t) continue;
    const ls = pdfWrap(t, 9, false, R - PDF_M);
    need(ls.length * 12 + 10);
    ls.forEach((l, i) => text(l, PDF_M, y + i * 12, { size: 9, col }));
    y += ls.length * 12 + 12;
  }
  pages.push(ops);
  if (pages.length > 1) pages.forEach((p, i) => { pages[i] = `${p}BT 0.55 0.55 0.55 rg /F1 8 Tf ${R - 60} 28 Td (Pagina ${i + 1} van ${pages.length}) Tj ET\n`; });

  // Pdf-bestand opbouwen (alles als 'binaire' string, één teken = één byte)
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const cat = add(''), pagesId = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const im = logo ? add(`<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.data.length} >>\nstream\n${logo.data}\nendstream`) : 0;
  const kids = [];
  for (const p of pages) {
    const cs = add(`<< /Length ${p.length} >>\nstream\n${p}endstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PDF_W} ${PDF_H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${im ? ` /XObject << /Im1 ${im} 0 R >>` : ''} >> /Contents ${cs} 0 R >>`));
  }
  objs[cat - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const info = add(`<< /Title (${pdfEnc(`${credit ? 'Creditfactuur' : 'Factuur'} ${inv.number}`)}) /Author (${pdfEnc(s.name)}) /Producer (Kapsalon-boeking) >>`);
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

function invoicePdfName(view) {
  const inv = view.invoice;
  const who = (inv.to_company || inv.to_name || '').replace(/[\\/:*?"<>|]+/g, '').trim();
  return `${inv.total_cents < 0 ? 'Creditfactuur' : 'Factuur'} ${inv.number}${who ? ` ${who}` : ''}.pdf`;
}

/** Vraagt waar de pdf moet komen. Geeft 'saved', 'downloaded' of 'cancelled' terug,
 *  of 'needclick' als { fallback: false } en het venster niet zonder klik kan openen. */
async function saveInvoicePdf(view, { fallback = true } = {}) {
  const name = invoicePdfName(view);
  // Het venster eerst openen (moet direct na de klik), daarna de pdf maken
  if (window.showSaveFilePicker) {
    let handle;
    try {
      handle = await window.showSaveFilePicker({ suggestedName: name, id: 'facturen', startIn: 'documents', types: [{ description: 'Pdf-bestand', accept: { 'application/pdf': ['.pdf'] } }] });
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
      if (!fallback) return 'needclick';
      handle = null; // bv. niet toegestaan in een frame: dan gewoon downloaden
    }
    if (handle) {
      const w = await handle.createWritable();
      await w.write(await makeInvoicePdf(view));
      await w.close();
      return 'saved';
    }
  }
  if (!fallback) return 'needclick';
  const url = URL.createObjectURL(new Blob([await makeInvoicePdf(view)], { type: 'application/pdf' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}
