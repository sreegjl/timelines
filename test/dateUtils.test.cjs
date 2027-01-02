const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const load = () => import(pathToFileUrl(path.join(__dirname, "..", "src", "utils", "dateUtils.js")));
const pathToFileUrl = (p) => require("node:url").pathToFileURL(p).href;

test("parseTimelineInput resolves 'today' to the current date and keeps the label", async () => {
  const { parseTimelineInput, todayFractionalYear, fractionalYearToDate } = await load();
  const parsed = parseTimelineInput("Today");
  assert.strictEqual(parsed.label, "today");
  assert.strictEqual(parsed.precision, "day");
  assert.strictEqual(parsed.value, todayFractionalYear());

  const now = new Date();
  const { year, month, day } = fractionalYearToDate(parsed.value);
  assert.strictEqual(year, now.getFullYear());
  assert.strictEqual(month, now.getMonth() + 1);
  assert.strictEqual(day, now.getDate());
});

test("parseTimelineInput resolves current / current-month / current-year at the right precision", async () => {
  const { parseTimelineInput, todayFractionalYear } = await load();
  const now = new Date();

  const current = parseTimelineInput("Current");
  assert.strictEqual(current.label, "current");
  assert.strictEqual(current.precision, "day");
  assert.strictEqual(current.value, todayFractionalYear());

  const month = parseTimelineInput("current-month");
  assert.strictEqual(month.label, "current-month");
  assert.strictEqual(month.precision, "month");
  assert.strictEqual(month.value, now.getFullYear() + now.getMonth() / 12);

  const year = parseTimelineInput("current-year");
  assert.strictEqual(year.label, "current-year");
  assert.strictEqual(year.precision, "year");
  assert.strictEqual(year.value, now.getFullYear());

  // today / now stay as day-precision aliases for backward compatibility
  assert.strictEqual(parseTimelineInput("today").value, todayFractionalYear());
  assert.strictEqual(parseTimelineInput("now").precision, "day");

  // offsets and yesterday/tomorrow are no longer keywords
  assert.strictEqual(parseTimelineInput("today-30d").value, null);
  assert.strictEqual(parseTimelineInput("yesterday").value, null);
});

test("displayDateLabel expands dynamic labels by precision (default MDY)", async () => {
  const { displayDateLabel, setActiveDateFormat } = await load();
  setActiveDateFormat("MDY");
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  assert.strictEqual(displayDateLabel("current"), `Today (${mm}/${dd}/${yyyy})`);
  assert.strictEqual(displayDateLabel("current-month"), `This month (${mm}/${yyyy})`);
  assert.strictEqual(displayDateLabel("current-year"), `This year (${yyyy})`);
  assert.strictEqual(displayDateLabel("today"), `Today (${mm}/${dd}/${yyyy})`);
  assert.strictEqual(displayDateLabel(null), null);
  assert.strictEqual(displayDateLabel(undefined), null);
});

test("parseTimelineInput stores canonical ISO labels and respects the active format order", async () => {
  const { parseTimelineInput, setActiveDateFormat } = await load();

  setActiveDateFormat("MDY");
  const mdy = parseTimelineInput("3/4/2020");
  assert.strictEqual(mdy.value, 2020 + 2 / 12 + 3 / (31 * 12)); // March 4
  assert.strictEqual(mdy.label, "2020-03-04");
  assert.strictEqual(mdy.precision, "day");

  setActiveDateFormat("DMY");
  const dmy = parseTimelineInput("3/4/2020"); // day 3, month 4 => April 3
  assert.strictEqual(dmy.label, "2020-04-03");

  // ISO input is auto-detected regardless of the active format
  const iso = parseTimelineInput("2020-03-04");
  assert.strictEqual(iso.label, "2020-03-04");
  assert.strictEqual(iso.precision, "day");

  setActiveDateFormat("MDY");
});

test("format is a display lens: canonical labels render per active format, value unchanged", async () => {
  const { displayDateLabel, formatDateForInput, setActiveDateFormat } = await load();
  const iso = "2020-03-04";

  setActiveDateFormat("MDY");
  assert.strictEqual(displayDateLabel(iso), "03/04/2020");
  assert.strictEqual(formatDateForInput(iso), "03/04/2020");

  setActiveDateFormat("DMY");
  assert.strictEqual(displayDateLabel(iso), "04/03/2020");

  setActiveDateFormat("ISO");
  assert.strictEqual(displayDateLabel(iso), "2020-03-04");
  assert.strictEqual(formatDateForInput("current"), "current"); // keywords stay literal

  setActiveDateFormat("MDY");
});

