// Instellingen → Berichten: mailen vanaf het eigen e-mailadres van de salon (eigen mailserver).
// Niet ingesteld: mails gaan via de standaard mailserver, met de salonnaam als afzender en het
// e-mailadres van de salon als antwoordadres.

const OWN_MAIL_PRESETS = {
  strato: { label: 'Strato', host: 'smtp.strato.de', port: 465, security: 'ssl' },
  transip: { label: 'TransIP', host: 'smtp.transip.email', port: 465, security: 'ssl' },
  gmail: { label: 'Gmail / Google Workspace', host: 'smtp.gmail.com', port: 465, security: 'ssl' },
  anders: { label: 'Andere provider', host: '', port: 465, security: 'ssl' },
};

function ownMailStatusHtml(m) {
  if (m.enabled && m.status !== 'fout') return `<div class="msg ok">✓ Mails aan klanten gaan van ${esc(m.from_addr)}, via je eigen mailserver (${esc(m.host)}).</div>`;
  if (m.status === 'fout') return `<div class="msg err">⚠️ Je eigen mailserver werkt niet: ${esc(m.error)}<br>${m.enabled ? 'Mails gaan tijdelijk via de standaard mailserver. ' : ''}Controleer de gegevens hieronder en test opnieuw.</div>`;
  return '<p class="meta-line" style="margin-top:0">Nu gaan mails via de standaard mailserver: met de naam van je salon als afzender, en antwoorden komen binnen op het e-mailadres van de salon (tabblad "Salon"). Wil je dat klanten mail krijgen van je eigen adres (bv. info@jouwsalon.nl)? Vul dan hieronder de gegevens van je mailbox in.</p>';
}

