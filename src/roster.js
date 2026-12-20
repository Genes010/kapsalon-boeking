// Rooster en afwezigheden. Werkt in Node en in de browser (demo).
//
// Een roosterregel (shift) hoort bij één medewerker en begint op een datum. Hij kan herhalen:
// elke week, om de week of om de vier weken, op dezelfde weekdag, tot een einddatum of voor altijd.
// Eén dag uit een reeks overslaan kan (skip_dates), bv. als die ene dag andere tijden krijgt.
// Per dag kunnen er meerdere tijdblokken zijn (bv. 09:00–12:00 en 13:00–17:30).
//
// Een afwezigheid geldt voor één medewerker of het hele bedrijf (staff_id leeg), een hele dag
// of van een tijd tot een tijd, over één of meer dagen.

import { addDays, toHHMM, toMin, weekday } from './availability.js';

export const REPEATS = { none: 0, weekly: 1, biweekly: 2, every4weeks: 4 };
export const REPEAT_LABELS = { none: 'Niet herhalen', weekly: 'Wekelijks', biweekly: 'Tweewekelijks', every4weeks: 'Elke 4 weken' };

const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;

export const parseTimes = (t) => (Array.isArray(t) ? t : JSON.parse(t || '[]'));
export const skipList = (s) => String(s.skip_dates || '').split(',').filter(Boolean);

/** Valt deze roosterregel op deze datum? */
export function occursOn(shift, date) {
  if (date < shift.start_date) return false;
  if (shift.end_date && date > shift.end_date) return false;
  if (skipList(shift).includes(date)) return false;
  const every = REPEATS[shift.repeat] ?? 0;
  if (!every) return date === shift.start_date;
  const diff = dayNum(date) - dayNum(shift.start_date);
  return diff % (7 * every) === 0;
}

/** Tijdblokken samenvoegen en sorteren: [{start_min, end_min}] */
export function mergeRanges(ranges) {
  const s = ranges.filter((r) => r.end_min > r.start_min).sort((a, b) => a.start_min - b.start_min);
  const out = [];
  for (const r of s) {
    const last = out[out.length - 1];
    if (last && r.start_min <= last.end_min) last.end_min = Math.max(last.end_min, r.end_min);
    else out.push({ start_min: r.start_min, end_min: r.end_min });
  }
  return out;
}

/** Tijdblokken min andere tijdblokken */
export function subtractRanges(ranges, cut) {
  let out = mergeRanges(ranges);
  for (const c of mergeRanges(cut)) {
    out = out.flatMap((r) => {
      if (c.end_min <= r.start_min || c.start_min >= r.end_min) return [r];
      const parts = [];
      if (c.start_min > r.start_min) parts.push({ start_min: r.start_min, end_min: c.start_min });
      if (c.end_min < r.end_min) parts.push({ start_min: c.end_min, end_min: r.end_min });
      return parts;
    });
  }
  return out;
}

/** Het deel van een afwezigheid dat op een datum valt, of null */
export function absenceOn(a, date) {
  if (date < a.start_date || date > a.end_date) return null;
  if (a.all_day) return { start_min: 0, end_min: 1440, all_day: true };
  const start = date === a.start_date ? a.start_min : 0;
  const end = date === a.end_date ? a.end_min : 1440;
  if (end <= start) return null;
  return { start_min: start, end_min: end, all_day: start === 0 && end === 1440 };
}

const appliesTo = (a, staffId) => a.staff_id === null || a.staff_id === undefined || a.staff_id === staffId;

/**
 * Wat staat er op een dag voor een medewerker?
 * @returns {{shifts:{shift_id:number, repeat:string, start_min:number, end_min:number}[],
 *            absences:{id:number, description:string, staff_id:number|null, start_min:number, end_min:number, all_day:boolean}[],
 *            work:{start_min:number, end_min:number}[]}}  work = rooster min afwezigheid
 */
