import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  readXlsx, writeXlsx, readCsv, guessColumns, parseMoney, parseVat, parseSize, rowsToProducts,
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
