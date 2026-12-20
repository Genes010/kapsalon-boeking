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

/** Vrije stukken van de dag: werktijden min bezette blokken (pauzes, afspraken), vanaf earliest. */
export function freeIntervals(blocks, busy, earliest = 0) {
  const out = [];
  const sorted = [...busy].sort((a, b) => a.start_min - b.start_min);
  for (const r of blocks) {
    let cur = Math.max(r.start_min, earliest);
    for (const b of sorted) {
      if (b.end_min <= cur || b.start_min >= r.end_min) continue;
      if (b.start_min > cur) out.push({ start_min: cur, end_min: b.start_min });
      cur = Math.max(cur, b.end_min);
    }
    if (cur < r.end_min) out.push({ start_min: cur, end_min: r.end_min });
  }
  return out;
}

/**
 * Hoe past een afspraak op starttijd t in de vrije stukken? null als hij niet past.
 * Anders { adjacent, dead, before, after }: sluit hij direct aan (gat ervoor of erna 0)
 * en laat hij een "dood gat" achter (een rest kleiner dan minGap).
 */
export function fitInfo(t, duration, gap, free, minGap) {
  const mine = apptBlocks(t, t + duration, gap?.start ?? null, gap?.min ?? 0);
  if (!mine.length) return null;
  const per = new Map();
  for (const m of mine) {
    const iv = free.find((f) => f.start_min <= m.start_min && m.end_min <= f.end_min);
    if (!iv) return null;
    if (!per.has(iv)) per.set(iv, []);
    per.get(iv).push(m);
  }
  let adjacent = false, dead = false;
  for (const [iv, ms] of per) {
    // Binnen één vrij stuk tellen alleen de resten voor het eerste en na het laatste blok
    // (de eigen inwerktijd ertussen is geen dood gat).
    const before = ms[0].start_min - iv.start_min;
    const after = iv.end_min - ms[ms.length - 1].end_min;
    for (const g of [before, after]) {
      if (g === 0) adjacent = true;
      else if (g < minGap) dead = true;
    }
  }
  return { adjacent, dead };
}

/**
 * Strakke agenda (anti-gaten): eerst alleen tijden die direct aansluiten op begin/einde van
 * de werkdag, een pauze of een afspraak, zonder dood gat. Is die er op die dag niet, dan tijden
 * zonder dood gat; en anders aansluitende tijden (liever een klein gat dan geen afspraak).
 * Op een lege dag (zonder afspraken) alleen het begin van de ochtend en van de middag.
 * Slim (minCount > 0): zijn er minder dan minCount aansluitende tijden, dan ook alle tijden zonder dood gat.
 */
export function tightSlots({ hours, ranges, duration, step, busy, earliest = 0, gap = null, minGap = 30, emptyDay = false, afternoon = null, minCount = 0 }) {
  const blocks = ranges || (hours ? [{ start_min: toMin(hours.open), end_min: toMin(hours.close) }] : []);
  const free = freeIntervals(blocks, busy, earliest);
  if (!free.length) return [];
  const mine = apptBlocks(0, duration, gap?.start ?? null, gap?.min ?? 0);
  const cand = new Set();
  for (const r of blocks) for (let t = r.start_min; t + duration <= r.end_min; t += step) cand.add(t);
  for (const f of free) for (const m of mine) { cand.add(f.start_min - m.start_min); cand.add(f.end_min - m.end_min); }
  const info = [...cand].filter((t) => t >= earliest).map((t) => [t, fitInfo(t, duration, gap, free, minGap)]).filter(([, i]) => i);
  const pick = (fn) => info.filter(([, i]) => fn(i)).map(([t]) => t).sort((a, b) => a - b);

  if (emptyDay && !busy.some((b) => b.id != null)) {
    // Lege dag: begin van elk vrij stuk (ochtend, na de pauze) en het begin van de middag
    const starts = new Set(free.map((f) => f.start_min));
    if (afternoon != null && ![...starts].some((x) => x >= afternoon - 90)) starts.add(afternoon);
    const out = pick((i) => !i.dead).filter((t) => starts.has(t));
    if (out.length) return out;
  }
  // Slim: minder dan minCount aansluitende tijden? Dan ook de tijden zonder dood gat tonen.
  if (minCount > 0 && pick((i) => i.adjacent && !i.dead).length < minCount) {
    const out = pick((i) => !i.dead);
    if (out.length) return out;
  }
  for (const fn of [(i) => i.adjacent && !i.dead, (i) => !i.dead, (i) => i.adjacent]) {
    const out = pick(fn);
    if (out.length) return out;
  }
  return [];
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
    const opts = {
      hours,
      ranges,
      duration: service.duration_min,
      gap: serviceGap(service),
      step,
      busy: getBusy(s.id, date),
      earliest: Math.ceil(earliest / step) * step,
    };
    const slots = settings.slot_mode === 'strak' || settings.slot_mode === 'slim'
      ? tightSlots({ ...opts, minGap: settings.slot_min_gap || settings._shortest || 30,
        minCount: settings.slot_mode === 'slim' ? (settings.slot_slim_min || 3) : 0,
        emptyDay: !!settings.slot_empty_day, afternoon: settings.slot_afternoon ? toMin(settings.slot_afternoon) : null })
      : freeSlots(opts);
    for (const t of slots) {
      if (!byTime.has(t)) byTime.set(t, []);
      byTime.get(t).push(s.id);
    }
  }
  return [...byTime.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, ids]) => ({ time: toHHMM(t), minutes: t, staff_ids: ids }));
}
