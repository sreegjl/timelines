export const daysInMonth = (year, month) => {
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return monthDays[month - 1] || 0;
};

const precisionFromValue = (value) => {
  if (!Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return "year";
  const scaled = value * 12;
  const isMonthGrid = Math.abs(scaled - Math.round(scaled)) < 1e-6;
  return isMonthGrid ? "month" : "day";
};

const dateToFractionalYear = (date) => {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return year + (month - 1) / 12 + (day - 1) / (daysInMonth(year, month) * 12);
};

// current date as a fractional year on the same day grid as parseTimelineInput
export const todayFractionalYear = () => dateToFractionalYear(new Date());

// Format is a display + input lens only; stored labels stay canonical ISO.
let activeDateFormat = "MDY"; // "MDY" | "DMY" | "ISO"
export const setActiveDateFormat = (fmt) => {
  activeDateFormat = fmt === "DMY" || fmt === "ISO" ? fmt : "MDY";
};
export const getActiveDateFormat = () => activeDateFormat;

// Time-of-day is metadata alongside a day-precision date, not part of the sortable value.
let activeTimeFormat = "12"; // "12" | "24"
export const setActiveTimeFormat = (fmt) => {
  activeTimeFormat = fmt === "24" ? "24" : "12";
};
export const getActiveTimeFormat = () => activeTimeFormat;

// Stored values stay on the continuous axis, which has a year 0. Historical numbering
// has none (1 BCE is followed by 1 CE), so only typed and displayed years shift by one.
let activeNoYearZero = false;
export const setActiveNoYearZero = (on) => {
  activeNoYearZero = on === true;
};
export const getActiveNoYearZero = () => activeNoYearZero;

// Which side of the year each era label sits on, e.g. "AD 500" but "500 BC"
let activeEraPrefix = { neg: false, pos: false };
export const setActiveEraPrefix = (neg, pos) => {
  activeEraPrefix = { neg: neg === true, pos: pos === true };
};
export const withEraLabel = (text, label, isNegative) => {
  if (!label) return `${text}`;
  const before = isNegative ? activeEraPrefix.neg : activeEraPrefix.pos;
  return before ? `${label} ${text}` : `${text} ${label}`;
};

const cleanYear = (n) => Math.round(n * 1e9) / 1e9;
export const axisToDisplayYear = (value, noYearZero = activeNoYearZero) =>
  noYearZero && value < 1 ? cleanYear(value - 1) : value;
export const displayToAxisYear = (year, noYearZero = activeNoYearZero) => {
  if (!noYearZero || year >= 1) return year;
  return year < 0 ? cleanYear(year + 1) : NaN;
};
export const formatYearForInput = (value, noYearZero = activeNoYearZero) =>
  Number.isFinite(value) ? String(axisToDisplayYear(value, noYearZero)) : "";

export const isValidTimeOfDay =(time) => typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

export const formatTimeOfDay = (time, fmt = activeTimeFormat) => {
  if (!isValidTimeOfDay(time)) return null;
  const [h, m] = time.split(":").map(Number);
  if (fmt === "24") return `${pad2(h)}:${pad2(m)}`;
  const period = h < 12 ? "AM" : "PM";
  const h12 = h % 12 || 12;
  return `${h12}:${pad2(m)} ${period}`;
};

// Read-only "date, time" combo for cards/tooltips/sidebar rows that show one string.
export const displayDateTimeLabel = (label, time) => {
  const dateText = displayDateLabel(label);
  const timeText = formatTimeOfDay(time);
  if (!timeText) return dateText;
  return dateText ? `${dateText}, ${timeText}` : timeText;
};

const pad2 = (n) => String(n).padStart(2, "0");
const pad4 = (n) => (Number.isFinite(n) && n >= 0 && n < 1000 ? String(n).padStart(4, "0") : `${n}`);
// "1/1/24" is 2024 shorthand, but a written-out "0024" stays year 24.
const normalizeYear = (raw) => {
  const y = Number(raw);
  if (!Number.isFinite(y)) return NaN;
  return String(raw).trim().length <= 2 && y >= 0 && y <= 99 ? y + 2000 : y;
};

// Canonical ISO stored label; year precision needs no label.
const canonicalDateLabel = (year, month, day, precision) => {
  if (precision === "year") return null;
  if (precision === "month") return `${pad4(year)}-${pad2(month)}`;
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
};

export const formatCalendarDate = (year, month, day, precision, fmt = activeDateFormat) => {
  if (precision === "year") return `${year}`;
  if (precision === "month") return fmt === "ISO" ? `${pad4(year)}-${pad2(month)}` : `${pad2(month)}/${pad4(year)}`;
  if (fmt === "ISO") return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
  if (fmt === "DMY") return `${pad2(day)}/${pad2(month)}/${pad4(year)}`;
  return `${pad2(month)}/${pad2(day)}/${pad4(year)}`;
};

const buildCalendarDate = (year, month, day, precision) => {
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (month < 1 || month > 12) return null;
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) return null;
  return {
    value: year + (month - 1) / 12 + (day - 1) / (maxDay * 12),
    precision,
    label: canonicalDateLabel(year, month, day, precision),
    year,
    month,
    day,
  };
};

