// Tekst herkennen op een foto (bv. een pakbon) en er een tabel van maken.
// Gebruikt Tesseract (tesseract.js, Apache-2.0) met Nederlandse taalgegevens. Alles draait in de
// browser: de foto gaat nergens naartoe. De bestanden (~10 MB) worden pas geladen als ze nodig zijn.
import { itemsToRows } from './pdftable.js';

const base = (p) => new URL(`./vendor/tesseract/${p}`, import.meta.url).href;
let workerPromise = null;
let progressCb = null;

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const T = await import(base('tesseract.esm.min.js'));
      const createWorker = T.createWorker || T.default?.createWorker;
      return createWorker('nld', 1, {
        workerPath: base('worker.min.js'),
        corePath: base('core'),
        langPath: base('lang'),
        gzip: true,
        logger: (m) => progressCb && progressCb(m),
      });
    })();
    workerPromise.catch(() => { workerPromise = null; });
  }
  return workerPromise;
}

/** Foto inlezen, rechtop zetten (EXIF) en verkleinen tot max. 2400 px: sneller en net zo goed leesbaar */
async function toCanvas(blob) {
  let bmp;
  try {
    bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Deze foto kan niet worden geopend. Gebruik een JPG- of PNG-foto (op een iPhone: Instellingen > Camera > Formaten > Meest compatibel).');
  }
  const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/**
 * Woorden van Tesseract naar tekststukjes voor itemsToRows. Een foto is vaak iets scheef:
 * we draaien alle posities terug met de mediane helling van de herkende regels.
 */
export function wordsToItems(lines) {
  const slopes = lines
    .filter((l) => l.baseline && l.baseline.x1 - l.baseline.x0 > 80)
    .map((l) => Math.atan2(l.baseline.y1 - l.baseline.y0, l.baseline.x1 - l.baseline.x0));
  const a = -median(slopes);
  const cos = Math.cos(a), sin = Math.sin(a);
  const items = [];
  for (const l of lines) {
    const lh = (l.bbox ? l.bbox.y1 - l.bbox.y0 : 0) || median(l.words.map((w) => w.bbox.y1 - w.bbox.y0));
    for (const w of l.words) {
      const text = (w.text || '').trim();
      if (!text || /^[.,·•|_~'"`-]+$/.test(text)) continue;
      const cx = (w.bbox.x0 + w.bbox.x1) / 2, cy = (w.bbox.y0 + w.bbox.y1) / 2;
      const x = cx * cos - cy * sin, y = cx * sin + cy * cos;
      const wd = w.bbox.x1 - w.bbox.x0;
      // word: true → losse woorden; bij samenvoegen altijd een spatie ertussen
      items.push({ str: text, x: x - wd / 2, y: y - lh / 2, w: wd, h: lh, page: 1, conf: w.confidence, word: true });
    }
  }
  return items;
}

/** Foto → [{name, rows}] */
export async function readImage(blob, name = 'Foto', onProgress) {
  const canvas = await toCanvas(blob);
  progressCb = (m) => {
    if (!onProgress) return;
    if (m.status === 'recognizing text') onProgress(`Tekst herkennen… ${Math.round(m.progress * 100)}%`);
    else if (/load|initializ/i.test(m.status)) onProgress('Tekstherkenning laden…');
  };
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
    const lines = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) lines.push(l);
    const items = wordsToItems(lines);
    if (items.length < 4) throw new Error('Er is (bijna) geen tekst herkend op deze foto. Maak de foto recht van boven, goed belicht en scherp.');
    return [{ name, rows: itemsToRows(items) }];
  } finally {
    progressCb = null;
  }
}
