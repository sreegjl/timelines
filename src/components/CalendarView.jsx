import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, CalendarDays, Edit2, CopyPlus, ArrowLeftRight, Trash2 } from "lucide-react";
import { fractionalYearToDate, todayFractionalYear, formatTimeOfDay, isValidTimeOfDay, axisToDisplayYear, withEraLabel } from "../utils/dateUtils";
import {
  getCalendarNames,
  buildMonthGrid,
  dayNumber,
  elementDayRange,
  layoutWeekBars,
  shiftMonth,
  toFractionalYear,
  fromDayNumber,
} from "../utils/calendarUtils";
import { withAlpha } from "../utils/colorUtils";
import { getHiddenGroupIds } from "../utils/groupUtils";
import { ICON_MAP } from "../config/elementIcons";
import { getReadableTextColor } from "../utils/timelineUtils";

const MAX_EVENTS_PER_DAY = 3;
const MAX_DOTS_PER_DAY = 3;
const BAR_HEIGHT = 18;
const DAY_HEADER_HEIGHT = 24;

const formatYearLabel = (axisYear, negID, posID) => {
  const year = axisToDisplayYear(axisYear);
  if (year < 0) return withEraLabel(Math.abs(year), negID || "BCE", true);
  return withEraLabel(year, posID, false);
};

function MiniMonth({ year, month, monthName, dayDots, todayN, onPickMonth, disabled = false }) {
  const weeks = useMemo(() => buildMonthGrid(year, month), [year, month]);
  return (
    <button type="button" className="cal-mini" disabled={disabled} onClick={() => onPickMonth(year, month)}>
      <span className="cal-mini-title">{monthName}</span>
      <span className="cal-mini-grid">
        {weeks.flatMap((week) => week.days).map((day) => {
          const colors = day.inMonth ? dayDots.get(day.n) : null;
          return (
            <span
              key={day.n}
              className={`cal-mini-day${day.inMonth ? "" : " is-outside"}${colors ? " has-items" : ""}${day.n === todayN ? " is-today" : ""}`}
            >
              <span className="cal-mini-num">{day.inMonth ? day.day : ""}</span>
              {colors && (
                <span className="cal-mini-dots">
                  {colors.slice(0, MAX_DOTS_PER_DAY).map((color, i) => (
                    <span key={i} className="cal-mini-dot" style={{ "--cal-color": color }} />
                  ))}
                  {colors.length > MAX_DOTS_PER_DAY && <span className="cal-mini-more">+</span>}
                </span>
              )}
            </span>
          );
        })}
      </span>
    </button>
  );
}