test("normalizeLegacyDateLabel upgrades old MM/DD/YYYY labels to ISO, leaves the rest", async () => {
  const { normalizeLegacyDateLabel, setActiveDateFormat } = await load();
  // Always parses slash labels as MDY, independent of the active format.
  setActiveDateFormat("DMY");
  assert.strictEqual(normalizeLegacyDateLabel("03/04/2020"), "2020-03-04"); // March 4, not April 3
  assert.strictEqual(normalizeLegacyDateLabel("07/2020"), "2020-07");
  // ISO, keywords, and non-dates pass through untouched.
  assert.strictEqual(normalizeLegacyDateLabel("2020-03-04"), "2020-03-04");
  assert.strictEqual(normalizeLegacyDateLabel("current"), "current");
  assert.strictEqual(normalizeLegacyDateLabel(undefined), undefined);
  setActiveDateFormat("MDY");
});

test("parseTimelineInput still parses plain and calendar dates", async () => {
  const { parseTimelineInput } = await load();
  assert.strictEqual(parseTimelineInput("1990").value, 1990);
  assert.strictEqual(parseTimelineInput("7/1/2020").value, 2020.5);
  assert.strictEqual(parseTimelineInput("someday").value, null);
});

test("written-out years under 1000 stay literal; only 1-2 digit years are 2000s shorthand", async () => {
  const { parseTimelineInput, setActiveDateFormat } = await load();
  setActiveDateFormat("MDY");

  assert.strictEqual(parseTimelineInput("1/1/0004").label, "0004-01-01");
  assert.strictEqual(parseTimelineInput("1/1/004").label, "0004-01-01");
  assert.strictEqual(parseTimelineInput("1/1/1004").label, "1004-01-01");
  assert.strictEqual(parseTimelineInput("01/0004").label, "0004-01");
  assert.strictEqual(parseTimelineInput("0004-01-01").label, "0004-01-01");
  assert.strictEqual(parseTimelineInput("4-1-1").label, "0004-01-01");
  assert.strictEqual(parseTimelineInput("0004").value, 4);
  assert.strictEqual(parseTimelineInput("1/1/0004").value, 4);

  assert.strictEqual(parseTimelineInput("1/1/04").label, "2004-01-01");
  assert.strictEqual(parseTimelineInput("1/1/4").label, "2004-01-01");

  setActiveDateFormat("DMY");
  assert.strictEqual(parseTimelineInput("1/1/0004").label, "0004-01-01");
  setActiveDateFormat("MDY");
});

test("low years round-trip through the input field without jumping to the 2000s", async () => {
  const { parseTimelineInput, formatDateForInput, displayDateLabel, setActiveDateFormat } = await load();

  for (const fmt of ["MDY", "DMY", "ISO"]) {
    setActiveDateFormat(fmt);
    const first = parseTimelineInput("1/1/0004");
    const shown = formatDateForInput(first.label);
    assert.strictEqual(parseTimelineInput(shown).label, first.label, `${fmt} day round-trip`);

    const month = parseTimelineInput("01/0004");
    const shownMonth = formatDateForInput(month.label);
    assert.strictEqual(parseTimelineInput(shownMonth).label, month.label, `${fmt} month round-trip`);
  }

  setActiveDateFormat("MDY");
  assert.strictEqual(formatDateForInput("0004-01-01"), "01/01/0004");
  assert.strictEqual(displayDateLabel("0004-01-01"), "01/01/0004");
  setActiveDateFormat("ISO");
  assert.strictEqual(displayDateLabel("0004-01-01"), "0004-01-01");
  setActiveDateFormat("MDY");
});

test("resolveLabeledDate re-resolves dynamic labels instead of the stale stored value", async () => {
  const { resolveLabeledDate, todayFractionalYear } = await load();
  const savedLastYear = todayFractionalYear() - 1;
  assert.strictEqual(resolveLabeledDate(savedLastYear, "current"), todayFractionalYear());
  assert.strictEqual(resolveLabeledDate(2020.5, "2020-07-01"), resolveLabeledDate(0, "2020-07-01"));
  assert.strictEqual(resolveLabeledDate(-323, undefined), -323);
  assert.strictEqual(resolveLabeledDate(-323, ""), -323);
});

test("noYearZero: typed historical years map onto the axis without a year 0", async () => {
  const { parseTimelineInput, axisToDisplayYear, formatYearForInput } = await load();
  assert.strictEqual(parseTimelineInput("-3", undefined, true).value, -2);
  assert.strictEqual(parseTimelineInput("-1", undefined, true).value, 0);
  assert.strictEqual(parseTimelineInput("3", undefined, true).value, 3);
  assert.strictEqual(parseTimelineInput("0", undefined, true).value, null);
  // stored numbers are axis values already
  assert.strictEqual(parseTimelineInput(-3, undefined, true).value, -3);
  assert.strictEqual(axisToDisplayYear(0, true), -1);
  assert.strictEqual(axisToDisplayYear(1, true), 1);
  assert.strictEqual(formatYearForInput(-2, true), "-3");
  assert.strictEqual(formatYearForInput(-2, false), "-2");
});