async function renderOwnMail() {
  const box = $('#own-mail');
  if (!box) return;
  if (isDemo()) { box.innerHTML = '<p class="meta-line">In de demo kun je geen eigen mailserver instellen.</p>'; return; }
  if (!isOwner()) { box.innerHTML = '<p class="meta-line">Alleen de eigenaar kan dit instellen.</p>'; return; }
  let m;
  try { m = await api('/api/admin/own-mail'); } catch { box.innerHTML = ''; return; }
  const preset = Object.entries(OWN_MAIL_PRESETS).find(([, p]) => p.host && p.host === m.host)?.[0] || (m.host ? 'anders' : 'strato');
  const p0 = m.host ? m : OWN_MAIL_PRESETS[preset];
  box.innerHTML = `
    <div id="om-status">${ownMailStatusHtml(m)}</div>
    <div class="om-grid">
      <label><span>Mailprovider</span><select id="om-preset">${Object.entries(OWN_MAIL_PRESETS).map(([k, p]) => `<option value="${k}" ${k === preset ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></label>
      <label><span>Afzenderadres</span><input id="om-from" type="email" autocomplete="off" placeholder="info@jouwsalon.nl" value="${esc(m.from_addr)}"></label>
      <label><span>Gebruikersnaam</span><input id="om-user" autocomplete="off" placeholder="meestal je e-mailadres" value="${esc(m.user)}"></label>
      <label><span>Wachtwoord</span><input id="om-pass" type="password" autocomplete="new-password" placeholder="${m.pass_set ? '•••••••• (bewaard)' : 'wachtwoord van de mailbox'}"></label>
      <label><span>Mailserver (SMTP)</span><input id="om-host" autocomplete="off" placeholder="smtp.jouwprovider.nl" value="${esc(p0.host)}"></label>
      <div class="row2">
        <label><span>Poort</span><input id="om-port" type="number" min="1" max="65535" value="${esc(p0.port)}"></label>
        <label><span>Beveiliging</span><select id="om-sec">
          <option value="ssl" ${p0.security === 'ssl' ? 'selected' : ''}>SSL (poort 465)</option>
          <option value="starttls" ${p0.security === 'starttls' ? 'selected' : ''}>STARTTLS (poort 587)</option>
        </select></label>
      </div>
    </div>
    <p class="meta-line hidden" id="om-gmail">Bij Gmail werkt je gewone wachtwoord niet: maak in je Google-account een app-wachtwoord aan (Beveiliging → Verificatie in twee stappen → App-wachtwoorden) en vul dat hier in.</p>
    <div id="om-msg"></div>
    <div class="actions" style="justify-content:flex-start">
      <button type="button" class="btn small" id="om-test">Opslaan en testmail sturen</button>
      ${m.pass_set || m.enabled ? '<button type="button" class="btn small ghost danger-ghost" id="om-off">Uitzetten</button>' : ''}
    </div>
    <p class="meta-line">De testmail gaat naar ${esc(S.boot.me?.email || 'het afzenderadres')}. Pas als die aankomt, gaan mails aan klanten via je eigen mailserver. Je wachtwoord wordt versleuteld bewaard.</p>`;
  const gmailHint = () => $('#om-gmail').classList.toggle('hidden', $('#om-preset').value !== 'gmail');
  gmailHint();
  $('#om-preset').onchange = () => {
    const p = OWN_MAIL_PRESETS[$('#om-preset').value];
    if (p.host) { $('#om-host').value = p.host; $('#om-port').value = p.port; $('#om-sec').value = p.security; } else $('#om-host').focus();
    gmailHint();
  };
  $('#om-port').onchange = () => { const v = Number($('#om-port').value); if (v === 465) $('#om-sec').value = 'ssl'; if (v === 587) $('#om-sec').value = 'starttls'; };
  let userAuto = !$('#om-user').value || $('#om-user').value === $('#om-from').value;
  $('#om-user').oninput = () => { userAuto = false; };
  $('#om-from').oninput = () => { if (userAuto) $('#om-user').value = $('#om-from').value; };
  $('#om-test').onclick = async () => {
    const btn = $('#om-test');
    btn.disabled = true;
    $('#om-msg').innerHTML = '<p class="meta-line">Verbinden met de mailserver…</p>';
    try {
      await api('/api/admin/own-mail', { method: 'PUT', body: {
        host: $('#om-host').value, port: $('#om-port').value, security: $('#om-sec').value,
        user: $('#om-user').value, from_addr: $('#om-from').value, password: $('#om-pass').value,
      } });
      const r = await api('/api/admin/own-mail/test', { method: 'POST', body: {} });
      toast(`Testmail verstuurd naar ${r.sent_to}`);
      await loadBoot();
      renderOwnMail();
      showOwnMailWarning();
    } catch (err) {
      $('#om-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
      btn.disabled = false;
    }
  };
  if ($('#om-off')) $('#om-off').onclick = async () => {
    if (!confirm('Eigen mailserver uitzetten? Mails gaan dan weer via de standaard mailserver.')) return;
    try { await api('/api/admin/own-mail', { method: 'DELETE' }); toast('Eigen mailserver uitgezet'); await loadBoot(); renderOwnMail(); showOwnMailWarning(); }
    catch (err) { toast(err.message); }
  };
}

/** Balk boven de agenda als de eigen mailserver niet werkt */
function showOwnMailWarning() {
  const bar = $('#ownmail-bar');
  if (!bar) return;
  const m = S.boot?.own_mail;
  const bad = !!m && m.enabled && m.status === 'fout';
  bar.classList.toggle('hidden', !bad);
  if (!bad) return;
  bar.innerHTML = `<span class="mv-ico">✉️</span><span class="grow"><strong>Je eigen mailserver werkt niet.</strong> ${esc(m.error)} Mails gaan tijdelijk via de standaard mailserver.</span>${isOwner() ? '<button type="button" class="btn small" id="ownmail-fix">Instellingen controleren</button>' : ''}`;
  const fix = $('#ownmail-fix');
  if (fix) fix.onclick = () => { switchTab('instellingen'); showSettingsTab('berichten'); $('#own-mail')?.scrollIntoView({ block: 'start' }); };
}
