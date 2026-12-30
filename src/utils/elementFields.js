import { parseTimelineInput } from "./dateUtils.js";
import { normalizeTagValue, wikiTitleForUnnamed } from "./validation.js";
import { parseCoordinates } from "./coordinates.js";
import { ICON_MAP } from "../config/elementIcons.js";
import { getMergeParents, getSpanParents, withMergeParents, withSpanParents } from "./spanLinks.js";
import { findGroupByName } from "./groupUtils.js";

// Comma-separated span titles to ids, or null if one doesn't match
function findSpanIds(el, val, elements) {
  const v = val.trim();
  const findSpan = (title) => elements.find((x) => x.id !== el.id && x.type === "span" && (x.title ?? "").toLowerCase() === title.toLowerCase());
  // A whole-value match first, so a span title that contains a comma still works
  const whole = v ? findSpan(v) : null;
  const titles = whole ? [] : v.split(",").map((part) => part.trim()).filter(Boolean);
  const matches = whole ? [whole] : titles.map(findSpan);
  if (matches.some((m) => !m)) return null;
  return [...new Set(matches.map((m) => m.id))];
}

// Applies a spreadsheet-style text value to one field of an element. Shared by
// spreadsheet editing/paste and CSV import so both read cells the same way.
// ctx: { elements, groups, dateFormat?, noYearZero? } — elements/groups resolve titles to ids.
// Returns the updated element, or null if the value doesn't apply or nothing changed.
export function applyFieldValue(el, field, val, { elements = [], groups = [], dateFormat, noYearZero } = {}) {
  const updated = { ...el };
  if (field === "title") {
    const t = val.trim(); if (t) updated.title = t; else return null;
  } else if (field === "description") {
    if (el.type !== "span") return null;
    const v = val.trim(); if (v) updated.description = v; else delete updated.description;
  } else if (field === "date") {
    const p = parseTimelineInput(val, dateFormat, noYearZero); if (p.value === null) return null;
    if (el.type === "event") { updated.date = p.value; if (p.label) updated.dateLabel = p.label; else delete updated.dateLabel; }
    else { updated.start = p.value; if (p.label) updated.startLabel = p.label; else delete updated.startLabel; }
  } else if (field === "end") {
    if (el.type === "event") return null;
    const p = parseTimelineInput(val, dateFormat, noYearZero); if (p.value === null) return null;
    if (Number.isFinite(el.start) && p.value <= el.start) return null;
    updated.end = p.value; if (p.label) updated.endLabel = p.label; else delete updated.endLabel;
  } else if (field === "tags") {
    const tags = val.split(",").map((t) => normalizeTagValue(t)).filter(Boolean);
    if (tags.length) updated.tags = tags; else delete updated.tags;
  } else if (field === "icon") {
    const v = val.trim();
    if (v && ICON_MAP[v]) updated.icon = v; else if (!v) delete updated.icon; else return null;
  } else if (field === "coords") {
    const coords = parseCoordinates(val);
    if (coords) { updated.lat = coords.lat; updated.lng = coords.lng; }
    else if (!val.trim()) { delete updated.lat; delete updated.lng; }
    else return null;
  } else if (field === "wiki") {
    const v = val.trim();
    if (v) {
      updated.wikiUrl = v;
      const wikiTitle = wikiTitleForUnnamed(el.title, v);
      if (wikiTitle) updated.title = wikiTitle;
    } else delete updated.wikiUrl;
  } else if (field === "group") {
    const v = val.trim();
    if (v) { const match = findGroupByName(groups, v); if (match) updated.groupId = match.id; else return null; }
    else delete updated.groupId;
  } else if (field === "parent") {
    if (el.type === "span") {
      const ids = findSpanIds(el, val, elements);
      if (!ids || ids.join("\n") === getSpanParents(el).join("\n")) return null;
      return withSpanParents(updated, ids, { extend: Boolean(el.extendFrom) });
    }
    const v = val.trim();
    if (!v) {
      if (el.type === "event") { const rest = (el.parents ?? []).slice(1); if (rest.length) updated.parents = rest; else delete updated.parents; }
      else delete updated.parent;
    } else {
      const match = elements.find((x) => x.id !== el.id && (x.title ?? "").toLowerCase() === v.toLowerCase());
      if (!match) return null;
      if (el.type === "event") updated.parents = [match.id, ...(el.parents ?? []).slice(1)];
      else updated.parent = match.id;
    }
  } else if (field === "mergeInto") {
    const ids = findSpanIds(el, val, elements);
    if (!ids || ids.join("\n") === getMergeParents(el).join("\n")) return null;
    return withMergeParents(updated, ids);
  } else if (field === "color") {
    const v = val.trim(); if (v) updated.color = v; else delete updated.color;
  } else if (field === "size") {
    if (el.type === "event") return null;
    const v = val.trim().toLowerCase();
    const sizeKey = el.type === "span" ? "spanSize" : "eraSize";
    if (v) updated[sizeKey] = v; else delete updated[sizeKey];
  } else if (field === "lineStyle") {
    if (el.type !== "event") return null;
    const v = val.trim(); if (v) updated.eventLineStyle = v; else delete updated.eventLineStyle;
  } else if (field === "borderStyle") {
    if (el.type !== "event") return null;
    const v = val.trim(); if (v) updated.eventBorderStyle = v; else delete updated.eventBorderStyle;
  } else if (field === "note") {
    const v = val.trim(); if (v) updated.noteFile = v; else delete updated.noteFile;
  } else if (field === "thumbnail") {
    if (el.type !== "event") return null;
    const v = val.trim(); if (v) updated.thumbnail = v; else delete updated.thumbnail;
  } else if (field === "thumbnailStyle") {
    if (el.type !== "event") return null;
    const valid = ["strip", "banner", "square-fill", "circle-fill"];
    const v = val.trim();
    if (v && valid.includes(v)) updated.thumbnailStyle = v;
    else if (!v) delete updated.thumbnailStyle;
    else return null;
  } else {
    return null;
  }
  return JSON.stringify(el) !== JSON.stringify(updated) ? updated : null;
}
