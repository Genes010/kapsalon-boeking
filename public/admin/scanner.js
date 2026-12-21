// Barcodes scannen met de camera van de telefoon (of tablet) in de kassa.
// - Herkennen: de BarcodeDetector van de browser (Android/Chrome); anders zxing (o.a. iPhone), pas geladen als het nodig is.
// - "Op deze bon": het product komt op de bon op dit apparaat.
// - "Naar de kassa": het product gaat via de server naar de kassa op een ander apparaat (bv. de Surface),
//   die elke paar seconden kijkt of er iets gescand is en het op de openstaande bon zet.
// - Onbekende barcode: meteen een nieuw product aanmaken (naam, prijzen, voorraad).
// Gebruikt helpers uit common.js, admin.js en kassa.js (S, K, api, addLine, lineFrom, ...).

const SCAN = { stream: null, timer: null, detector: null, zx: null, last: '', lastAt: 0, busy: false, log: [] };

/** Vaste naam van dit apparaat (om eigen scans niet terug te krijgen) */
const POS_DEVICE = (() => {
  let d = '';
  try { d = localStorage.getItem('pos-device') || ''; } catch { /* privé */ }
  if (!d) { d = Math.random().toString(36).slice(2, 10); try { localStorage.setItem('pos-device', d); } catch { /* */ } }
  return d;
})();
const scanModeSet = () => { try { return localStorage.getItem('scan-mode'); } catch { return null; } };
// Nog niet zelf gekozen: wat de scanner deze sessie vanzelf koos (bv. "Naar de kassa" omdat er een kassa openstond)
const autoMode = () => { try { return sessionStorage.getItem('scan-mode-auto') || 'here'; } catch { return 'here'; } };
const scanMode = () => scanModeSet() || autoMode();
/** Soort apparaat, zodat de telefoon kan laten zien welke kassa hij gevonden heeft */
const POS_LABEL = (() => {
  const u = navigator.userAgent;
  if (/iPad|Macintosh/.test(u) && navigator.maxTouchPoints > 1) return 'iPad';
  if (/iPhone/.test(u)) return 'iPhone';
  if (/Android/.test(u)) return /Mobile/.test(u) ? 'Android-telefoon' : 'Android-tablet';
  if (/Windows/.test(u)) return 'Windows-computer';
  if (/Macintosh/.test(u)) return 'Mac';
  return 'computer';
})();
const isPhone = () => matchMedia('(max-width: 700px)').matches && navigator.maxTouchPoints > 0;

/** Telefoon op "Naar de kassa": laten zien of er een kassa openstaat die de scans ophaalt */
async function checkTills() {
  const box = document.getElementById('scan-tills');
  if (!box) return;
  try {
    const list = await api(`/api/admin/pos/tills?device=${encodeURIComponent(POS_DEVICE)}`);
    const names = [...new Set(list.map((x) => x.label || 'computer'))].join(', ');
    if (scanMode() !== 'remote') {
      // Op deze bon, terwijl er elders een kassa openstaat: even zeggen hoe het daar komt
      box.className = `scan-tills ${list.length ? 'warn' : ''}`;
      box.textContent = list.length ? `Er staat een kassa open op: ${names}. Kies Naar de kassa om daar te scannen.` : '';
      return;
    }
    SCAN.tills = list.length;
    box.className = `scan-tills ${list.length ? 'ok' : 'warn'}`;
    box.textContent = list.length
      ? `✓ Kassa gevonden: ${names}`
      : '⚠ Geen kassa gevonden. Open op de laptop (op hetzelfde adres) Kassa → Afrekenen en laat dat scherm openstaan.';
  } catch { /* volgende keer opnieuw */ }
}

