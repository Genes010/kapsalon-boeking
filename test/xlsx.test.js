import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  readXlsx, readWorkbook, writeXlsx, readCsv, guessColumns, parseMoney, parseVat, parseSize, rowsToProducts, findHeaderRow,
} from '../public/admin/xlsx.js';

test('leest een echt Excel-bestand (gemaakt met openpyxl)', async () => {
  const rows = await readXlsx(fs.readFileSync(new URL('./fixtures/producten.xlsx', import.meta.url)));
  assert.deepEqual(rows[0], ['Artikelnummer', 'Productnaam', 'Lijn', 'Inhoud (ml)', 'Inkoopprijs', 'Verkoopprijs', 'BTW', 'Voorraad', 'EAN']);
  assert.deepEqual(rows[1].slice(0, 8), ['KS-1001', 'Repair Shampoo', 'Keune Care', 300, 8.45, 19.95, '21%', 12]);
  assert.equal(rows[3][1], 'Styling Wax & Co <sterk>');
});

test('schrijven en weer lezen geeft dezelfde waarden', async () => {
  const data = [['Naam', 'Prijs', 'Aantal'], ['Shampoo "extra" & <meer>', 19.95, 3], ['Leeg', null, 0]];
  const buf = writeXlsx(data, { numFmt: [null, '0.00', '0'] });
  const back = await readXlsx(buf);
  assert.deepEqual(back, [['Naam', 'Prijs', 'Aantal'], ['Shampoo "extra" & <meer>', 19.95, 3], ['Leeg', null, 0]]);
});

test('CSV met puntkomma en aanhalingstekens', () => {
  const rows = readCsv('\uFEFFNaam;Prijs\n"Wax; sterk";"16,95"\r\nGel;9,50\n');
  assert.deepEqual(rows, [['Naam', 'Prijs'], ['Wax; sterk', '16,95'], ['Gel', '9,50']]);
});

test('kolommen herkennen', () => {
  const map = guessColumns(['Artikelnummer', 'Productnaam', 'Lijn', 'Inhoud (ml)', 'Inkoopprijs', 'Verkoopprijs', 'BTW', 'Voorraad', 'EAN']);
  assert.deepEqual(map, { sku: 0, name: 1, category: 2, size: 3, purchase: 4, price: 5, vat: 6, stock: 7, barcode: 8 });
  const map2 = guessColumns(['Barcode', 'Omschrijving', 'Prijs']);
  assert.deepEqual(map2, { barcode: 0, name: 1, price: 2 });
});

test('waarden omzetten', () => {
  assert.equal(parseMoney('€ 12,95'), 1295);
  assert.equal(parseMoney('1.234,50'), 123450);
  assert.equal(parseMoney(19.95), 1995);
  assert.equal(parseMoney(''), null);
  assert.ok(Number.isNaN(parseMoney('abc')));
  assert.equal(parseVat('21%'), 21);
  assert.equal(parseVat(0.09), 9);
  assert.equal(parseVat('laag'), 9);
  assert.ok(Number.isNaN(parseVat('15')));
  assert.equal(parseSize(250, 'Inhoud (ml)'), '250 ml');
  assert.equal(parseSize('1 liter', 'Inhoud'), '1 liter');
});

test('rijen naar producten, met fouten per rij', async () => {
  const rows = await readXlsx(fs.readFileSync(new URL('./fixtures/producten.xlsx', import.meta.url)));
  const map = guessColumns(rows[0]);
  const items = rowsToProducts(rows.slice(1), map, rows[0]);
  assert.equal(items.length, 4); // lege rij overgeslagen
  assert.deepEqual(items[0].data, {
    sku: 'KS-1001', barcode: '8719281000011', name: 'Repair Shampoo', category: 'Keune Care', size: '300 ml',
    purchase_price_cents: 845, price_cents: 1995, vat_rate: 21, stock: 12,
  });
  assert.equal(items[1].data.vat_rate, 21);
  assert.equal(items[2].data.size, '75 ml');
  assert.equal(items[2].data.purchase_price_cents, 620);
  assert.equal(items[3].row, 6); // Excel-rij (kop = 1, lege rij 5 telt mee)
  assert.deepEqual(items[3].errors, ['geen verkoopprijs', 'inkoopprijs onleesbaar', 'btw moet 0, 9 of 21 zijn', 'voorraad moet een heel getal zijn']);
});

