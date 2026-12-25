// Kleine Excel-lezer en -schrijver (.xlsx), plus CSV-lezer. Geen externe pakketten.
// Een .xlsx is een zip met XML-bestanden. Werkt in de browser en in Node 18+.

// ---------- Zip lezen ----------
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflateRaw(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Lees een zip: geeft een Map van bestandsnaam naar Uint8Array. */
export async function unzip(buf) {
  const b = new Uint8Array(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Dit is geen geldig Excel-bestand (.xlsx)');
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const files = new Map();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (u32(b, p) !== 0x02014b50) throw new Error('Beschadigd Excel-bestand');
    const method = u16(b, p + 10);
    const csize = u32(b, p + 20);
    const nameLen = u16(b, p + 28), extraLen = u16(b, p + 30), commentLen = u16(b, p + 32);
    const local = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    const raw = b.subarray(start, start + csize);
    if (method === 0) files.set(name, raw);
    else if (method === 8) files.set(name, await inflateRaw(raw));
    else throw new Error('Onbekende compressie in Excel-bestand');
  }
  return files;
}

// ---------- XML-hulpjes ----------
const decodeXml = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');
const encodeXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : null;
};
/** Alle tekst in <t>-elementen (ook rich text met meerdere runs) */
const textOf = (xml) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => decodeXml(m[1])).join('');

const colIndex = (ref) => {
  const letters = ref.match(/^[A-Z]+/)[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/**
 * Lees het eerste werkblad van een .xlsx.
 * @returns {Promise<(string|number|boolean|null)[][]>} rijen met celwaarden
 */
/** Alle werkbladen: [{name, rows}] in de volgorde van het bestand */
export async function readWorkbook(buf) {
  const files = await unzip(buf);
  const dec = new TextDecoder();
  const get = (name) => (files.has(name) ? dec.decode(files.get(name)) : null);

  const shared = [];
  const sst = get('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)) shared.push(textOf(m[1]));

  const sheets = [];
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const relTags = [...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]);
    for (const m of wb.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)) {
      if (attr(m[0], 'state') === 'hidden' || attr(m[0], 'state') === 'veryHidden') continue;
      const rid = attr(m[0], 'r:id') || attr(m[0], 'id');
      const rel = relTags.find((t) => attr(t, 'Id') === rid);
      if (!rel) continue;
      const target = attr(rel, 'Target');
      const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
      const xml = get(path);
      if (xml) sheets.push({ name: decodeXml(attr(m[0], 'name') || `Blad${sheets.length + 1}`), rows: parseSheet(xml, shared) });
    }
  }
  if (!sheets.length) {
    const xml = get('xl/worksheets/sheet1.xml');
    if (!xml) throw new Error('Geen werkblad gevonden in het Excel-bestand');
    sheets.push({ name: 'Blad1', rows: parseSheet(xml, shared) });
  }
  return sheets;
}

/** Eerste werkblad als tabel (rij-index = Excel-rijnummer - 1) */
export async function readXlsx(buf) {
  return (await readWorkbook(buf))[0].rows;
}

function parseSheet(sheet, shared) {
  const rows = [];
  for (const rm of sheet.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const rowNum = Number(attr(rm[0].slice(0, rm[0].indexOf('>') + 1), 'r')) || rows.length + 1;
    const row = [];
    for (const cm of rm[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const open = `<c${cm[1]}>`;
      const ref = attr(open, 'r');
      const idx = ref ? colIndex(ref) : row.length;
      const t = attr(open, 't');
      const inner = cm[2] || '';
      const v = inner.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/);
      let val = null;
      if (t === 's') val = v ? shared[Number(v[1])] ?? '' : '';
      else if (t === 'inlineStr') val = textOf(inner);
      else if (t === 'str') val = v ? decodeXml(v[1]) : '';
      else if (t === 'b') val = v ? v[1] === '1' : null;
      else if (t === 'e') val = null;
      else if (v) val = Number(v[1]);
      row[idx] = val;
    }
    rows[rowNum - 1] = Array.from(row, (x) => (x === undefined ? null : x));
  }
  return Array.from(rows, (r) => r || []);
}

/** CSV lezen (komma of puntkomma, met aanhalingstekens) */
export function readCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  const count = (ch) => firstLine.split(ch).length - 1;
  const sep = count('\t') > Math.max(count(';'), count(',')) ? '\t' : count(';') >= count(',') ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => (c.trim() === '' ? null : c.trim())));
}

/** Lees een bestand (File of {name, arrayBuffer()}) als tabel */
export async function readTable(file) {
  return (await readBook(file))[0].rows;
}