async function openScanner() {
  if (K.sub !== 'verkoop') showKassaSub('verkoop');
  closeScanner();
  const el = document.createElement('div');
  el.id = 'scan-over';
  el.className = 'scan-over';
  el.innerHTML = `
    <video playsinline muted autoplay></video>
    <div class="scan-frame"><span></span></div>
    <div class="scan-top">
      <div class="seg scan-seg">
        <button type="button" data-mode="here">Op deze bon</button>
        <button type="button" data-mode="remote">Naar de kassa</button>
      </div>
      <button type="button" class="scan-mirror" title="Beeld spiegelen">⇋ Spiegelen</button>
      <button type="button" class="scan-x" aria-label="Sluiten">×</button>
    </div>
    <div class="scan-bottom">
      <div class="scan-hint" id="scan-hint">Richt de camera op de barcode</div>
      <div class="scan-tills" id="scan-tills" aria-live="polite"></div>
      <div class="scan-log" id="scan-log"></div>
      <div class="scan-manual"><input id="scan-code" inputmode="numeric" placeholder="Of typ de barcode"><button type="button" class="btn small" id="scan-code-go">OK</button></div>
    </div>`;
  document.body.appendChild(el);
  const chosen = scanModeSet();
  const setMode = (m, keep = true) => {
    if (keep) try { localStorage.setItem('scan-mode', m); } catch { /* */ }
    else try { sessionStorage.setItem('scan-mode-auto', m); } catch { /* */ }
    $$('[data-mode]', el).forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    $('#scan-hint').textContent = m === 'remote'
      ? 'Gescande producten gaan naar de kassa op het andere apparaat'
      : 'Gescande producten komen op de bon op dit apparaat';
    checkTills();
  };
  $$('[data-mode]', el).forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  setMode(chosen || autoMode(), !!chosen);
  // Telefoon die nog nooit gekozen heeft: staat er een kassa open op een ander apparaat, dan meteen "Naar de kassa"
  if (!chosen && isPhone()) {
    api(`/api/admin/pos/tills?device=${encodeURIComponent(POS_DEVICE)}`).then((l) => { if (l.length && document.getElementById('scan-over')) setMode('remote', false); }).catch(() => {});
  }
  SCAN.tillTimer = setInterval(checkTills, 4000);
  $('.scan-x', el).onclick = closeScanner;
  $('.scan-mirror', el).onclick = () => {
    const on = !el.classList.contains('mirror');
    el.classList.toggle('mirror', on);
    try { localStorage.setItem('scan-mirror', on ? '1' : '0'); } catch { /* */ }
  };
  const manual = () => { const v = $('#scan-code').value.trim(); if (v) { $('#scan-code').value = ''; onBarcode(v, true); } };
  $('#scan-code-go').onclick = manual;
  $('#scan-code').onkeydown = (e) => { if (e.key === 'Enter') manual(); };
  renderScanLog();

  const video = $('video', el);
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('geen camera');
    SCAN.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    $('#scan-hint').textContent = window.isSecureContext === false
      ? 'De camera werkt alleen via een https-adres. Typ de barcode hieronder.'
      : 'Geen toegang tot de camera. Sta de camera toe in de browser, of typ de barcode hieronder.';
    return;
  }
  if (!document.getElementById('scan-over')) return closeScanner(); // al gesloten
  // Webcam van een laptop (naar je toe): beeld spiegelen, dan beweegt het product mee zoals in een spiegel.
  // De achtercamera van een telefoon niet. Met de knop Spiegelen zet je het zelf om (wordt onthouden).
  let mirror;
  try { mirror = localStorage.getItem('scan-mirror'); } catch { /* */ }
  const facing = SCAN.stream.getVideoTracks()[0]?.getSettings?.().facingMode;
  $('#scan-over').classList.toggle('mirror', mirror ? mirror === '1' : facing !== 'environment');
  video.srcObject = SCAN.stream;
  await video.play().catch(() => {});
  await startDetecting(video);
}

function closeScanner() {
  clearTimeout(SCAN.timer);
  SCAN.timer = null;
  clearInterval(SCAN.tillTimer);
  if (SCAN.stream) SCAN.stream.getTracks().forEach((t) => t.stop());
  SCAN.stream = null;
  document.getElementById('scan-over')?.remove();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.getElementById('scan-over') && $('#overlay').classList.contains('hidden')) closeScanner(); });

const SCAN_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];