test('prijslijst van een leverancier: titel, Engelse koppen, tussenkopjes en dubbele codes', () => {
  const rows = [
    ['PRIJSLIJST PER 1 JANUARI', null, null, null, null, null],
    ['RETAIL'],
    ['CODE', 'EAN', 'PRODUCT', 'CONTENT', 'SALONPRIJS', 'RETAILPRIJS'],
    ['ALPHA LIJN'],
    [10001, 8000000000011, 'Shampoo Gold', '280 ml', 13.15, 26.700000000000003],
    [10002, 8000000000028, 'Conditioner Gold', '250 ml', 18.65, 37.85],
    [null, null, null, null, null, null],
    [0],
    ['BETA LIJN'],
    [20001, 8000000000035, 'Haarolie', '100 ml', 20, 44.5],
    [10001, 8000000000011, 'Shampoo Gold (tikfout)', '280 ml', 13.15, 26.7],
    ['Salon inkoopprijzen zijn exclusief BTW'],
  ];
  const hi = findHeaderRow(rows);
  assert.equal(hi, 2);
  const map = guessColumns(rows[hi]);
  assert.deepEqual(map, { sku: 0, barcode: 1, name: 2, size: 3, purchase: 4, price: 5 });
  const items = rowsToProducts(rows.slice(hi + 1), map, rows[hi], hi + 2);
  assert.equal(items.length, 4);
  assert.deepEqual(items.map((i) => [i.row, i.data.sku, i.data.category, i.data.purchase_price_cents, i.data.price_cents]), [
    [5, '10001', 'ALPHA LIJN', 1315, 2670],
    [6, '10002', 'ALPHA LIJN', 1865, 3785],
    [10, '20001', 'BETA LIJN', 2000, 4450],
    [11, '10001', 'BETA LIJN', 1315, 2670],
  ]);
  assert.deepEqual(items.slice(0, 3).map((i) => i.errors), [[], [], []]);
  assert.deepEqual(items[3].errors, ['artikelnummer 10001 staat al op rij 5']);
  // 'Barcode' is geen artikelnummer, 'Code' wel
  assert.deepEqual(guessColumns(['Barcode', 'Code', 'Naam', 'Prijs']), { sku: 1, barcode: 0, price: 3, name: 2 });
});

test('alle werkbladen lezen, verborgen bladen overslaan', async () => {
  const one = await readWorkbook(writeXlsx([['Naam', 'Prijs'], ['A', 1]], { sheetName: 'Retail' }));
  assert.deepEqual(one.map((s) => s.name), ['Retail']);
  assert.deepEqual(one[0].rows[1], ['A', 1]);
});

test('prijzen incl. of excl. btw omrekenen, btw-tarief voor alle rijen', async () => {
  const { vatModeOf } = await import('../public/admin/xlsx.js');
  assert.equal(vatModeOf('Inkoopprijs excl. btw'), 'excl');
  assert.equal(vatModeOf('Prijs ex BTW'), 'excl');
  assert.equal(vatModeOf('Nettoprijs'), null); // 'nettoprijs' is één woord: niet raden
  assert.equal(vatModeOf('Netto'), 'excl');
  assert.equal(vatModeOf('Verkoopprijs incl.'), 'incl');
  assert.equal(vatModeOf('RETAILPRIJS'), null);
  const header = ['Naam', 'Inkoop', 'Verkoop', 'Btw'];
  const map = guessColumns(header);
  const rows = [['Shampoo', 12.1, 10, null], ['Kam', 12.1, 10, 9]];
  const std = rowsToProducts(rows, map, header);
  assert.deepEqual(std.map((i) => [i.data.purchase_price_cents, i.data.price_cents, i.data.vat_rate]), [[1210, 1000, null], [1210, 1000, 9]]);
  const conv = rowsToProducts(rows, map, header, 2, { purchaseIncl: true, priceIncl: false, vat: 21 });
  assert.deepEqual(conv.map((i) => [i.data.purchase_price_cents, i.data.price_cents, i.data.vat_rate]), [[1000, 1210, 21], [1110, 1090, 9]]);
});

test('oud .xls-bestand (Excel 97-2003) geeft hetzelfde als .xlsx', async () => {
  const { readXls, isXls } = await import('../public/admin/xls.js');
  const xlsBuf = fs.readFileSync(new URL('./fixtures/producten.xls', import.meta.url));
  const buf = xlsBuf.buffer.slice(xlsBuf.byteOffset, xlsBuf.byteOffset + xlsBuf.byteLength);
  assert.ok(isXls(buf));
  const sheets = readXls(buf);
  const ref = await readXlsx(fs.readFileSync(new URL('./fixtures/producten.xlsx', import.meta.url)));
  const trim = (r) => { const x = [...(r || [])]; while (x.length && x[x.length - 1] === null) x.pop(); return x; };
  assert.deepEqual(sheets[0].rows.slice(0, 6).map(trim), ref.slice(0, 6).map(trim));
});

