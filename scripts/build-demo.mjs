// Bouwt de demoversie voor GitHub Pages in de map dist-demo/.
// Zelfde pagina's als de echte site; de API draait in de browser (demo/mock-api.js).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-demo');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.mkdirSync(path.join(out, 'demo'), { recursive: true });
for (const f of ['mock-boot.js', 'demo-api.js', 'demo-seed.js']) fs.copyFileSync(path.join(root, 'demo', f), path.join(out, 'demo', f));
// De echte API-code (zonder Node-imports) draait ook in de browser
for (const f of ['seed.js', 'schema.js', 'availability.js', 'checkout.js', 'roster.js', 'verf.js', 'api.js']) {
  fs.copyFileSync(path.join(root, 'src', f), path.join(out, 'demo', f));
}
// SQLite voor de browser
const sqljs = path.join(root, 'node_modules', 'sql.js', 'dist');
for (const f of ['sql-wasm.js', 'sql-wasm.wasm']) fs.copyFileSync(path.join(sqljs, f), path.join(out, 'demo', f));

// Demo-scripts vóór common.js invoegen in elke pagina
let pages = 0;
for (const rel of ['index.html', 'afspraak.html', 'mijn-afspraken.html', 'wachtlijst.html', 'betalen.html', 'factuur.html', 'admin/index.html', 'admin/bon.html']) {
  const file = path.join(out, rel);
  const up = rel.includes('/') ? '../' : '';
  const html = fs.readFileSync(file, 'utf8');
  const tag = `<script src="${up}common.js"></script>`;
  if (!html.includes(tag)) throw new Error(`${rel}: ${tag} niet gevonden`);
  fs.writeFileSync(
    file,
    html.replace(
      tag,
      `<script src="${up}demo/mock-boot.js"></script>\n  <script src="${up}demo/sql-wasm.js"></script>\n  <script type="module" src="${up}demo/demo-api.js"></script>\n  ${tag}`
    )
  );
  pages++;
}
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`Demo gebouwd in dist-demo/ (${pages} pagina's)`);