/** Lees een bestand als lijst werkbladen [{name, rows}] (CSV: één blad) */
export async function readBook(file, { onProgress } = {}) {
  const buf = await file.arrayBuffer();
  // Op de inhoud afgaan, niet op de extensie: exports hebben vaak een 'verkeerde' extensie
  const b = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
  const starts = (...xs) => xs.every((x, i) => b[i] === x);
  if (starts(0x50, 0x4b)) return readWorkbook(buf); // zip: .xlsx
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) return (await import('./xls.js')).readXls(buf); // oud .xls
  if (starts(0x25, 0x50, 0x44, 0x46)) return Object.assign(await (await import('./pdftable.js')).readPdf(buf, file.name), { isPdf: true }); // %PDF
  // Foto (JPG, PNG, WebP, HEIC): tekst herkennen
  const isImage = starts(0xff, 0xd8) || starts(0x89, 0x50, 0x4e, 0x47) || (starts(0x52, 0x49, 0x46, 0x46) && new TextDecoder().decode(new Uint8Array(buf, 8, 4)) === 'WEBP')
    || (buf.byteLength > 12 && new TextDecoder().decode(new Uint8Array(buf, 4, 4)) === 'ftyp') || /^image\//.test(file.type || '');
  if (isImage) return Object.assign(await (await import('./ocr.js')).readImage(new Blob([buf], { type: file.type || 'image/jpeg' }), file.name, onProgress), { isPhoto: true });
  const text = new TextDecoder().decode(buf);
  if (/^\s*</.test(text)) throw new Error('Dit bestand kan niet worden gelezen. Open het in Excel en sla het op als .xlsx.');
  return [{ name: file.name, rows: readCsv(text) }];
}

// ---------- Excel schrijven ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b) => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Zip zonder compressie (prima voor kleine bestanden) */
export function zip(entries) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const le = (n, bytes) => { const a = new Uint8Array(bytes); for (let i = 0; i < bytes; i++) a[i] = (n >>> (8 * i)) & 0xff; return a; };
  for (const [name, content] of entries) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const nameB = enc.encode(name);
    const crc = crc32(data);
    const header = [le(0x04034b50, 4), le(20, 2), le(0x0800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc, 4), le(data.length, 4), le(data.length, 4), le(nameB.length, 2), le(0, 2), nameB];
    const cen = [le(0x02014b50, 4), le(20, 2), le(20, 2), le(0x0800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc, 4), le(data.length, 4), le(data.length, 4), le(nameB.length, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(offset, 4), nameB];
    for (const h of header) { parts.push(h); offset += h.length; }
    parts.push(data); offset += data.length;
    central.push(...cen);
  }
  const cenSize = central.reduce((s, x) => s + x.length, 0);
  const end = [le(0x06054b50, 4), le(0, 2), le(0, 2), le(entries.length, 2), le(entries.length, 2), le(cenSize, 4), le(offset, 4), le(0, 2)];
  const all = [...parts, ...central, ...end];
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}

const colName = (i) => { let s = ''; i++; while (i) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };

/**
 * Maak een .xlsx met één werkblad. De eerste rij wordt vet.
 * @param {(string|number|null)[][]} rows
 * @param {{sheetName?:string, widths?:number[], numFmt?:(string|null)[]}} opts  numFmt per kolom, bv. '0.00'
 */
export function writeXlsx(rows, { sheetName = 'Blad1', widths = [], numFmt = [] } = {}) {
  return writeXlsxBook([{ name: sheetName, rows, widths, numFmt }]);
}

/**
 * Maak een .xlsx met meerdere werkbladen: [{ name, rows, widths, numFmt }]. Per blad is de eerste rij vet
 * (of rij headerRow, 1-based) en blijft die staan bij scrollen.
 */
export function writeXlsxBook(sheets) {
  const fmts = [...new Set(sheets.flatMap((sh) => (sh.numFmt || []).filter(Boolean)))];
  const fmtId = (f) => 164 + fmts.indexOf(f);
  // Stijlen: 0 normaal, 1 vet (kop), daarna één per getalnotatie
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>', '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" applyFont="1"/>',
    ...fmts.map((f) => `<xf numFmtId="${fmtId(f)}" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>`)];
  const sheetXml = ({ rows, widths = [], numFmt = [], headerRow = 1 }) => {
    const styleFor = (col) => (numFmt[col] ? 2 + fmts.indexOf(numFmt[col]) : 0);
    const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    const sheetRows = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      if (v === null || v === undefined || v === '') return '';
      const ref = `${colName(ci)}${ri + 1}`;
      const s = ri < headerRow ? 1 : styleFor(ci);
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
      return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${encodeXml(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${sheetRows}</sheetData></worksheet>`;
  };
  const n = sheets.length;
  const idx = [...Array(n).keys()];
  return zip([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${idx.map((i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sh, i) => `<sheet name="${encodeXml(String(sh.name).slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${idx.map((i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${fmts.length ? `<numFmts count="${fmts.length}">${fmts.map((f) => `<numFmt numFmtId="${fmtId(f)}" formatCode="${encodeXml(f)}"/>`).join('')}</numFmts>` : ''}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs></styleSheet>`],
    ...sheets.map((sh, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sh)]),
  ]);
}

