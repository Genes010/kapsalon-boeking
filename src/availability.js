// Berekent vrije tijdsloten. Alle tijden zijn lokale salontijd:
// datum als 'YYYY-MM-DD', tijden als minuten na middernacht.

export const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

export const toHHMM = (min) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Weekdag (0 = zondag) van een 'YYYY-MM-DD'-datum, onafhankelijk van tijdzone. */
export function weekday(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export const isValidDate = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s;

export function worksOn(staff, dateStr) {
  return String(staff.work_days)
    .split(',')
    .filter(Boolean)
    .map(Number)
    .includes(weekday(dateStr));
}

export const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

/**
 * De tijden waarop de medewerker echt bezig is. Met inwerktijd zijn dat twee blokken:
 * aanbrengen (start tot gap) en afronden (na de inwerktijd tot het einde).
 */
export function apptBlocks(start, end, gapStart = null, gapMin = 0) {
  if (!gapMin || gapStart === null || gapStart === undefined) return [{ start_min: start, end_min: end }];
  const g1 = start + gapStart, g2 = g1 + gapMin;
  if (g1 <= start && g2 >= end) return [];
  return [{ start_min: start, end_min: g1 }, { start_min: g2, end_min: end }].filter((b) => b.end_min > b.start_min);
}

/** Inwerktijd van een behandeling als {start, min}, of null. */
export const serviceGap = (svc) => (svc && svc.process_min > 0 ? { start: svc.apply_min, min: svc.process_min } : null);

/** Botst een (nieuwe) afspraak met de bezette blokken? Geeft het eerste bezette blok terug. */
export function clashWith(busy, start, end, gap) {
  const mine = apptBlocks(start, end, gap?.start ?? null, gap?.min ?? 0);
  return busy.find((b) => mine.some((m) => overlaps(m.start_min, m.end_min, b.start_min, b.end_min)));
}

/**
 * Vrije starttijden voor één medewerker op één dag.
 * @param {object} o
 * @param {{open:string, close:string}|null} o.hours  openingstijden die dag
 * @param {number} o.duration   duur behandeling in minuten
 * @param {number} o.step       stapgrootte in minuten
 * @param {{start_min:number,end_min:number}[]} o.busy  bestaande afspraken
 * @param {number} [o.earliest] eerste toegestane starttijd (bv. nu + minimale voortijd)
 */
export function freeSlots({ hours, ranges, duration, step, busy, earliest = 0, gap = null }) {
  // ranges: werktijden uit het rooster [{start_min, end_min}]; anders de openingstijden (hours)
  const blocks = ranges || (hours ? [{ start_min: toMin(hours.open), end_min: toMin(hours.close) }] : []);
  const out = new Set();
  for (const r of blocks) {
    // Starttijden op de stapgrootte, gerekend vanaf het begin van het blok
    for (let t = r.start_min; t + duration <= r.end_min; t += step) {
      if (t < earliest) continue;
      if (clashWith(busy, t, t + duration, gap)) continue;
      out.add(t);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** Huidige datum en minuten in de tijdzone van de salon. */
export function nowLocal(tz = globalThis.process?.env?.TZ_SALON || 'Europe/Amsterdam', now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

const REPEAT_WEEKS = { weekly: 1, biweekly: 2, '4weekly': 4 };
/** Valt een (terugkerende) pauze op deze datum? */
export function breakOn(br, date) {
  if (date < br.start_date || (br.end_date && date > br.end_date)) return false;
  if (String(br.skip_dates || '').split(',').includes(date)) return false;
  if (br.repeat === 'none') return date === br.start_date;
  const days = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${br.start_date}T12:00:00Z`)) / 86400000);
  return days % (7 * (REPEAT_WEEKS[br.repeat] || 1)) === 0;
}
/** Pauzes van een medewerker op een dag */
export function breaksFor(db, staffId, date) {
  return db.prepare('SELECT * FROM breaks WHERE staff_id = ? AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)').all(staffId, date, date)
    .filter((br) => breakOn(br, date))
    .map((br) => ({ id: null, brk: br.id, label: br.label, start_min: br.start_min, end_min: br.start_min + br.duration_min }));
}

export function busyFor(db, staffId, date, excludeId = null) {
  return [...breaksFor(db, staffId, date), ...db
    .prepare(
      `SELECT id, start_min, end_min, gap_start, gap_min FROM appointments
       WHERE staff_id = ? AND date = ? AND status = 'booked' AND id IS NOT ?`
    )
    .all(staffId, date, excludeId)
    .flatMap((a) => apptBlocks(a.start_min, a.end_min, a.gap_start, a.gap_min).map((b) => ({ id: a.id, ...b })))];
}

/**
 * Vrije sloten voor online boeken. getBusy(staffId, date) geeft de bezette tijden. Geeft per starttijd de medewerkers die vrij zijn.
 * @returns {{time:string, minutes:number, staff_ids:number[]}[]}
 */
export function onlineSlots(getBusy, settings, { date, service, staffList, now = nowLocal(), getWork = null }) {
  // getWork(staffId, date): werktijden uit het rooster (min afwezigheden). Zonder getWork:
  // de oude manier, werkdagen per medewerker en de openingstijden van de salon.
  const hours = settings.opening_hours[weekday(date)] ?? null;
  if (!getWork && !hours) return [];

  const lastDate = addDays(now.date, settings.max_days_ahead);
  if (date < now.date || date > lastDate) return [];

  let earliest = 0;
  if (date === now.date) earliest = now.minutes + settings.min_notice_min;
  else if (date === addDays(now.date, 1) && now.minutes + settings.min_notice_min > 1440) {
    earliest = now.minutes + settings.min_notice_min - 1440;
  }
  // Starttijden altijd netjes op de stapgrootte (per medewerker in te stellen, anders die van de salon)

  const byTime = new Map();
  for (const s of staffList) {
    const step = s.slot_step_min || settings.slot_step_min;
    const ranges = getWork ? getWork(s.id, date) : null;
    if (getWork ? !ranges.length : !worksOn(s, date)) continue;
    const slots = freeSlots({
      hours,
      ranges,
      duration: service.duration_min,
      gap: serviceGap(service),
      step,
      busy: getBusy(s.id, date),
      earliest: Math.ceil(earliest / step) * step,
    });
    for (const t of slots) {
      if (!byTime.has(t)) byTime.set(t, []);
      byTime.get(t).push(s.id);
    }
  }
  return [...byTime.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, ids]) => ({ time: toHHMM(t), minutes: t, staff_ids: ids }));
}
