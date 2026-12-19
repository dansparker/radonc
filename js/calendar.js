/*!
 * calendar.js – Bestrahlungskalender: Feiertage (AT/DE), Terminplanung und Pausenkompensation.
 * Tage werden als ganze Zahlen (Tage seit 1970-01-01, UTC) geführt, um Sommerzeitprobleme zu vermeiden.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CAL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;

  function dayNum(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / DAY); }
  /** Wie dayNum, aber NaN für ungültige Daten (z. B. 31.02. oder 99.99.). */
  function validDayNum(y, m, d) {
    const n = dayNum(y, m, d);
    const t = new Date(n * DAY);
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? n : NaN;
  }
  function fromIso(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? validDayNum(+m[1], +m[2], +m[3]) : NaN;
  }
  /** Akzeptiert TT.MM.JJJJ oder JJJJ-MM-TT. */
  function parseDate(s) {
    s = String(s).trim();
    const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
    if (de) return validDayNum(+de[3], +de[2], +de[1]);
    return fromIso(s);
  }
  function toDate(n) { return new Date(n * DAY); }
  function toIso(n) { return toDate(n).toISOString().slice(0, 10); }
  function fmtDe(n) {
    const d = toDate(n);
    return String(d.getUTCDate()).padStart(2, '0') + '.' + String(d.getUTCMonth() + 1).padStart(2, '0') + '.' + d.getUTCFullYear();
  }
  /** Wochentag 0 = Montag … 6 = Sonntag. */
  function weekday(n) { return (toDate(n).getUTCDay() + 6) % 7; }
  function ymd(n) { const d = toDate(n); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }

  /** Ostersonntag (Gauß/Anonymer Gregorianischer Algorithmus). */
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return dayNum(y, month, day);
  }

  /** Gesetzliche Feiertage: 'AT' (Österreich, bundesweit) oder 'DE' (Deutschland, bundesweit). */
  function holidays(year, country) {
    const out = new Map();
    const add = (n, name) => out.set(n, name);
    const E = easter(year);
    if (country === 'AT') {
      add(dayNum(year, 1, 1), 'Neujahr');
      add(dayNum(year, 1, 6), 'Heilige Drei Könige');
      add(E + 1, 'Ostermontag');
      add(dayNum(year, 5, 1), 'Staatsfeiertag');
      add(E + 39, 'Christi Himmelfahrt');
      add(E + 50, 'Pfingstmontag');
      add(E + 60, 'Fronleichnam');
      add(dayNum(year, 8, 15), 'Mariä Himmelfahrt');
      add(dayNum(year, 10, 26), 'Nationalfeiertag');
      add(dayNum(year, 11, 1), 'Allerheiligen');
      add(dayNum(year, 12, 8), 'Mariä Empfängnis');
      add(dayNum(year, 12, 25), 'Christtag');
      add(dayNum(year, 12, 26), 'Stefanitag');
    } else if (country === 'DE') {
      add(dayNum(year, 1, 1), 'Neujahr');
      add(E - 2, 'Karfreitag');
      add(E + 1, 'Ostermontag');
      add(dayNum(year, 5, 1), 'Tag der Arbeit');
      add(E + 39, 'Christi Himmelfahrt');
      add(E + 50, 'Pfingstmontag');
      add(dayNum(year, 10, 3), 'Tag der Deutschen Einheit');
      add(dayNum(year, 12, 25), '1. Weihnachtstag');
      add(dayNum(year, 12, 26), '2. Weihnachtstag');
    }
    return out;
  }

  /** Feiertage über mehrere Jahre plus zusätzliche freie Tage. */
  function holidayMap(fromDay, toDay, country, extra) {
    const map = new Map();
    for (let y = ymd(fromDay).y; y <= ymd(toDay).y; y++) holidays(y, country).forEach((v, k) => map.set(k, v));
    (extra || []).forEach(n => { if (isFinite(n)) map.set(n, 'Geschlossen'); });
    return map;
  }

  /**
   * Plant n Fraktionen ab start an den Wochentagen `weekdays` (Set 0..6), ohne Feiertage.
   */
  function plan(start, n, weekdays, hol) {
    const days = [];
    let cur = start, guard = 0;
    while (days.length < n && guard++ < 3650) {
      if (weekdays.has(weekday(cur)) && !hol.has(cur)) days.push(cur);
      cur++;
    }
    return days;
  }

  /**
   * Kompensation von Ausfalltagen unter Einhaltung der geplanten Gesamtzeit, soweit möglich.
   * opts: { planDays, missed: Set, weekdays: Set, hol: Map,
   *         allowSat, allowSun, allowHoliday, allowBid }
   * Ergebnis: { events: [{day, count, kind}], T, pairs, appended, compensated, firstDay, lastDay }
   *   kind: 'plan' | 'missed' | 'weekend' | 'holiday' | 'bid' | 'append'
   */
  function compensate(o) {
    const planDays = o.planDays;
    const planSet = new Set(planDays);
    const missedList = planDays.filter(d => o.missed.has(d));
    let need = missedList.length;
    const events = new Map(); // day → {count, kinds[]}
    const put = (day, count, kind) => {
      const e = events.get(day) || { day, count: 0, kinds: [] };
      e.count += count; e.kinds.push(kind); events.set(day, e);
    };
    planDays.forEach(d => (o.missed.has(d) ? put(d, 0, 'missed') : put(d, 1, 'plan')));
    const endDay = planDays[planDays.length - 1];
    let compensated = 0, pairs = 0, appended = 0;
    if (need > 0) {
      const first = missedList[0];
      for (let d = first + 1; d <= endDay && need > 0; d++) {
        if (o.missed.has(d)) continue;
        const wd = weekday(d);
        if (planSet.has(d)) {
          if (o.allowBid) { put(d, 1, 'bid'); pairs++; need--; compensated++; }
        } else {
          const isHol = o.hol.has(d);
          const ok = (wd === 5 && o.allowSat) || (wd === 6 && o.allowSun) || (isHol && wd < 5 && o.allowHoliday);
          if (ok) { put(d, 1, isHol && wd < 5 ? 'holiday' : 'weekend'); need--; compensated++; }
        }
      }
      let d = endDay + 1, guard = 0;
      while (need > 0 && guard++ < 3650) {
        if (o.weekdays.has(weekday(d)) && !o.hol.has(d) && !o.missed.has(d)) { put(d, 1, 'append'); need--; appended++; }
        d++;
      }
    }
    const list = Array.from(events.values()).sort((a, b) => a.day - b.day);
    const active = list.filter(e => e.count > 0);
    const firstDay = active.length ? active[0].day : planDays[0];
    const lastDay = active.length ? active[active.length - 1].day : endDay;
    return { events: list, T: lastDay - firstDay, pairs, appended, compensated, firstDay, lastDay };
  }

  /** Ohne Kompensation: ausgefallene Fraktionen werden am Ende angehängt. */
  function appendOnly(o) {
    return compensate(Object.assign({}, o, { allowSat: false, allowSun: false, allowHoliday: false, allowBid: false }));
  }

  return { DAY, dayNum, fromIso, parseDate, toIso, fmtDe, weekday, ymd, easter, holidays, holidayMap, plan, compensate, appendOnly };
});