// ---------- Kolommen herkennen en waarden omzetten ----------
export const PRODUCT_FIELDS = [
  { key: 'sku', label: 'Artikelnummer', words: ['artikelnummer', 'artikelnr', 'artnr', 'artnummer', 'sku', 'productcode', 'artikelcode', 'itemnummer', 'itemcode', '=code', '=nr', '=nummer', '=art', '=item'] },
  { key: 'barcode', label: 'Barcode / EAN', words: ['barcode', 'ean', 'gtin'] },
  { key: 'purchase', label: 'Inkoopprijs', words: ['inkoop', 'salonprijs', 'kostprijs', 'groothandel', 'netto', 'wholesale', 'salon', '=cost'] },
  { key: 'price', label: 'Verkoopprijs', words: ['verkoop', 'retail', 'consumentenprijs', 'consument', 'adviesprijs', 'winkelprijs', 'rrp', 'prijs', 'price'] },
  { key: 'vat', label: 'Btw', words: ['btw', 'vat', 'tarief'] },
  { key: 'stock', label: 'Voorraad / aantal', words: ['voorraad', 'geleverd', 'aantal', 'stock', 'opvoorraad', 'quantity', 'delivered', '=qty', '=aant', '=st', '=stuks', 'besteld'] },
  { key: 'size', label: 'Inhoud / grootte', words: ['inhoud', 'grootte', 'grote', 'maat', 'milliliter', 'volume', 'content', '=size', '=ml'] },
  { key: 'category', label: 'Categorie / lijn', words: ['categorie', 'lijn', 'productlijn', 'serie', 'merk', 'groep', 'category', '=line', '=brand', '=range'] },
  { key: 'name', label: 'Productnaam', words: ['productnaam', 'naam', 'product', 'omschrijving', 'artikel', 'benaming', 'description', '=name'] },
];

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Zoek per veld de kolom waarvan het kopje er het best bij past. */
export function guessColumns(header, fields = PRODUCT_FIELDS) {
  const map = {};
  const used = new Set();
  for (const f of fields) {
    let best = -1;
    for (const w of f.words) {
      best = header.findIndex((h, i) => !used.has(i) && norm(h) === w.replace('=', ''));
      if (best >= 0) break;
    }
    if (best < 0) {
      for (const w of f.words.filter((x) => !x.startsWith('='))) {
        best = header.findIndex((h, i) => !used.has(i) && norm(h).includes(w));
        if (best >= 0) break;
      }
    }
    if (best >= 0) { map[f.key] = best; used.add(best); }
  }
  return map;
}

/** '€ 12,95', '12.95', 12.95, '1.234,50' → centen; leeg → null; ongeldig → NaN */
export function parseMoney(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Math.round(v * 100);
  let s = String(v).replace(/[€\s]|eur/gi, '');
  if (!s) return null;
  if (/^[-–—]$/.test(s)) return 0; // boekhoudnotatie: '€ -' is nul
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/** 21, '21%', 0.21, 'hoog', 'laag', '9 %' → 21/9/0; leeg → null; ongeldig → NaN */
export function parseVat(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).toLowerCase().trim();
  if (s === 'hoog') return 21;
  if (s === 'laag') return 9;
  if (/^(geen|vrij|nul)$/.test(s)) return 0;
  let n = Number(s.replace('%', '').replace(',', '.').trim());
  if (!Number.isFinite(n)) return NaN;
  if (n > 0 && n < 1) n = Math.round(n * 100);
  return [0, 9, 21].includes(n) ? n : NaN;
}

export function parseStock(v) {
  if (v === null || v === undefined || v === '') return null;
  let s = String(v).trim().replace(/\s*(st|stk|stuks|pcs|x)\.?$/i, '').replace(/^x\s*/i, '');
  // Tekstherkenning leest soms O voor 0 en l/I/| voor 1
  if (/^[\dOolI|]+$/.test(s) && /\d/.test(s)) s = s.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1');
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) && Number.isInteger(n) ? n : NaN;
}

/** Inhoud: getal in een kolom met 'ml' in de kop → '250 ml' */
export function parseSize(v, header = '') {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' || /^\d+([.,]\d+)?$/.test(String(v).trim())) {
    const h = norm(header);
    const unit = h.includes('ml') || h.includes('milliliter') ? 'ml' : h.endsWith('gr') || h.includes('gram') ? 'g' : '';
    return `${String(v).replace('.', ',')}${unit ? ` ${unit}` : ''}`;
  }
  return String(v).trim().replace(/(\d)\s*m[Il1|!](?![a-z])/g, '$1 ml');
}

/**
 * Staat er in de kolomkop of de prijs incl. of excl. btw is? 'incl' | 'excl' | null
 * Herkent o.a. 'incl. btw', 'inclusief', 'excl', 'ex btw', 'exclusief', 'netto', 'bruto'.
 */
