import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSettings } from '../src/db.js';
import { createApp } from '../src/app.js';
import { occursOn, dayFor, subtractRanges, dutchHolidays, cleanTimes } from '../src/roster.js';

// ---------- Rekenregels ----------
test('herhaling: wekelijks, tweewekelijks, elke 4 weken, einddatum en overgeslagen dagen', () => {
  const base = { start_date: '2026-12-15', times: '[]', skip_dates: '' }; // dinsdag
  assert.ok(occursOn({ ...base, repeat: 'none' }, '2026-12-15'));
  assert.ok(!occursOn({ ...base, repeat: 'none' }, '2026-12-22'));
  assert.ok(occursOn({ ...base, repeat: 'weekly' }, '2026-12-22'));
  assert.ok(!occursOn({ ...base, repeat: 'weekly' }, '2026-12-23')); // woensdag
  assert.ok(!occursOn({ ...base, repeat: 'weekly' }, '2026-12-08')); // voor de start
  assert.ok(!occursOn({ ...base, repeat: 'biweekly' }, '2026-12-22'));
  assert.ok(occursOn({ ...base, repeat: 'biweekly' }, '2026-12-29'));
  assert.ok(occursOn({ ...base, repeat: 'biweekly' }, '2027-03-23')); // over de jaargrens en zomertijd heen
  assert.ok(occursOn({ ...base, repeat: 'every4weeks' }, '2027-01-12'));
  assert.ok(!occursOn({ ...base, repeat: 'every4weeks' }, '2026-12-29'));
  assert.ok(!occursOn({ ...base, repeat: 'weekly', end_date: '2026-12-28' }, '2026-12-29'));
  assert.ok(!occursOn({ ...base, repeat: 'weekly', skip_dates: '2026-12-29' }, '2026-12-29'));
});

test('werktijden: meerdere blokken, afwezigheid eraf, hele bedrijf geldt voor iedereen', () => {
  const shifts = [{ id: 1, staff_id: 7, start_date: '2026-12-15', repeat: 'weekly', times: '[{"start":"09:00","end":"12:00"},{"start":"13:00","end":"18:00"}]' }];
  const absences = [
    { id: 1, staff_id: 7, description: 'Tandarts', start_date: '2026-12-22', end_date: '2026-12-22', all_day: 0, start_min: 600, end_min: 660 },
    { id: 2, staff_id: null, description: 'Tweede Kerstdag', start_date: '2026-12-26', end_date: '2026-12-26', all_day: 1, start_min: 0, end_min: 1440 },
    { id: 3, staff_id: 8, description: 'Ander', start_date: '2026-12-22', end_date: '2026-12-22', all_day: 1, start_min: 0, end_min: 1440 },
  ];
  const d = dayFor(shifts, absences, 7, '2026-12-22');
  assert.deepEqual(d.work, [{ start_min: 540, end_min: 600 }, { start_min: 660, end_min: 720 }, { start_min: 780, end_min: 1080 }]);
  assert.equal(d.absences.length, 1);
  assert.deepEqual(dayFor([{ ...shifts[0], start_date: '2026-12-19' }], absences, 7, '2026-12-26').work, []);
  // Afwezigheid over meerdere dagen met tijden: alleen begin- en einddag deels
  const multi = [{ id: 4, staff_id: 7, description: 'Cursus', start_date: '2026-12-15', end_date: '2026-12-29', all_day: 0, start_min: 720, end_min: 600 }];
  assert.deepEqual(dayFor(shifts, multi, 7, '2026-12-15').work, [{ start_min: 540, end_min: 720 }]);
  assert.deepEqual(dayFor(shifts, multi, 7, '2026-12-22').work, []);
  assert.deepEqual(dayFor(shifts, multi, 7, '2026-12-29').work, [{ start_min: 600, end_min: 720 }, { start_min: 780, end_min: 1080 }]);
  assert.deepEqual(subtractRanges([{ start_min: 0, end_min: 100 }], [{ start_min: 20, end_min: 30 }, { start_min: 90, end_min: 200 }]), [{ start_min: 0, end_min: 20 }, { start_min: 30, end_min: 90 }]);
});

