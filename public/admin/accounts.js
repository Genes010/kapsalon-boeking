// Inloggen met een eigen account, uitnodigingen, wachtwoord vergeten, de tabbladen Accounts en Beheer
// (back-ups) in Instellingen, en de Mollie-sleutel per salon.

const ACC = { users: [], email: false };
const ROLE_LABEL = { eigenaar: 'Eigenaar', medewerker: 'Medewerker' };
const isOwner = () => (S.boot?.me?.role || 'eigenaar') === 'eigenaar';
const isDemo = () => !!S.boot?.channels?.demo;

// ---------- Inloggen ----------
function showLoginCard(id) {
  $('#login').classList.remove('hidden');
  $('#app').classList.add('hidden');
  for (const f of ['#login-form', '#forgot-form', '#invite-form']) $(f).classList.toggle('hidden', f !== id);
  $$('[data-back-login]').forEach((b) => (b.onclick = () => { history.replaceState(null, '', location.pathname); start(); }));
}

function showLogin(mode = 'password') {
  showLoginCard('#login-form');
  const f = $('#login-form');
  const accounts = mode === 'accounts';
  $('#login-email-row').classList.toggle('hidden', !accounts);
  $('#login-forgot-row').classList.toggle('hidden', !accounts);
  (accounts ? f.email : f.password).focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/login', { method: 'POST', body: accounts ? { email: f.email.value, password: f.password.value } : { password: f.password.value } });
      f.password.value = '';
      $('#login-msg').innerHTML = '';
      start();
    } catch (err) {
      $('#login-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
    }
  };
  $('#login-forgot').onclick = () => {
    showLoginCard('#forgot-form');
    const g = $('#forgot-form');
    g.email.value = f.email.value;
    $('#forgot-msg').innerHTML = '';
    g.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/auth/forgot', { method: 'POST', body: { email: g.email.value } });
        $('#forgot-msg').innerHTML = r.email
          ? '<div class="msg ok">Als dit e-mailadres bij een account hoort, staat er zo een mail met een link in je inbox. De link werkt 2 uur.</div>'
          : '<div class="msg">Deze salon verstuurt geen e-mail. Vraag de eigenaar om bij Instellingen → Accounts een nieuwe link voor je te maken.</div>';
      } catch (err) {
        $('#forgot-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
      }
    };
  };
}

async function showInvite(token) {
  showLoginCard('#invite-form');
  const f = $('#invite-form');
  $('#invite-msg').innerHTML = '';
  try {
    const r = await api(`/api/auth/invite/${encodeURIComponent(token)}`);
    $('#invite-title').textContent = r.new_account ? `Welkom bij ${r.salon}` : 'Nieuw wachtwoord kiezen';
    $('#invite-intro').textContent = `${r.name}, kies een wachtwoord voor ${r.email}. Daarna log je voortaan in met dit e-mailadres.`;
    f.email.value = r.email;
  } catch (err) {
    $('#invite-intro').textContent = '';
    $('#invite-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
    f.querySelector('.btn').disabled = true;
    return;
  }
  f.password.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.password.value !== f.password2.value) { $('#invite-msg').innerHTML = '<div class="msg err">De twee wachtwoorden zijn niet gelijk</div>'; return; }
    try {
      await api(`/api/auth/invite/${encodeURIComponent(token)}`, { method: 'POST', body: { password: f.password.value } });
      history.replaceState(null, '', location.pathname);
      start();
    } catch (err) {
      $('#invite-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
    }
  };
}

// ---------- Na het inloggen: rol en "mijn account" ----------
function applyRole() {
  const me = S.boot.me || {};
  const owner = isOwner();
  for (const t of ['rapportage', 'instellingen']) $(`.tabs [data-tab="${t}"]`)?.classList.toggle('hidden', !owner);
  const btn = $('#me-btn');
  btn.textContent = me.name || 'Uitloggen';
  btn.onclick = me.id ? openMyAccount : async () => { await api('/api/admin/logout', { method: 'POST' }); location.reload(); };
  // Nog geen accounts (op de echte server): de eigenaar even wijzen op Instellingen → Accounts
  if (owner && !isDemo() && !S.boot.accounts && !sessionStorage.getItem('acc-hint')) {
    sessionStorage.setItem('acc-hint', '1');
    setTimeout(() => toast('Tip: geef iedereen een eigen inlog bij Instellingen → Accounts'), 1500);
  }
}