// month grid + year overview for timelines that live on real dates. dates are hard, calendars are cute
export default function CalendarView({ timelineData, selectedId, onSelect, onAddEvent, onAddSpan, onEditElement, onDuplicateElement, onConvertElement, onDelete, focusYear, readOnly = false, leftInset = 0, rightInset = 0, viewSwitcher = null }) {
  const { t, i18n } = useTranslation("timeline");
  const names = useMemo(() => getCalendarNames(i18n.language || "en"), [i18n.language]);
  const untitled = t("untitledElement", "(untitled)");
  const file = timelineData?.file;
  const elements = timelineData?.elements;
  const groupsHidden = useMemo(
    () => getHiddenGroupIds(file?.groups),
    [file?.groups]
  );

  const ranged = useMemo(() => {
    const spanById = new Map((elements ?? []).filter((el) => el.type === "span").map((el) => [el.id, el]));
    return (elements ?? [])
      .filter((el) => (el.type === "event" || el.type === "span" || el.type === "era") && !(el.groupId && groupsHidden.has(el.groupId)))
      .map((el) => {
        const range = elementDayRange(el);
        if (!range) return null;
        const parentColor = el.type === "event" ? spanById.get(el.parents?.[0])?.color : null;
        return { el, range, color: el.color || parentColor || (el.type === "era" ? "#F4D05A" : "var(--secondary-text)") };
      })
      .filter(Boolean);
  }, [elements, groupsHidden]);

  const todayFraction = todayFractionalYear();
  const todayDate = fractionalYearToDate(todayFraction);
  const todayN = dayNumber(todayDate.year, todayDate.month, todayDate.day);

  const initialCursor = () => {
    const selected = ranged.find((item) => item.el.id === selectedId);
    // selected thing first, then wherever the timeline was looking, then the earliest dated thing
    const earliest = ranged.reduce((min, item) => Math.min(min, item.el.date ?? item.el.start ?? Infinity), Infinity);
    const anchor = selected
      ? selected.el.date ?? selected.el.start
      : Number.isFinite(focusYear) ? focusYear : Number.isFinite(earliest) ? earliest : file?.start;
    const d = fractionalYearToDate(Number.isFinite(anchor) ? anchor : todayFraction);
    return { year: d.year, month: d.month };
  };
  const [cursor, setCursor] = useState(initialCursor);
  const [mode, setMode] = useState("month");
  const lastSelectedRef = useRef(selectedId);

  const monthIndex = (year, month) => year * 12 + month - 1;
  const bounds = useMemo(() => {
    if (!Number.isFinite(file?.start) || !Number.isFinite(file?.end)) return null;
    const first = fractionalYearToDate(file.start);
    const last = fractionalYearToDate(file.end);
    return { min: monthIndex(first.year, first.month), max: monthIndex(last.year, last.month), minYear: first.year, maxYear: last.year };
  }, [file?.start, file?.end]);
  const clampCursor = (next) => {
    if (!bounds) return next;
    const index = Math.min(bounds.max, Math.max(bounds.min, monthIndex(next.year, next.month)));
    const year = Math.floor(index / 12);
    return { year, month: index - year * 12 + 1 };
  };
  const isMonthOutside = (year, month) => Boolean(bounds) && (monthIndex(year, month) < bounds.min || monthIndex(year, month) > bounds.max);

  useEffect(() => {
    const clamped = clampCursor(cursor);
    if (clamped.year !== cursor.year || clamped.month !== cursor.month) setCursor(clamped);
  }, [cursor, bounds]); // eslint-disable-line react-hooks/exhaustive-deps

  // selecting something from the sidebar flips to its month, as long as it isn't already on screen
  useEffect(() => {
    if (!selectedId || selectedId === lastSelectedRef.current) return;
    lastSelectedRef.current = selectedId;
    const selected = ranged.find((item) => item.el.id === selectedId);
    if (!selected) return;
    const weeks = buildMonthGrid(cursor.year, cursor.month);
    const visibleStart = weeks[0].start;
    const visibleEnd = weeks[weeks.length - 1].end;
    if (mode === "month" && selected.range.start <= visibleEnd && selected.range.end >= visibleStart) return;
    const d = fractionalYearToDate(selected.el.date ?? selected.el.start);
    setCursor({ year: d.year, month: d.month });
    setMode("month");
  }, [selectedId, ranged]); // eslint-disable-line react-hooks/exhaustive-deps

  const weeks = useMemo(() => buildMonthGrid(cursor.year, cursor.month), [cursor.year, cursor.month]);

  const monthData = useMemo(() => {
    const multiDay = ranged.filter((item) => item.range.end > item.range.start);
    const singles = new Map();
    for (const item of ranged) {
      if (item.range.end > item.range.start) continue;
      const list = singles.get(item.range.start) || [];
      list.push(item);
      singles.set(item.range.start, list);
    }
    for (const list of singles.values()) {
      list.sort((a, b) => (a.el.date ?? 0) - (b.el.date ?? 0) || String(a.el.time ?? "").localeCompare(String(b.el.time ?? "")));
    }
    return weeks.map((week) => ({
      ...week,
      ...layoutWeekBars(multiDay.sort((a, b) => (a.el.type === "era" ? -1 : 0) - (b.el.type === "era" ? -1 : 0)), week.start, week.end),
      singles,
    }));
  }, [weeks, ranged]);

  // one dot per element in its color. spans only mark their start day, or a long span would dot the whole year
  const yearDots = useMemo(() => {
    const dots = new Map();
    if (mode !== "year") return dots;
    const yearStart = dayNumber(cursor.year, 1, 1);
    const yearEnd = dayNumber(cursor.year, 12, 31);
    for (const item of ranged) {
      if (item.el.type === "era") continue;
      const n = item.range.start;
      if (n < yearStart || n > yearEnd) continue;
      const list = dots.get(n) || [];
      list.push(item.color);
      dots.set(n, list);
    }
    return dots;
  }, [mode, cursor.year, ranged]);

  const step = (delta) => {
    setCursor((prev) => clampCursor(mode === "year" ? { ...prev, year: prev.year + delta } : shiftMonth(prev.year, prev.month, delta)));
  };

  const inRange = (fraction) => !file || (fraction >= file.start && fraction <= file.end);
  const canGoBack = !bounds || (mode === "year" ? cursor.year > bounds.minYear : monthIndex(cursor.year, cursor.month) > bounds.min);
  const canGoForward = !bounds || (mode === "year" ? cursor.year < bounds.maxYear : monthIndex(cursor.year, cursor.month) < bounds.max);

  const [dragRange, setDragRange] = useState(null);
  const canDragSpan = !readOnly && Boolean(onAddSpan);
  const dayFraction = (n) => {
    const d = fromDayNumber(n);
    return toFractionalYear(d.year, d.month, d.day);
  };
  const startDayDrag = (e, day, outOfRange) => {
    if (!canDragSpan || outOfRange || e.button !== 0 || e.target.closest(".cal-chip, .cal-bar, .cal-more")) return;
    e.preventDefault();
    setDragRange({ from: day.n, to: day.n });
  };

  useEffect(() => {
    if (!dragRange) return undefined;
    const finish = () => {
      setDragRange(null);
      if (dragRange.from === dragRange.to) return;
      const first = Math.min(dragRange.from, dragRange.to);
      const last = Math.max(dragRange.from, dragRange.to);
      onAddSpan(undefined, dayFraction(first), undefined, dayFraction(last));
    };
    window.addEventListener("mouseup", finish);
    return () => window.removeEventListener("mouseup", finish);
  }, [dragRange]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDayDoubleClick = (day) => {
    if (readOnly || !onAddEvent) return;
    const fraction = toFractionalYear(day.year, day.month, day.day);
    if (!inRange(fraction)) return;
    onAddEvent(undefined, fraction);
  };

  const [contextMenu, setContextMenu] = useState(null);
  const contextMenuRef = useRef(null);
  const openMenu = (e, menu) => {
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, ...menu });
  };
  const runMenuAction = (action) => {
    setContextMenu(null);
    action();
  };

  useEffect(() => {
    if (!contextMenu) return undefined;
    const handleClickOutside = (e) => {
      if (!contextMenuRef.current?.contains(e.target)) setContextMenu(null);
    };
    const handleKeyDown = (e) => { if (e.key === "Escape") setContextMenu(null); };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [contextMenu]);

  useLayoutEffect(() => {
    const menu = contextMenuRef.current;
    if (!contextMenu || !menu) return;
    const rect = menu.getBoundingClientRect();
    const x = Math.max(8, Math.min(contextMenu.x, window.innerWidth - rect.width - 8));
    const y = Math.max(8, Math.min(contextMenu.y, window.innerHeight - rect.height - 8));
    if (x !== contextMenu.x || y !== contextMenu.y) setContextMenu((prev) => (prev ? { ...prev, x, y } : prev));
  }, [contextMenu]);

  const typeLabel = (type) => t(`elementTypes.${type}`, type);

  const title = mode === "year"
    ? formatYearLabel(cursor.year, file?.negID, file?.posID)
    : `${names.months[cursor.month - 1]} ${formatYearLabel(cursor.year, file?.negID, file?.posID)}`;

  const renderChip = (item) => {
    const { el } = item;
    const Icon = el.icon ? ICON_MAP[el.icon] : null;
    const time = isValidTimeOfDay(el.time) ? formatTimeOfDay(el.time) : null;
    return (
      <button
        key={el.id}
        type="button"
        className={`cal-chip${selectedId === el.id ? " is-selected" : ""}`}
        style={{ "--cal-color": item.color }}
        title={el.title}
        onClick={(e) => { e.stopPropagation(); onSelect?.(el.id); }}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => openMenu(e, { element: el })}
      >
        <span className="cal-chip-dot" />
        {Icon && <Icon size={10} className="cal-chip-icon" />}
        {time && <span className="cal-chip-time">{time}</span>}
        <span className="cal-chip-title">{el.title || untitled}</span>
      </button>
    );
  };

  return (
    <div className="calendar-view" style={{ paddingLeft: `${leftInset}px`, paddingRight: `${rightInset}px` }}>
      <div className="cal-toolbar">
        <div className="cal-nav">
          <button type="button" className="cal-nav-button" disabled={!canGoBack} onClick={() => step(-1)} aria-label={mode === "year" ? t("calendar.previousYear", "Previous year") : t("calendar.previousMonth", "Previous month")}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" className="cal-nav-button" disabled={!canGoForward} onClick={() => step(1)} aria-label={mode === "year" ? t("calendar.nextYear", "Next year") : t("calendar.nextMonth", "Next month")}>
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            className="cal-title"
            onClick={() => setMode((m) => (m === "month" ? "year" : "month"))}
            title={mode === "month" ? t("calendar.showYear", "Show the whole year") : t("calendar.backToMonth", "Back to the month")}
          >
            {title}
          </button>
        </div>
        {viewSwitcher && <div className="cal-switcher">{viewSwitcher}</div>}
        <div className="cal-actions">
          {inRange(todayFraction) && (
            <button
              type="button"
              className="cal-pill"
              onClick={() => setCursor({ year: todayDate.year, month: todayDate.month })}
            >
              {t("calendar.today", "Today")}
            </button>
          )}
          <div className="cal-segment" role="group" aria-label={t("calendar.range", "Calendar range")}>
            <button type="button" className={mode === "month" ? "is-active" : ""} onClick={() => setMode("month")}>{t("calendar.month", "Month")}</button>
            <button type="button" className={mode === "year" ? "is-active" : ""} onClick={() => setMode("year")}>{t("calendar.year", "Year")}</button>
          </div>
        </div>
      </div>

      {mode === "year" ? (
        <div className="cal-year">
          {names.months.map((monthName, index) => (
            <MiniMonth
              key={index}
              year={cursor.year}
              month={index + 1}
              monthName={monthName}
              dayDots={yearDots}
              todayN={todayN}
              disabled={isMonthOutside(cursor.year, index + 1)}
              onPickMonth={(year, month) => { setCursor({ year, month }); setMode("month"); }}
            />
          ))}
        </div>
      ) : (
        <div className="cal-month">
          <div className="cal-weekdays">
            {names.weekdays.map((label) => <span key={label}>{label}</span>)}
          </div>
          <div className="cal-weeks">
            {monthData.map((week) => {
              const barsHeight = week.laneCount * BAR_HEIGHT;
              return (
                <div key={week.start} className="cal-week" style={{ "--cal-bars": `${barsHeight}px` }}>
                  {week.days.map((day) => {
                    const items = week.singles.get(day.n) || [];
                    const fraction = toFractionalYear(day.year, day.month, day.day);
                    const outOfRange = !inRange(fraction);
                    const inDrag = dragRange && day.n >= Math.min(dragRange.from, dragRange.to) && day.n <= Math.max(dragRange.from, dragRange.to);
                    return (
                      <div
                        key={day.n}
                        className={`cal-day${day.inMonth ? "" : " is-outside"}${day.n === todayN ? " is-today" : ""}${outOfRange ? " is-out-of-range" : ""}${inDrag ? " is-drag-range" : ""}`}
                        onMouseDown={(e) => startDayDrag(e, day, outOfRange)}
                        onMouseEnter={() => { if (dragRange && !outOfRange) setDragRange((prev) => (prev ? { ...prev, to: day.n } : prev)); }}
                        onDoubleClick={() => handleDayDoubleClick(day)}
                        onContextMenu={(e) => { if (!outOfRange) openMenu(e, { element: null, fraction }); }}
                        title={!readOnly && onAddEvent && !outOfRange ? t("calendar.addHint", "Double-click to add an event, drag across days to add a span") : undefined}
                      >
                        <span className="cal-day-number">{day.day === 1 ? `${names.monthsShort[day.month - 1]} 1` : day.day}</span>
                        <div className="cal-day-items" style={{ marginTop: `${barsHeight}px` }}>
                          {items.slice(0, MAX_EVENTS_PER_DAY).map(renderChip)}
                          {items.length > MAX_EVENTS_PER_DAY && (
                            <button
                              type="button"
                              className="cal-more"
                              onClick={(e) => { e.stopPropagation(); onSelect?.(items[MAX_EVENTS_PER_DAY].el.id); }}
                              title={items.slice(MAX_EVENTS_PER_DAY).map((item) => item.el.title).join("\n")}
                            >
                              {t("calendar.more", "+{{n}} more", { n: items.length - MAX_EVENTS_PER_DAY })}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {week.bars.map((bar) => {
                    const { el } = bar.item;
                    const isEra = el.type === "era";
                    return (
                      <button
                        key={el.id}
                        type="button"
                        className={`cal-bar${isEra ? " is-era" : ""}${selectedId === el.id ? " is-selected" : ""}${bar.continuesBefore ? " continues-before" : ""}${bar.continuesAfter ? " continues-after" : ""}`}
                        style={{
                          left: `calc(${(bar.from / 7) * 100}% + 3px)`,
                          width: `calc(${((bar.to - bar.from + 1) / 7) * 100}% - 6px)`,
                          top: `${DAY_HEADER_HEIGHT + bar.lane * BAR_HEIGHT}px`,
                          "--cal-color": bar.item.color,
                          "--cal-fill": isEra ? withAlpha(bar.item.color, 0.3) : bar.item.color,
                          "--cal-text": isEra ? "var(--text-primary)" : getReadableTextColor(bar.item.color),
                        }}
                        title={el.title}
                        onClick={(e) => { e.stopPropagation(); onSelect?.(el.id); }}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onContextMenu={(e) => openMenu(e, { element: el })}
                      >
                        <span className="cal-bar-title">{el.title || untitled}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="timeline-context-menu"
          style={{ position: "fixed", left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.element ? (
            <>
              <button className="context-menu-item" onClick={() => runMenuAction(() => onEditElement?.(contextMenu.element.id))}>
                <Edit2 size={16} />
                <span>{t("contextMenu.edit", "Edit {{type}}", { type: typeLabel(contextMenu.element.type) })}</span>
              </button>
              <button className="context-menu-item" onClick={() => runMenuAction(() => onDuplicateElement?.(contextMenu.element.id))}>
                <CopyPlus size={16} />
                <span>{t("contextMenu.duplicate", "Duplicate {{type}}", { type: typeLabel(contextMenu.element.type) })}</span>
              </button>
              {(contextMenu.element.type === "event" || contextMenu.element.type === "span") && (
                <button
                  className="context-menu-item"
                  onClick={() => runMenuAction(() => onConvertElement?.(contextMenu.element.id, contextMenu.element.type === "event" ? "span" : "event"))}
                >
                  <ArrowLeftRight size={16} />
                  <span>{contextMenu.element.type === "event" ? t("contextMenu.convertToSpan", "Convert to Span") : t("contextMenu.convertToEvent", "Convert to Event")}</span>
                </button>
              )}
              <div className="context-menu-separator" />
              <button className="context-menu-item context-menu-item-danger" onClick={() => runMenuAction(() => onDelete?.(contextMenu.element.id))}>
                <Trash2 size={16} />
                <span>{t("contextMenu.delete", "Delete {{type}}", { type: typeLabel(contextMenu.element.type) })}</span>
              </button>
            </>
          ) : (
            <>
              <button className="context-menu-item" onClick={() => runMenuAction(() => onAddEvent?.(undefined, contextMenu.fraction))}>
                <span className="cal-menu-glyph"><span className="cal-menu-glyph-event" /></span>
                <span>{t("contextMenu.addEvent", "Add Event")}</span>
              </button>
              <button className="context-menu-item" onClick={() => runMenuAction(() => onAddSpan?.(undefined, contextMenu.fraction))}>
                <span className="cal-menu-glyph"><span className="cal-menu-glyph-span" /></span>
                <span>{t("contextMenu.addSpan", "Add Span")}</span>
              </button>
            </>
          )}
        </div>
      )}

      {ranged.length === 0 && (
        <div className="cal-empty">
          <CalendarDays size={16} />
          <span>{t("calendar.empty", "Nothing dated yet. Double-click a day to add an event.")}</span>
        </div>
      )}
    </div>
  );
}