export function dayFor(shifts, absences, staffId, date) {
  const blocks = [];
  for (const s of shifts) {
    if (s.staff_id !== staffId || !occursOn(s, date)) continue;
    for (const t of parseTimes(s.times)) blocks.push({ shift_id: s.id, repeat: s.repeat, start_min: toMin(t.start), end_min: toMin(t.end) });
  }
  blocks.sort((a, b) => a.start_min - b.start_min);
  const abs = [];
  for (const a of absences) {
    if (!appliesTo(a, staffId)) continue;
    const part = absenceOn(a, date);
    if (part) abs.push({ id: a.id, description: a.description, staff_id: a.staff_id ?? null, ...part });
  }
  return { shifts: blocks, absences: abs, work: subtractRanges(blocks, abs) };
}

export const minutesOf = (ranges) => ranges.reduce((n, r) => n + r.end_min - r.start_min, 0);

/** Roosterregels en afwezigheden die (deels) in een periode vallen */
export function loadRoster(db, from, to) {
  const shifts = db.prepare('SELECT * FROM shifts WHERE start_date <= ? AND (end_date IS NULL OR end_date >= ?)').all(to, from);
  const absences = db.prepare('SELECT * FROM absences WHERE start_date <= ? AND end_date >= ? ORDER BY start_date, start_min').all(to, from);
  return { shifts, absences };
}

/** Werktijden (rooster min afwezigheid) van één medewerker op één dag, uit de database */
export function workFor(db, staffId, date) {
  const { shifts, absences } = loadRoster(db, date, date);
  return dayFor(shifts, absences, staffId, date).work;
}

/** Controleer en normaliseer tijdblokken: [{start:'09:00', end:'17:00'}] */
export function cleanTimes(times) {
  if (!Array.isArray(times) || !times.length) throw new Error('Vul minstens één tijdblok in');
  const isT = (x) => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
  const out = times.map((t) => {
    if (!isT(t.start) || !isT(t.end)) throw new Error('Ongeldige tijd');
    if (toMin(t.end) <= toMin(t.start)) throw new Error(`Eindtijd moet na de begintijd liggen (${t.start}–${t.end})`);
    return { start: t.start, end: t.end };
  }).sort((a, b) => toMin(a.start) - toMin(b.start));
  for (let i = 1; i < out.length; i++) if (toMin(out[i].start) < toMin(out[i - 1].end)) throw new Error('Tijdblokken overlappen');
  return out;
}

// ---------- Nederlandse feestdagen ----------
function easter(y) {
  // Anonieme Gregoriaanse berekening
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Officiële feestdagen in Nederland (plus Goede Vrijdag en 5 mei, die veel zaken ook vrij hebben: optioneel) */
export function dutchHolidays(year) {
  const e = easter(year);
  let king = `${year}-04-27`;
  if (weekday(king) === 0) king = `${year}-04-26`; // op zondag: zaterdag ervoor
  return [
    { date: `${year}-01-01`, name: 'Nieuwjaarsdag' },
    { date: addDays(e, -2), name: 'Goede Vrijdag', optional: true },
    { date: e, name: 'Eerste Paasdag' },
    { date: addDays(e, 1), name: 'Tweede Paasdag' },
    { date: king, name: 'Koningsdag' },
    { date: `${year}-05-05`, name: 'Bevrijdingsdag', optional: true },
    { date: addDays(e, 39), name: 'Hemelvaartsdag' },
    { date: addDays(e, 49), name: 'Eerste Pinksterdag' },
    { date: addDays(e, 50), name: 'Tweede Pinksterdag' },
    { date: `${year}-12-25`, name: 'Eerste Kerstdag' },
    { date: `${year}-12-26`, name: 'Tweede Kerstdag' },
  ].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Bestaande werkdagen (oude instelling per medewerker) omzetten naar een wekelijks rooster
 * met de openingstijden van de salon. Eenmalig, bij de eerste start met roosters.
 */
export function shiftsFromWorkDays(staff, openingHours, anchor = '2024-01-01') {
  const out = [];
  for (const s of staff) {
    for (const d of String(s.work_days || '').split(',').filter(Boolean).map(Number)) {
      const h = openingHours[d];
      if (!h) continue;
      // Wekelijkse reeks vanaf de eerste keer dat deze weekdag voorkomt na het ankerpunt
      const start = addDays(anchor, (d - weekday(anchor) + 7) % 7);
      out.push({ staff_id: s.id, start_date: start, repeat: 'weekly', end_date: null, times: JSON.stringify([{ start: h.open, end: h.close }]) });
    }
  }
  return out;
}

export { toHHMM };