export function vatModeOf(header) {
  const h = String(header ?? '').toLowerCase();
  if (/\bex(cl|clusief|\.|\s+btw|\s+vat)|\bnetto\b|\bnet\b|\bzonder btw/.test(h)) return 'excl';
  if (/\bincl|\binclusief|\bbruto|\bmet btw|\bgross\b/.test(h)) return 'incl';
  return null;
}

/**
 * Zoek de koprij: de rij (in de eerste 30) waarin de meeste kolommen herkend worden.
 * Prijslijsten van leveranciers hebben vaak eerst een titel en een lege rij.
 * @returns {number} index in rows, of -1
 */
export function findHeaderRow(rows, fields = PRODUCT_FIELDS) {
  let best = -1, bestScore = 0;
  rows.slice(0, 30).forEach((r, i) => {
    if (!r) return;
    const texts = r.map((c) => (typeof c === 'string' ? c : ''));
    if (texts.filter(Boolean).length < 2) return;
    const score = Object.keys(guessColumns(texts, fields)).length;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  if (best >= 0) return best;
  return rows.findIndex((r) => r && r.filter((c) => c !== null && c !== '').length >= 2);
}

/**
 * Zet tabelrijen om naar producten met fouten per rij.
 * - Een rij met alleen één tekst (bv. 'ALCHEMIC') is een tussenkopje: dat wordt de
 *   categorie/lijn van de producten eronder (als er geen categoriekolom is ingevuld).
 * - Een artikelnummer (of naam + inhoud) dat al eerder in het bestand stond, wordt overgeslagen.
 * - Prijzen worden omgerekend naar wat de kassa bewaart: inkoop excl. btw en verkoop incl. btw.
 * @param {number} firstRow Excel-rijnummer van rows[0]
 * @param {{purchaseIncl?:boolean, priceIncl?:boolean, vat?:number|null}} opts
 *   purchaseIncl: inkoopprijzen in het bestand zijn incl. btw (standaard excl.)
 *   priceIncl: verkoopprijzen in het bestand zijn incl. btw (standaard incl.)
 *   vat: btw-tarief voor rijen zonder btw (null: niets invullen)
 * @returns {{row:number, data:object, errors:string[]}[]}
 */
export function rowsToProducts(rows, map, header = [], firstRow = 2, { purchaseIncl = false, priceIncl = true, vat = null } = {}) {
  const cell = (r, key) => (map[key] === undefined || map[key] === null ? null : r[map[key]] ?? null);
  const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
  const filled = (c) => c !== null && c !== undefined && String(c).trim() !== '';
  const out = [];
  const seen = new Map();
  let section = '';
  rows.forEach((r, i) => {
    const row = firstRow + i;
    const cells = (r || []).filter(filled);
    if (!cells.length) return; // lege rij
    if (cells.length === 1) {
      // Tussenkopje (lijn) of losse opmerking/getal: geen product
      if (typeof cells[0] === 'string' && cells[0].trim().length <= 40 && /\p{L}/u.test(cells[0])) section = cells[0].trim();
      return;
    }
    const errors = [];
    const data = {
      sku: str(cell(r, 'sku')),
      barcode: str(cell(r, 'barcode')),
      name: str(cell(r, 'name')),
      category: str(cell(r, 'category')) || section,
      size: parseSize(cell(r, 'size'), header[map.size]),
      purchase_price_cents: parseMoney(cell(r, 'purchase')),
      price_cents: parseMoney(cell(r, 'price')),
      vat_rate: parseVat(cell(r, 'vat')),
      stock: parseStock(cell(r, 'stock')),
    };
    // Geen inhoudkolom, maar de inhoud staat achter de naam (bv. 'Repair Shampoo 300 ml'): apart zetten
    if (!data.size && (map.size === undefined || map.size === null)) {
      const m = data.name.match(/^(.*\S)\s+(\d+(?:[.,]\d+)?\s*(?:ml|m[Il1|!]|l|ltr|liter|cl|g|gr|gram|kg))\.?$/i);
      if (m) { data.name = m[1]; data.size = parseSize(m[2]).replace(/(\d)(?=[a-z])/i, '$1 '); }
    }
    if (!data.name) errors.push('geen productnaam');
    // Zonder verkoopprijskolom (bv. een pakbon) is een lege prijs geen fout
    if (data.price_cents === null) { if (map.price !== undefined && map.price !== null) errors.push('geen verkoopprijs'); }
    else if (Number.isNaN(data.price_cents) || data.price_cents < 0) errors.push('verkoopprijs onleesbaar');
    if (Number.isNaN(data.purchase_price_cents)) errors.push('inkoopprijs onleesbaar');
    if (Number.isNaN(data.vat_rate)) errors.push('btw moet 0, 9 of 21 zijn');
    if (Number.isNaN(data.stock)) errors.push('voorraad moet een heel getal zijn');
    if (data.vat_rate === null && vat !== null) data.vat_rate = vat;
    // Omrekenen met het btw-tarief van de rij (of 21% als dat onbekend is)
    const factor = 1 + (Number.isNaN(data.vat_rate) || data.vat_rate === null ? 21 : data.vat_rate) / 100;
    if (purchaseIncl && Number.isFinite(data.purchase_price_cents)) data.purchase_price_cents = Math.round(data.purchase_price_cents / factor);
    if (!priceIncl && Number.isFinite(data.price_cents)) data.price_cents = Math.round(data.price_cents * factor);
    if (data.name) {
      const key = data.sku ? `sku:${data.sku.toLowerCase()}` : `name:${data.name.toLowerCase()}|${data.size.toLowerCase()}`;
      if (seen.has(key)) errors.push(`${data.sku ? `artikelnummer ${data.sku}` : 'product'} staat al op rij ${seen.get(key)}`);
      else if (!errors.length) seen.set(key, row);
    }
    out.push({ row, data, errors });
  });
  return out;
}

// ---------- Klanten ----------
// Volgorde telt: specifieke kolommen eerst (bv. 'e-mailadres' vóór 'adres', 'voornaam' vóór 'naam')
export const CUSTOMER_FIELDS = [
  { key: 'email', label: 'E-mail', words: ['email', 'emailadres', 'mail'] },
  { key: 'phone', label: 'Mobiel / telefoon', words: ['mobiel', 'mobielnummer', 'mobile', 'gsm', 'telefoon', 'telefoonnummer', 'phone', '=tel', '=telnr'] },
  { key: 'birthday', label: 'Geboortedatum', words: ['geboortedatum', 'geboren', 'verjaardag', 'birthday', 'dateofbirth', 'birthdate', '=dob'] },
  { key: 'postcode', label: 'Postcode', words: ['postcode', 'postalcode', 'zipcode', '=zip'] },
  { key: 'city', label: 'Plaats', words: ['woonplaats', 'plaats', 'stad', 'city', 'town'] },
  { key: 'house_number', label: 'Huisnummer', words: ['huisnummer', 'huisnr', 'housenumber'] },
  { key: 'address', label: 'Adres / straat', words: ['adres', 'straat', 'address', 'street'] },
  { key: 'first_name', label: 'Voornaam', words: ['voornaam', 'roepnaam', 'firstname', 'givenname', '=first'] },
  { key: 'prefix', label: 'Tussenvoegsel', words: ['tussenvoegsel', 'voorvoegsel', '=tussenv'] },
  { key: 'last_name', label: 'Achternaam', words: ['achternaam', 'familienaam', 'lastname', 'surname', '=last'] },
  { key: 'name', label: 'Volledige naam', words: ['volledigenaam', 'klantnaam', 'fullname', '=naam', '=name', '=klant', 'naam'] },
  { key: 'notes', label: 'Notitie', words: ['notitie', 'notities', 'opmerking', 'opmerkingen', 'notes', 'memo'] },
];
export const CUSTOMER_TEMPLATE_HEADERS = ['Voornaam', 'Achternaam', 'Mobiel', 'E-mail', 'Adres', 'Postcode', 'Plaats', 'Geboortedatum', 'Notitie'];

const pad2 = (n) => String(n).padStart(2, '0');
const validYmd = (y, m, d) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y > 1890 && y < 2100;
};
/** Datum uit Excel (serienummer) of tekst (31-01-1990, 31/1/90, 1990-01-31) → 'YYYY-MM-DD'; leeg → ''; onleesbaar → null */
export function parseDateCell(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') {
    if (v < 1 || v > 80000) return null;
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5);
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let y, mo, d;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/))) {
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += y > (new Date().getFullYear() % 100) ? 1900 : 2000;
  } else return null;
  return validYmd(y, mo, d) ? `${y}-${pad2(mo)}-${pad2(d)}` : null;
}

