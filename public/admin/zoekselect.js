// Zoeken in lange keuzelijsten: elke <select> met veel opties (behandelingen, producten, klanten, ...)
// krijgt er vanzelf een zoekveld boven. Typen filtert de lijst; Enter kiest de eerste treffer.
// Werkt ook op iPad/Safari (opties worden echt weggehaald, niet alleen verborgen).
// Uitzetten voor één lijst: data-nosearch op de <select>.

const ZS_MIN = 10;
const zsNorm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function zsSnapshot(sel) {
  // Groepen met hun opties bewaren, zodat we na het filteren alles terug kunnen zetten
  const out = [];
  for (const node of [...sel.children]) {
    if (node.tagName === 'OPTGROUP') out.push({ label: node.label, opts: [...node.children].map((o) => o.cloneNode(true)) });
    else if (node.tagName === 'OPTION') out.push({ label: null, opts: [node.cloneNode(true)] });
  }
  return out;
}

function zsFilter(sel, q) {
  const words = zsNorm(q).split(/\s+/).filter(Boolean);
  const keep = sel.value;
  sel._zsBusy = true;
  sel.replaceChildren();
  let hits = 0, first = null;
  for (const g of sel._zsAll) {
    const opts = g.opts.filter((o) => !o.value || !words.length || words.every((w) => zsNorm(`${o.textContent} ${g.label || ''}`).includes(w)));
    if (!opts.length) continue;
    const parent = g.label === null ? sel : sel.appendChild(Object.assign(document.createElement('optgroup'), { label: g.label }));
    for (const o of opts) {
      const c = o.cloneNode(true);
      parent.appendChild(c);
      if (c.value) { hits++; if (!first) first = c; }
    }
  }
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  sel._zsBusy = false;
  return { hits, first };
}

function zsEnhance(sel) {
  if (sel._zsInput || sel.dataset.nosearch !== undefined || sel.multiple || sel.options.length < ZS_MIN) return;
  sel._zsAll = zsSnapshot(sel);
  const inp = document.createElement('input');
  inp.type = 'search';
  inp.className = 'zs-input';
  inp.placeholder = 'Zoeken…';
  inp.autocomplete = 'off';
  sel._zsInput = inp;
  sel.parentNode.insertBefore(inp, sel);
  const info = document.createElement('div');
  info.className = 'zs-info';
  inp.after(info);
  inp.oninput = () => {
    const { hits } = zsFilter(sel, inp.value);
    info.textContent = inp.value.trim() ? (hits ? `${hits} gevonden${hits > 1 ? ' · Enter kiest de eerste' : ' · Enter om te kiezen'}` : 'Niets gevonden') : '';
  };
  inp.onkeydown = (e) => {
    if (e.key === 'Escape' && inp.value) { e.preventDefault(); e.stopPropagation(); inp.value = ''; inp.oninput(); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const { first } = zsFilter(sel, inp.value);
    if (!first) return;
    sel.value = first.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    inp.value = ''; info.textContent = '';
    zsFilter(sel, '');
  };
  // Na een keuze de lijst weer compleet maken (de gekozen waarde blijft staan)
  sel.addEventListener('change', () => { if (inp.value) { inp.value = ''; info.textContent = ''; zsFilter(sel, ''); } });
  // De app vult de lijst opnieuw: nieuwe stand onthouden
  new MutationObserver(() => { if (!sel._zsBusy && !inp.value) sel._zsAll = zsSnapshot(sel); }).observe(sel, { childList: true, subtree: true });
}

function zsScan(root = document) {
  (root.querySelectorAll ? root : document).querySelectorAll('select').forEach(zsEnhance);
}
new MutationObserver((muts) => {
  for (const m of muts) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.tagName === 'SELECT') zsEnhance(n); else if (n.querySelector) zsScan(n);
  }
  // Een lijst die later langer wordt (opties toegevoegd)
  for (const m of muts) if (m.target.tagName === 'SELECT' && !m.target._zsInput) zsEnhance(m.target);
}).observe(document.body, { childList: true, subtree: true });
zsScan();
