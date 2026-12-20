// Lezer voor oude Excel-bestanden (.xls, Excel 97–2003, "BIFF8"). Geen externe pakketten.
// Een .xls is een "compound file" (een soort mini-bestandssysteem) met daarin een
// "Workbook"-stroom vol binaire records. We lezen alleen celwaarden: tekst, getallen en ja/nee.

const SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END = 0xfffffffe;

export function isXls(buf) {
  const b = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
  return SIG.every((x, i) => b[i] === x);
}

// ---------- Compound file ----------
function readCfb(buf) {
  const b = new Uint8Array(buf);
  const dv = new DataView(buf);
  if (!isXls(buf)) throw new Error('Dit is geen geldig .xls-bestand');
  const u32 = (o) => dv.getUint32(o, true);
  const secSize = 1 << dv.getUint16(0x1e, true);
  const miniSize = 1 << dv.getUint16(0x20, true);
  const nFat = u32(0x2c);
  const dirStart = u32(0x30);
  const cutoff = u32(0x38);
  const miniFatStart = u32(0x3c);
  const difatStart = u32(0x44);
  const secOff = (s) => (s + 1) * secSize;
  const maxSec = Math.floor(b.length / secSize);

  // FAT-sectoren: eerst 109 in de kop, daarna via de DIFAT-keten
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(u32(0x4c + i * 4));
  for (let s = difatStart, guard = 0; s < END - 1 && fatSecs.length < nFat && guard < maxSec; guard++) {
    const per = secSize / 4 - 1;
    for (let i = 0; i < per && fatSecs.length < nFat; i++) fatSecs.push(u32(secOff(s) + i * 4));
    s = u32(secOff(s) + per * 4);
  }
  const fat = [];
  for (const s of fatSecs) for (let i = 0; i < secSize / 4; i++) fat.push(secOff(s) + i * 4 + 4 <= b.length ? u32(secOff(s) + i * 4) : END);

  const chain = (start, table) => {
    const out = [];
    for (let s = start; s < 0xfffffffa && out.length <= table.length; s = table[s] ?? END) out.push(s);
    return out;
  };
  const readChain = (start, size) => {
    const secs = chain(start, fat);
    const out = new Uint8Array(secs.length * secSize);
    secs.forEach((s, i) => out.set(b.subarray(secOff(s), secOff(s) + secSize), i * secSize));
    return size === undefined ? out : out.subarray(0, size);
  };

  // Mapstructuur
  const dir = readChain(dirStart);
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = ddv.getUint16(o + 0x40, true);
    let name = '';
    for (let i = 0; i < Math.max(0, nameLen / 2 - 1); i++) name += String.fromCharCode(ddv.getUint16(o + i * 2, true));
    entries.push({ name, type: dir[o + 0x42], start: ddv.getUint32(o + 0x74, true), size: ddv.getUint32(o + 0x78, true) });
  }
  const root = entries[0];
  let miniFat = null, miniStream = null;
  const stream = (name) => {
    const e = entries.find((x) => x.type === 2 && x.name.toLowerCase() === name.toLowerCase());
    if (!e) return null;
    if (e.size >= cutoff) return readChain(e.start, e.size);
    // Kleine stromen staan in de "mini stream"
    if (!miniFat) {
      const mf = readChain(miniFatStart);
      const mdv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
      miniFat = Array.from({ length: mf.length / 4 }, (_, i) => mdv.getUint32(i * 4, true));
      miniStream = readChain(root.start, root.size);
    }
    const secs = chain(e.start, miniFat);
    const out = new Uint8Array(secs.length * miniSize);
    secs.forEach((s, i) => out.set(miniStream.subarray(s * miniSize, (s + 1) * miniSize), i * miniSize));
    return out.subarray(0, e.size);
  };
  return { stream };
}

// ---------- BIFF8-records ----------
function* records(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 0;
  while (o + 4 <= data.length) {
    const type = dv.getUint16(o, true), len = dv.getUint16(o + 2, true);
    yield { type, pos: o, data: data.subarray(o + 4, o + 4 + len) };
    o += 4 + len;
  }
}

const latin1 = (bytes) => { let s = ''; for (const x of bytes) s += String.fromCharCode(x); return s; };
const utf16 = (bytes) => { let s = ''; for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8)); return s; };

/** Leest strings uit een SST die over CONTINUE-records verdeeld kan zijn. */
class Reader {
  constructor(parts) {
    this.buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    this.bounds = [];
    let o = 0;
    for (const p of parts) { this.buf.set(p, o); o += p.length; this.bounds.push(o); }
    this.pos = 0;
  }
  u8() { return this.buf[this.pos++]; }
  u16() { const v = this.buf[this.pos] | (this.buf[this.pos + 1] << 8); this.pos += 2; return v; }
  u32() { const v = (this.buf[this.pos] | (this.buf[this.pos + 1] << 8) | (this.buf[this.pos + 2] << 16) | (this.buf[this.pos + 3] << 24)) >>> 0; this.pos += 4; return v; }
  nextBound() { return this.bounds.find((x) => x > this.pos) ?? this.buf.length; }
  /** XLUnicodeRichExtendedString */
  string() {
    const cch = this.u16();
    let flags = this.u8();
    const rich = flags & 0x08 ? this.u16() : 0;
    const ext = flags & 0x04 ? this.u32() : 0;
    let left = cch, s = '';
    while (left > 0 && this.pos < this.buf.length) {
      const wide = flags & 1;
      const avail = Math.floor((this.nextBound() - this.pos) / (wide ? 2 : 1));
      const n = Math.min(left, avail);
      const bytes = this.buf.subarray(this.pos, this.pos + n * (wide ? 2 : 1));
      s += wide ? utf16(bytes) : latin1(bytes);
      this.pos += bytes.length;
      left -= n;
      if (left > 0) flags = this.u8(); // nieuw CONTINUE-record: eerst opnieuw de vlag
    }
    this.pos += rich * 4 + ext;
    return s;
  }
}

