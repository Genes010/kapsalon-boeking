// Open bonnen: een bon die nog niet is afgerekend staat op de server, zodat je hem op elk apparaat ziet.
// - Elke wijziging aan de bon wordt binnen een paar tellen bewaard; de andere apparaten halen hem op.
// - Meerdere bonnen tegelijk open (bv. één per klant in de stoel): wisselen met de rij bovenaan de bon.
// - Afrekenen op het ene apparaat sluit de bon ook op de andere.
// Gebruikt K, newTicket, renderTicket, ticketTotals (kassa.js) en POS_LABEL (scanner.js).

const OB = { list: [], lastFetch: 0, busy: false };
const OB_SKIP = new Set(['oid', 'ver', 'synced', 'autoPicked', '_p']);
const obKey = (t) => JSON.stringify(t, (k, v) => (OB_SKIP.has(k) ? undefined : v));
const obEmpty = (t) => !t.lines.length && !t.customer && !t.appts.length;
const obOnPos = () => S.tab === 'kassa' && K.sub === 'verkoop' && document.visibilityState === 'visible';
const obTyping = () => { const a = document.activeElement; return !!(a && a.closest?.('#pos-ticket') && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)); };
const obLabel = (d) => d.customer?.name || d.appts?.[0]?.customer_name || d.lines?.[0]?.description || 'Bon';

function obUpsert(r) {
  const i = OB.list.findIndex((x) => x.id === r.id);
  if (i >= 0) OB.list[i] = r; else OB.list.push(r);
}

/** De bon bewaren als hij gewijzigd is (één tegelijk per bon) */
function obSave(t) {
  if (t._p) return t._p.then(() => obSave(t));
  const key = obKey(t);
  if (key === t.synced) return Promise.resolve();
  const p = (async () => {
    await null; // eerst t._p zetten, dan pas aan de slag
    try {
      if (obEmpty(t)) {
        if (t.oid) { await api(`/api/admin/pos/open/${t.oid}`, { method: 'DELETE' }); OB.list = OB.list.filter((x) => x.id !== t.oid); t.oid = null; }
      } else if (!t.oid) {
        const r = await api('/api/admin/pos/open', { method: 'POST', body: { data: JSON.parse(key), device: POS_LABEL } });
        t.oid = r.id; t.ver = r.version; obUpsert(r);
      } else {
        try {
          const r = await api(`/api/admin/pos/open/${t.oid}`, { method: 'PUT', body: { data: JSON.parse(key), version: t.ver, device: POS_LABEL } });
          t.ver = r.version; obUpsert(r);
        } catch (e) {
          if (e.status === 404) { t.oid = null; return; } // intussen elders afgerekend of verwijderd: wordt een nieuwe open bon
          if (e.status === 409 && t === K.ticket) { toast('Deze bon is net op een ander apparaat gewijzigd; je ziet nu die versie'); await obFetch(true); }
          throw e;
        }
      }
      t.synced = key;
    } catch { /* volgende keer opnieuw */ } finally { if (t._p === p) t._p = null; }
  })();
  t._p = p;
  return p;
}

/** De open bonnen ophalen; de bon die je voor je hebt bijwerken als hij elders gewijzigd is */
async function obFetch(force = false) {
  const list = await api('/api/admin/pos/open');
  OB.list = list;
  OB.lastFetch = Date.now();
  const t = K.ticket;
  if (t.oid) {
    const cur = list.find((x) => x.id === t.oid);
    const clean = obKey(t) === t.synced;
    if (!cur) {
      if (clean) { K.ticket = newTicket(); if (obOnPos()) renderTicket(); toast('Deze bon is op een ander apparaat afgerekend of verwijderd'); return; }
      t.oid = null; // er zijn hier wijzigingen: die worden een nieuwe open bon
    } else if (cur.version !== t.ver && (force || (clean && !obTyping() && !document.querySelector('#overlay:not(.hidden), #scan-over')))) {
      obAdopt(cur);
      return;
    }
  }
  renderOpenBar();
}

function obAdopt(r) {
  const t = { ...newTicket(), ...r.data, oid: r.id, ver: r.version, autoPicked: true };
  t.synced = obKey(t);
  K.ticket = t;
  if (obOnPos()) renderTicket();
}

async function obTick() {
  if (OB.busy || !S.boot || !K.ticket) return;
  OB.busy = true;
  try {
    const t = K.ticket;
    if (obKey(t) !== t.synced) { await obSave(t); renderOpenBar(); }
    else if (obOnPos() && Date.now() - OB.lastFetch > 2500) await obFetch();
  } catch { /* geen verbinding: straks opnieuw */ }
  OB.busy = false;
}
setInterval(obTick, 1200);
document.addEventListener('visibilitychange', () => { OB.lastFetch = 0; obTick(); });

/** Naar een andere open bon (de huidige blijft bewaard) */
async function obSwitch(id) {
  const t = K.ticket;
  await obSave(t);
  const r = OB.list.find((x) => x.id === id);
  if (r) obAdopt(r);
  OB.lastFetch = 0;
}
async function obNew() {
  await obSave(K.ticket);
  K.ticket = newTicket();
  renderTicket();
}
/** Bon leegmaken: ook weg uit de open bonnen */
function obDiscard(t) {
  if (t.oid) {
    OB.list = OB.list.filter((x) => x.id !== t.oid);
    api(`/api/admin/pos/open/${t.oid}`, { method: 'DELETE' }).catch(() => {});
  }
}
/** Staat deze afspraak al op een open bon? */
const obWithAppt = (apptId) => OB.list.find((x) => (x.data.appts || []).some((a) => a.id === apptId));

/** Rij met open bonnen bovenaan de bon */
function renderOpenBar() {
  const box = $('#pos-ticket');
  if (!box || !K.ticket) return;
  let bar = $('#pos-open', box);
  const t = K.ticket;
  const others = OB.list.filter((x) => x.id !== t.oid);
  if (!others.length && (obEmpty(t) || !t.oid)) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'pos-open'; bar.className = 'pos-open'; box.prepend(bar); }
  const chip = (d, id, on) => {
    const tot = ticketTotals({ ...newTicket(), ...d });
    const meta = id && !on ? OB.list.find((x) => x.id === id) : null;
    return `<button class="chip ${on ? 'on' : ''}" ${id && !on ? `data-ob="${id}"` : ''} title="${meta ? esc(`Laatst gewijzigd ${meta.updated_at.slice(11, 16)}${meta.updated_by ? ` door ${meta.updated_by}` : ''}${meta.device ? ` (${meta.device})` : ''}`) : ''}">
      ${esc(obLabel(d))} · ${euro(tot.due)}</button>`;
  };
  bar.innerHTML = `<span class="meta-line">Open bonnen</span>
    <div class="chips">
      ${obEmpty(t) ? '' : chip(t, t.oid, true)}
      ${others.map((x) => chip(x.data, x.id, false)).join('')}
      ${obEmpty(t) ? '' : '<button class="chip pos-open-new" id="ob-new">+ Nieuwe bon</button>'}
    </div>`;
  $$('[data-ob]', bar).forEach((b) => (b.onclick = () => obSwitch(Number(b.dataset.ob))));
  const nb = $('#ob-new', bar);
  if (nb) nb.onclick = obNew;
}