test('tijden controleren en Nederlandse feestdagen', () => {
  assert.throws(() => cleanTimes([]), /minstens één/);
  assert.throws(() => cleanTimes([{ start: '12:00', end: '09:00' }]), /na de begintijd/);
  assert.throws(() => cleanTimes([{ start: '09:00', end: '13:00' }, { start: '12:00', end: '17:00' }]), /overlappen/);
  assert.deepEqual(cleanTimes([{ start: '13:00', end: '17:00' }, { start: '09:00', end: '12:00' }]).map((t) => t.start), ['09:00', '13:00']);
  const h = Object.fromEntries(dutchHolidays(2027).map((x) => [x.name, x.date]));
  assert.equal(h['Eerste Paasdag'], '2027-03-28');
  assert.equal(h['Tweede Paasdag'], '2027-03-29');
  assert.equal(h.Koningsdag, '2027-04-27');
  assert.equal(h.Hemelvaartsdag, '2027-05-06');
  assert.equal(h['Tweede Pinksterdag'], '2027-05-17');
  assert.equal(Object.fromEntries(dutchHolidays(2025).map((x) => [x.name, x.date])).Koningsdag, '2025-04-26'); // 27 april op zondag
});

// ---------- API ----------
const NOW = { date: '2026-12-21', minutes: 480 }; // maandag 08:00
let server, base, cookie = '';
before(async () => {
  const db = openDb(':memory:');
  setSettings(db, { slot_mode: 'uit' }); // oude tests: alle vrije tijden
  const app = createApp(db, { password: 'geheim', secret: 's', now: () => NOW, stamp: () => '2026-12-21 08:00:00' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'geheim' }) });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
