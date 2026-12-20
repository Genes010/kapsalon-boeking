// Tabel uit een pdf halen. Een pdf kent geen rijen en kolommen, alleen losse stukjes tekst
// met een positie. We groeperen die tot regels, voegen woorden samen tot cellen en
// verdelen de cellen over de kolommen van de koprij (bv. Artikelnummer, Product, Prijs).
// Het lezen van de pdf zelf gebeurt met pdf.js (Mozilla), dat pas wordt geladen als het nodig is.
import { findHeaderRow, guessColumns } from './xlsx.js';

const FOOTER = /^(pagina|page|blz\.?)\s*\d+|^\d+\s*(\/|van|of)\s*\d+$|^\d{1,3}$/i;

/**
 * @param {{str:string, x:number, y:number, w:number, h:number, page:number}[]} items
 *   x, y: linksboven van het stukje tekst (y van boven naar beneden), w: breedte, h: letterhoogte
 * @returns {Array<Array<string|null>>} rijen, net als een werkblad
 */
export function itemsToRows(items) {
  const its = items.filter((t) => t.str && t.str.trim() !== '').map((t) => ({ ...t, h: t.h || 10 }));
  its.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);

  // 1. Regels: stukjes op (bijna) dezelfde hoogte
  const lines = [];
  for (const t of its) {
    const last = lines[lines.length - 1];
    if (last && last.page === t.page && Math.abs(last.y - t.y) <= Math.max(2, 0.45 * Math.min(last.h, t.h))) last.items.push(t);
    else lines.push({ page: t.page, y: t.y, h: t.h, items: [t] });
  }

  // 2. Cellen: stukjes die dicht bij elkaar staan horen bij elkaar
  const cellsOf = (line) => {
    const sorted = line.items.sort((a, b) => a.x - b.x);
    const cells = [];
    for (const t of sorted) {
      const c = cells[cells.length - 1];
      const gap = c ? t.x - c.x1 : Infinity;
      if (c && gap < Math.max(1.5, 0.45 * t.h)) {
        c.text += ((gap > 0.12 * t.h || t.word) && !c.text.endsWith(' ') && !t.str.startsWith(' ') ? ' ' : '') + t.str;
        c.x1 = Math.max(c.x1, t.x + t.w);
      } else cells.push({ text: t.str, x0: t.x, x1: t.x + t.w });
    }
    return cells.map((c) => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() })).filter((c) => c.text);
  };
  const cellLines = lines.map(cellsOf).filter((cells) => cells.length && !(cells.length === 1 && FOOTER.test(cells[0].text)));

  // 3. Koprij zoeken en kolommen bepalen
  const asText = cellLines.map((cells) => cells.map((c) => c.text));
  const hi = findHeaderRow(asText.slice(0, 80));
  if (hi < 0) return asText;
  const head = cellLines[hi];
  const headKey = asText[hi].join('|').toLowerCase();
  const isHeadLike = (cells) => {
    const t = cells.map((c) => c.text);
    return t.join('|').toLowerCase() === headKey || (t.length >= 3 && !t.some((x) => /\d/.test(x)) && Object.keys(guessColumns(t)).length >= 3);
  };
  const isSection = (cells) => cells.length === 1 && !/^[\d€$.,\s-]+$/.test(cells[0].text);

  const isFooter = (cells) => cells.length === 1 && FOOTER.test(cells[0].text);
  const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

  // Kolommen van één tabelblok (een koprij met de regels eronder) bepalen uit de gegevens:
  // blokken tekst met verticale witte banen ertussen. Koppen staan vaak gecentreerd of
  // links boven een kolom, dus de positie van de kop alleen is niet genoeg.
  const columnsFor = (bHead, dataLines) => {
    // Kolom van het blok → kolom van de hoofdkoprij (op tekst; anders op volgorde)
    const toMain = bHead.map((c, i) => {
      const k = asText[hi].findIndex((t) => t.toLowerCase() === c.text.toLowerCase());
      return k >= 0 ? k : bHead.length === head.length ? i : -1;
    });
    const cover = new Map();
    for (const { line } of dataLines) {
      const seen = new Set();
      for (const t of line.items) for (let x = Math.floor(t.x); x < Math.ceil(t.x + t.w); x++) seen.add(x);
      for (const x of seen) cover.set(x, (cover.get(x) || 0) + 1);
    }
    const minCount = Math.max(1, Math.floor(dataLines.length * 0.03));
    const segs = [];
    for (const x of [...cover.keys()].sort((p, q) => p - q)) {
      if (cover.get(x) < minCount) continue;
      const last = segs[segs.length - 1];
      if (last && x <= last.x1 + 1) last.x1 = x + 1;
      else segs.push({ x0: x, x1: x + 1 });
    }
    const headerFor = (x0, x1) => {
      let best = -1, bestOv = 0;
      bHead.forEach((h, i) => { const ov = overlap(x0, x1, h.x0, h.x1); if (ov > bestOv) { best = i; bestOv = ov; } });
      if (best < 0) {
        const mid = (x0 + x1) / 2;
        let d = Infinity;
        bHead.forEach((h, i) => { const dd = Math.abs((h.x0 + h.x1) / 2 - mid); if (dd < d) { d = dd; best = i; } });
      }
      return toMain[best] ?? -1;
    };
    for (const sg of segs) sg.col = headerFor(sg.x0, sg.x1);
    return (t) => {
      const mid = t.x + t.w / 2;
      const sg = segs.find((g) => mid >= g.x0 && mid <= g.x1);
      return sg ? sg.col : headerFor(t.x, t.x + t.w);
    };
  };

  // Regels na de eerste koprij opdelen in blokken (een nieuwe koprij begint een nieuw blok)
  const lineInfo = lines.map((l) => ({ line: l, cells: cellsOf(l) })).filter((x) => x.cells.length && !isFooter(x.cells));
  const firstHead = lineInfo.findIndex((x) => x.cells.map((c) => c.text).join('|').toLowerCase() === headKey);
  const blocks = [];
  for (const x of lineInfo.slice(firstHead)) {
    if (isHeadLike(x.cells)) blocks.push({ head: x.cells, lines: [] });
    else blocks[blocks.length - 1].lines.push(x);
  }

  const rows = asText.slice(0, hi).map((t) => [t.join(' ')]);
  rows.push(asText[hi]);
  // Blokken met dezelfde koprij op dezelfde plek (vervolgpagina's van één tabel) delen hun kolommen,
  // zodat ook een pagina met maar een paar regels goed wordt verdeeld.
  const sig = (h) => h.map((c) => `${c.text.toLowerCase()}@${Math.round(c.x0 / 4)}`).join('|');
  const groups = new Map();
  for (const blk of blocks) {
    const k = sig(blk.head);
    if (!groups.has(k)) groups.set(k, { head: blk.head, lines: [] });
    groups.get(k).lines.push(...blk.lines.filter((x) => !isSection(x.cells)));
  }
  const colFns = new Map([...groups].map(([k, g]) => [k, columnsFor(g.head, g.lines)]));
  for (const blk of blocks) {
    const colOf = colFns.get(sig(blk.head));
    for (const { line, cells } of blk.lines) {
      if (isSection(cells)) { rows.push([cells[0].text]); continue; } // tussenkopje
      const parts = Array.from({ length: head.length }, () => []);
      for (const t of line.items.filter((t) => t.str.trim())) { const k = colOf(t); if (k >= 0) parts[k].push(t); }
      rows.push(parts.map((ts) => (ts.length ? cellsOf({ items: ts }).map((c) => c.text).join(' ') || null : null)));
    }
  }
  return rows;
}

let pdfjs = null;
async function loadPdfJs() {
  if (!pdfjs) {
    pdfjs = await import(new URL('./vendor/pdfjs/pdf.min.js', import.meta.url).href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  }
  return pdfjs;
}

/** Lees een pdf als één werkblad: [{name, rows}] */
export async function readPdf(buf, name = 'PDF') {
  const lib = await loadPdfJs();
  let doc;
  try {
    doc = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new Error('Deze pdf is beveiligd met een wachtwoord.');
    throw new Error('Deze pdf kan niet worden gelezen.');
  }
  const items = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const [, , c, d, e, f] = it.transform;
      const h = it.height || Math.hypot(c, d);
      items.push({ str: it.str, x: e, y: vp.height - f - h, w: it.width, h, page: p });
    }
  }
  if (!items.some((t) => t.str.trim())) throw new Error('Er staat geen tekst in deze pdf (misschien is hij gescand). Gebruik liever een Excel-bestand.');
  return [{ name, rows: itemsToRows(items) }];
}
