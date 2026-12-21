// Maakt public/i18n-en.js uit i18n/en.tsv (Nederlands <tab> Engels).
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dict = {};
for (const line of fs.readFileSync(path.join(root, 'i18n/en.tsv'), 'utf8').split('\n')) {
  if (!line.trim() || line.startsWith('#')) continue;
  const i = line.indexOf('\t');
  if (i < 0) continue;
  dict[line.slice(0, i)] = line.slice(i + 1);
}
fs.writeFileSync(path.join(root, 'public/i18n-en.js'),
  `// Gemaakt door scripts/build-i18n.mjs uit i18n/en.tsv. Niet met de hand aanpassen.\ni18nReady(${JSON.stringify(dict)});\n`);
console.log(`i18n-en.js: ${Object.keys(dict).length} teksten`);