async function call(method, path, body) {
  const res = await fetch(base + '/api/' + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}
const cell = async (staffId, date) => (await call('GET', `admin/roster?from=${date}&days=1`)).body.staff.find((s) => s.id === staffId).days[date];
const slotTimes = async (date, staffId) => (await call('GET', `slots?date=${date}&service_id=1&staff_id=${staffId}`)).body.slots.map((s) => s.time);

test('bestaande werkdagen zijn omgezet naar een wekelijks rooster', async () => {
  const r = await call('GET', 'admin/roster?from=2026-12-21&days=7');
  assert.equal(r.status, 200);
  const sanne = r.body.staff.find((s) => s.name === 'Sanne'); // werkdagen di t/m za
  assert.deepEqual(Object.entries(sanne.days).filter(([, d]) => d.shifts.length).map(([date]) => date), ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']);
  assert.ok(sanne.planned_min > 0);
});

test('rooster aanpassen: één dag, deze en volgende, verwijderen; online boeken volgt het rooster', async () => {
  // Mo (id 2) werkt op dinsdag; nieuwe reeks voor Mo op maandag om de week, 12:00-20:00
  const add = await call('POST', 'admin/shifts', { staff_id: 2, date: '2026-12-28', times: [{ start: '12:00', end: '20:00' }], repeat: 'biweekly' });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal((await cell(2, '2026-12-28')).shifts[0].start, '12:00');
  assert.equal((await cell(2, '2027-01-04')).shifts.length, 0);
  assert.equal((await cell(2, '2027-01-11')).shifts.length, 1);
  assert.equal((await slotTimes('2026-12-28', 2))[0], '12:00');

  // Alleen 11 januari andere tijden
  const one = await call('PUT', `admin/shifts/${add.body.id}`, { date: '2027-01-11', scope: 'one', times: [{ start: '09:00', end: '13:00' }], repeat: 'biweekly' });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.equal((await cell(2, '2027-01-11')).shifts.map((s) => `${s.start}-${s.end}`).join(), '09:00-13:00');
  assert.equal((await cell(2, '2027-01-25')).shifts.map((s) => `${s.start}-${s.end}`).join(), '12:00-20:00');

  // Vanaf 25 januari: twee blokken, wekelijks
  const fut = await call('PUT', `admin/shifts/${add.body.id}`, { date: '2027-01-25', scope: 'future', times: [{ start: '10:00', end: '14:00' }, { start: '15:00', end: '19:00' }], repeat: 'weekly' });
  assert.equal(fut.status, 200, JSON.stringify(fut.body));
  assert.equal((await cell(2, '2026-12-28')).shifts[0].start, '12:00'); // eerder blijft
  assert.equal((await cell(2, '2027-02-01')).shifts.map((s) => `${s.start}-${s.end}`).join(), '10:00-14:00,15:00-19:00');

  // Eén dag uit de nieuwe reeks verwijderen, daarna de rest
  assert.equal((await call('DELETE', `admin/shifts/${fut.body.id}?date=2027-02-08&scope=one`)).status, 200);
  assert.equal((await cell(2, '2027-02-08')).shifts.length, 0);
  assert.equal((await cell(2, '2027-02-15')).shifts.length, 2); // twee tijdblokken
  assert.equal((await call('DELETE', `admin/shifts/${fut.body.id}?date=2027-02-15&scope=future`)).status, 200);
  assert.equal((await cell(2, '2027-02-22')).shifts.length, 0);
  assert.equal((await cell(2, '2027-02-01')).shifts.length, 2);

  // Fouten
  assert.equal((await call('POST', 'admin/shifts', { staff_id: 2, date: '2026-12-28', times: [{ start: '20:00', end: '12:00' }] })).status, 400);
  assert.equal((await call('POST', 'admin/shifts', { staff_id: 2, date: '2026-12-28', times: [{ start: '09:00', end: '12:00' }], repeat: 'weekly', end_date: '2026-12-01' })).status, 400);
  assert.equal((await call('PUT', `admin/shifts/${add.body.id}`, { date: '2026-12-29', times: [{ start: '09:00', end: '12:00' }] })).status, 400); // valt niet op die dag
});

test('afwezigheid blokkeert online boeken; hele bedrijf en feestdagen', async () => {
  // Sanne (id 1) werkt dinsdag 22 december
  assert.ok((await slotTimes('2026-12-22', 1)).includes('10:00'));
  const a = await call('POST', 'admin/absences', { description: 'Tandarts', staff_id: 1, start_date: '2026-12-22', all_day: false, start: '10:00', end: '12:00' });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const times = await slotTimes('2026-12-22', 1);
  assert.ok(!times.includes('10:00') && !times.includes('11:30'));
  assert.ok(times.includes('12:00'));
  assert.equal((await cell(1, '2026-12-22')).absences[0].description, 'Tandarts');

  // Wintersport: hele dagen, alleen Lisa
  const w = await call('POST', 'admin/absences', { description: 'Wintersport', staff_id: 3, start_date: '2027-02-28', end_date: '2027-03-05' });
  assert.equal(w.status, 201);
  assert.equal((await call('GET', 'admin/absences')).body.length, 2);

  // Feestdagen 2027 voor het hele bedrijf; dubbel toevoegen voegt niets toe
  const h = await call('POST', 'admin/absences/holidays', { year: 2027 });
  assert.equal(h.body.added, 9);
  assert.equal((await call('POST', 'admin/absences/holidays', { year: 2027 })).body.added, 0);
  const koningsdag = await call('GET', 'days?from=2027-04-26&days=3&service_id=1');
  assert.ok(!koningsdag.body.available.includes('2027-04-27'));

  // Fouten en verwijderen
  assert.equal((await call('POST', 'admin/absences', { description: '', start_date: '2026-12-22' })).status, 400);
  assert.equal((await call('POST', 'admin/absences', { description: 'x', start_date: '2026-12-23', end_date: '2026-12-22' })).status, 400);
  assert.equal((await call('DELETE', `admin/absences/${a.body.id}`)).status, 200);
  assert.ok((await slotTimes('2026-12-22', 1)).includes('10:00'));
});

test('agenda geeft per medewerker de werktijden en afwezigheden mee', async () => {
  const r = await call('GET', 'admin/calendar?from=2026-12-22&days=1');
  assert.equal(r.status, 200);
  assert.ok(r.body.roster[1]['2026-12-22'].scheduled);
  assert.ok(r.body.roster[1]['2026-12-22'].work.length);
  const info = await call('GET', 'info');
  assert.ok(info.body.staff.find((s) => s.id === 1).work_days.includes('2'));
});

test('medewerker verwijderen: zonder historie echt weg, met afspraken eerst verzetten, daarna inactief', async () => {
  const a = await call('POST', 'admin/staff', { name: 'Tijdelijk', work_days: [2, 3] });
  assert.equal(a.status, 201);
  await call('POST', 'admin/absences', { description: 'Vrij', staff_id: a.body.id, start_date: '2026-12-29' });
  const del = await call('DELETE', `admin/staff/${a.body.id}`);
  assert.deepEqual(del.body, { deleted: true });
  assert.ok(!(await call('GET', 'admin/roster?from=2026-12-21&days=7')).body.staff.some((s) => s.id === a.body.id));

  const b = await call('POST', 'admin/staff', { name: 'Met klant', work_days: [2] });
  const appt = await call('POST', 'admin/appointments', { staff_id: b.body.id, service_id: 1, date: '2026-12-22', start: '10:00', customer: { first_name: 'Els', phone: '0611111111' }, force: true });
  assert.equal(appt.status, 201);
  const refused = await call('DELETE', `admin/staff/${b.body.id}`);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /1 afspraak/);
  await call('DELETE', `admin/appointments/${appt.body.id}`); // geannuleerd, blijft als historie
  const deact = await call('DELETE', `admin/staff/${b.body.id}`);
  assert.deepEqual(deact.body, { deleted: false, deactivated: true });
  const r = (await call('GET', 'admin/roster?from=2026-12-21&days=7')).body.staff.find((s) => s.id === b.body.id);
  assert.equal(r.active, 0);
  assert.equal(r.planned_min, 0);
});

test('werktijden slepen: verplaatsen en kopiëren, losse dag of hele reeks', async () => {
  const t = (c) => c.shifts.map((s) => `${s.start}-${s.end}`).join();
  const nw = await call('POST', 'admin/staff', { name: 'Roos' });
  assert.equal(nw.status, 201, JSON.stringify(nw.body));
  const R = nw.body.id;
  // Tweewekelijks op maandag 1 maart 2027 voor de nieuwe medewerker
  const r = await call('POST', 'admin/shifts', { staff_id: R, date: '2027-03-01', times: [{ start: '08:00', end: '12:00' }], repeat: 'biweekly' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id;
  const mv = (body) => call('POST', `admin/shifts/${id}/move`, body);

  // Eén dag kopiëren naar dinsdag: de reeks blijft
  assert.equal((await mv({ date: '2027-03-15', to_date: '2027-03-16', copy: true, scope: 'one' })).status, 200);
  assert.equal(t(await cell(R, '2027-03-16')), '08:00-12:00');
  assert.equal(t(await cell(R, '2027-03-15')), '08:00-12:00');
  assert.equal(t(await cell(R, '2027-03-30')), ''); // kopie herhaalt niet

  // Eén dag verplaatsen naar woensdag bij medewerker 1
  assert.equal((await mv({ date: '2027-03-29', to_date: '2027-03-31', to_staff: 1, scope: 'one' })).status, 200);
  assert.equal(t(await cell(R, '2027-03-29')), '');
  assert.ok(t(await cell(1, '2027-03-31')).includes('08:00-12:00'));
  assert.equal(t(await cell(R, '2027-04-12')), '08:00-12:00'); // reeks loopt door

  // Vanaf 26 april de hele reeks naar donderdag
  const fut = await mv({ date: '2027-04-26', to_date: '2027-04-29', scope: 'future' });
  assert.equal(fut.status, 200, JSON.stringify(fut.body));
  assert.equal(fut.body.repeat, 'biweekly');
  assert.equal(t(await cell(R, '2027-04-12')), '08:00-12:00'); // eerder blijft maandag
  assert.equal(t(await cell(R, '2027-04-26')), '');
  assert.equal(t(await cell(R, '2027-04-29')), '08:00-12:00');
  assert.equal(t(await cell(R, '2027-05-13')), '08:00-12:00');
  assert.equal(t(await cell(R, '2027-05-06')), ''); // om de week

  // Terugdraaien: de reeks staat weer op maandag, donderdag is leeg
  const und = await call('POST', 'admin/shifts/undo-move', fut.body.undo);
  assert.equal(und.status, 200, JSON.stringify(und.body));
  assert.equal(t(await cell(R, '2027-04-26')), '08:00-12:00');
  assert.equal(t(await cell(R, '2027-04-29')), '');
  assert.equal(t(await cell(R, '2027-05-10')), '08:00-12:00');
  // en opnieuw, zodat de rest van de test klopt
  const fut2 = await mv({ date: '2027-04-26', to_date: '2027-04-29', scope: 'future' });
  assert.equal(fut2.status, 200);
  assert.equal((await call('POST', 'admin/shifts/undo-move', { original: { id: 'x' } })).status, 400);

  // Een losse dag verplaatsen: wordt gewoon verplaatst
  const once = await call('POST', 'admin/shifts', { staff_id: R, date: '2027-06-01', times: [{ start: '13:00', end: '17:00' }], repeat: 'none' });
  assert.equal((await call('POST', `admin/shifts/${once.body.id}/move`, { to_date: '2027-06-02' })).body.start_date, '2027-06-02');
  assert.equal(t(await cell(R, '2027-06-01')), '');

  // Fouten
  assert.equal((await mv({ date: '2027-03-02', to_date: '2027-03-03' })).status, 400); // valt niet op die dag
  assert.equal((await mv({ date: '2027-03-01', to_date: 'morgen' })).status, 400);
  assert.equal((await mv({ date: '2027-03-01', to_date: '2027-03-03', to_staff: 999 })).status, 400);
});
