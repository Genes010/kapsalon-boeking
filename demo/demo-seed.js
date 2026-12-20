// Voorbeeldgegevens voor de demo: klanten, afspraken rond vandaag,
// en afgerekende bonnen voor afspraken in het verleden.
import { createApi } from './api.js';
import { addDays, nowLocal, toMin, weekday } from './availability.js';
import { getSettings } from './schema.js';

export function seedDemo(db) {
  const names = [
    ['Emma', 'Bakker'], ['Daan', 'Visser'], ['Sophie', 'Smit'], ['Lucas', 'Meijer'], ['Julia', 'de Boer'],
    ['Sem', 'Mulder'], ['Tess', 'de Groot'], ['Finn', 'Bos'], ['Zoë', 'Vos'], ['Noah', 'Peters'],
  ];
  const insC = db.prepare('INSERT INTO customers (first_name, last_name, email, phone, created_at) VALUES (?, ?, ?, ?, ?)');
  names.forEach(([f, l], i) =>
    insC.run(f, l, `${f.toLowerCase().replace('ë', 'e')}@example.com`, `06120000${String(i + 1).padStart(2, '0')}`, '2026-01-01 09:00:00'));

  let rnd = 7;
  const rand = (n) => { rnd = (rnd * 9301 + 49297) % 233280; return Math.floor((rnd / 233280) * n); };
  const settings = getSettings(db);
  const staff = db.prepare('SELECT * FROM staff').all();
  const services = db.prepare('SELECT * FROM services s WHERE NOT EXISTS (SELECT 1 FROM services c WHERE c.parent_id = s.id) ORDER BY id').all();
  const products = db.prepare('SELECT * FROM products').all();
  const now = nowLocal();
  const insA = db.prepare(
    `INSERT INTO appointments (customer_id, staff_id, service_id, date, start_min, end_min, source, token, created_at, gap_start, gap_min)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  // Korte behandeling die in de inwerktijd van een kleuring past
  const short = services.filter((x) => x.duration_min <= 30).sort((a, b) => a.duration_min - b.duration_min)[0];

  // Afspraken van 6 dagen terug t/m 2 weken vooruit
  const past = [];
  for (let day = -6; day < 14; day++) {
    const date = addDays(now.date, day);
    const hours = settings.opening_hours[weekday(date)];
    if (!hours) continue;
    for (const st of staff) {
      if (!String(st.work_days).split(',').map(Number).includes(weekday(date))) continue;
      let t = toMin(hours.open) + 15 * rand(4);
      const close = toMin(hours.close);
      for (;;) {
        const svc = services[rand(services.length)];
        if (t + svc.duration_min > close) break;
        const r = insA.run(1 + rand(names.length), st.id, svc.id, date, t, t + svc.duration_min,
          rand(3) ? 'salon' : 'online', `demo-${date}-${st.id}-${t}`, `${date} 08:00:00`, svc.process_min ? svc.apply_min : null, svc.process_min || 0);
        const isPast = date < now.date || (date === now.date && t + svc.duration_min <= now.minutes);
        if (isPast) past.push({ id: Number(r.lastInsertRowid), date, t: t + svc.duration_min, svc, st });
        // Tijdens het inwerken een andere klant tussendoor
        if (svc.process_min && short && short.duration_min <= svc.process_min && rand(3)) {
          const s2 = t + svc.apply_min;
          const r2 = insA.run(1 + rand(names.length), st.id, short.id, date, s2, s2 + short.duration_min,
            'salon', `demo-${date}-${st.id}-${s2}-gap`, `${date} 08:00:00`, null, 0);
          if (isPast) past.push({ id: Number(r2.lastInsertRowid), date, t: s2 + short.duration_min, svc: short, st });
        }
        t += svc.duration_min + 15 * (1 + rand(8));
      }
    }
  }

  // Afrekenen van afspraken in het verleden, met de echte kassa-logica
  let stampNow = '';
  const api = createApi(db, { now: () => now, stamp: () => stampNow, demo: true });
  past.sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t);
  for (const p of past) {
    const hh = String(Math.floor(p.t / 60)).padStart(2, '0');
    const mm = String(p.t % 60).padStart(2, '0');
    stampNow = `${p.date} ${hh}:${mm}:00`;
    const lines = [{ kind: 'service', ref_id: p.svc.id, staff_id: p.st.id }];
    if (!rand(4)) lines.push({ kind: 'product', ref_id: products[rand(products.length)].id, staff_id: p.st.id });
    const appt = db.prepare('SELECT customer_id FROM appointments WHERE id = ?').get(p.id);
    const total = lines.reduce((s, l) => s + (l.kind === 'service' ? p.svc.price_cents : products.find((x) => x.id === l.ref_id).price_cents), 0);
    const method = rand(3) ? 'pin' : 'cash';
    const tip = rand(5) ? 0 : 200 + 100 * rand(4); // soms fooi
    const amount = method === 'cash' ? Math.ceil((total + tip) / 500) * 500 : total + tip;
    api.handle('POST', 'admin/sales', new URLSearchParams(), {
      appointment_id: p.id, customer_id: appt.customer_id, lines, tip_cents: tip, tip_staff_id: tip ? p.st.id : null,
      payments: [{ method, amount_cents: amount }], allow_negative_stock: true,
    }, { admin: true });
  }

  // Wachtlijst en vaste tussenperiode als voorbeeld
  stampNow = `${now.date} 08:00:00`;
  db.prepare('UPDATE customers SET rebook_weeks = 6 WHERE id = 1').run();
  api.handle('POST', 'admin/waitlist', new URLSearchParams(), {
    customer_id: 3, service_id: services[2].id, staff_id: null, date_from: now.date, date_to: addDays(now.date, 21),
    days: [4, 6], parts: ['morning'], channel: 'whatsapp', notes: 'Liefst op zaterdagochtend',
  }, { admin: true, actor: 'Sanne' });
  // Aanbetaling voor nieuwe klanten aan, zodat je het (nagebootste) online betalen kunt proberen
  api.handle('PUT', 'admin/settings', new URLSearchParams(), { deposit_enabled: true, deposit_who: 'new', deposit_type: 'fixed', deposit_amount_cents: 1000 }, { admin: true });
}
