// Demoversie: vangt alle /api/-verzoeken af en beantwoordt ze in de browser.
// mock-api.js (een module) laadt later; tot die tijd wachten verzoeken.
(function () {
  let ready;
  window.__demoReady = new Promise((r) => (ready = r));
  window.__demoSetHandler = (fn) => { window.__demoHandler = fn; ready(); };

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
    const i = url.pathname.indexOf('/api/');
    if (i === -1) return realFetch(input, init);
    await window.__demoReady;
    return window.__demoHandler(url.pathname.slice(i + 5), url.searchParams, init);
  };

  // Demo-balk bovenaan
  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.createElement('div');
    bar.className = 'demo-bar';
    bar.innerHTML =
      '<strong>Demo</strong> · afspraken worden alleen in deze browser bewaard. ' +
      '<button type="button">Demo opnieuw beginnen</button>';
    bar.querySelector('button').onclick = () => {
      if (!confirm('Alle demo-afspraken en wijzigingen wissen?')) return;
      localStorage.removeItem('kapsalon-demo-v3');
      location.reload();
    };
    document.body.prepend(bar);
    const css = document.createElement('style');
    css.textContent =
      '.demo-bar{background:#fff3c4;color:#5c4a00;font-size:.85rem;padding:.4rem 1rem;text-align:center;position:relative;z-index:30}' +
      '.demo-bar button{background:none;border:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit;padding:0;margin-left:.25rem}' +
      '[data-theme="dark"] .demo-bar{background:#3f3416;color:#f0dc8f}' +
      'body.admin .calendar{height:calc(100vh - 52px - 64px - 1rem - 30px)}';
    document.head.appendChild(css);
  });
})();