async function startDetecting(video) {
  // 1. De ingebouwde detector, als die EAN kent
  if (!SCAN.detector && 'BarcodeDetector' in window) {
    try {
      const ok = await window.BarcodeDetector.getSupportedFormats();
      const fm = SCAN_FORMATS.filter((f) => ok.includes(f));
      if (fm.includes('ean_13')) SCAN.detector = new window.BarcodeDetector({ formats: fm });
    } catch { /* geen detector */ }
  }
  // 2. Anders zxing (één keer laden)
  if (!SCAN.detector && !SCAN.zx) {
    try { SCAN.zx = await loadZxing(); } catch { $('#scan-hint').textContent = 'Scannen lukt niet in deze browser. Typ de barcode hieronder.'; return; }
  }
  const canvas = document.createElement('canvas');
  const tick = async () => {
    if (!SCAN.stream) return;
    if (!SCAN.busy && video.readyState >= 2) {
      try {
        const code = SCAN.detector ? (await SCAN.detector.detect(video))[0]?.rawValue : zxDecode(video, canvas);
        if (code) await onBarcode(code);
      } catch { /* geen code in dit beeld */ }
    }
    SCAN.timer = setTimeout(tick, SCAN.detector ? 120 : 220);
  };
  tick();
}

function loadZxing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'vendor/zxing/zxing.min.js';
    s.onload = () => (window.ZXing ? ok(window.ZXing) : fail(new Error('zxing')));
    s.onerror = fail;
    document.head.appendChild(s);
  });
}

/** Eén beeld van de video met zxing lezen (alleen het midden, dat is sneller) */
function zxDecode(video, canvas) {
  const Z = SCAN.zx;
  if (!SCAN.zxReader) {
    const hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    SCAN.zxReader = new Z.MultiFormatReader();
    SCAN.zxReader.setHints(hints);
  }
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const w = Math.min(vw, 960), h = Math.round(w * 0.45);
  const sx = (vw - w) / 2, sy = (vh - h) / 2;
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, sx, sy, w, h, 0, 0, w, h);
  try {
    const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
    return SCAN.zxReader.decodeWithState(bmp).getText();
  } catch { return null; } finally { SCAN.zxReader.reset(); }
}

function scanBeep(ok = true) {
  try { navigator.vibrate?.(ok ? 60 : [60, 60, 60]); } catch { /* */ }
  try {
    const ac = SCAN.ac || (SCAN.ac = new (window.AudioContext || window.webkitAudioContext)());
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = ok ? 1250 : 330;
    g.gain.value = 0.08;
    o.connect(g); g.connect(ac.destination);
    o.start(); o.stop(ac.currentTime + (ok ? 0.09 : 0.25));
  } catch { /* geen geluid */ }
}

/** Een barcode is gelezen (of getypt) */
async function onBarcode(code, typed = false) {
  code = String(code).trim();
  const t = Date.now();
  // Dezelfde code die nog in beeld is niet steeds opnieuw: pas na 2,5 seconde (of als je hem typt)
  if (!typed && code === SCAN.last && t - SCAN.lastAt < 2500) return;
  SCAN.last = code; SCAN.lastAt = t;
  SCAN.busy = true;
  try {
    let p = S.boot.products.find((x) => x.barcode === code && x.active && !x.consumable);
    if (!p) {
      scanBeep(false);
      p = await newProductFromScan(code);
      if (!p) return;
    }
    scanBeep(true);
    const ov = document.getElementById('scan-over');
    if (ov) { ov.classList.add('hit'); setTimeout(() => ov.classList.remove('hit'), 500); }
    if (scanMode() === 'remote') {
      const r = await api('/api/admin/pos/scans', { method: 'POST', body: { product_id: p.id, device: POS_DEVICE } });
      scanLog(r.tills ? `${p.name} → naar de kassa` : `${p.name} → klaar voor de kassa (er staat nog geen kassa open)`, p);
      if (!r.tills) checkTills();
    } else {
      addLine(lineFrom('product', p, defaultStaffForLine()));
      scanLog(`${p.name} op de bon`, p);
      // Gelukt: scanner dicht, terug naar de bon (bij "Naar de kassa" blijft hij open om door te scannen)
      setTimeout(closeScanner, 450);
      toast(`✓ ${p.name} op de bon`);
    }
  } catch (e) {
    scanLog(`Fout: ${e.message}`);
  } finally {
    // even wachten, zodat niet meteen dezelfde code nog eens gelezen wordt
    setTimeout(() => { SCAN.busy = false; }, 600);
  }
}