/** Telefoonnummer uit Excel: getallen verliezen de 0 aan het begin (612345678 → 0612345678) */
export function parsePhoneCell(v) {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'number' ? String(Math.round(v)) : String(v).trim();
  if (/^[1-9]\d{8}$/.test(s)) s = `0${s}`;
  return s;
}

/**
 * Tabelrijen → klanten met fouten per rij. Dubbele klanten (zelfde e-mail, telefoon of naam) worden overgeslagen.
 * @param {number} firstRow Excel-rijnummer van rows[0]
 */
export function rowsToCustomers(rows, map, firstRow = 2) {
  const out = [];
  const seen = new Map();
  const cell = (r, k) => (map[k] === undefined ? null : r[map[k]] ?? null);
  const txt = (r, k) => { const v = cell(r, k); return v === null ? '' : String(v).replace(/\s+/g, ' ').trim(); };
  rows.forEach((r, i) => {
    if (!r || !r.some((c) => c !== null && c !== '')) return;
    const row = firstRow + i;
    const errors = [];
    let first = txt(r, 'first_name'), last = txt(r, 'last_name');
    const prefix = txt(r, 'prefix'), full = txt(r, 'name');
    if (prefix) last = `${prefix} ${last}`.trim();
    if (full && !first && !last) {
      const parts = full.split(' ');
      first = parts.shift();
      last = parts.join(' ');
    } else if (full && first && !last) {
      last = full.toLowerCase().startsWith(first.toLowerCase()) ? full.slice(first.length).trim() : full;
    }
    const email = txt(r, 'email').toLowerCase();
    const phone = parsePhoneCell(cell(r, 'phone'));
    const birthday = parseDateCell(cell(r, 'birthday'));
    const address = [txt(r, 'address'), txt(r, 'house_number')].filter(Boolean).join(' ');
    const data = { first_name: first, last_name: last, email, phone, address, postcode: txt(r, 'postcode'), city: txt(r, 'city'), birthday: birthday || '', notes: txt(r, 'notes') };
    const label = `${first} ${last}`.trim();
    if (!label) errors.push('naam ontbreekt');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(`ongeldig e-mailadres (${email})`);
    if (birthday === null) errors.push(`geboortedatum niet te lezen (${txt(r, 'birthday')})`);
    const digits = phone.replace(/\D/g, '').replace(/^(00)?31/, '0');
    const key = email ? `e:${email}` : digits.length >= 8 ? `p:${digits}` : `n:${label.toLowerCase()}`;
    if (!errors.length) {
      if (seen.has(key)) errors.push(`staat dubbel in het bestand (ook rij ${seen.get(key)})`);
      else seen.set(key, row);
    }
    out.push({ row, data, errors, label });
  });
  return out;
}