// ISO (dash) is auto-detected regardless of format; slash order follows the format.
const parseCalendarDate = (raw, fmt = activeDateFormat) => {
  const iso = /^(\d{1,4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(raw);
  if (iso) {
    const hasDay = iso[3] !== undefined;
    return buildCalendarDate(Number(iso[1]), Number(iso[2]), hasDay ? Number(iso[3]) : 1, hasDay ? "day" : "month");
  }
  // a leading 4-digit year can only be year-first, whatever the active format
  const ymd = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(raw);
  if (ymd) return buildCalendarDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]), "day");
  if (raw.includes("/")) {
    const parts = raw.split("/").map((p) => p.trim());
    if (parts.length === 2) {
      return buildCalendarDate(normalizeYear(parts[1]), Number(parts[0]), 1, "month");
    }
    if (parts.length === 3) {
      const [a, b, c] = parts;
      return fmt === "DMY"
        ? buildCalendarDate(normalizeYear(c), Number(b), Number(a), "day")
        : buildCalendarDate(normalizeYear(c), Number(a), Number(b), "day");
    }
  }
  return null;
};

const MONTH_NAMES = [
  ["january", "jan"], ["february", "feb"], ["march", "mar"], ["april", "apr"],
  ["may"], ["june", "jun"], ["july", "jul"], ["august", "aug"],
  ["september", "sep", "sept"], ["october", "oct"], ["november", "nov"], ["december", "dec"],
];
const WEEKDAY_RE = /^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day|sday|nesday|rsday|urday)?$/;
const FILLER_WORDS = new Set(["of", "the", "de", "on"]);
const BCE_WORDS = new Set(["bc", "bce", "b.c.", "b.c.e."]);
const CE_WORDS = new Set(["ad", "ce", "a.d.", "c.e."]);

let monthLookup = null;
// English plus the app's other UI languages, so "3 augustus 1992", "3 de agosto de 1992" and "3 août 1992" work too
const getMonthLookup = () => {
  if (monthLookup) return monthLookup;
  monthLookup = new Map();
  MONTH_NAMES.forEach((names, i) => names.forEach((n) => monthLookup.set(n, i + 1)));
  const conflicts = new Set();
  for (const locale of ["nl", "pt-BR", "fr"]) {
    for (const style of ["long", "short"]) {
      const fmt = new Intl.DateTimeFormat(locale, { month: style });
      for (let m = 1; m <= 12; m += 1) {
        const name = fmt.format(new Date(2000, m - 1, 15)).toLowerCase().replace(/\.$/, "");
        const existing = monthLookup.get(name);
        if (existing !== undefined && existing !== m) conflicts.add(name);
        else monthLookup.set(name, m);
      }
    }
  }
  conflicts.forEach((n) => monthLookup.delete(n));
  return monthLookup;
};

// Wikipedia-style "3 August 1992" or "August 3, 1992"; years are typed (display) years
const parseWrittenDate = (raw) => {
  const text = raw
    .toLowerCase()
    .replace(/[\u00a0\u2009\u202f]/g, " ")
    .trim();

  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{3,4})$/.exec(text);
  if (dotted) return { year: Number(dotted[3]), month: Number(dotted[2]), day: Number(dotted[1]) };

  const tokens = text
    .replace(/,/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => (/^\p{L}+\.$/u.test(tok) ? tok.slice(0, -1) : tok));

  let era = 0;
  const nums = [];
  const order = [];
  let month = null;
  const months = getMonthLookup();
  for (const tok of tokens) {
    if (FILLER_WORDS.has(tok) || WEEKDAY_RE.test(tok)) continue;
    if (BCE_WORDS.has(tok)) { if (era) return null; era = -1; continue; }
    if (CE_WORDS.has(tok)) { if (era) return null; era = 1; continue; }
    // French and Portuguese only use an ordinal for the first of the month
    const num = /^(\d+)(st|nd|rd|th)?$/.exec(tok) ?? /^(1)(er|\.?[º°])$/.exec(tok);
    if (num) { nums.push({ value: Number(num[1]), ordinal: !!num[2], digits: num[1].length }); order.push("n"); continue; }
    if (months.has(tok)) { if (month !== null) return null; month = months.get(tok); order.push("m"); continue; }
    return null;
  }

  if (month === null) {
    // a lone year only counts as a written date when it carries an era marker
    if (nums.length !== 1 || !era || nums[0].ordinal) return null;
    return { year: era * nums[0].value };
  }
  if (era === -1) return null; // calendar labels can't hold BCE years
  const shape = order.join("");
  let day;
  let year;
  if (shape === "mn") [year] = nums;
  else if (shape === "nmn" || shape === "mnn") [day, year] = nums;
  else return null;
  if (shape === "nmn" && nums[0].digits >= 3 && nums[1].digits <= 2) [year, day] = nums;
  if (year.ordinal || (day && day.digits > 2)) return null;
  // "August 31" or "3 Aug 92" could be a day or a short year, so short years need an era marker
  if (year.digits <= 2 && !era) return null;
  return day ? { year: year.value, month, day: day.value } : { year: year.value, month };
};