function rk(v) {
  let n;
  if (v & 2) n = v >> 2; // geheel getal (met teken)
  else {
    const dv = new DataView(new ArrayBuffer(8));
    dv.setUint32(4, v & 0xfffffffc, true);
    n = dv.getFloat64(0, true);
  }
  return v & 1 ? n / 100 : n;
}

/** Korte string zoals in BOUNDSHEET (8-bit lengte) of LABEL (16-bit lengte) */
function shortString(d, o, lenBytes) {
  const cch = lenBytes === 1 ? d[o] : d[o] | (d[o + 1] << 8);
  const flags = d[o + lenBytes];
  const start = o + lenBytes + 1;
  return flags & 1 ? utf16(d.subarray(start, start + cch * 2)) : latin1(d.subarray(start, start + cch));
}

/** Alle zichtbare werkbladen: [{name, rows}] (rij-index = Excel-rijnummer - 1) */
export function readXls(buf) {
  const cfb = readCfb(buf);
  const wb = cfb.stream('Workbook') || cfb.stream('Book');
  if (!wb) throw new Error('Geen werkmap gevonden in het .xls-bestand');
  const recs = [...records(wb)];
  if (!recs.length || recs[0].type !== 0x0809) throw new Error('Onbekend .xls-formaat');
  const version = recs[0].data[0] | (recs[0].data[1] << 8);
  if (version !== 0x0600) throw new Error('Dit .xls-bestand is te oud (van vóór Excel 97). Sla het in Excel op als .xlsx.');

  // Globale deel: werkbladen en gedeelde strings
  const sheets = [];
  const sst = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.type === 0x002f) throw new Error('Dit .xls-bestand is beveiligd met een wachtwoord. Haal de beveiliging eraf of sla het op als .xlsx.');
    if (r.type === 0x0085) {
      const d = r.data;
      const pos = (d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24)) >>> 0;
      sheets.push({ pos, hidden: d[4] & 3, kind: d[5], name: shortString(d, 6, 1) });
    } else if (r.type === 0x00fc) {
      const parts = [r.data];
      while (recs[i + 1] && recs[i + 1].type === 0x003c) parts.push(recs[++i].data);
      const rd = new Reader(parts);
      rd.u32();
      const unique = rd.u32();
      for (let k = 0; k < unique && rd.pos < rd.buf.length; k++) sst.push(rd.string());
    } else if (r.type === 0x000a) break; // einde van het globale deel
  }

  const byPos = new Map(recs.map((r, i) => [r.pos, i]));
  const out = [];
  for (const sh of sheets) {
    if (sh.hidden || sh.kind !== 0) continue; // verborgen bladen en grafiekbladen overslaan
    const rows = [];
    const set = (row, col, v) => { (rows[row] ||= [])[col] = v; };
    let i = byPos.get(sh.pos);
    if (i === undefined) continue;
    let pendingFormula = null;
    for (i++; i < recs.length; i++) {
      const { type, data: d } = recs[i];
      const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      const row = d.length >= 4 ? dv.getUint16(0, true) : 0, col = d.length >= 4 ? dv.getUint16(2, true) : 0;
      if (type === 0x000a) break; // EOF
      if (type === 0x00fd) set(row, col, sst[dv.getUint32(6, true)] ?? '');
      else if (type === 0x0203) set(row, col, dv.getFloat64(6, true));
      else if (type === 0x027e) set(row, col, rk(dv.getUint32(6, true)));
      else if (type === 0x00bd) {
        const last = dv.getUint16(d.length - 2, true);
        for (let c = col, o = 4; c <= last && o + 6 <= d.length - 2; c++, o += 6) set(row, c, rk(dv.getUint32(o + 2, true)));
      } else if (type === 0x0204) set(row, col, shortString(d, 6, 2));
      else if (type === 0x0205) set(row, col, d[7] ? null : !!d[6]);
      else if (type === 0x0006) {
        // Formule: de laatst berekende waarde staat erbij
        if (dv.getUint16(12, true) === 0xffff) {
          const kind = d[6];
          if (kind === 0) pendingFormula = { row, col };
          else if (kind === 1) set(row, col, !!d[8]);
        } else set(row, col, dv.getFloat64(6, true));
      } else if (type === 0x0207 && pendingFormula) {
        set(pendingFormula.row, pendingFormula.col, shortString(d, 0, 2));
        pendingFormula = null;
      }
    }
    out.push({ name: sh.name, rows: Array.from(rows, (r) => (r ? Array.from(r, (x) => (x === undefined ? null : x)) : [])) });
  }
  if (!out.length) throw new Error('Geen werkblad gevonden in het .xls-bestand');
  return out;
}
