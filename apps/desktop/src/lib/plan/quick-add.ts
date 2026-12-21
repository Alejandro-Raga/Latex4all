/**
 * Quick add: a task typed the way it's said, its date and priority picked
 * out of the words.
 *
 *   "Revise the intro tomorrow !high #paper2"
 *     → title "Revise the intro #paper2", due tomorrow, high priority
 *
 * Dates: today, tomorrow, a weekday ("friday", "next friday"), "next week",
 * "in 3 days" / "in 2 weeks", "nov 20" / "20 november", 2026-11-20; with
 * "on", "by" or "due" before them or not. Spanish too: hoy, mañana, viernes.
 * Priority: !high !medium !low !urgent, or !!! !! !.
 * Time: 10:00, 10:00-11:30, 3pm, 9:30am, "at 10", "a las 10".
 */
import {
  clockTime,
  type Priority,
  type Repeat,
  timeText,
  today,
} from "./plan-file";
import { parseRule, ruleText } from "./repeat";

export interface QuickTask {
  title: string;
  due?: string;
  /** Its first day, when it lasts several ("13-16 dec"): due is its last. */
  start?: string;
  priority: Priority;
  repeat?: Repeat;
  /** "HH:MM" or "HH:MM-HH:MM". */
  time?: string;
}

/** "10", "10:30", "3pm", "9:30am": a clock time, or null. */
function clockOf(h: string, m?: string, half?: string): string | null {
  let hour = Number(h);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half.toLowerCase() === "pm" ? 12 : 0);
  }
  return clockTime(hour, m ?? "0");
}

const CLOCK = "(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?";
/** A time, or a span of time, with what may lead it ("at", "a las"). */
const TIME_PHRASE = new RegExp(
  `\\s(?:(?:at|@|a\\s+las?)\\s+)?${CLOCK}(?:\\s*(?:-|–|to|a)\\s*${CLOCK})?(?=\\s)`,
  "gi",
);

/**
 * The time in the words, taken out: written as a clock (10:00, 3pm), or a
 * bare hour after "a las" or "@" ("at 3 papers" and "de 2 autores" aren't
 * times, so a bare number elsewhere never is).
 */
function takeTime(rest: string): { rest: string; time?: string } {
  for (const m of rest.matchAll(TIME_PHRASE)) {
    const led = /^\s(?:@|a\s+las?)\s/i.test(m[0]);
    const clockLike = (min?: string, half?: string) => !!min || !!half;
    if (!led && !clockLike(m[2], m[3])) continue;
    const start = clockOf(m[1], m[2], m[3] ?? m[6]);
    if (!start) continue;
    const end = m[4] ? clockOf(m[4], m[5], m[6]) : null;
    // A span whose end isn't a time ("10:00-25:00"): not taken.
    if (m[4] && !end) continue;
    const at = m.index ?? 0;
    return {
      rest: `${rest.slice(0, at)} ${rest.slice(at + m[0].length)}`,
      time: timeText(start, end ?? undefined),
    };
  }
  return { rest };
}

/** "every week", "daily", "cada semana"…: how it repeats. */
const REPEATS: [RegExp, Repeat][] = [
  [/\s(?:every day|daily|cada d[ií]a|diario|diariamente)(?=\s)/i, "every day"],
  [
    /\s(?:every week|weekly|cada semana|semanal|semanalmente)(?=\s)/i,
    "every week",
  ],
  [
    /\s(?:every month|monthly|cada mes|mensual|mensualmente)(?=\s)/i,
    "every month",
  ],
  [
    /\s(?:every year|yearly|annually|cada a[ñn]o|anual|anualmente)(?=\s)/i,
    "every year",
  ],
];

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  sun: 0,
  domingo: 0,
  monday: 1,
  mon: 1,
  lunes: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  martes: 2,
  wednesday: 3,
  wed: 3,
  miercoles: 3,
  miércoles: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  jueves: 4,
  friday: 5,
  fri: 5,
  viernes: 5,
  saturday: 6,
  sat: 6,
  sabado: 6,
  sábado: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  ene: 0,
  enero: 0,
  feb: 1,
  february: 1,
  febrero: 1,
  mar: 2,
  march: 2,
  marzo: 2,
  apr: 3,
  april: 3,
  abr: 3,
  abril: 3,
  may: 4,
  mayo: 4,
  jun: 5,
  june: 5,
  junio: 5,
  jul: 6,
  july: 6,
  julio: 6,
  aug: 7,
  august: 7,
  ago: 7,
  agosto: 7,
  sep: 8,
  sept: 8,
  september: 8,
  septiembre: 8,
  oct: 9,
  october: 9,
  octubre: 9,
  nov: 10,
  november: 10,
  noviembre: 10,
  dec: 11,
  december: 11,
  dic: 11,
  diciembre: 11,
};

