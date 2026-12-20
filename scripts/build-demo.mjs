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
for (const f of ['mock-boot.js', 'mock-api.js']) fs.copyFileSync(path.join(root, 'demo', f), path.join(out, 'demo', f));
for (const f of ['seed.js', 'availability.js']) fs.copyFileSync(path.join(root, 'src', f), path.join(out, 'demo', f));

// Demo-scripts vóór common.js invoegen in elke pagina
let pages = 0;
for (const rel of ['index.html', 'afspraak.html', 'admin/index.html']) {
  const file = path.join(out, rel);
  const up = rel.includes('/') ? '../' : '';
  const html = fs.readFileSync(file, 'utf8');
  const tag = `<script src="${up}common.js"></script>`;
  if (!html.includes(tag)) throw new Error(`${rel}: ${tag} niet gevonden`);
  fs.writeFileSync(
    file,
    html.replace(
      tag,
      `<script src="${up}demo/mock-boot.js"></script>\n  <script type="module" src="${up}demo/mock-api.js"></script>\n  ${tag}`
    )
  );
  pages++;
}
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`Demo gebouwd in dist-demo/ (${pages} pagina's)`);
