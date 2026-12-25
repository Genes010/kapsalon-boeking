// Proefperiode / abonnement van de salon op het platform: balk met de resterende dagen, en een slot-scherm als het voorbij is.


/** Balk boven de agenda tijdens de proefperiode (de laatste 14 dagen ook bij een betaald abonnement) */
function showTrialBar() {
  const bar = $('#trial-bar');
  const a = S.access;
  if (!bar) return;
  const show = !!a && !a.expired && a.ends && (a.plan === 'trial' || a.days_left <= 14);
  bar.classList.toggle('hidden', !show);
  if (!show) return;
  const left = a.days_left === 0 ? 'vandaag de laatste dag' : a.days_left === 1 ? 'nog 1 dag' : `nog ${a.days_left} dagen`;
  const what = a.plan === 'trial' ? 'Proefperiode' : 'Abonnement';
  bar.classList.toggle('urgent', a.days_left <= 7);
  bar.innerHTML = `<span class="mv-ico">${a.plan === 'trial' ? '🎁' : '📅'}</span><span class="grow"><strong>${what}: ${left}</strong> (t/m ${dmyIso(a.ends)}).${isOwner() ? ` Wil je ${esc(a.hub)} blijven gebruiken? ${a.contact ? `<a href="mailto:${esc(a.contact)}?subject=${encodeURIComponent(`Abonnement ${S.boot.settings.salon_name}`)}">Neem contact op</a>.` : 'Neem contact met ons op.'}` : ''}</span>`;
}

/** Slot-scherm: proefperiode of abonnement voorbij. De eigenaar kan alle gegevens nog downloaden. */
function showExpired(a, user) {
  $('#login').classList.add('hidden');
  $('#app').classList.add('hidden');
  let box = $('#expired');
  if (!box) { box = document.createElement('div'); box.id = 'expired'; box.className = 'login'; document.body.appendChild(box); }
  const owner = user?.role === 'eigenaar';
  const what = a.plan === 'trial' ? 'proefperiode' : 'abonnement';
  box.innerHTML = `<div class="card" style="max-width:520px">
    <h1>Je ${what} is afgelopen</h1>
    <p>Je ${what} van ${esc(a.hub)} liep tot en met ${dmyIso(a.ends)}. De agenda staat daarom op slot en klanten kunnen niet online boeken. Afspraken die al gemaakt zijn, blijven staan, en <b>al je gegevens blijven bewaard</b>.</p>
    <p>Wil je verder? ${a.contact ? `Mail naar <a href="mailto:${esc(a.contact)}">${esc(a.contact)}</a>, dan zetten we je salon weer aan.` : 'Neem contact met ons op, dan zetten we je salon weer aan.'}</p>
    ${owner ? '<p><a class="btn ghost" href="/api/admin/backups/download">Al mijn gegevens downloaden</a></p>' : ''}
    <div class="actions"><button class="btn ghost" id="exp-out">Uitloggen</button></div>
  </div>`;
  $('#exp-out').onclick = async () => { await api('/api/admin/logout', { method: 'POST' }); location.reload(); };
}

/** Instellingen → Beheer: welk abonnement de salon heeft */
async function renderAboInfo() {
  const box = $('#abo-info');
  if (!box) return;
  const a = S.access || await api('/api/admin/access').catch(() => null);
  if (!a) { box.innerHTML = ''; return; }
  const what = { free: 'Gratis (geen einddatum)', trial: 'Proefperiode', paid: 'Betaald abonnement' }[a.plan] || a.plan;
  const when = a.ends ? ` t/m ${dmyIso(a.ends)} (${a.expired ? 'verlopen' : a.days_left === 0 ? 'vandaag de laatste dag' : `nog ${a.days_left} ${a.days_left === 1 ? 'dag' : 'dagen'}`})` : '';
  box.innerHTML = `<div class="card" style="padding:.8rem 1rem;margin-bottom:1rem"><strong>${esc(what)}</strong>${when}${a.plan !== 'free' && a.contact ? `<div class="meta-line">Verlengen of vragen: <a href="mailto:${esc(a.contact)}">${esc(a.contact)}</a></div>` : ''}</div>`;
}