// ---------- Behandelingen ----------
// Volgorde telt: specifieke kolommen eerst ('inwerktijd' vóór 'tijd', 'variatie' vóór 'naam')
export const SERVICE_FIELDS = [
  { key: 'process', label: 'Inwerktijd (min)', words: ['inwerktijd', 'inwerk', 'inwerken', 'wachttijd', 'intrektijd', 'processingtime', 'processing'] },
  { key: 'apply', label: 'Aanbrengtijd (min)', words: ['aanbrengtijd', 'aanbrengen', 'aanbreng', 'applicatie', 'applytime'] },
  { key: 'finish', label: 'Afrondtijd (min)', words: ['afrondtijd', 'afronden', 'afrond', 'naverzorging', 'finishtime'] },
  { key: 'variant', label: 'Variatie (bv. haarlengte)', words: ['variatie', 'variant', 'haarlengte', 'lengte', 'optie', 'uitvoering', 'option', 'size'] },
  { key: 'duration', label: 'Duur', words: ['duur', 'tijdsduur', 'minuten', 'tijd', 'duration', 'time', 'min', '=mins'] },
  { key: 'price', label: 'Prijs', words: ['prijs', 'tarief', 'bedrag', 'kosten', 'price', 'verkoopprijs', 'euro', '=eur', '=€'] },
  { key: 'vat', label: 'Btw', words: ['btw', 'vat', 'tax'] },
  { key: 'category', label: 'Categorie', words: ['categorie', 'groep', 'rubriek', 'soort', 'afdeling', 'category', 'group', '=type'] },
  { key: 'description', label: 'Omschrijving', words: ['omschrijving', 'beschrijving', 'toelichting', 'uitleg', 'description', 'info'] },
  { key: 'online', label: 'Online boekbaar (ja/nee)', words: ['online', 'boekbaar', 'zichtbaar', 'actief', 'active', 'bookable'] },
  { key: 'name', label: 'Naam behandeling', words: ['behandeling', 'behandelingen', 'dienst', 'naam', 'service', 'treatment', 'artikel', 'product', 'name', '=omschr'] },
];
export const SERVICE_TEMPLATE_HEADERS = ['Categorie', 'Behandeling', 'Variatie', 'Duur (min)', 'Inwerktijd (min)', 'Prijs', 'Omschrijving'];

/**
 * Duur in minuten uit allerlei schrijfwijzen: 45, '45 min', '1:30', '1u30', '1,5 uur', '1 uur 15', '90m', '01:30:00',
 * en Excel-tijden (0,0625 = 1:30). Leeg → null; onleesbaar → NaN.
 */