test("noYearZero: 3 BCE to 3 CE lasts 5 years (issue #80)", async () => {
  const { parseTimelineInput, formatDuration } = await load();
  const start = parseTimelineInput("-3", undefined, true).value;
  const end = parseTimelineInput("3", undefined, true).value;
  assert.strictEqual(formatDuration(start, end), "5 yrs");
  assert.strictEqual(formatDuration(-3, 3), "6 yrs");
});

test("a custom duration unit doesn't rename calendar years (issue #98)", async () => {
  const { parseTimelineInput, formatDuration } = await load();
  const start = parseTimelineInput("03/02/2025", "DMY").value;
  const end = parseTimelineInput("29/12/2026", "DMY").value;
  assert.strictEqual(formatDuration(start, end, true, false, "day"), "1 yr, 10 mos, 26 days");
  assert.strictEqual(formatDuration(0, 2.3, false, false, "Ma"), "2.3 Ma");
});

test("parseTimelineInput reads written-out dates in any order", async () => {
  const { parseTimelineInput } = await load();
  for (const raw of ["3 August 1992", "August 3, 1992", "Aug. 3rd 1992", "Monday, 3 August 1992",
    "3rd of August, 1992", "1992 August 3", "3 augustus 1992", "3 de agosto de 1992", "3 août 1992",
    "03.08.1992", "1992/08/03", "1992-08-03T10:00:00Z"]) {
    const parsed = parseTimelineInput(raw, "MDY");
    assert.strictEqual(parsed.label, "1992-08-03", raw);
    assert.strictEqual(parsed.precision, "day", raw);
  }
  assert.strictEqual(parseTimelineInput("August 1992").label, "1992-08");
  assert.strictEqual(parseTimelineInput("August 1992").precision, "month");
});

test("parseTimelineInput reads the French and Portuguese first of the month", async () => {
  const { parseTimelineInput } = await load();
  for (const raw of ["1er janvier 1992", "1er janv. 1992", "1º de janeiro de 1992", "1.º de janeiro de 1992",
    "1° de janeiro de 1992"]) {
    const parsed = parseTimelineInput(raw);
    assert.strictEqual(parsed.label, "1992-01-01", raw);
    assert.strictEqual(parsed.precision, "day", raw);
  }
  for (const raw of ["1er", "1º lugar", "1er arrondissement", "1º de maio", "1º BC", "2er janvier 1992", "21° janvier 1992"]) {
    assert.strictEqual(parseTimelineInput(raw).value, null, raw);
  }
});

test("parseTimelineInput reads accented month abbreviations with a period", async () => {
  const { parseTimelineInput } = await load();
  assert.strictEqual(parseTimelineInput("15 févr. 1992").label, "1992-02-15");
  assert.strictEqual(parseTimelineInput("25 déc. 1992").label, "1992-12-25");
  assert.strictEqual(parseTimelineInput("Déc. 1992").label, "1992-12");
  assert.strictEqual(parseTimelineInput("15 été. 1992").value, null);
});

test("parseTimelineInput reads era-marked years and rejects ambiguous written dates", async () => {
  const { parseTimelineInput } = await load();
  assert.strictEqual(parseTimelineInput("44 BC", undefined, false).value, -44);
  assert.strictEqual(parseTimelineInput("44 BC", undefined, true).value, -43);
  assert.strictEqual(parseTimelineInput("AD 1066").value, 1066);
  for (const raw of ["August 31", "3 Aug 92", "31 February 1992", "15 March 44 BC", "3 Agust 1992"]) {
    assert.strictEqual(parseTimelineInput(raw).value, null, raw);
  }
});

test("era labels are placed before or after the year independently (issue #88)", async () => {
  const { withEraLabel, setActiveEraPrefix } = await load();
  try {
    assert.strictEqual(withEraLabel(500, "AD", false), "500 AD");
    setActiveEraPrefix(false, true);
    assert.strictEqual(withEraLabel(500, "AD", false), "AD 500");
    assert.strictEqual(withEraLabel(500, "BC", true), "500 BC");
    setActiveEraPrefix(true, false);
    assert.strictEqual(withEraLabel(500, "AD", false), "500 AD");
    assert.strictEqual(withEraLabel(500, "BC", true), "BC 500");
    assert.strictEqual(withEraLabel(500, "", true), "500");
  } finally {
    setActiveEraPrefix(false, false);
  }
});