const parseWrittenInput = (raw) => {
  const stamp = /^(\d{4}-\d{2}-\d{2})[t ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(z|[+-]\d{2}:?\d{2})?$/i.exec(raw.trim());
  if (stamp) return parseCalendarDate(stamp[1]);
  const written = parseWrittenDate(raw);
  if (!written) return null;
  if (written.month === undefined) return written;
  return buildCalendarDate(written.year, written.month, written.day ?? 1, written.day === undefined ? "month" : "day");
};

const DATE_KEYWORD_RE = /^(current|current-month|current-year|today|now)$/i;

export const parseDateKeyword = (raw) => {
  if (typeof raw !== "string" || !DATE_KEYWORD_RE.test(raw.trim())) return null;
  const kw = raw.trim().toLowerCase();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  if (kw === "current-year") return { value: year, precision: "year" };
  if (kw === "current-month") return { value: year + (month - 1) / 12, precision: "month" };
  return {
    value: year + (month - 1) / 12 + (day - 1) / (daysInMonth(year, month) * 12),
    precision: "day",
  };
};

const DYNAMIC_LABEL_NAMES = {
  current: "Today",
  today: "Today",
  now: "Today",
  "current-month": "This month",
  "current-year": "This year",
};

// Read-only display: keywords -> "This year (2026)", fixed dates -> active format.
export const displayDateLabel = (label) => {
  if (typeof label !== "string") return label ?? null;
  const kw = parseDateKeyword(label);
  if (kw !== null) {
    const { year, month, day } = fractionalYearToDate(kw.value);
    const resolved = formatCalendarDate(year, month, day, kw.precision);
    return `${DYNAMIC_LABEL_NAMES[label.trim().toLowerCase()] || "Today"} (${resolved})`;
  }
  const cal = parseCalendarDate(label);
  if (cal) return formatCalendarDate(cal.year, cal.month, cal.day, cal.precision);
  return label;
};

// Editable-field form: keywords stay literal so they can be re-typed.
export const formatDateForInput = (label) => {
  if (typeof label !== "string" || !label.trim()) return "";
  if (parseDateKeyword(label) !== null) return label.trim().toLowerCase();
  const cal = parseCalendarDate(label);
  if (cal) return formatCalendarDate(cal.year, cal.month, cal.day, cal.precision);
  return label;
};

// Legacy slash labels were always MM/DD/YYYY; upgrade to ISO regardless of active format.
export const normalizeLegacyDateLabel = (label) => {
  if (typeof label !== "string" || !label.includes("/")) return label;
  const cal = parseCalendarDate(label, "MDY");
  return cal ? cal.label : label;
};

// fmt overrides the active slash order, e.g. when importing files written elsewhere.
// Typed numbers are historical years under noYearZero; raw numbers are already axis values.
export const parseTimelineInput = (value, fmt = activeDateFormat, noYearZero = activeNoYearZero) => {
  if (value === null || value === undefined) {
    return { value: null, label: null, precision: null };
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return { value, label: null, precision: precisionFromValue(value) };
  }

  const raw = String(value).trim();
  if (!raw) return { value: null, label: null, precision: null };

  // dynamic keywords stay labels so they re-resolve to the current date on every load
  const keyword = parseDateKeyword(raw);
  if (keyword !== null) {
    return { value: keyword.value, label: raw.trim().toLowerCase(), precision: keyword.precision };
  }

  const cal = parseCalendarDate(raw, fmt);
  if (cal) {
    return { value: cal.value, label: cal.label, precision: cal.precision };
  }

  const written = parseWrittenInput(raw);
  if (written?.label) return { value: written.value, label: written.label, precision: written.precision };
  if (written) {
    const year = displayToAxisYear(written.year, noYearZero);
    if (Number.isFinite(year)) return { value: year, label: null, precision: "year" };
  }

  const num = displayToAxisYear(Number(raw), noYearZero);
  return Number.isFinite(num)
    ? { value: num, label: null, precision: precisionFromValue(num) }
    : { value: null, label: null, precision: null };
};

// Dynamic labels re-resolve; the stored number is from the last save
export const resolveLabeledDate = (value, label) => {
  if (typeof label === "string" && label.trim()) {
    const parsed = parseTimelineInput(label, undefined, false);
    if (Number.isFinite(parsed.value)) return parsed.value;
  }
  return value;
};

export const snapToMonthGrid = (value) => {
  if (!Number.isFinite(value)) return value;
  return Math.round(value * 12) / 12;
};

export const fractionalYearToDate = (value) => {
  const yearInt = Math.floor(value);
  const fraction = Math.max(0, value - yearInt);
  const monthIndex = Math.min(11, Math.floor(fraction * 12 + 1e-9));
  const month = monthIndex + 1;
  const monthFraction = Math.max(0, fraction * 12 - monthIndex);
  const days = daysInMonth(yearInt, month);
  const day = Math.min(days, Math.max(1, Math.floor(monthFraction * days + 1e-9) + 1));
  return { year: yearInt, month, day };
};

const plural = (n, unit) => `${n.toLocaleString()} ${unit}${n === 1 ? "" : "s"}`;

// Proleptic Gregorian day number, valid for negative years unlike the Date object
const daysFromCivil = (year, month, day) => {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
};

// Advance a date by whole months, clamping to the target month's length
const addMonths = (date, count) => {
  const total = date.year * 12 + (date.month - 1) + count;
  const year = Math.floor(total / 12);
  const month = total - year * 12 + 1;
  return { year, month, day: Math.min(date.day, daysInMonth(year, month)) };
};

// A custom unit is written verbatim, since "Ma" and "kyr" have no sensible plural
const withUnit = (n, unit) => (unit ? `${n.toLocaleString()} ${unit}` : plural(n, "yr"));

// How long a span or era lasts, e.g. "4 yrs, 4 mos, 26 days", "1,550 yrs", or "2.3 Ma"
export const formatDuration = (start, end, useCalendar = false, hideDecimals = false, unit = "") => {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const gap = end - start;
  if (gap < 0) return null;
  const unitLabel = typeof unit === "string" ? unit.trim() : "";

  if (!useCalendar) {
    // Year-only timelines have no meaningful months or days to break out
    const years = hideDecimals ? Math.round(gap) : Math.round(gap * 100) / 100;
    return withUnit(years, unitLabel);
  }

  const from = fractionalYearToDate(start);
  const to = fractionalYearToDate(end);
  // Count whole months first, then the leftover days, so month lengths never skew the result
  let months = (to.year - from.year) * 12 + (to.month - from.month);
  if (to.day < from.day) months -= 1;
  if (months < 0) months = 0;
  const anchor = addMonths(from, months);
  const days = daysFromCivil(to.year, to.month, to.day) - daysFromCivil(anchor.year, anchor.month, anchor.day);

  const parts = [];
  const years = Math.floor(months / 12);
  if (years) parts.push(plural(years, "yr"));
  if (months - years * 12) parts.push(plural(months - years * 12, "mo"));
  if (days) parts.push(plural(days, "day"));
  return parts.length ? parts.join(", ") : "0 days";
};

export const formatTimeSince = (date, useCalendar = false, hideDecimals = false, unit = "") => {
  if (!Number.isFinite(date)) return null;
  const now = todayFractionalYear();
  const future = date > now;
  const time = future
    ? formatDuration(now, date, useCalendar, hideDecimals, unit)
    : formatDuration(date, now, useCalendar, hideDecimals, unit);
  return time ? { time, future, isToday: time === "0 days" } : null;
};

export const snapToDayGrid = (value) => {
  if (!Number.isFinite(value)) return value;
  const yearInt = Math.floor(value);
  const fraction = Math.max(0, value - yearInt);
  const monthIndex = Math.min(11, Math.floor(fraction * 12 + 1e-9));
  const month = monthIndex + 1;
  const monthFraction = Math.max(0, fraction * 12 - monthIndex);
  const days = daysInMonth(yearInt, month);
  const day = Math.min(days, Math.max(1, Math.round(monthFraction * days + 0.5 - 1e-9) + 1));
  return yearInt + (month - 1) / 12 + (day - 1) / (days * 12);
};