export function parseDuration(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    if (v > 0 && v < 1) return Math.round(v * 24 * 60); // Excel-tijd
    return v > 0 ? Math.round(v) : NaN;
  }
  const s = String(v).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s || /^[-–—]$/.test(s)) return null;
  let m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  // '1 uur 15', '1u30', '1h 30m', '2 uur', '1,5 uur'
  m = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:u|uur|uren|h|hr|hrs|hour|hours)\.?\s*(?:en\s*)?(\d+)?\s*(?:m|min|mins|minuten|minuut)?\.?$/);
  if (m) return Math.round(Number(m[1].replace(',', '.')) * 60 + (m[2] ? Number(m[2]) : 0));
  m = s.match(/^(?:ca\.?\s*|±\s*)?(\d+)\s*(?:-\s*\d+\s*)?(?:m|min|mins|minuten|minuut|')?\.?$/);
  if (m) return Number(m[1]);
  return NaN;
}

/** Prijs van een behandeling: ook 'vanaf € 35', '€ 35,-', '35 - 45' (laagste), 'gratis'. → {cents, from} */
export function parseServicePrice(v) {
  if (v === null || v === undefined || v === '') return { cents: null, from: false };
  if (typeof v === 'number') return { cents: Math.round(v * 100), from: false };
  let s = String(v).toLowerCase().trim();
  if (/^(gratis|free|inbegrepen|n\.?v\.?t\.?)$/.test(s)) return { cents: 0, from: false };
  const from = /vanaf|v\.a\.|va\b|from|\+$/.test(s);
  s = s.replace(/vanaf|v\.a\.|\bva\b|from|ca\.?|p\.p\.?|per persoon/g, '').replace(/,-+|\.-+|,–/g, '').replace(/\+$/, '').trim();
  const range = s.match(/^(.*?\d)\s*(?:-|–|—|tot|t\/m)\s*(?:€\s*)?\d/);
  if (range) s = range[1];
  const cents = parseMoney(s);
  return { cents, from: from || !!range };
}

const yesNo = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).toLowerCase().trim();
  if (/^(ja|j|yes|y|x|v|✓|✔|1|waar|true|aan|online)$/.test(s)) return true;
  if (/^(nee|n|no|0|onwaar|false|uit|niet|offline)$/.test(s)) return false;
  return null;
};

/**
 * Tabelrijen → behandelingen. Tussenkopjes (een rij met alleen tekst) worden de categorie van wat eronder staat.
 * Ontbrekende duur → 30 min met een waarschuwing (geen fout), zodat een eenvoudige prijslijst ook werkt.
 * @param {{sheetName?:string, defaultDuration?:number}} opts
 * @returns {{row:number, data:object, errors:string[], warnings:string[]}[]}
 */