function scanLog(text, p) {
  SCAN.log.unshift({ text, low: p && p.stock <= 0 ? `voorraad ${p.stock}` : '', price: p ? euro(p.price_cents) : '' });
  SCAN.log = SCAN.log.slice(0, 4);
  renderScanLog();
}
function renderScanLog() {
  const box = $('#scan-log');
  if (box) box.innerHTML = SCAN.log.map((l, i) => `<div class="${i ? 'old' : ''}">✓ ${esc(l.text)}${l.price ? ` · ${l.price}` : ''}${l.low ? ` <span class="warn">(${esc(l.low)})</span>` : ''}</div>`).join('');
}

/** Onbekende barcode: product meteen toevoegen. Geeft het nieuwe product terug (of null). */
function newProductFromScan(code) {
  const cats = [...new Set(S.boot.products.filter((p) => !p.consumable).map((p) => p.category))];
  return new Promise((resolve) => {
    const over = $('#scan-over');
    over?.classList.add('paused');
    let done = false;
    const finish = (p) => { if (done) return; done = true; over?.classList.remove('paused'); resolve(p); };
    openModal('Nieuw product', `
      <p class="meta-line" style="margin-top:0">Barcode <strong>${esc(code)}</strong> is nog niet bekend.</p>
      <div class="seg np-seg"><button type="button" data-np="link" class="on">Bestaand product koppelen</button><button type="button" data-np="new">Nieuw product</button></div>
      <div id="np-link">
        <input id="np-q" class="search" placeholder="Zoek op naam, merk of categorie" autocomplete="off">
        <div class="np-list" id="np-list"></div>
        <div id="np-lmsg"></div>
        <div class="actions"><button type="button" class="btn ghost" id="np-cancel2">Overslaan</button></div>
      </div>
      <form id="np-form" class="hidden">
        <p class="meta-line" style="margin-top:0">Vul het product in, dan staat het meteen in de kassa en bij Producten.</p>
        <label><span>Naam</span><input name="name" required autocomplete="off" placeholder="bv. Shampoo Repair 250 ml"></label>
        <div class="row2">
          <label><span>Verkoopprijs incl. btw (€)</span><input name="price" inputmode="decimal" required></label>
          <label><span>Inkoopprijs (€)</span><input name="purchase" inputmode="decimal" placeholder="optioneel"></label>
        </div>
        <div class="row2">
          <label><span>Voorraad nu</span><input name="stock" type="number" min="0" value="1"></label>
          <label><span>Categorie</span><input name="category" list="np-cats" value="${esc(cats[0] || 'Overig')}"><datalist id="np-cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        </div>
        <div id="np-msg"></div>
        <div class="actions"><button type="button" class="btn ghost" id="np-cancel">Overslaan</button><button class="btn">Opslaan en op de bon</button></div>
      </form>`, { onClose: () => finish(null) });
    const f = $('#np-form');
    // Bestaand product: zoeken en scrollen, klik = barcode koppelen
    const sell = S.boot.products.filter((x) => x.active && !x.consumable)
      .sort((a, b) => (!!a.barcode - !!b.barcode) || a.name.localeCompare(b.name, 'nl'));
    const renderList = () => {
      const q = $('#np-q').value.trim().toLowerCase();
      const rows = sell.filter((x) => !q || `${x.name} ${x.category || ''} ${x.size || ''} ${x.sku || ''}`.toLowerCase().includes(q));
      $('#np-list').innerHTML = rows.length ? rows.map((x) => `<button type="button" class="np-item" data-pid="${x.id}">
          <span class="np-name">${esc(x.name)}${x.size ? ` <span class="muted">${esc(x.size)}</span>` : ''}</span>
          <span class="np-meta">${esc(x.category || '')} · ${euro(x.price_cents)} · voorraad ${x.stock}${x.barcode ? ` · <span class="warn">heeft al barcode ${esc(x.barcode)}</span>` : ''}</span>
        </button>`).join('') : '<div class="empty">Geen producten gevonden. Kies <em>Nieuw product</em>.</div>';
    };
    const showPane = (w) => {
      $$('[data-np]').forEach((b) => b.classList.toggle('on', b.dataset.np === w));
      $('#np-link').classList.toggle('hidden', w !== 'link');
      f.classList.toggle('hidden', w !== 'new');
      setTimeout(() => (w === 'new' ? f.name : $('#np-q')).focus(), 50);
    };
    $$('[data-np]').forEach((b) => (b.onclick = () => showPane(b.dataset.np)));
    $('#np-q').oninput = renderList;
    $('#np-list').onclick = async (e) => {
      const it = e.target.closest('[data-pid]');
      if (!it) return;
      const x = sell.find((y) => y.id === Number(it.dataset.pid));
      if (x.barcode && !confirm(`${x.name} heeft al barcode ${x.barcode}. Vervangen door ${code}?`)) return;
      try {
        await api(`/api/admin/products/${x.id}/barcode`, { method: 'POST', body: { barcode: code } });
        await loadBoot();
        finish(S.boot.products.find((y) => y.id === x.id) || x); // eerst: closeModal() roept onClose (= overslaan) aan
        closeModal(true);
        toast(`Barcode gekoppeld aan ${x.name}`);
      } catch (err) { $('#np-lmsg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
    };
    renderList();
    if (!sell.length) showPane('new'); else setTimeout(() => $('#np-q').focus(), 50);
    $('#np-cancel').onclick = () => { closeModal(); finish(null); };
    $('#np-cancel2').onclick = () => { closeModal(); finish(null); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const price = parseEuro(f.price.value);
      const purchase = f.purchase.value.trim() ? parseEuro(f.purchase.value) : null;
      if (!Number.isFinite(price) || price < 0) { $('#np-msg').innerHTML = '<div class="msg err">Vul een geldige verkoopprijs in</div>'; return; }
      if (purchase !== null && !Number.isFinite(purchase)) { $('#np-msg').innerHTML = '<div class="msg err">Vul een geldige inkoopprijs in</div>'; return; }
      try {
        const p = await api('/api/admin/products', { method: 'POST', body: {
          name: f.name.value, price_cents: price, purchase_price_cents: purchase, stock: Number(f.stock.value) || 0,
          category: f.category.value, barcode: code, vat_rate: 21,
        } });
        await loadBoot();
        finish(S.boot.products.find((x) => x.id === p.id) || p); // eerst: closeModal() roept onClose (= overslaan) aan
        closeModal(true);
        toast(`${p.name} toegevoegd aan de producten`);
      } catch (err) { $('#np-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
    };
  });
}

// ---------- Kassa op een ander apparaat: gescande producten ophalen ----------
let scanPollBusy = false;
async function pollScans() {
  if (scanPollBusy || S.tab !== 'kassa' || K.sub !== 'verkoop' || document.visibilityState !== 'visible' || !S.boot) return;
  if (document.getElementById('scan-over') && scanMode() === 'remote') return; // dit is de telefoon die scant
  scanPollBusy = true;
  try {
    const rows = await api('/api/admin/pos/scans/claim', { method: 'POST', body: { device: POS_DEVICE, label: POS_LABEL } });
    if (rows.length) {
      let missing = false;
      for (const r of rows) {
        let p = S.boot.products.find((x) => x.id === r.product_id);
        if (!p && !missing) { await loadBoot(); missing = true; p = S.boot.products.find((x) => x.id === r.product_id); }
        if (!p) continue;
        for (let i = 0; i < r.qty; i++) addLine(lineFrom('product', p, defaultStaffForLine()));
        toast(`📱 Gescand${r.actor ? ` door ${r.actor}` : ''}: ${p.name}`);
      }
    }
  } catch { /* volgende keer opnieuw */ }
  scanPollBusy = false;
}
setInterval(pollScans, 2500);
document.addEventListener('visibilitychange', pollScans);