const PRIORITIES: Record<string, Priority> = {
  "!urgent": 4,
  "!highest": 4,
  "!high": 3,
  "!h": 3,
  "!!!": 3,
  "!medium": 2,
  "!med": 2,
  "!m": 2,
  "!!": 2,
  "!low": 1,
  "!l": 1,
  "!": 1,
};

const day = (d: Date, n: number) => {
  const next = new Date(d);
  next.setDate(next.getDate() + n);
  return next;
};

/** The next such month and day, this year or next. */
function monthDay(now: Date, month: number, date: number): Date | null {
  if (date < 1 || date > 31) return null;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let d = new Date(now.getFullYear(), month, date);
  if (d.getMonth() !== month) return null;
  if (d < start) d = new Date(now.getFullYear() + 1, month, date);
  return d;
}

const LEAD = "(?:(?:on|by|due|el|para)\\s+)?";

/** Date phrases, tried in order; each gives the date it names. */
const PHRASES: [RegExp, (m: RegExpExecArray, now: Date) => Date | null][] = [
  [/(\d{4})-(\d{2})-(\d{2})/, (m) => new Date(+m[1], +m[2] - 1, +m[3])],
  [/(?:today|tod|hoy)/, (_, now) => now],
  [/(?:tomorrow|tmr|tmrw|mañana|manana)/, (_, now) => day(now, 1)],
  [/next\s+week|la\s+semana\s+que\s+viene/, (_, now) => day(now, 7)],
  [
    /in\s+(\d+)\s+(days?|weeks?|días?|dias?|semanas?)/,
    (m, now) => day(now, +m[1] * (/^(week|semana)/.test(m[2]) ? 7 : 1)),
  ],
  [
    /(?:en\s+)?(\d+)\s+(días|dias|semanas)/,
    (m, now) => day(now, +m[1] * (m[2].startsWith("semana") ? 7 : 1)),
  ],
  [
    /(next\s+)?([a-záé]+)/,
    (m, now) => {
      const wd = WEEKDAYS[m[2]];
      if (wd === undefined) return null;
      const ahead = (wd - now.getDay() + 7) % 7;
      return day(now, (m[1] ? 7 : 0) + ahead);
    },
  ],
  [
    /([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?/,
    (m, now) =>
      MONTHS[m[1]] === undefined ? null : monthDay(now, MONTHS[m[1]], +m[2]),
  ],
  [
    /(\d{1,2})(?:st|nd|rd|th)?\s+(?:de\s+)?([a-z]+)/,
    // "3 may" reads as a verb as often as a date: May goes first ("may 3").
    (m, now) =>
      MONTHS[m[2]] === undefined || m[2] === "may"
        ? null
        : monthDay(now, MONTHS[m[2]], +m[1]),
  ],
];

/** A phrase that is a date and nothing else ("dec 13", "friday"), or null. */
function singleDate(text: string, now: Date): Date | null {
  for (const [pattern, toDate] of PHRASES) {
    const m = new RegExp(`^${pattern.source}$`, "i").exec(text.trim());
    const date = m ? toDate(m, now) : null;
    if (date) return date;
  }
  return null;
}

const TO = "(?:\\s*[-–]\\s*|\\s+(?:to|al?|hasta(?:\\s+el)?)\\s+)";
/** "13-16 dec", "del 13 al 16 de diciembre": days of one month. */
const DAYS_MONTH = new RegExp(
  `\\s(?:from\\s+|del?\\s+|desde\\s+(?:el\\s+)?)?(\\d{1,2})${TO}(\\d{1,2})\\s+(?:de\\s+)?([a-z]+)\\.?(?=\\s)`,
  "gi",
);
/** "dec 13-16", "from dec 13 to 16": a month, then its days. */
const MONTH_DAYS = new RegExp(
  `\\s(?:from\\s+)?([a-z]+)\\.?\\s+(\\d{1,2})${TO}(\\d{1,2})(?=\\s)`,
  "gi",
);
/** "from dec 30 to jan 2", "del 30 de noviembre al 2 de diciembre". */
const FROM = /\s(?:from|desde(?:\s+el)?|del?)\s/gi;
const TO_WORD = /^(?:to|until|till|hasta|al?|-|–)$/i;

/**
 * Days of a month, as a span: the next time they come, the end in the
 * start's year; null if they aren't days of it.
 */
function monthSpan(
  now: Date,
  month: number | undefined,
  first: number,
  last: number,
): [Date, Date] | null {
  if (month === undefined || last <= first) return null;
  const start = monthDay(now, month, first);
  if (!start) return null;
  const end = new Date(start.getFullYear(), month, last);
  return end.getMonth() === month ? [start, end] : null;
}

/** A span of days in the words, taken out: its first and last day. */
function takeSpan(
  words: string,
  now: Date,
): { rest: string; start: string; due: string } | null {
  // One space between words: phrases are measured in them.
  const rest = words.replace(/\s+/g, " ");
  const lower = rest.toLowerCase();
  const cut = (at: number, length: number, span: [Date, Date]) => ({
    rest: `${rest.slice(0, at)} ${rest.slice(at + length)}`,
    start: today(span[0]),
    due: today(span[1]),
  });
  for (const m of lower.matchAll(DAYS_MONTH)) {
    const span = monthSpan(now, MONTHS[m[3]], +m[1], +m[2]);
    if (span) return cut(m.index ?? 0, m[0].length, span);
  }
  for (const m of lower.matchAll(MONTH_DAYS)) {
    const span = monthSpan(now, MONTHS[m[1]], +m[2], +m[3]);
    if (span) return cut(m.index ?? 0, m[0].length, span);
  }
  // A date to a date: each up to four words, the shortest that read.
  for (const m of lower.matchAll(FROM)) {
    const at = m.index ?? 0;
    const words = lower.slice(at + m[0].length).split(" ");
    for (let a = 1; a <= 4 && a < words.length; a++) {
      if (!TO_WORD.test(words[a])) continue;
      const start = singleDate(words.slice(0, a).join(" "), now);
      if (!start) continue;
      for (let b = 1; b <= 4 && a + 1 + b <= words.length; b++) {
        // The end's next time after the start: "monday to friday" that
        // week, "dec 30 to jan 2" in the next year.
        const end = singleDate(words.slice(a + 1, a + 1 + b).join(" "), start);
        if (!end || end <= start) continue;
        const phrase = `${m[0]}${words.slice(0, a + 1 + b).join(" ")}`;
        return cut(at, phrase.length, [start, end]);
      }
    }
  }
  return null;
}

export function parseQuickAdd(text: string, now = new Date()): QuickTask {
  let rest = ` ${text.trim()} `;
  const timed = takeTime(rest);
  rest = timed.rest;
  const time = timed.time;
  let priority: Priority = 0;
  rest = rest.replace(/\s(!+[a-z]*)(?=\s)/gi, (all, mark: string) => {
    const p = PRIORITIES[mark.toLowerCase()];
    if (p === undefined) return all;
    priority = Math.max(priority, p) as Priority;
    return " ";
  });

  let repeat: Repeat | undefined;
  // "every 2 weeks", "every week on mon, fri": a rule of its own.
  const ruled =
    /\s(every\s+(?:\d+\s+)?(?:day|week|month|year)s?(?:\s+on\s+(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*(?:\s*,\s*|\s+and\s+|\s+)?)+)?)(?=\s)/i.exec(
      rest,
    );
  const rule = ruled ? parseRule(ruled[1].replace(/\s+and\s+/gi, ", ")) : null;
  if (ruled && rule && (rule.every > 1 || rule.days)) {
    repeat = ruleText(rule);
    rest = rest.replace(ruled[0], " ");
  }
  if (
    !repeat &&
    /\s(?:weekdays|every weekday|entre semana|días laborables)(?=\s)/i.test(
      rest,
    )
  ) {
    repeat = "every week on Monday, Tuesday, Wednesday, Thursday, Friday";
    rest = rest.replace(
      /\s(?:weekdays|every weekday|entre semana|días laborables)(?=\s)/i,
      " ",
    );
  }
  for (const [re, r] of REPEATS) {
    if (repeat) break;
    if (re.test(rest)) {
      repeat = r;
      rest = rest.replace(re, " ");
      break;
    }
  }

  let due: string | undefined;
  let start: string | undefined;
  const span = takeSpan(rest, now);
  if (span) {
    rest = span.rest;
    start = span.start;
    due = span.due;
  }
  const lower = rest.toLowerCase();
  search: for (const [pattern, toDate] of PHRASES) {
    const re = new RegExp(`\\s${LEAD}${pattern.source}(?=\\s)`, "gi");
    for (const m of due ? [] : lower.matchAll(re)) {
      // The phrase's own groups, the lead-in skipped.
      const inner = new RegExp(`^${pattern.source}$`, "i").exec(
        m[0].trim().replace(new RegExp(`^${LEAD}`, "i"), ""),
      );
      const date = inner ? toDate(inner, now) : null;
      if (!date) continue;
      due = today(date);
      const at = m.index ?? 0;
      rest = rest.slice(0, at) + rest.slice(at + m[0].length);
      break search;
    }
  }
  // Repeating with no date: from today. (A time with no date is left
  // undated here: the list it's added to may have a day of its own.)
  if (repeat && !due) due = today(now);
  return {
    title: rest.replace(/\s+/g, " ").trim(),
    due,
    ...(start ? { start } : {}),
    priority,
    ...(repeat ? { repeat } : {}),
    ...(time ? { time } : {}),
  };
}