export function rowsToServices(rows, map, header = [], firstRow = 2, { sheetName = '', defaultDuration = 30, priceExcl = false } = {}) {
  const cell = (r, k) => (map[k] === undefined || map[k] === null ? null : r[map[k]] ?? null);
  const txt = (v) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());
  const filled = (c) => c !== null && c !== undefined && String(c).trim() !== '';
  const out = [];
  const seen = new Map();
  let section = '';
  let lastName = '';
  rows.forEach((r, i) => {
    const row = firstRow + i;
    const cells = (r || []).filter(filled);
    if (!cells.length) return;
    const nameCell = txt(cell(r, 'name'));
    // Tussenkopje: één tekstcel en geen prijs/duur
    if (cells.length === 1 && typeof cells[0] === 'string' && /\p{L}/u.test(cells[0]) && cells[0].trim().length <= 50
      && !filled(cell(r, 'price')) && !filled(cell(r, 'duration'))) { section = cells[0].trim().replace(/:$/, ''); return; }
    const errors = [], warnings = [];
    let name = nameCell;
    let variant = txt(cell(r, 'variant'));
    // Variatieregel zonder naam (naam staat alleen op de eerste regel van de groep)
    if (!name && variant && lastName) name = lastName;
    const price = parseServicePrice(cell(r, 'price'));
    let duration = parseDuration(cell(r, 'duration'));
    const process = parseDuration(cell(r, 'process'));
    const apply = parseDuration(cell(r, 'apply')), finish = parseDuration(cell(r, 'finish'));
    // Geen duur, wel aanbreng-, inwerk- en afrondtijd: duur is de som
    if (duration === null && process > 0 && apply > 0 && finish > 0) duration = apply + process + finish;
    // Duur in de naam: 'Knippen (30 min)' of 'Knippen - 45 minuten'
    if (duration === null && name) {
      const dm = name.match(/^(.*?\S)\s*[([-–]?\s*(\d{1,3})\s*(?:min|minuten|mins|m)\.?\s*\)?$/i);
      if (dm) { name = dm[1].replace(/[-–(\s]+$/, ''); duration = Number(dm[2]); }
    }
    const vat = parseVat(cell(r, 'vat'));
    const data = {
      name, variant,
      category: txt(cell(r, 'category')) || section || sheetName || '',
      duration_min: duration, price_cents: price.cents, price_from: price.from,
      vat_rate: vat, description: txt(cell(r, 'description')),
      process_min: process && Number.isFinite(process) ? process : 0,
      apply_min: process > 0 && apply > 0 && Number.isFinite(apply) ? apply : null,
      active: yesNo(cell(r, 'online')),
    };
    if (!name) errors.push('naam ontbreekt');
    if (Number.isNaN(price.cents) || (price.cents !== null && price.cents < 0)) errors.push(`prijs niet te lezen (${txt(cell(r, 'price'))})`);
    if (Number.isNaN(duration)) errors.push(`duur niet te lezen (${txt(cell(r, 'duration'))})`);
    if (Number.isNaN(vat)) errors.push('btw moet 0, 9 of 21 zijn');
    if (!errors.length) {
      if (data.price_cents === null) { data.price_cents = 0; warnings.push('geen prijs: € 0'); }
      if (priceExcl) data.price_cents = Math.round(data.price_cents * (1 + (data.vat_rate ?? 9) / 100));
      if (data.price_from) warnings.push('"vanaf"-prijs: laagste bedrag genomen');
      if (data.duration_min === null) { data.duration_min = defaultDuration; warnings.push(`geen duur: ${defaultDuration} min`); }
      data.duration_min = Math.min(600, Math.max(5, Math.round(data.duration_min / 5) * 5));
      if (data.process_min) data.process_min = Math.max(5, Math.round(data.process_min / 5) * 5);
      if (data.apply_min) data.apply_min = Math.max(5, Math.round(data.apply_min / 5) * 5);
      if (data.process_min && data.process_min > data.duration_min - 10) { warnings.push(`inwerktijd (${data.process_min} min) past niet in de duur (${data.duration_min} min): weggelaten`); data.process_min = 0; data.apply_min = null; }
      if (data.apply_min && data.apply_min + data.process_min > data.duration_min - 5) { warnings.push('aanbrengtijd past niet: zelf ingedeeld'); data.apply_min = null; }
      const key = `${name.toLowerCase()}|${variant.toLowerCase()}`;
      if (seen.has(key)) errors.push(`staat dubbel in het bestand (ook rij ${seen.get(key)})`);
      else seen.set(key, row);
    }
    if (name) lastName = name;
    out.push({ row, data, errors, warnings, label: variant ? `${name} · ${variant}` : name });
  });
  return out;
}

/**
 * Behandelingen met een gezamenlijk begin vóór een streepje of haakje ('Knippen dames - kort', 'Knippen dames (lang)')
 * als variaties zien. Alleen als minstens twee regels hetzelfde begin hebben.
 * @returns {number} aantal regels dat een variatie werd
 */
export function groupVariants(items) {
  const split = (n) => {
    let m = n.match(/^(.+?\S)\s+[-–—|/]\s+(.+)$/) || n.match(/^(.+?\S)\s*\(([^)]+)\)$/) || n.match(/^(.+?\S):\s+(.+)$/);
    return m ? [m[1].trim(), m[2].trim()] : null;
  };
  const groups = new Map();
  for (const it of items) {
    if (it.errors.length || it.data.variant) continue;
    const sp = split(it.data.name);
    if (!sp) continue;
    const k = `${it.data.category}|${sp[0].toLowerCase()}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push([it, sp]);
  }
  let n = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    for (const [it, [base, variant]] of list) { it.data.name = base; it.data.variant = variant; it.label = `${base} · ${variant}`; n++; }
  }
  return n;
}

/**
 * Geplakte tekst (uit Excel, Word of een website) → rijen. Met tabs: als tabel.
 * Zonder tabs: elke regel 'naam ... [duur] ... prijs'; een regel zonder prijs is een tussenkopje.
 * @returns {{rows:any[][], header:string[]}} header is leeg als er een vaste indeling is gebruikt
 */
export function parsePastedText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/\u00a0/g, ' ')).filter((l) => l.trim());
  if (lines.filter((l) => l.includes('\t')).length >= Math.max(2, lines.length / 2)) return { rows: lines.map((l) => l.split('\t').map((c) => c.trim() || null)), table: true };
  const rows = [['Behandeling', 'Duur', 'Prijs']];
  const priceRe = /(?:vanaf\s*)?(?:€|eur)?\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:,-+|\.-+|,–)?\s*$/i;
  for (const raw of lines) {
    let l = raw.trim();
    const pm = l.match(priceRe);
    const hasEuro = /€|eur|,-|\d[.,]\d{2}\s*$/i.test(l);
    if (!pm || (!hasEuro && !/\s\d{1,4}$/.test(l))) { rows.push([l.replace(/[:.]+$/, ''), null, null]); continue; }
    const price = l.slice(pm.index).trim();
    l = l.slice(0, pm.index).replace(/[\s.…·_:\-–|]+$/, '');
    let dur = null;
    const dm = l.match(/[\s(,|–-]+(\d{1,3}\s*(?:min(?:uten)?|m)\.?|\d+(?:[.,]\d+)?\s*(?:uur|u)(?:\s*\d+\s*(?:min)?)?)\)?$/i);
    if (dm) { dur = dm[1]; l = l.slice(0, dm.index).replace(/[\s.…·_:\-–|(]+$/, ''); }
    rows.push([l, dur, price]);
  }
  return { rows, table: false };
}