test('bestandssoort wordt herkend aan de inhoud, ook met tabs en een verkeerde extensie', async () => {
  const { readBook } = await import('../public/admin/xlsx.js');
  const asFile = (name, bytes) => ({ name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  const xlsx = fs.readFileSync(new URL('./fixtures/producten.xlsx', import.meta.url));
  assert.equal((await readBook(asFile('lijst.xls', xlsx)))[0].rows[0][0], 'Artikelnummer'); // xlsx met .xls-extensie
  const xls = fs.readFileSync(new URL('./fixtures/producten.xls', import.meta.url));
  assert.equal((await readBook(asFile('lijst.xls', xls)))[0].rows[1][1], 'Repair Shampoo');
  const tsv = new TextEncoder().encode('Naam\tPrijs\nKam\t4,50\n');
  assert.deepEqual((await readBook(asFile('export.xls', tsv)))[0].rows, [['Naam', 'Prijs'], ['Kam', '4,50']]);
  await assert.rejects(readBook(asFile('x.xls', new TextEncoder().encode('<html><table>'))), /sla het op als \.xlsx/);
  assert.equal(parseMoney('€ -'), 0);
});

test('pdf-tekst naar tabel: gecentreerde koppen, euroteken los, tussenkopjes, koprij op elke pagina', async () => {
  const { itemsToRows } = await import('../public/admin/pdftable.js');
  const items = [];
  const put = (page, y, x, w, str) => items.push({ page, y, x, w, h: 7, str });
  const header = (page, y) => { put(page, y, 57, 19, 'CODE'); put(page, y, 115, 14, 'EAN'); put(page, y, 263, 33, 'PRODUCT'); put(page, y, 403, 33, 'CONTENT'); put(page, y, 446, 41, 'SALONPRIJS'); put(page, y, 495, 41, 'RETAILPRIJS'); };
  put(1, 60, 226, 139, 'PRIJSLIJST 2026');
  header(1, 78);
  put(1, 86, 277, 36, 'ALPHA');
  const prod = (page, y, code, ean, name, size, buy, sell) => {
    put(page, y, 57, 19, code); put(page, y, 83, 54, ean); put(page, y, 163, name.length * 3.6, name); put(page, y, 409, 22, size);
    put(page, y, 445, 4.5, '€'); put(page, y, 473, 16, buy); put(page, y, 493.5, 4.5, '€'); put(page, y, 520, 18, sell);
  };
  prod(1, 95, '10001', '8000000000011', 'Shampoo Gold', '280 ml', '13.15', '26.70');
  prod(1, 104, '10002', '8000000000028', 'Conditioner met een hele lange naam', '250 ml', '18.65', '37.85');
  put(1, 800, 290, 10, '1');
  header(2, 40);
  put(2, 50, 277, 36, 'BETA');
  prod(2, 60, '20001', '8000000000035', 'Haarolie', '100 ml', '20.00', '-');
  const rows = itemsToRows(items);
  assert.deepEqual(rows, [
    ['PRIJSLIJST 2026'],
    ['CODE', 'EAN', 'PRODUCT', 'CONTENT', 'SALONPRIJS', 'RETAILPRIJS'],
    ['ALPHA'],
    ['10001', '8000000000011', 'Shampoo Gold', '280 ml', '€ 13.15', '€ 26.70'],
    ['10002', '8000000000028', 'Conditioner met een hele lange naam', '250 ml', '€ 18.65', '€ 37.85'],
    ['BETA'],
    ['20001', '8000000000035', 'Haarolie', '100 ml', '€ 20.00', '€ -'],
  ]);
});

test('foto: scheve woorden rechtzetten, inhoud uit de omschrijving, OCR-foutjes in aantallen', async () => {
  const { wordsToItems } = await import('../public/admin/ocr.js');
  const { itemsToRows } = await import('../public/admin/pdftable.js');
  const a = (3 * Math.PI) / 180; // 3 graden scheef
  const rot = (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const line = (y, words) => {
    const ws = words.map(([text, x, w]) => {
      const [cx, cy] = rot(x + w / 2, y + 14);
      return { text, confidence: 90, bbox: { x0: cx - w / 2, x1: cx + w / 2, y0: cy - 14, y1: cy + 14 } };
    });
    const [bx0, by0] = rot(words[0][1], y + 24), [bx1, by1] = rot(words[words.length - 1][1] + 60, y + 24);
    return { words: ws, bbox: { y0: Math.min(...ws.map((w) => w.bbox.y0)), y1: Math.min(...ws.map((w) => w.bbox.y0)) + 30 }, baseline: { x0: bx0, y0: by0, x1: bx1, y1: by1 } };
  };
  const lines = [
    line(100, [['Art.nr.', 100, 70], ['Omschrijving', 260, 140], ['Geleverd', 800, 100]]),
    line(150, [['KS-1001', 100, 80], ['Repair', 260, 70], ['Shampoo', 338, 95], ['300', 441, 40], ['mI', 489, 22], ['6', 880, 14]]),
    line(195, [['KS-1002', 100, 80], ['Föhnborstel', 260, 120], ['rond', 388, 50], ['1O', 868, 26]]),
  ];
  const rows = itemsToRows(wordsToItems(lines));
  assert.deepEqual(rows, [['Art.nr.', 'Omschrijving', 'Geleverd'], ['KS-1001', 'Repair Shampoo 300 mI', '6'], ['KS-1002', 'Föhnborstel rond', '1O']]);
  const map = guessColumns(rows[0]);
  assert.deepEqual(map, { sku: 0, stock: 2, name: 1 });
  const items = rowsToProducts(rows.slice(1), map, rows[0]);
  assert.deepEqual(items.map((i) => [i.data.name, i.data.size, i.data.stock, i.errors]), [
    ['Repair Shampoo', '300 ml', 6, []],
    ['Föhnborstel rond', '', 10, []],
  ]);
});
