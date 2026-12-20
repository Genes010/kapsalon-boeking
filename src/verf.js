// Verf en oxidant in een kleurrecept: een vaste, korte notering die de site kan lezen.
//
//   7.1 30 + 7.0 30 + OX6 60
//   30g 6.16 + 30 gr 6.19          (hoeveelheid mag ook vooraan, met of zonder g/gr/ml)
//
// Onderdelen worden gescheiden door + of een nieuwe regel. Elk onderdeel is een code
// (zoals ingesteld bij het product) en een hoeveelheid in gram of ml.

const UNIT = /^(g|gr|gram|grams|ml)$/i;
const NUM = /^\d+(?:[.,]\d+)?$/;
const NUM_UNIT = /^(\d+(?:[.,]\d+)?)(g|gr|gram|ml)$/i;

const norm = (s) => String(s || '').trim().toLowerCase().replace(',', '.');

/**
 * Lees de notering. products: verbruiksproducten met code.
 * Geeft { parts: [{ text, product_id, code, name, amount, unit, error }], lines: [{ product_id, amount }], errors }
 */
export function parseMix(text, products) {
  const byCode = new Map();
  for (const p of products) if (p.code) byCode.set(norm(p.code), p);
  const parts = [];
  for (const rawPart of String(text || '').split(/[+\n;]/)) {
    const part = rawPart.trim();
    if (!part) continue;
    const out = { text: part, product_id: null, code: '', name: '', amount: 0, unit: '', error: '' };
    let tokens = part.split(/\s+/);
    // "30 g" en "30 gr" samenvoegen tot één hoeveelheid
    const merged = [];
    for (const t of tokens) {
      if (UNIT.test(t) && merged.length && NUM.test(merged[merged.length - 1])) merged[merged.length - 1] += t;
      else merged.push(t);
    }
    tokens = merged;
    let amountTok = tokens.find((t) => NUM_UNIT.test(t));
    if (!amountTok) {
      // Zonder eenheid: het getal dat geen bekende code is (bij twijfel het laatste)
      const nums = tokens.filter((t) => NUM.test(t) && !byCode.has(norm(t)));
      amountTok = nums.length ? nums[nums.length - 1] : null;
    }
    if (!amountTok) {
      out.error = 'Geen hoeveelheid';
    } else {
      const m = NUM_UNIT.exec(amountTok);
      const amount = Math.round(Number((m ? m[1] : amountTok).replace(',', '.')));
      const codeText = tokens.filter((t, i) => i !== tokens.indexOf(amountTok)).join(' ');
      const p = byCode.get(norm(codeText));
      if (!codeText) out.error = 'Geen code';
      else if (!p) out.error = `Code "${codeText}" onbekend`;
      else if (!(amount > 0) || amount > 5000) out.error = 'Ongeldige hoeveelheid';
      if (p) Object.assign(out, { product_id: p.id, code: p.code, name: p.name, unit: p.unit || 'g' });
      else out.code = codeText;
      out.amount = amount || 0;
    }
    parts.push(out);
  }
  const lines = parts.filter((x) => !x.error).map((x) => ({ product_id: x.product_id, amount: x.amount }));
  return { parts, lines, errors: parts.filter((x) => x.error).length };
}

/** Voorraad in grammen als tekst: "4 tubes + 23 g" */
export function packText(stock, packAmount, unit = 'g') {
  if (!packAmount) return `${stock} ${unit}`;
  const full = Math.floor(Math.max(0, stock) / packAmount);
  const rest = Math.max(0, stock) - full * packAmount;
  return stock < 0 ? `${stock} ${unit}` : `${full} × ${packAmount} ${unit}${rest ? ` + ${rest} ${unit}` : ''}`;
}
