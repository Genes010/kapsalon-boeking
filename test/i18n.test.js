import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lines = readFileSync(new URL('../i18n/en.tsv', import.meta.url), 'utf8').split('\n')
  .map((l, i) => [l, i + 1]).filter(([l]) => l.trim() && !l.startsWith('#'));

test('woordenboek: elke regel is Nederlands<TAB>Engels', () => {
  for (const [l, n] of lines) assert.equal(l.split('\t').length, 2, `regel ${n}: ${l}`);
});

test('woordenboek: geen dubbele Nederlandse teksten', () => {
  const seen = new Map();
  for (const [l, n] of lines) {
    const nl = l.split('\t')[0];
    assert.ok(!seen.has(nl), `regel ${n} staat ook op regel ${seen.get(nl)}: ${nl}`);
    seen.set(nl, n);
  }
});

test('woordenboek: Engelse tekst gebruikt alleen placeholders uit de Nederlandse', () => {
  for (const [l, n] of lines) {
    const [nl, en] = l.split('\t');
    const have = new Set(nl.match(/\{\d+\}/g) || []);
    for (const p of en.match(/\{\d+\}/g) || []) assert.ok(have.has(p), `regel ${n}: ${p} ontbreekt in "${nl}"`);
  }
});