function openMyAccount() {
  const me = S.boot.me;
  openModal('Mijn account', `
    <p class="meta-line" style="margin-top:0">${esc(me.name)} · ${esc(ROLE_LABEL[me.role] || me.role)}</p>
    <form id="pw-form">
      <h3>Wachtwoord wijzigen</h3>
      <label><span>Huidig wachtwoord</span><input type="password" name="current" autocomplete="current-password" required></label>
      <label><span>Nieuw wachtwoord (minstens 8 tekens)</span><input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
      <div id="pw-msg"></div>
      <div class="actions"><button type="button" class="btn ghost" id="me-logout">Uitloggen</button><button class="btn">Wachtwoord opslaan</button></div>
    </form>`);
  $('#me-logout').onclick = async () => { await api('/api/admin/logout', { method: 'POST' }); location.reload(); };
  $('#pw-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/api/admin/account/password', { method: 'POST', body: { current: f.current.value, password: f.password.value } });
      closeModal(true);
      toast('Wachtwoord gewijzigd. Op andere apparaten moet je opnieuw inloggen.');
    } catch (err) { $('#pw-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}

// ---------- Instellingen → Accounts ----------
async function renderAccounts() {
  const box = $('#acc-list');
  try {
    const r = await api('/api/admin/users');
    ACC.users = r.users;
    ACC.email = r.email;
  } catch (e) { box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return; }
  $('#acc-legacy').innerHTML = isDemo()
    ? '<div class="msg">In de demo kun je accounts aanmaken om te zien hoe het werkt. Inloggen met een eigen account werkt alleen op de echte server.</div>'
    : !ACC.users.length
      ? '<div class="msg">Je logt nu nog in met het gedeelde salonwachtwoord. Maak eerst een account voor jezelf (je wordt automatisch eigenaar). Zodra er een account is, werkt het gedeelde wachtwoord niet meer en logt iedereen in met een eigen e-mailadres.</div>'
      : '';
  const staffName = (id) => S.boot.staff.find((s) => s.id === id)?.name || '';
  box.innerHTML = ACC.users.length ? `<table class="tbl acc-table"><thead><tr><th>Naam</th><th>E-mailadres</th><th>Rol</th><th>In de agenda</th><th>Status</th><th></th></tr></thead><tbody>${ACC.users.map((u) => `
    <tr class="${u.active ? '' : 'muted-row'}">
      <td><strong>${esc(u.name)}</strong>${u.id === S.boot.me?.id ? ' <span class="muted-txt">(jij)</span>' : ''}</td>
      <td>${esc(u.email)}</td>
      <td>${esc(ROLE_LABEL[u.role] || u.role)}</td>
      <td>${esc(staffName(u.staff_id)) || '<span class="muted-txt">–</span>'}</td>
      <td>${!u.active ? 'Uitgezet' : u.invite_pending ? '<span class="pill warn">Uitgenodigd</span>' : u.last_login_at ? `<span class="muted-txt">Laatst ingelogd ${esc(dmyTime(u.last_login_at))}</span>` : 'Actief'}</td>
      <td class="right"><button type="button" class="btn small ghost" data-acc-edit="${u.id}">Bewerken</button></td>
    </tr>`).join('')}</tbody></table>` : '<p class="meta-line">Nog geen accounts.</p>';
  $$('[data-acc-edit]', box).forEach((b) => (b.onclick = () => openAccount(ACC.users.find((u) => u.id === Number(b.dataset.accEdit)))));
  $('#acc-add').onclick = () => openAccount(null);
}

function showLink(r, who, first = false) {
  const msg = r.mailed
    ? `<div class="msg ok">${esc(who)} krijgt een e-mail met een link om een wachtwoord te kiezen. Je kunt de link ook zelf sturen:</div>`
    : '<div class="msg">Stuur deze link zelf door (bijvoorbeeld via WhatsApp). Hij werkt 7 dagen en is maar één keer te gebruiken:</div>';
  openModal('Link om een wachtwoord te kiezen', `${msg}
    <div class="copy-row"><input id="inv-link" readonly value="${esc(r.link)}"><button type="button" class="btn small" id="inv-copy">Kopiëren</button></div>
    ${first ? '<p class="meta-line">Is dit jouw account? Kies dan nu je wachtwoord; het gedeelde salonwachtwoord werkt vanaf nu niet meer.</p>' : ''}
    <div class="actions">${first ? `<span></span><a class="btn" href="${esc(r.link)}">Nu mijn wachtwoord kiezen</a>` : '<span></span><button type="button" class="btn" data-close>Klaar</button>'}</div>`);
  $('#inv-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(r.link); toast('Link gekopieerd'); } catch { $('#inv-link').select(); }
  };
  if ($('[data-close]')) $('[data-close]').onclick = () => closeModal(true);
}

function openAccount(u) {
  const staff = S.boot.staff.filter((s) => s.active || s.id === u?.staff_id);
  openModal(u ? 'Account bewerken' : 'Nieuw account', `
    <form id="acc-form">
      <label><span>Naam</span><input name="name" value="${esc(u?.name || '')}" required></label>
      <label><span>E-mailadres</span><input name="email" type="email" value="${esc(u?.email || '')}" required></label>
      <div class="row2">
        <label><span>Rol</span><select name="role">${Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}" ${(u?.role || 'medewerker') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label><span>Is in de agenda</span><select name="staff_id"><option value="">Niemand (bv. receptie)</option>${staff.map((s) => `<option value="${s.id}" ${u?.staff_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      </div>
      ${u ? `<label class="radio"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Account actief (uitzetten = meteen uitgelogd)</label>` : `<p class="meta-line">${ACC.email ? 'Er gaat een e-mail met een link om een wachtwoord te kiezen.' : 'Je krijgt een link om zelf door te sturen; daarmee kiest de medewerker een wachtwoord.'}</p>`}
      <div id="acc-msg"></div>
      <div class="actions">
        ${u ? `<button type="button" class="btn ghost danger-ghost" id="acc-del">Verwijderen</button><button type="button" class="btn ghost" id="acc-link">${u.has_password ? 'Link nieuw wachtwoord' : 'Nieuwe uitnodiging'}</button>` : ''}
        <button class="btn">${u ? 'Opslaan' : 'Account aanmaken'}</button>
      </div>
    </form>`);
  const f = $('#acc-form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value, email: f.email.value, role: f.role.value, staff_id: f.staff_id.value ? Number(f.staff_id.value) : null };
    if (u) body.active = f.active.checked;
    try {
      if (u) {
        await api(`/api/admin/users/${u.id}`, { method: 'PUT', body });
        closeModal(true);
        toast('Account opgeslagen');
        if (u.id === S.boot.me?.id) return location.reload();
      } else {
        const r = await api('/api/admin/users', { method: 'POST', body });
        const first = !ACC.users.length && !isDemo() && !S.boot.me?.id;
        showLink(r, body.name, first);
        if (first) return; // oud wachtwoord werkt niet meer: eerst eigen wachtwoord kiezen
      }
      renderAccounts();
    } catch (err) { $('#acc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  if (u) {
    $('#acc-link').onclick = async () => {
      try { showLink(await api(`/api/admin/users/${u.id}/invite`, { method: 'POST', body: {} }), u.name); renderAccounts(); } catch (err) { $('#acc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
    };
    $('#acc-del').onclick = async () => {
      if (!confirm(`Het account van ${u.name} verwijderen? ${u.name} kan dan niet meer inloggen. (Afspraken en geschiedenis blijven staan.)`)) return;
      try { await api(`/api/admin/users/${u.id}`, { method: 'DELETE' }); closeModal(true); renderAccounts(); } catch (err) { $('#acc-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
    };
  }
}

// ---------- Instellingen → Beheer (back-ups) ----------
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);

async function renderBackups() {
  const st = $('#bk-status');
  const list = $('#bk-list');
  const btns = ['#bk-run', '#bk-download', '#bk-upload', '#bk-file'];
  if (isDemo()) {
    st.innerHTML = '<div class="msg">In de demo staan alle gegevens alleen in deze browser. Op de echte server wordt hier elke nacht een versleutelde back-up gemaakt, die je kunt downloaden en terugzetten.</div>';
    list.innerHTML = '';
    btns.forEach((b) => ($(b).disabled = true));
    return;
  }
  let r;
  try { r = await api('/api/admin/backups'); } catch (e) { st.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return; }
  const s = r.status;
  const lastAt = s.last_ok ? dmyTime(s.last_ok) : '';
  st.innerHTML = `
    <ul class="bk-facts">
      <li>${s.last_ok ? `✓ Laatste back-up: <strong>${esc(lastAt)}</strong>` : '⚠ Nog geen back-up gemaakt'}</li>
      <li>Automatisch elke nacht om ${s.hour}:00; de laatste ${s.keep_local} blijven op de server${s.remote ? `, en een kopie gaat naar externe opslag (${esc(s.remote_where)}), ${s.keep_days} dagen bewaard plus de eerste van elke maand een jaar lang` : ''}.</li>
      <li>${s.remote ? (s.remote_ok === false ? '⚠ De laatste kopie naar externe opslag is mislukt' : '✓ Externe opslag ingesteld') : '⚠ Geen externe opslag ingesteld: de back-ups staan alleen op dezelfde server. Vraag je beheerder om externe opslag (BACKUP_S3_…) in te stellen.'}</li>
      <li>${s.encrypted ? '✓ Versleuteld (AES-256)' : '⚠ Niet versleuteld (BACKUP_KEY ontbreekt)'}</li>
    </ul>
    ${s.last_error ? `<div class="msg err">${esc(s.last_error)}</div>` : ''}${r.remote_error ? `<div class="msg err">Externe opslag: ${esc(r.remote_error)}</div>` : ''}`;
  list.innerHTML = r.items.length ? `<table class="tbl"><thead><tr><th>Datum</th><th>Grootte</th><th>Waar</th><th></th></tr></thead><tbody>${r.items.slice(0, 40).map((x) => `
    <tr><td>${esc(dmyTime(x.at))}${/-voorterugzetten\./.test(x.name) ? ' <span class="muted-txt">(vóór terugzetten)</span>' : ''}</td><td>${fmtSize(x.size)}</td>
      <td>${[x.local && 'server', x.remote && 'extern'].filter(Boolean).join(' + ')}</td>
      <td class="right"><button type="button" class="btn small ghost" data-bk-dl="${esc(x.name)}">Downloaden</button> <button type="button" class="btn small ghost danger-ghost" data-bk-restore="${esc(x.name)}">Terugzetten</button></td></tr>`).join('')}</tbody></table>`
    : '<p class="meta-line">Nog geen back-ups.</p>';
  $('#bk-run').onclick = async (e) => {
    e.target.disabled = true;
    try { await api('/api/admin/backups', { method: 'POST' }); toast('Back-up gemaakt'); } catch (err) { toast(err.message); }
    e.target.disabled = false;
    renderBackups();
  };
  $('#bk-download').onclick = () => downloadBackup('');
  $$('[data-bk-dl]', list).forEach((b) => (b.onclick = () => downloadBackup(b.dataset.bkDl)));
  $$('[data-bk-restore]', list).forEach((b) => (b.onclick = () => confirmRestore(r.items.find((x) => x.name === b.dataset.bkRestore))));
  $('#bk-upload').onclick = () => {
    const file = $('#bk-file').files[0];
    if (!file) return toast('Kies eerst een bestand');
    confirmRestore(null, file);
  };
}

async function downloadBackup(name) {
  try {
    const res = await fetch(new URL(`api/admin/backups/download${name ? `?name=${encodeURIComponent(name)}` : ''}`, APP_BASE));
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Downloaden lukt niet');
    const file = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || 'salon.db';
    saveBlob(await res.blob(), file);
    if (!name) renderBackups();
  } catch (e) { toast(tr(e.message)); }
}

function confirmRestore(item, file = null) {
  const salon = S.boot.settings.salon_name;
  openModal('Back-up terugzetten', `
    <div class="msg err">Alles wat er nu in staat (afspraken, klanten, bonnen, voorraad) wordt vervangen door ${item ? `de back-up van <strong>${esc(dmyTime(item.at))}</strong>` : `het bestand <strong>${esc(file.name)}</strong>`}. Wat er daarna is gebeurd, ben je kwijt. De huidige stand wordt eerst nog als back-up bewaard, zodat je terug kunt.</div>
    <label><span>Typ de naam van de salon om te bevestigen: <strong>${esc(salon)}</strong></span><input id="rs-confirm" autocomplete="off"></label>
    <div id="rs-msg"></div>
    <div class="actions"><button type="button" class="btn ghost" data-close>Annuleren</button><button type="button" class="btn danger" id="rs-go">Terugzetten</button></div>`);
  $('[data-close]').onclick = () => closeModal(true);
  $('#rs-go').onclick = async () => {
    const confirmText = $('#rs-confirm').value;
    $('#rs-go').disabled = true;
    try {
      if (item) {
        await api('/api/admin/backups/restore', { method: 'POST', body: { name: item.name, confirm: confirmText } });
      } else {
        const res = await fetch(new URL(`api/admin/backups/upload?confirm=${encodeURIComponent(confirmText)}`, APP_BASE), { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Terugzetten lukt niet');
      }
      closeModal(true);
      alert('De back-up is teruggezet. De pagina wordt opnieuw geladen.');
      location.reload();
    } catch (err) {
      $('#rs-go').disabled = false;
      $('#rs-msg').innerHTML = `<div class="msg err">${esc(tr(err.message))}</div>`;
    }
  };
}

// ---------- Instellingen → Online betalen: Mollie-sleutel van deze salon ----------
async function renderMollieKey() {
  const box = $('#mollie-key-box');
  if (!box) return;
  if (isDemo()) { box.innerHTML = ''; return; }
  let m;
  try { m = await api('/api/admin/mollie'); } catch { box.innerHTML = ''; return; }
  box.innerHTML = `
    <h3>Mollie-koppeling</h3>
    <p class="meta-line" style="margin-top:0">${m.connected ? `✓ Gekoppeld${m.test ? ' in de testmodus' : ''}${m.own_key ? ` (sleutel ${esc(m.hint)})` : ' via de server'}.` : 'Nog niet gekoppeld.'} Je vindt de sleutel in het Mollie-dashboard bij <em>Developers → API keys</em>. Begin met de test-sleutel (test_…) en zet daarna de live-sleutel (live_…) erin.</p>
    <div class="copy-row"><input id="mollie-key" type="password" autocomplete="off" placeholder="${m.own_key ? 'Nieuwe sleutel plakken' : 'test_… of live_…'}"><button type="button" class="btn small" id="mollie-save">Opslaan</button>${m.own_key ? '<button type="button" class="btn small ghost danger-ghost" id="mollie-del">Loskoppelen</button>' : ''}</div>`;
  const save = async (key) => {
    try { await api('/api/admin/mollie', { method: 'PUT', body: { key } }); toast(key ? 'Mollie gekoppeld' : 'Mollie losgekoppeld'); await loadBoot(); renderMollieKey(); }
    catch (err) { toast(err.message); }
  };
  $('#mollie-save').onclick = () => save($('#mollie-key').value.trim());
  if ($('#mollie-del')) $('#mollie-del').onclick = () => confirm('Mollie loskoppelen? Er kan dan niet meer online betaald worden.') && save('');
}

// ---------- Instellingen → Privacy: bewaartermijn en logboek ----------
async function renderPrivacy() {
  const sel = $('#ret-months');
  const preview = async () => {
    const months = Number(sel.value);
    if (!months) { $('#ret-preview').textContent = ''; return; }
    try {
      const r = await api(`/api/admin/privacy/retention?months=${months}`);
      $('#ret-preview').textContent = r.count
        ? `Nu zou${r.count === 1 ? '' : 'den'} ${r.count} klant${r.count === 1 ? '' : 'en'} gewist worden (o.a. ${r.sample.slice(0, 3).join(', ')}).`
        : 'Er zijn nu geen klanten die hieronder vallen.';
    } catch { $('#ret-preview').textContent = ''; }
  };
  sel.onchange = preview;
  preview();
  let timer;
  $('#audit-q').oninput = () => { clearTimeout(timer); timer = setTimeout(() => loadAudit(), 300); };
  loadAudit();
}

async function loadAudit(before = 0) {
  const box = $('#audit-list');
  const q = $('#audit-q').value.trim();
  let r;
  try { r = await api(`/api/admin/audit?q=${encodeURIComponent(q)}${before ? `&before=${before}` : ''}`); } catch (e) { box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return; }
  const rows = r.rows.map((x) => `<tr><td class="nowrap">${esc(dmyTime(x.at))}</td><td>${esc(x.actor)}</td><td>${esc(x.action)}</td><td class="muted-txt">${esc(x.detail)}</td></tr>`).join('');
  if (before) {
    $('#audit-more')?.remove();
    $('#audit-body').insertAdjacentHTML('beforeend', rows);
  } else {
    box.innerHTML = r.rows.length ? `<table class="tbl plain audit-tbl"><thead><tr><th>Wanneer</th><th>Wie</th><th>Wat</th><th></th></tr></thead><tbody id="audit-body">${rows}</tbody></table>` : '<p class="meta-line">Nog niets in het logboek.</p>';
  }
  if (r.more) {
    box.insertAdjacentHTML('beforeend', '<button type="button" class="btn small ghost" id="audit-more">Meer laden</button>');
    $('#audit-more').onclick = () => loadAudit(r.rows[r.rows.length - 1].id);
  }
}
