/*
 * Inbouwcode voor de website van de salon. Zet op je eigen site:
 *
 *   <script src="https://JOUW-ADRES/embed.js" async></script>
 *
 * Opties (data-attributen op de script-tag):
 *   data-page="boeken"          boeken (standaard), mijn-afspraken of wachtlijst
 *   data-button="Afspraak maken" geen ingebouwde pagina, maar een knop die het boeken in een venster opent
 *   data-target="#boeken"       waar de pagina komt (standaard: direct op de plek van de script-tag)
 *   data-theme="light"          light of dark (standaard: zoals de bezoeker het heeft ingesteld)
 *   data-lang="nl"              nl of en (standaard: taal van de browser)
 *   data-color="#9c5f4a"        kleur van de knop
 *
 * Het kader groeit mee met de inhoud. Online betalen (Mollie) opent in het hele venster,
 * want betaalpagina's mogen niet in een kader.
 */
(function () {
  var me = document.currentScript || (function () { var s = document.querySelectorAll('script[src*="embed.js"]'); return s[s.length - 1]; })();
  if (!me) return;
  var base = new URL('.', me.src);
  var origin = base.origin;
  var d = me.dataset;
  var pages = { boeken: '', 'mijn-afspraken': 'mijn-afspraken.html', wachtlijst: 'wachtlijst.html' };
  var page = pages[d.page || 'boeken'];
  if (page === undefined) page = '';
  var url = new URL(page, base);
  if (d.theme === 'light' || d.theme === 'dark') url.searchParams.set('theme', d.theme);
  if (d.lang === 'nl' || d.lang === 'en') url.searchParams.set('lang', d.lang);
  var frames = [];

  function makeFrame(minHeight) {
    var f = document.createElement('iframe');
    f.src = url.href;
    f.title = d.title || 'Afspraak maken';
    f.setAttribute('allow', 'payment');
    f.style.cssText = 'display:block;width:100%;border:0;min-height:' + minHeight + 'px;height:' + minHeight + 'px;background:transparent;color-scheme:normal';
    frames.push(f);
    return f;
  }

  // Berichten uit het kader: hoogte, naar boven scrollen, naar Mollie
  window.addEventListener('message', function (e) {
    if (e.origin !== origin || !e.data || typeof e.data !== 'object') return;
    var f = frames.filter(function (x) { return x.contentWindow === e.source; })[0];
    if (!f) return;
    var m = e.data;
    if (m.kapsalon === 'height' && m.height > 0) {
      if (!f.dataset.fixed) { f.style.minHeight = '0'; f.style.height = Math.max(Number(m.height), 200) + 'px'; }
    } else if (m.kapsalon === 'scrolltop') {
      if (f.dataset.fixed) return;
      var top = f.getBoundingClientRect().top;
      if (top < 0) window.scrollBy({ top: top - 16, behavior: 'smooth' });
    } else if (m.kapsalon === 'navigate' && typeof m.url === 'string') {
      var to;
      try { to = new URL(m.url); } catch (err) { return; }
      // Alleen naar de salon zelf of naar Mollie
      if (to.origin !== origin && !/(^|\.)mollie\.com$/.test(to.hostname)) return;
      e.source.postMessage({ kapsalon: 'ack', url: m.url }, origin);
      window.location.href = to.href;
    }
  });

  if (d.button) {
    // Knop + venster
    var css = document.createElement('style');
    var color = /^#[0-9a-f]{3,8}$/i.test(d.color || '') ? d.color : '#9c5f4a';
    css.textContent =
      '.ksb-btn{position:fixed;right:20px;bottom:20px;z-index:2147483000;background:' + color + ';color:#fff;border:0;border-radius:999px;padding:14px 22px;font:600 16px/1 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer}' +
      '.ksb-btn.inline{position:static;box-shadow:none}' +
      '.ksb-over{position:fixed;inset:0;z-index:2147483001;background:rgba(20,15,12,.55);display:none;align-items:center;justify-content:center;padding:16px}' +
      '.ksb-over.open{display:flex}' +
      '.ksb-box{position:relative;width:100%;max-width:760px;height:min(92vh,900px);background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35);display:flex;flex-direction:column}' +
      '.ksb-bar{display:flex;justify-content:flex-end;padding:6px 8px;background:#f2ece6;flex:none}' +
      '.ksb-box iframe{flex:1;height:auto!important;min-height:0!important}' +
      '.ksb-x{width:32px;height:32px;border-radius:50%;border:0;background:rgba(0,0,0,.08);color:#333;font:20px/1 system-ui;cursor:pointer}.ksb-x:hover{background:rgba(0,0,0,.16)}' +
      '@media (max-width:600px){.ksb-over{padding:0}.ksb-box{height:100%;max-width:none;border-radius:0}}';
    document.head.appendChild(css);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ksb-btn' + (d.target ? ' inline' : '');
    btn.textContent = d.button;
    var over = document.createElement('div');
    over.className = 'ksb-over';
    over.setAttribute('role', 'dialog');
    over.setAttribute('aria-modal', 'true');
    over.innerHTML = '<div class="ksb-box"><div class="ksb-bar"><button type="button" class="ksb-x" aria-label="Sluiten">×</button></div></div>';
    var box = over.firstChild;
    var frame = null;
    var close = function () { over.classList.remove('open'); document.documentElement.style.overflow = ''; btn.focus(); };
    btn.onclick = function () {
      if (!frame) { frame = makeFrame(400); frame.dataset.fixed = '1'; box.appendChild(frame); }
      over.classList.add('open');
      document.documentElement.style.overflow = 'hidden';
      box.querySelector('.ksb-x').focus();
    };
    box.querySelector('.ksb-x').onclick = close;
    over.addEventListener('click', function (e) { if (e.target === over) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && over.classList.contains('open')) close(); });
    var place = d.target && document.querySelector(d.target);
    (place || document.body || me.parentNode).appendChild(btn);
    document.body.appendChild(over);
    return;
  }

  // Ingebouwde pagina
  var f = makeFrame(600);
  var target = d.target && document.querySelector(d.target);
  if (target) target.appendChild(f);
  else me.parentNode.insertBefore(f, me.nextSibling);
})();
