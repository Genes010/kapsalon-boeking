// Rekenregels voor de kassa. Alle bedragen in centen, prijzen incl. btw.
// Geen Node-imports: draait ook in de browser.

export const VAT_RATES = [0, 9, 21];

/** btw-deel van een bedrag incl. btw */
export const vatOf = (gross, rate) => Math.round((gross * rate) / (100 + rate));

/**
 * Bereken een bon.
 * @param {{kind:string, qty:number, unit_price_cents:number, discount_cents?:number, vat_rate:number}[]} lines
 * @param {number} saleDiscount  korting op de hele bon (niet op cadeaubonnen)
 */
export function computeSale(lines, saleDiscount = 0) {
  const out = lines.map((l) => {
    const gross = l.qty * l.unit_price_cents;
    const discount = Math.max(0, Math.min(l.discount_cents || 0, gross));
    return { ...l, discount_cents: discount, net: gross - discount, alloc_discount_cents: 0 };
  });

  // Bonkorting naar rato verdelen over regels die korting mogen krijgen
  const eligible = out.filter((l) => l.kind !== 'giftcard' && l.net > 0);
  const base = eligible.reduce((s, l) => s + l.net, 0);
  const sd = Math.max(0, Math.min(saleDiscount || 0, base));
  if (sd > 0) {
    let given = 0;
    const parts = eligible.map((l) => {
      const exact = (sd * l.net) / base;
      const floor = Math.floor(exact);
      given += floor;
      return { l, floor, rest: exact - floor };
    });
    parts.sort((a, b) => b.rest - a.rest);
    for (let i = 0; i < sd - given; i++) parts[i % parts.length].floor++;
    for (const p of parts) p.l.alloc_discount_cents = p.floor;
  }

  for (const l of out) {
    l.total_cents = l.net - l.alloc_discount_cents;
    delete l.net;
  }

  const subtotal = out.reduce((s, l) => s + l.qty * l.unit_price_cents - l.discount_cents, 0);
  const total = out.reduce((s, l) => s + l.total_cents, 0);
  return {
    lines: out,
    subtotal_cents: subtotal,
    discount_cents: subtotal - total,
    total_cents: total,
    vat: vatBreakdown(out),
  };
}

/** btw per tarief: [{rate, gross_cents, vat_cents, net_cents}]. Cadeaubonnen tellen niet mee (btw bij inwisselen). */
export function vatBreakdown(lines) {
  const by = new Map();
  for (const l of lines) {
    if (l.kind === 'giftcard') continue;
    by.set(l.vat_rate, (by.get(l.vat_rate) || 0) + l.total_cents);
  }
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, gross]) => {
      const vat = vatOf(gross, rate);
      return { rate, gross_cents: gross, vat_cents: vat, net_cents: gross - vat };
    });
}

/**
 * Controleer betalingen tegen het totaal. Contant mag te veel zijn (wisselgeld).
 * @returns {{payments: {method:string, amount_cents:number, code?:string}[], change_cents:number}}
 */
export function settle(total, payments) {
  const list = payments.filter((p) => p.amount_cents !== 0);
  const paid = list.reduce((s, p) => s + p.amount_cents, 0);
  if (total >= 0) {
    if (paid < total) throw new Error(`Er is nog ${(total - paid) / 100} euro te betalen`);
    const over = paid - total;
    const cash = list.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount_cents, 0);
    if (over > cash) throw new Error('Alleen bij contant betalen kan er wisselgeld terug');
    // Wisselgeld van de contante betaling(en) aftrekken
    let left = over;
    for (const p of list) {
      if (p.method !== 'cash' || !left) continue;
      const take = Math.min(left, p.amount_cents);
      p.amount_cents -= take;
      left -= take;
    }
    return { payments: list.filter((p) => p.amount_cents !== 0), change_cents: over };
  }
  if (paid !== total) throw new Error('Terugbetaling moet precies het bedrag van de bon zijn');
  return { payments: list, change_cents: 0 };
}

/** Lokale tijdstempel 'YYYY-MM-DD HH:MM:SS' in de tijdzone van de salon. */
export function localStamp(tz = globalThis.process?.env?.TZ_SALON || 'Europe/Amsterdam', now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/** Willekeurige code, bv. voor cadeaubonnen: 'K7PM-Q2XD' (zonder verwarrende tekens). */
export function randomCode(len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(len));
  const s = Array.from(bytes, (b) => chars[b % chars.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Willekeurige token (base64url) */
export function randomToken(bytes = 16) {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
