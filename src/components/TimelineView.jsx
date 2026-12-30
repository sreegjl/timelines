import { useEffect, useLayoutEffect, useMemo, useRef, useState, forwardRef, useImperativeHandle, Fragment, useCallback, lazy, Suspense, useDeferredValue } from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation, Trans } from "react-i18next";
import {
  pickStep,
  buildSpanChildPlacement,
  isSameRowMode,
  buildSpanMergePlacement,
  calcSpanBandHeight,
  layoutSpans,
  createEventMeasurer,
  groupByKey,
  layoutEvents,
  formatYear,
  withApproxLabel,
  formatApproxRange,
  calculateDetailLevel,
  getReadableTextColor,
  monthLabels,
} from "../utils/timelineUtils";
import { GROUP_RANGE, getCollapsedAncestors, getGroupSubtreeIds, getHiddenGroupIds, isCollapsedGroup, isFittedGroup, packOutward, resolveGroups } from "../utils/groupUtils";
import { getEventFontVars, getSpanFontSize, resolveElementFontSize } from "../utils/elementFont";
import { isFontReady, watchFontLoad } from "../utils/fontGate";
import { parseTimelineInput, snapToMonthGrid, snapToDayGrid, fractionalYearToDate, daysInMonth, todayFractionalYear, displayDateTimeLabel, formatDuration, formatTimeSince, axisToDisplayYear } from "../utils/dateUtils";
import GroupMenuItems from "./GroupMenuItems";
import { withAlpha, blendColors, normalizeColor } from "../utils/colorUtils";
import { parseFilterQuery, matchesFilter, tokenizeFilterQuery, buildFilterContext, filterUsesNotes, normalizeTag, quoteFilterValue } from "../utils/filterUtils";
import { FileJson, Image, Video, Settings, Plus, Minus, CopyPlus, Trash2, Edit2, ListFilter, Play, Pause, Tag, Eye, EyeOff, Map as MapIcon, MapPin, GanttChartSquare, Table2, ExternalLink, HelpCircle, Maximize2, X, History, Crosshair, ArrowLeftRight, Repeat, SlidersHorizontal, RotateCw, ChevronDown, ChevronRight } from "lucide-react";
import { ICON_MAP, getPropertyIcon } from "../config/elementIcons";
import { drawTitleWatermark, saveExportFile } from "../utils/exportUtils";
import { DETAIL_MIN, DETAIL_MAX, clamp } from "../utils/sliderUtils";
import { getElementNoteContent } from "../hooks/useNoteContents";
import { matchesKeybind } from "../utils/keybinds";
import { setLegPath } from "../utils/mapRoutes";
import { getPlaces, getPropertyMarkers, withPlaceCoords } from "../utils/propertyMarkers";
import { getExtraParents } from "../utils/spanLinks";
import { getTagProperties } from "../utils/tagDetails";
import { ARROW_HEAD_LENGTH, buildConnectionArrows, buildConnectionPairs, fitDashLength, redirectPairs } from "../utils/connections";

const FILTER_HISTORY_KEY = "timelines-filter-query-history";
const PLAYBACK_PREFS_KEY = "timelines-playback-prefs";
const PLAYBACK_BASE_PX_PER_SEC = 220;
// the speed menu. 0.25x for dramatic slow-mo, 8x for when history is boring
const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

const readPlaybackPrefs = () => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(PLAYBACK_PREFS_KEY) ?? "{}");
    return {
      speed: PLAYBACK_SPEEDS.includes(stored?.speed) ? stored.speed : 1,
      reverse: stored?.reverse === true,
      loop: stored?.loop === true,
    };
  } catch {
    return { speed: 1, reverse: false, loop: false };
  }
};

const formatPlaybackSpeed = (speed) => `${speed < 1 ? String(speed).replace(/^0/, "") : speed}×`;
const FILTER_HISTORY_MAX = 8;

const FONT_FALLBACK_STACK = '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const FONT_WAIT_MS = 3000;

const readAppFontStack = () => {
  const root = document.documentElement;
  return root.style.getPropertyValue("--app-font-family").trim()
    || getComputedStyle(root).getPropertyValue("--app-font-family").trim();
};

// In viewport sizes: how far past the viewport to draw, and how close to that edge a pan gets before drawing more
const DRAW_MARGIN = 0.5;
const DRAW_SLACK = 0.15;
// Labels and shadows reach past the box used for the check
const DRAW_BLEED_PX = 120;
const OUTSIDE_LABEL_PX = 1000;
const SLIDER_COMMIT_MS = 150;

const firstMarkFrom = (marks, px) => {
  let low = 0;
  let high = marks.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (marks[mid].px < px) low = mid + 1;
    else high = mid;
  }
  return low;
};

// Matches the :active ring transition in 04-timeline.css
const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_PX = 10;

const FILTER_TYPE_TERMS = ["is:event", "is:span", "is:era", "has:coords"];
const FILTER_DATE_OPS = [[">", ">"], [">=", "≥"], ["<", "<"], ["<=", "≤"]];
const FILTER_OP_GLYPH = { ">": ">", ">=": "≥", "<": "<", "<=": "≤" };

const HTML2CANVAS_COLOR_PROPERTIES = [
  "color",
  "background-color",
  "background-image",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "outline-color",
  "text-decoration-color",
  "-webkit-text-stroke-color",
  "box-shadow",
  "text-shadow",
  "fill",
  "stroke",
];
const UNSUPPORTED_COLOR_FUNCTION = /(?:color|color-mix|lab|lch|oklab|oklch)\(/i;

// html2canvas 1.4 can't parse color-mix()/color(srgb ...) values, so rasterize them to rgba() in its detached clone
const normalizeHtml2CanvasColors = (clonedDocument, clonedRoot) => {
  const canvas = clonedDocument.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || !clonedRoot) return;

  const cache = new Map();
  const toRgba = (value) => {
    if (cache.has(value)) return cache.get(value);
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    const resolved = `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`;
    cache.set(value, resolved);
    return resolved;
  };

  const replaceColorFunctions = (value) => {
    let output = value;
    let searchFrom = 0;
    while (searchFrom < output.length) {
      const match = output.slice(searchFrom).match(UNSUPPORTED_COLOR_FUNCTION);
      if (!match) break;
      const start = searchFrom + match.index;
      let depth = 0;
      let end = -1;
      for (let i = start; i < output.length; i += 1) {
        if (output[i] === "(") depth += 1;
        else if (output[i] === ")") {
          depth -= 1;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
      if (end < 0) break;
      const token = output.slice(start, end);
      const replacement = toRgba(token);
      output = `${output.slice(0, start)}${replacement}${output.slice(end)}`;
      searchFrom = start + replacement.length;
    }
    return output;
  };

  const elements = [clonedRoot, ...clonedRoot.querySelectorAll("*")];
  for (const element of elements) {
    const styles = clonedDocument.defaultView?.getComputedStyle(element);
    if (!styles) continue;
    for (const property of HTML2CANVAS_COLOR_PROPERTIES) {
      const value = styles.getPropertyValue(property);
      if (UNSUPPORTED_COLOR_FUNCTION.test(value)) {
        element.style.setProperty(property, replaceColorFunctions(value), "important");
      }
    }
  }
};

// Event contents are noise at card size
const CARD_LEAF_SELECTOR = ".event";
const TRANSPARENT_COLOR = /,\s*0\)$/;

const isPaintedColor = (value) => Boolean(value) && value !== "transparent" && !TRANSPARENT_COLOR.test(value);

// Card thumbnails are just colored boxes, so read them off the live layout
const readCardSnapshot = (root, scale, width, height, background) => {
  const rootRect = root.getBoundingClientRect();
  const safeScale = scale > 0 ? scale : 1;
  const boxes = [];
  // DOM order is paint order here
  const stack = [];
  for (let i = root.children.length - 1; i >= 0; i -= 1) stack.push(root.children[i]);

  while (stack.length > 0) {
    const element = stack.pop();
    if (!element.matches(CARD_LEAF_SELECTOR)) {
      for (let i = element.children.length - 1; i >= 0; i -= 1) stack.push(element.children[i]);
    }

    const styles = getComputedStyle(element);
    if (styles.visibility === "hidden") continue;
    // Computed colors are absolute rgb(), so color-mix() never reaches the canvas
    const fill = styles.backgroundColor;
    const stroke = styles.borderTopColor;
    const strokeWidth = Number.parseFloat(styles.borderTopWidth) || 0;
    const hasFill = isPaintedColor(fill);
    const hasStroke = strokeWidth > 0 && isPaintedColor(stroke);
    if (!hasFill && !hasStroke) continue;

    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const opacity = Number.parseFloat(styles.opacity);
    // Untransformed space, so pan/zoom doesn't leak in
    boxes.push({
      x: (rect.left - rootRect.left) / safeScale,
      y: (rect.top - rootRect.top) / safeScale,
      w: rect.width / safeScale,
      h: rect.height / safeScale,
      fill: hasFill ? fill : null,
      stroke: hasStroke ? stroke : null,
      strokeWidth: hasStroke ? strokeWidth : 0,
      radius: Number.parseFloat(styles.borderTopLeftRadius) || 0,
      opacity: Number.isFinite(opacity) ? opacity : 1,
    });
  }
  return { width, height, background, boxes };
};

const quoteIfNeeded = quoteFilterValue;

// Shift-mousedown would extend the text selection over the row
const blockShiftSelect = (e) => { if (e.shiftKey) e.preventDefault(); };

const filterChipTerm = (chip) => {
  let term;
  if (chip.kind === "date") term = `${chip.op}${chip.value}`;
  else if (chip.kind === "tag") term = `#${quoteIfNeeded(chip.value)}`;
  else if (chip.kind === "tagsearch") term = `tag:${quoteIfNeeded(chip.value)}`;
  else if (chip.kind === "text") term = quoteIfNeeded(chip.value);
  else if (chip.kind === "family") term = `family:${quoteIfNeeded(chip.value)}`;
  else if (chip.kind === "parent") term = `parent:${quoteIfNeeded(chip.value)}`;
  else term = chip.value; // "type" kind holds the literal term: is:event / has:coords
  return (chip.negated ? "~" : "") + term;
};

const filterChipLabel = (chip) =>
  chip.kind === "date" ? `${FILTER_OP_GLYPH[chip.op] ?? chip.op} ${chip.value}`
    : chip.kind === "tag" ? `#${chip.value}`
    : chip.kind === "tagsearch" ? `tag: ${chip.value}`
    : chip.kind === "family" ? `family: ${chip.label ?? chip.value}`
    : chip.kind === "parent" ? `parent: ${chip.label ?? chip.value}`
    : chip.value;

const stripQuotes = (value) => value.replace(/^"+|"+$/g, "").trim();

const chipFromInput = (value) => {
  if (value.startsWith("#")) {
    const tag = stripQuotes(value.slice(1));
    if (tag) return { kind: "tag", value: tag };
  }
  if (/^tag:/i.test(value)) {
    const needle = stripQuotes(value.slice(4));
    if (needle) return { kind: "tagsearch", value: needle.toLowerCase() };
  }
  if (/^parent:/i.test(value)) {
    const needle = stripQuotes(value.slice(7));
    if (needle) return { kind: "parent", value: needle.toLowerCase() };
  }
  return { kind: "text", value };
};

const buildChipQuery = (chips) =>
  chips.map((c, i) => (i > 0 && c.join === "or" ? "| " : "") + filterChipTerm(c)).join(" ");

const chipsFromQuery = (query, nextId) => {
  const chips = [];
  let join = "and";
  let negated = false;
  for (const tok of tokenizeFilterQuery(query)) {
    if (tok.t === "OR") { join = "or"; continue; }
    if (tok.t === "NOT") { negated = true; continue; }
    if (tok.t !== "LEAF") continue;
    let chip;
    if (tok.kind === "type") chip = { kind: "type", value: `is:${tok.value}` };
    else if (tok.kind === "has") chip = { kind: "type", value: `has:${tok.value}` };
    else if (tok.kind === "tag") chip = { kind: "tag", value: tok.value };
    else if (tok.kind === "tagsearch") chip = { kind: "tagsearch", value: tok.value };
    else if (tok.kind === "date") chip = { kind: "date", op: tok.op, value: tok.value };
    else if (tok.kind === "family") chip = { kind: "family", value: tok.value };
    else if (tok.kind === "parent") chip = { kind: "parent", value: tok.value };
    else if (tok.kind === "contains") chip = { kind: "text", value: `contains:${tok.value}` };
    else chip = { kind: "text", value: tok.value };
    chips.push({ id: nextId(), negated, join: chips.length === 0 ? "and" : join, ...chip });
    join = "and";
    negated = false;
  }
  return chips;
};
// maplibre is heavy, so it only loads once someone opens the map
const MapView = lazy(() => import("./MapView"));
const MAP_SURFACE_SELECTOR = ".maplibregl-map";
import "../styles/04-timeline.css";
import "../styles/07-modals-menus.css";

function assignEraLanes(eras, bandHeight, bandGap) {
  if (eras.length === 0) return new Map();
  const byId = new Map(eras.map((e) => [e.id, e]));
  const stride = bandHeight + bandGap;
  const dur = (e) => e.end - e.start;
  const overlaps = (a, b) => a.start < b.end && a.end > b.start;
  const getEraHeight = (era) => {
    const size = era?.eraSize || "normal";
    if (size === "extra-thick") return bandHeight * 3;
    if (size === "thick") return bandHeight * 2;
    return bandHeight;
  };
  const verticalOverlap = (topA, heightA, topB, heightB) =>
    topA < topB + heightB && topA + heightA > topB;

  // Implicit parent = the shortest strictly-longer era that overlaps this one.
  // Overlapping eras are stacked automatically: shorter above longer, touching.
  const implicitParentOf = new Map();
  for (const era of eras) {
    let parent = null;
    for (const other of eras) {
      if (other.id === era.id) continue;
      if (!overlaps(era, other)) continue;
      if (dur(other) <= dur(era)) continue;
      if (!parent || dur(other) < dur(parent)) parent = other;
    }
    if (parent) implicitParentOf.set(era.id, parent);
  }

  // Height above the root's own top edge used by its deepest implicit child chain.
  const aboveHeightOf = new Map();
  const getAboveHeight = (era) => {
    if (aboveHeightOf.has(era.id)) return aboveHeightOf.get(era.id);
    const children = eras.filter((e) => implicitParentOf.get(e.id)?.id === era.id);
    const h = children.length === 0
      ? 0
      : Math.max(...children.map((child) => getEraHeight(child) + getAboveHeight(child)));
    aboveHeightOf.set(era.id, h);
    return h;
  };
  eras.forEach(getAboveHeight);

  const visited = new Set();
  const ordered = [];
  const visit = (era) => {
    if (visited.has(era.id)) return;
    const parent = implicitParentOf.get(era.id);
    if (parent) visit(parent);
    visited.add(era.id);
    ordered.push(era);
  };
  [...eras].sort((a, b) => a.start - b.start).forEach(visit);

  // All root eras share the same base offset so they sit in the same bottommost lane.
  const commonRootBottom = Math.max(0, ...eras
    .filter((e) => !implicitParentOf.has(e.id))
    .map((e) => getEraHeight(e)));

  const offsetOf = new Map();

  for (const era of ordered) {
    const eraHeight = getEraHeight(era);
    const parent = implicitParentOf.get(era.id);
    if (parent && offsetOf.has(parent.id)) {
      // Place touching directly above implicit parent; resolve conflicts by going higher.
      let targetOffset = offsetOf.get(parent.id) - eraHeight;
      while (true) {
        let conflict = false;
        for (const [otherId, otherOffset] of offsetOf) {
          const other = byId.get(otherId);
          if (!other || !overlaps(era, other)) continue;
          const otherHeight = getEraHeight(other);
          if (verticalOverlap(targetOffset, eraHeight, otherOffset, otherHeight)) {
            conflict = true;
            targetOffset = otherOffset - eraHeight;
            break;
          }
        }
        if (!conflict) break;
      }
      offsetOf.set(era.id, targetOffset);
    } else {
      // Root era: find first lane-aligned offset where the era and all its
      // implicit children have room to move upward without needing fake lane gaps.
      let offset = commonRootBottom - eraHeight;
      while (true) {
        let valid = true;
        for (const [otherId, otherOffset] of offsetOf) {
          if (!valid) break;
          const other = byId.get(otherId);
          if (!other || !overlaps(era, other)) continue;
          const otherHeight = getEraHeight(other);
          if (verticalOverlap(offset, eraHeight, otherOffset, otherHeight)) {
            valid = false;
          }
        }
        if (valid) break;
        offset += stride;
      }
      offsetOf.set(era.id, offset);
    }
  }

  const minOffset = Math.min(...offsetOf.values());
  if (minOffset < 0) offsetOf.forEach((v, k) => offsetOf.set(k, v - minOffset));
  return offsetOf;
}

function PinnedTag({ tag, property, color, className = "" }) {
  const Icon = getPropertyIcon(property);
  return (
    <span className={`pinned-tag${className}`} style={color ? { background: color, color: getReadableTextColor(color) } : undefined}>
      {Icon && <Icon className="pinned-tag-icon" strokeWidth={2.5} aria-hidden="true" />}
      {tag}
    </span>
  );
}

function OverflowTags({ tags, tagColors, tagProperties }) {
  const containerRef = useRef(null);
  const [visibleCount, setVisibleCount] = useState(tags.length);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const tagEls = Array.from(el.querySelectorAll('.pinned-tag-item'));
    if (tagEls.length < 2) return;
    const firstTop = tagEls[0].getBoundingClientRect().top;
    let firstLineCount = 0;
    for (const tagEl of tagEls) {
      if (Math.abs(tagEl.getBoundingClientRect().top - firstTop) < 1) firstLineCount++;
      else break;
    }
    if (firstLineCount < tags.length) {
      const newVisible = Math.max(1, firstLineCount - 1);
      if (newVisible !== visibleCount) setVisibleCount(newVisible);
    }
  }, [tags.length, visibleCount]); // parent key remounts when tags change

  const overflow = tags.length - visibleCount;

  return (
    <span className="pinned-tags" ref={containerRef}>
      {tags.slice(0, visibleCount).map((tag) => (
        <PinnedTag key={tag} tag={tag} property={tagProperties.get(tag)} color={tagColors?.[tag]} className=" pinned-tag-item" />
      ))}
      {overflow > 0 && <span className="pinned-tag pinned-tag-overflow">+{overflow}</span>}
    </span>
  );
}

// html2canvas moves a transformed element's contents but not its overflow clip, so a clipped,
// translated box (event cards with thumbnails use translateX(-50%) + overflow: hidden) renders its
// contents shifted out of the clip. On the clone, turn pure translations into left/top offsets.
const flattenTranslatedClips = (clonedDocument, clonedRoot) => {
  const view = clonedDocument.defaultView;
  if (!view || !clonedRoot) return;
  clonedRoot.querySelectorAll("*").forEach((el) => {
    const cs = view.getComputedStyle(el);
    if ((cs.overflowX === "visible" && cs.overflowY === "visible") || cs.position === "static") return;
    const match = /^matrix\(1, 0, 0, 1, (-?[\d.e-]+), (-?[\d.e-]+)\)$/.exec(cs.transform);
    if (!match) return;
    const tx = Number(match[1]);
    const ty = Number(match[2]);
    el.style.left = `${(parseFloat(cs.left) || 0) + tx}px`;
    el.style.top = `${(parseFloat(cs.top) || 0) + ty}px`;
    el.style.transform = "none";
  });
};

// html2canvas ignores object-fit and stretches images to their box. On the clone, swap cover/contain
// images for a div with the same classes and a background image, which it does crop/fit.
const replaceObjectFitImages = (clonedDocument, clonedRoot) => {
  const view = clonedDocument.defaultView;
  if (!view || !clonedRoot) return;
  clonedRoot.querySelectorAll("img").forEach((img) => {
    const fit = view.getComputedStyle(img).objectFit;
    if (fit !== "cover" && fit !== "contain") return;
    const box = clonedDocument.createElement("div");
    box.className = img.className;
    box.style.cssText = img.style.cssText;
    box.style.backgroundImage = `url("${img.currentSrc || img.src}")`;
    box.style.backgroundSize = fit;
    box.style.backgroundPosition = "center";
    box.style.backgroundRepeat = "no-repeat";
    img.replaceWith(box);
  });
};

// Browser canvas limits: Chromium caps each side at 16384px and the total area well below 16384²
const MAX_EXPORT_CANVAS_DIM = 16384;
const MAX_EXPORT_CANVAS_AREA = 120_000_000;

// html2canvas emits no progress events
function creepProgress(from, to, stage, report) {
  const started = Date.now();
  const id = setInterval(() => {
    const elapsed = (Date.now() - started) / 4000;
    report(Math.round(from + (to - from) * (1 - Math.exp(-elapsed))), stage);
  }, 150);
  return () => clearInterval(id);
}

// Just short of half, so the two connectors overlap slightly and no seam shows when zoomed
const splitTrim = (spanHeight) => Math.floor((spanHeight - 1) / 2);

const BAND_OUTLINE_REACH_PX = 5;
// Both borders, which are drawn outside a band's size; must match --timeline-line-thickness
const BAND_BORDERS_PX = 6;
const isInRect = (rect, x, y, reach = 0) => x >= rect.left - reach && x <= rect.right + reach && y >= rect.top - reach && y <= rect.bottom + reach;
const SELECTION_SLIDE_MS = 500;

const TimelineView = forwardRef(function TimelineView({
  selectedId,
  onSelect,
  selectedGroupId = null,
  onSelectGroup,
  onApplyColorToElements,
  onUpdateGroup,
  onSetGroupsCollapsed,
  onDeleteGroup,
  onAddGroup,
  timelineData,
  onZoomChange,
  onHeightChange,
  onAddEvent,
  onAddSpan,
  onAddEra,
  onOpenSettings,
  onDelete,
  onDuplicateElement,
  onConvertElement,
  onEditElement,
  downloadPngTrigger,
  exportPngOptions,
  onExportPng,
  onExportVideo,
  onDownloadJson,
  onExportProgress,
  onExportComplete,
  rightPanelWidth = 0,
  isRightPanelOpen = false,
  leftPanelWidth = 0,
  isLeftPanelOpen = false,
  activeTags = [],
  hiddenTags = [],
  allTags = [],
  onToggleTag,
  onToggleHiddenTag,
  onClearTags,
  pinnedTags = [],
  onTogglePinnedTag,
  onViewportYearChange,
  onChipQueryChange,
  tagFilterRequest,
  focusSpanRequest,
  coordPickRequest,
  onCoordinatePicked,
  suppressFocusSelect = false,
  tagColors = {},
  keybinds = {},
  zoomStretchesTime = false,
  onSetViewMode,
  onDetailLevelChange,
  onPatchFile,
  onNotify,
  noteContents,
  viewMode,
  viewSwitcher = null,
  selectedTag,
  onSelectTag,
  readOnly = false,
}, ref) {
  const { t } = useTranslation(["timeline", "common"]);
  const isMac = navigator.userAgent?.includes("Mac");
  const fmtKey = (bind) => {
    if (!bind?.keys?.length) return "";
	return bind.keys.map((k) => {
		if (k === "Ctrl") return isMac ? "Cmd" : "Ctrl";
		if (k === "Alt") return isMac ? "Option" : "Alt";
		if (k === "Space") return t("common:keybinds.space", "Space");
		return k;
	}).join("+");
  };
  const btnTip = (label, bind) => {
    const s = fmtKey(bind);
    return s ? `${label} (${s})` : label;
  };

  const containerRef = useRef(null);
  const timelineRef = useRef(null);
  const gridLabelsRef = useRef(null);
  const scaleRef = useRef(1);
  const translateRef = useRef({ x: 0, y: 0 });
  const prevCalculatedHeightRef = useRef(null);
  const isPanningRef = useRef(false);
  const canvasPressRef = useRef(null);
  const toggledGroupRef = useRef(null);
  const groupSlideRafRef = useRef(null);
  const lastPanPositionRef = useRef({ x: 0, y: 0 });
  // Live Alt+Scroll detail level, committed to the file once scrolling stops
  const [detailOverride, setDetailOverride] = useState(null);
  const detailOverrideRef = useRef(null);
  const committedDetailRef = useRef(1);
  const detailAnchorRef = useRef(null);
  const detailDeltaRef = useRef(0);
  const detailClientXRef = useRef(0);
  const detailRafRef = useRef(null);
  const detailCommitTimerRef = useRef(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [filterMenu, setFilterMenu] = useState(null);
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [filterChips, setFilterChips] = useState([]);
  const [filterText, setFilterText] = useState("");
  const [filterDateOp, setFilterDateOp] = useState(">=");
  const [filterDateVal, setFilterDateVal] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [filterHistory, setFilterHistory] = useState(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(FILTER_HISTORY_KEY) ?? "[]");
      return Array.isArray(stored) ? stored.filter((q) => typeof q === "string").slice(0, FILTER_HISTORY_MAX) : [];
    } catch { return []; }
  });
  const filterInputRef = useRef(null);
  const filterQueryRef = useRef("");
  const filterChipIdRef = useRef(0);

  const chipsQuery = useMemo(() => buildChipQuery(filterChips), [filterChips]);
  const parsedChipQuery = useMemo(() => parseFilterQuery(chipsQuery), [chipsQuery]);
  // Null unless the filter reads notes, so notes loading for a search doesn't redo the layout
  const filterNotes = filterUsesNotes(parsedChipQuery) ? noteContents : null;
  const tagProperties = useMemo(() => getTagProperties(timelineData?.file), [timelineData?.file]);
  const filterContext = useMemo(
    () => buildFilterContext(timelineData?.elements ?? [], timelineData?.file),
    [timelineData?.elements, timelineData?.file]
  );

  useEffect(() => {
    onChipQueryChange?.(chipsQuery);
  }, [chipsQuery, onChipQueryChange]);
  const fullFilterQuery = useMemo(() => {
    const extraTags = activeTags
      .filter((t) => !filterChips.some((c) => c.kind === "tag" && !c.negated && c.value.toLowerCase() === t.toLowerCase()))
      .map((t) => `#${quoteIfNeeded(t)}`);
    return [chipsQuery, ...extraTags].filter(Boolean).join(" ");
  }, [chipsQuery, filterChips, activeTags]);
  const shownElementCount = useMemo(() => {
    const elements = timelineData?.elements ?? [];
    return parsedChipQuery
      ? elements.filter((el) => matchesFilter(el, parsedChipQuery, getElementNoteContent(filterNotes, el), filterContext)).length
      : elements.length;
  }, [timelineData?.elements, parsedChipQuery, filterContext, filterNotes]);
  const hasAnyFilter = filterChips.length > 0 || activeTags.length > 0 || hiddenTags.length > 0;
  // map is a real view now when the parent drives it; the web viewer can still keep it to itself
  const [internalShowMap, setInternalShowMap] = useState(false);
  const isViewControlled = typeof viewMode === "string";
  const showMap = isViewControlled ? viewMode === "map" : internalShowMap;
  const setShowMap = useCallback((next) => {
    const value = typeof next === "function" ? next(showMap) : next;
    if (isViewControlled) onSetViewMode?.(value ? "map" : "timeline");
    else setInternalShowMap(value);
  }, [isViewControlled, onSetViewMode, showMap]);
  const [localGlobe, setLocalGlobe] = useState(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [globeAutoRotate, setGlobeAutoRotate] = useState(false);
  const isGlobe = localGlobe ?? timelineData?.file?.mapGlobe === true;
  const setGlobeMode = (on) => {
    if (onPatchFile && !readOnly) {
      setLocalGlobe(null);
      onPatchFile({ mapGlobe: on || undefined });
    } else {
      setLocalGlobe(on);
    }
  };
  const mapViewRef = useRef(null);
  const mapLegPaths = timelineData?.file?.mapLegPaths;
  const handleUpdateLegPath = useCallback((fromId, toId, waypoints) => {
    onPatchFile?.({ mapLegPaths: setLegPath(mapLegPaths, fromId, toId, waypoints) });
  }, [onPatchFile, mapLegPaths]);
  const [sliderValue, setSliderValue] = useState(0);
  const [sliderYearLabel, setSliderYearLabel] = useState("");
  const [currentScale, setCurrentScale] = useState(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackPrefs, setPlaybackPrefs] = useState(readPlaybackPrefs);
  // the animation loop reads this ref so changing speed mid-play doesn't restart the whole show
  const playbackPrefsRef = useRef(playbackPrefs);
  playbackPrefsRef.current = playbackPrefs;
  const [isPlaybackMenuOpen, setIsPlaybackMenuOpen] = useState(false);
  const playbackMenuRef = useRef(null);
  const playbackMenuButtonRef = useRef(null);
  const filterMenuRef = useRef(null);
  const filterButtonRef = useRef(null);
  const animationFrameRef = useRef(null);
  const lastPlayTimeRef = useRef(null);
  const sliderInputRef = useRef(false);
  const lastViewportYearRef = useRef(null);
  const [mapViewportYear, setMapViewportYear] = useState(null);
  const deferredMapViewportYear = useDeferredValue(mapViewportYear);
  const lastSliderLabelRef = useRef("");
  const sliderRafRef = useRef(null);
  const zoomVelocityRef = useRef(0);
  const zoomMomentumRafRef = useRef(null);
  const zoomMomentumOriginRef = useRef({ x: 0, y: 0 });
  const panVelocityRef = useRef({ x: 0, y: 0 });
  const panMomentumRafRef = useRef(null);
  const pendingSliderValueRef = useRef(null);
  const sliderValueRef = useRef(0);
  const sliderElementRef = useRef(null);
  const yearLabelRef = useRef(null);
  const viewportIndicatorRef = useRef(null);
  const gridLinesRef = useRef(null);
  const gridYearLabelsRef = useRef(null);
  const gridDrawnRef = useRef({ container: null, marks: null, scale: null, labelMarks: [], nodes: new Map() });
  const groupBandsRef = useRef(null);
  const [drawWindow, setDrawWindow] = useState(null);
  const drawWindowRef = useRef(null);
  const drawGridRef = useRef(null);
  const viewportSizeRef = useRef({ width: 0, height: 0 });
  // Exports read the live DOM, so they need every element drawn
  const [drawAllForExport, setDrawAllForExport] = useState(false);
  const drawAllCountRef = useRef(0);
  const zoomButtonOffset = isRightPanelOpen ? rightPanelWidth + 20 : 20;
  const sliderOffset = (isLeftPanelOpen ? leftPanelWidth : 0) - (isRightPanelOpen ? rightPanelWidth : 0);

  const publishViewportYear = useCallback((nextYear) => {
    setMapViewportYear((current) => (current === nextYear ? current : nextYear));
    onViewportYearChange?.(nextYear);
  }, [onViewportYearChange]);

  const mapElements = useMemo(() => {
    if (!showMap) return [];
    const hiddenGroupIds = getHiddenGroupIds(timelineData?.file?.groups);
    const shown = (timelineData?.elements ?? []).filter(
      (el) => (!el.groupId || !hiddenGroupIds.has(el.groupId)) &&
        (!parsedChipQuery || matchesFilter(el, parsedChipQuery, getElementNoteContent(filterNotes, el), filterContext))
    );
    return withPlaceCoords(shown, getPlaces(timelineData?.file));
  }, [showMap, timelineData?.file, timelineData?.elements, parsedChipQuery, filterContext, filterNotes]);

  const propertyMarkers = useMemo(
    () => (showMap && timelineData?.file?.mapShowProperties === true
      ? getPropertyMarkers(timelineData.file, { elements: mapElements, hiddenTags, isFiltered: activeTags.length > 0 || Boolean(parsedChipQuery) })
      : []),
    [showMap, timelineData?.file, mapElements, hiddenTags, activeTags, parsedChipQuery]
  );

  const [appFontStack, setAppFontStack] = useState(() => readAppFontStack());
  useEffect(() => {
    const sync = () => setAppFontStack((prev) => {
      const next = readAppFontStack();
      return next === prev ? prev : next;
    });
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => observer.disconnect();
  }, []);

  const fileFontSetting = timelineData?.file?.font;
  const resolvedFont = useMemo(() => {
    if (fileFontSetting && String(fileFontSetting).toLowerCase() !== "default") {
      const safeName = String(fileFontSetting).replace(/([\\"])/g, "\\$1");
      return `"${safeName}", ${FONT_FALLBACK_STACK}`;
    }
    return appFontStack || FONT_FALLBACK_STACK;
  }, [fileFontSetting, appFontStack]);

  const [fontReady, setFontReady] = useState(() => isFontReady(document.fonts, resolvedFont));
  useEffect(() => {
    if (isFontReady(document.fonts, resolvedFont)) { setFontReady(true); return undefined; }
    setFontReady(false);
    return watchFontLoad(document.fonts, resolvedFont, () => setFontReady(true), FONT_WAIT_MS);
  }, [resolvedFont]);

  const {
    file,
    groupLayouts,
    spanChildPlacement,
    spanMergePlacement,
    finalSpans,
    finalEvents,
    collapsedItems,
    finalEras,
    PX_PER_YEAR,
    timelineWidth,
    yearToPx,
    calculatedHeight,
    BASE_LINE_Y,
    exportTop,
    exportBottom,
    normalizedScaleSections,
    compressedMin,
    compressedMax,
    TIMELINE_PADDING,
    decompressYear,
    evFontSize,
    evHeight,
  } = useMemo(() => {
    const file = timelineData.file;
    const passesQuery = (el) => !parsedChipQuery || matchesFilter(el, parsedChipQuery, getElementNoteContent(filterNotes, el), filterContext);
    const events = timelineData.elements.filter(e => e.type === "event" && passesQuery(e));
    const spans = timelineData.elements.filter(e => e.type === "span" && passesQuery(e));
    const eras = timelineData.elements.filter(e => e.type === "era" && passesQuery(e));
    const useCalendar = file?.useCalendar === true;
    const hasDayPrecision = (label) => {
      if (!label || typeof label !== "string") return false;
      const parts = label.split("/").map((part) => part.trim()).filter(Boolean);
      return parts.length === 3;
    };
    const adjustDate = (value, label) => {
      if (!useCalendar) return value;
      if (!Number.isFinite(value)) return value;
      if (hasDayPrecision(label)) return value;
      const scaled = value * 12;
      const isOnMonthGrid = Math.abs(scaled - Math.round(scaled)) < 1e-6;
      if (!isOnMonthGrid) return value;
      return snapToMonthGrid(value);
    };
    const resolveDate = (value, label) => {
      if (!label || typeof label !== "string") {
        return adjustDate(value, label);
      }
      const parsed = parseTimelineInput(label, undefined, false);
      if (Number.isFinite(parsed.value)) {
        return adjustDate(parsed.value, label);
      }
      return adjustDate(value, label);
    };

    const DEFAULT_GROUP = {
      id: "g-main",
      title: "Main",
      order: 0,
      stack: 0,
      visible: true,
      locked: false,
    };
    const DEFAULT_BELOW_GROUP = {
      id: "g-main-below",
      title: "Main (Below)",
      order: 1,
      stack: 1,
      visible: true,
      locked: false,
      belowLine: true,
    };
    const fileGroups = (Array.isArray(file?.groups) && file.groups.length > 0 ? file.groups : [DEFAULT_GROUP]).map((group, index) => ({
      ...group,
      id: group?.id || `g-${index}`,
      order: Number.isFinite(group?.order) ? group.order : index,
      stack: Number.isFinite(group?.stack) ? group.stack : index,
    }));
    const sourceGroups = resolveGroups(fileGroups);
    let disabledGroupIdMap = null;
    const configuredGroups = (() => {
      if (!file?.disableGroups) return sourceGroups;
      const hasBelowLineSource = sourceGroups.some((g) => g?.belowLine);
      disabledGroupIdMap = new Map(
        sourceGroups.map((g) => [g.id, hasBelowLineSource && g.belowLine ? DEFAULT_BELOW_GROUP.id : DEFAULT_GROUP.id])
      );
      return hasBelowLineSource ? [DEFAULT_GROUP, DEFAULT_BELOW_GROUP] : [DEFAULT_GROUP];
    })();
    const groups = configuredGroups.map((group) => ({
      ...group,
      visible: group.visible !== false && !group.isParentHidden,
    }));
    const visibleGroupIds = new Set(
      groups.filter((group) => group.visible !== false).map((group) => group.id)
    );
    const groupIdSet = new Set(groups.map((group) => group.id));
    const defaultGroupId = disabledGroupIdMap ? groups[0].id : fileGroups[0].id;
    const getSafeGroupId = (groupId) => {
      if (disabledGroupIdMap) return disabledGroupIdMap.get(groupId) ?? defaultGroupId;
      return groupIdSet.has(groupId) ? groupId : defaultGroupId;
    };

    const adjustedEvents = events.map((event) => ({
      ...event,
      groupId: getSafeGroupId(event.groupId),
      date: resolveDate(event.date, event.dateLabel),
    }));
    const adjustedSpans = spans.map((span) => ({
      ...span,
      groupId: getSafeGroupId(span.groupId),
      start: resolveDate(span.start, span.startLabel),
      end: resolveDate(span.end, span.endLabel),
    }));
    const visibleAdjustedEvents = adjustedEvents.filter((event) => visibleGroupIds.has(event.groupId));
    const visibleAdjustedSpans = adjustedSpans.filter((span) => visibleGroupIds.has(span.groupId));
    const adjustedEras = eras.map((era) => ({
      ...era,
      start: resolveDate(era.start, era.startLabel),
      end: resolveDate(era.end, era.endLabel),
    }));

    const allYears = [
      ...adjustedEvents.map((e) => e.date),
      ...adjustedSpans.flatMap((s) => [s.start, s.end]),
      ...adjustedEras.flatMap((e) => [e.start, e.end]),
    ];

    const rawMin = Math.min(...allYears);
    const rawMax = Math.max(...allYears);

    const minYear = file?.start ?? rawMin;
    const maxYear = file?.end ?? rawMax;

    const parseScaleValue = (value) => {
      if (typeof value === "number") return value;
      if (typeof value === "string") {
        const parsed = parseTimelineInput(value, undefined, false);
        return Number.isFinite(parsed.value) ? parsed.value : null;
      }
      return null;
    };

    const normalizeScaleSections = (sections, legacyBreaks, min, max) => {
      // Support old breaks format as scale=0 sections
      let raw = Array.isArray(sections) && sections.length > 0
        ? sections
        : Array.isArray(legacyBreaks) && legacyBreaks.length > 0
          ? legacyBreaks.map((b) => ({ ...b, scale: 0 }))
          : [];
      if (raw.length === 0) return [];

      const cleaned = raw
        .map((item) => {
          const startRaw = parseScaleValue(item?.start);
          const endRaw = parseScaleValue(item?.end);
          if (!Number.isFinite(startRaw) || !Number.isFinite(endRaw)) return null;
          const start = Math.min(startRaw, endRaw);
          const end = Math.max(startRaw, endRaw);
          if (start === end) return null;
          const clippedStart = Math.max(min, start);
          const clippedEnd = Math.min(max, end);
          if (clippedEnd <= clippedStart) return null;
          const scale = Math.max(0, Math.min(2, Number(item?.scale) || 0));
          return { start: clippedStart, end: clippedEnd, scale, showBreak: item?.showBreak !== false };
        })
        .filter(Boolean)
        .sort((a, b) => a.start - b.start);

      // Merge overlapping sections with the same scale
      const merged = [];
      cleaned.forEach((current) => {
        const last = merged[merged.length - 1];
        if (!last || current.start > last.end || current.scale !== last.scale) {
          merged.push({ ...current });
        } else {
          last.end = Math.max(last.end, current.end);
        }
      });
      return merged;
    };

    const isLogScale = (file?.scaleType || "default") === "logarithmic";
    const logFactor = Math.max(1, Number(file?.logScaleFactor) || 10);
    const logSpan = maxYear - minYear;

    const normalizedScaleSections = isLogScale
      ? []
      : normalizeScaleSections(file?.scaleSections, file?.breaks, minYear, maxYear);

    const compressYear = (year) => {
      if (isLogScale) {
        if (logSpan <= 0) return year;
        const t = (year - minYear) / logSpan;
        return minYear + logSpan * (1 - Math.log1p(logFactor * (1 - t)) / Math.log1p(logFactor));
      }
      let adjustment = 0;
      for (const section of normalizedScaleSections) {
        const duration = section.end - section.start;
        if (year >= section.end) {
          adjustment += duration * (1 - section.scale);
          continue;
        }
        if (year > section.start) {
          const partial = year - section.start;
          return year - adjustment - partial * (1 - section.scale);
        }
        break;
      }
      return year - adjustment;
    };

    const compressedMin = compressYear(minYear);
    const compressedMax = compressYear(maxYear);
    const range = Math.max(1e-9, compressedMax - compressedMin);

    const decompressYear = (compressedYear) => {
      if (isLogScale) {
        if (logSpan <= 0) return compressedYear;
        const u = (compressedYear - minYear) / logSpan;
        return minYear + logSpan * (1 - (Math.pow(1 + logFactor, 1 - u) - 1) / logFactor);
      }
      let adjustment = 0;
      for (const section of normalizedScaleSections) {
        const duration = section.end - section.start;
        const sectionStartCompressed = section.start - adjustment;
        const sectionCompressedWidth = duration * section.scale;
        if (compressedYear >= sectionStartCompressed + sectionCompressedWidth) {
          adjustment += duration * (1 - section.scale);
          continue;
        }
        if (compressedYear > sectionStartCompressed) {
          const offset = compressedYear - sectionStartCompressed;
          return section.start + (section.scale > 0 ? offset / section.scale : 0);
        }
        break;
      }
      return compressedYear + adjustment;
    };

    // Calculate detail level automatically based on range
    // The detailLevel setting will be used as a multiplier later
    const baseDetailLevel = calculateDetailLevel(range);
    const detailMultiplier = detailOverride ?? file?.detailLevel ?? 1;
    const PX_PER_YEAR = baseDetailLevel * detailMultiplier;
    const TIMELINE_PADDING = 200; // px padding on each end
    const timelineWidth = range * PX_PER_YEAR + (TIMELINE_PADDING * 2);

    const yearToPx = (year) =>
      (compressYear(year) - compressedMin) * PX_PER_YEAR + TIMELINE_PADDING;

    if (showMap || !fontReady) {
      return {
        file,
        groupLayouts: [],
        spanChildPlacement: {},
        spanMergePlacement: {},
        finalSpans: [],
        finalEvents: [],
        collapsedItems: [],
        finalEras: [],
        PX_PER_YEAR,
        timelineWidth,
        yearToPx,
        // Equal, as in the full layout, or the first view opens off-center
        calculatedHeight: 1000,
        BASE_LINE_Y: 1000,
        exportTop: 0,
        exportBottom: 1100,
        normalizedScaleSections,
        compressedMin,
        compressedMax,
        TIMELINE_PADDING,
        decompressYear,
      };
    }

    // spans
    const SPAN_HEIGHT = 23;
    // matches .span-item's font (600 weight, 11px unless the span overrides it)
    const spanLabelCtx = document.createElement("canvas").getContext("2d");
    const measureSpanLabel = (span) => {
      const size = getSpanFontSize(span) ?? 11;
      spanLabelCtx.font = `600 ${size}px ${resolvedFont}`;
      const iconWidth = span.icon && ICON_MAP[span.icon] ? Math.round(size * 0.9) + 3 : 0;
      return spanLabelCtx.measureText(span.title ?? "").width + iconWidth;
    };
    const hasBelowLineGroups = groups.some((g) => g.visible !== false && g.belowLine);
    const SPAN_OFFSET = hasBelowLineGroups ? 34 : 14;
    const SPAN_GAP = 6;
    const SPAN_VERTICAL_GAP = 2;

    // events
    let evWidth = file?.eventWidth;
    let evFontSize = file?.eventFontSize;
    if (evWidth == null && file?.compactEvents) { evWidth = 130; evFontSize = 7; }
    evWidth = evWidth ?? 150;
    evFontSize = evFontSize ?? 10;
    const evHeight = Math.round(evWidth / 6);

    const paddingV = Math.max(2, Math.round(evHeight * 0.08));
    const paddingH = Math.round(evWidth * 0.053);
    const evBorderRadius = Math.round(evWidth * 0.053);
    const noYearHeight = Math.max(10, evHeight - 9);
    const evDateFontSize = Math.max(6, evFontSize - 1);
    const evTagFontSize = Math.max(5, evFontSize - 2);
    const evTagPad = Math.round(evFontSize * 0.6);
    const evDateGap = Math.max(2, Math.round(evFontSize * 0.4));
    const evTileWidth = Math.round(evWidth * 0.193);
    const evBannerHeight = Math.round(evWidth * 0.32);

    const root = document.documentElement;
    root.style.setProperty('--event-width', `${evWidth}px`);
    root.style.setProperty('--event-height', `${evHeight}px`);
    root.style.setProperty('--event-height-noyear', `${noYearHeight}px`);
    root.style.setProperty('--event-pad-v', `${paddingV}px`);
    root.style.setProperty('--event-pad-h', `${paddingH}px`);
    root.style.setProperty('--event-radius', `${evBorderRadius}px`);
    root.style.setProperty('--event-font-size', `${evFontSize}px`);
    root.style.setProperty('--event-date-font-size', `${evDateFontSize}px`);
    root.style.setProperty('--event-date-gap', `${evDateGap}px`);
    root.style.setProperty('--event-tag-font-size', `${evTagFontSize}px`);
    root.style.setProperty('--event-tag-pad', `${evTagPad}px`);
    root.style.setProperty('--event-tile-width', `${evTileWidth}px`);
    root.style.setProperty('--event-banner-height', `${evBannerHeight}px`);
    root.style.setProperty('--event-font-scale', `${evFontSize / 10}`);

    const EVENT_WIDTH = evWidth + 10;
    const EVENT_GAP = 15;
    const LANE_SPACING = evHeight + paddingV * 2 + 4 + 4;
    const BOX_OFFSET = 50;
    const EVENT_MIN_HEIGHT = 29;

    // eras
    const ERA_OFFSET = 34;
    const ERA_BAND_HEIGHT = 27; // must match .era-item height so fill/stack math lines up exactly

    const groupsByStack = groups
      .filter((group) => group.visible !== false)
      .sort((a, b) => {
      const stackDiff = (a.stack ?? 0) - (b.stack ?? 0); // bottom -> top
      if (stackDiff !== 0) return stackDiff;
      return (a.order ?? 0) - (b.order ?? 0);
    });
    const globalSpanChildPlacement = buildSpanChildPlacement(
      visibleAdjustedSpans,
      timelineData?.file?.branchOrdering || "later-first"
    );
    const globalSpanMergePlacement = buildSpanMergePlacement(visibleAdjustedSpans);

    // First pass: calculate with temporary BASE_LINE_Y to determine content extent
    const TEMP_BASE_LINE_Y = 500;
    const interGroupGap = 14;
    const GROUP_BAND_PADDING_Y = 8;
    const GROUP_FIT_PADDING_Y = 12;
    const GROUP_FIT_PADDING_X = 16;
    const GROUP_FIT_GAP = 20;
    const GROUP_FIT_SIDE_GAP = 16;
    // Leaves room for the title at the largest scale 04-timeline.css gives it
    const GROUP_FIT_TITLE_HEIGHT = 20;
    const GROUP_FIT_TITLE_MAX_SCALE = 1.3;
    const GROUP_FIT_TITLE_MAX_WIDTH = 220;
    const COLLAPSED_GROUP_HEIGHT = 24;
    const GROUP_TOGGLE_WIDTH = 13;
    const EMPTY_GROUP_HEIGHT = EVENT_MIN_HEIGHT;
    // wide enough for the tick labels below the line
    const GROUP_LINE_CLEARANCE = 34;
    const EMPTY_GROUP_OFFSET_BELOW = GROUP_LINE_CLEARANCE;
    const EMPTY_GROUP_OFFSET_ABOVE = GROUP_LINE_CLEARANCE;
    const spansByGroup = groupByKey(visibleAdjustedSpans, (span) => span.groupId);
    const eventsByGroup = groupByKey(visibleAdjustedEvents, (event) => event.groupId);
    const measurer = createEventMeasurer({
      EVENT_WIDTH,
      fixedEventHeight: Boolean(file.fixedEventHeight),
      eventWidth: evWidth,
      eventFontSize: evFontSize,
      fontFamily: resolvedFont,
      pinnedTags,
      iconTags: pinnedTags.filter((tag) => tagProperties.has(tag)),
    });
    const layoutGroupItems = (group) => {
      const spansInGroup = spansByGroup.get(group.id) ?? [];
      const eventsInGroup = eventsByGroup.get(group.id) ?? [];
      const spanIdsInGroup = new Set(spansInGroup.map((span) => span.id));
      const groupSpanChildPlacement = {};
      const groupSpanMergePlacement = {};
      for (const { id } of spansInGroup) {
        const placement = globalSpanChildPlacement[id];
        if (placement && spanIdsInGroup.has(placement.parentId)) groupSpanChildPlacement[id] = placement;
        const mergeParentIds = globalSpanMergePlacement[id]?.parentIds.filter((parentId) => spanIdsInGroup.has(parentId));
        if (mergeParentIds?.length > 0) groupSpanMergePlacement[id] = { parentIds: mergeParentIds };
      }

      const isBelowLine = group.belowLine === true;
      const { finalSpans: tempSpans, spanLaneEnds } = layoutSpans({
        spans: spansInGroup,
        yearToPx,
        BASE_LINE_Y: TEMP_BASE_LINE_Y,
        SPAN_HEIGHT,
        SPAN_OFFSET,
        SPAN_GAP,
        SPAN_VERTICAL_GAP,
        spanChildPlacement: groupSpanChildPlacement,
        spanMergePlacement: groupSpanMergePlacement,
        timelineStart: file.start,
        timelineEnd: file.end,
        belowLine: isBelowLine,
        measureSpanLabel: file?.spanLabelsOutside === true ? measureSpanLabel : null,
      });
      const spanBandHeight = calcSpanBandHeight(
        spanLaneEnds.length,
        SPAN_OFFSET,
        SPAN_HEIGHT,
        SPAN_VERTICAL_GAP
      );
      const tempEvents = layoutEvents({
        events: eventsInGroup,
        measurer,
        yearToPx,
        BASE_LINE_Y: TEMP_BASE_LINE_Y,
        spanBandHeight,
        EVENT_WIDTH,
        EVENT_GAP,
        LANE_SPACING,
        BOX_OFFSET,
        negID: file.negID,
        posID: file.posID,
        approxID: file.approxID,
        useCalendar: useCalendar,
        hideDecimals: file.hideDecimals,
        belowLine: isBelowLine,
      });
      return { tempSpans, tempEvents };
    };

    const childGroups = groupByKey(groupsByStack.filter((group) => group.parentId), (group) => group.parentId);
    const drawnStartPx = file.start != null ? yearToPx(file.start) : -Infinity;
    const drawnEndPx = file.end != null ? yearToPx(file.end) : Infinity;
    // The part of a group's own range that is on the timeline
    const getRangeEdges = ({ layout, range }) => {
      if (layout !== GROUP_RANGE) return null;
      const edges = [range?.start, range?.end]
        .filter((date) => Number.isFinite(date?.value))
        .map((date) => yearToPx(resolveDate(date.value, date.label)));
      if (edges.length === 0) return null;
      const left = Math.max(drawnStartPx, Math.min(...edges));
      const right = Math.min(drawnEndPx, Math.max(...edges));
      return left <= right ? { left, right } : null;
    };
    const measureGroupTitle = (title) => {
      spanLabelCtx.font = `600 10px ${resolvedFont}`;
      return Math.min(GROUP_FIT_TITLE_MAX_WIDTH, (spanLabelCtx.measureText(title).width + 14 + GROUP_TOGGLE_WIDTH) * GROUP_FIT_TITLE_MAX_SCALE + 6);
    };

    const lineOutward = (a, b) => (a.belowLine
      ? (b.stack ?? 0) - (a.stack ?? 0) || (a.order ?? 0) - (b.order ?? 0)
      : (a.stack ?? 0) - (b.stack ?? 0) || (a.order ?? 0) - (b.order ?? 0));

    // Lays out a group's own items, then its child groups around them
    const layoutGroup = (group) => {
      const isBelowLine = group.belowLine === true;
      const isFitted = isFittedGroup(group);
      const rangeEdges = getRangeEdges(group);
      const { tempSpans, tempEvents } = layoutGroupItems(group);
      const itemBoxes = [
        ...tempSpans.map((span) => ({
          left: span.left,
          right: Math.max(span.left + span.width, span.labelRight),
          top: span.top,
          bottom: span.top + (span.spanHeight ?? 20),
          item: span,
          isDrawn: span.width > 0,
        })),
        ...tempEvents.map((event) => ({
          left: event._x - event._boxWidth / 2,
          right: event._x + event._boxWidth / 2,
          top: event.top,
          bottom: event.top + (event._boxHeight || 29),
          item: event,
          isDrawn: event._x >= drawnStartPx && event._x <= drawnEndPx,
        })),
      ].filter((item) => item.isDrawn || !isFitted);

      const nearEdge = itemBoxes.length === 0
        ? TEMP_BASE_LINE_Y
        : isBelowLine
          ? Math.min(...itemBoxes.map((item) => item.top))
          : Math.max(...itemBoxes.map((item) => item.bottom));
      const children = (childGroups.get(group.id) ?? []).sort(lineOutward).map(layoutGroup).filter((child) => child.isShown);
      const childDistances = packOutward(
        children.map((child) => ({ left: child.left, right: child.right, height: child.contentHeight })),
        {
          gap: GROUP_FIT_GAP,
          sideGap: GROUP_FIT_SIDE_GAP,
          obstacles: itemBoxes.map((item) => ({ ...item, far: isBelowLine ? item.bottom - nearEdge : nearEdge - item.top })),
        }
      );
      const placedChildren = children.map((child, index) => {
        const top = isBelowLine
          ? nearEdge + childDistances[index]
          : nearEdge - childDistances[index] - child.contentHeight;
        return { ...child, bandTop: top, yOffset: top - child.bandTop };
      });

      const contents = [
        ...itemBoxes,
        ...placedChildren.map((child) => ({ left: child.left, right: child.right, top: child.bandTop, bottom: child.bandTop + child.contentHeight })),
      ];
      const hasItems = contents.length > 0;
      const isCollapsed = isCollapsedGroup(group);
      const allItems = [
        ...itemBoxes.filter((box) => box.isDrawn).map((box) => box.item),
        ...placedChildren.flatMap((child) => child.allItems),
      ];
      const isTitleShown = isFitted && !group.hideBand && Boolean(group.title);
      const titleHeight = isTitleShown ? GROUP_FIT_TITLE_HEIGHT : 0;
      let contentHeight = EMPTY_GROUP_HEIGHT + titleHeight;
      let bandTop = isBelowLine
        ? TEMP_BASE_LINE_Y + EMPTY_GROUP_OFFSET_BELOW
        : TEMP_BASE_LINE_Y - (contentHeight + EMPTY_GROUP_OFFSET_ABOVE);
      let left = -Infinity;
      let right = Infinity;
      if (hasItems) {
        const contentTop = Math.min(...contents.map((item) => item.top));
        const contentBottom = Math.max(...contents.map((item) => item.bottom));
        const paddingY = isFitted ? GROUP_FIT_PADDING_Y : GROUP_BAND_PADDING_Y;
        const paddedHeight = (contentBottom - contentTop) + paddingY * 2;
        const minHeight = Math.max(EVENT_MIN_HEIGHT, paddedHeight);
        contentHeight = minHeight + titleHeight;
        bandTop = contentTop - paddingY - (minHeight - paddedHeight) / 2 - titleHeight;
        if (isFitted) {
          left = Math.min(...contents.map((item) => item.left)) - GROUP_FIT_PADDING_X;
          right = Math.max(...contents.map((item) => item.right)) + GROUP_FIT_PADDING_X;
        }
      }
      if (rangeEdges) {
        left = hasItems ? Math.min(left, rangeEdges.left) : rangeEdges.left;
        right = hasItems ? Math.max(right, rangeEdges.right) : rangeEdges.right;
      }
      if (isTitleShown) right = Math.max(right, left + measureGroupTitle(isCollapsed ? `${group.title} ${allItems.length}` : group.title));
      if (isCollapsed) contentHeight = COLLAPSED_GROUP_HEIGHT;

      return {
        id: group.id,
        title: group.title || group.id,
        order: group.order,
        stack: group.stack,
        depth: group.depth ?? 0,
        bgColor: group.bgColor,
        hideBand: Boolean(group.hideBand),
        visible: group.visible !== false,
        belowLine: isBelowLine,
        isFitted,
        isCollapsed,
        canCollapse: isCollapsed || hasItems,
        allItems,
        tempSpans: isCollapsed ? [] : tempSpans,
        tempEvents: isCollapsed ? [] : tempEvents,
        children: isCollapsed ? [] : placedChildren,
        // Without items or a range, a fitted group has no dates to sit at
        isShown: hasItems || ((!isFitted || rangeEdges !== null) && file?.autoHideEmptyGroups !== true),
        contentHeight,
        bandTop,
        left,
        right,
      };
    };
    const rootGroupLayouts = groupsByStack
      .filter((group) => !group.parentId)
      .map(layoutGroup)
      .filter((group) => group.isShown);
    measurer.dispose();

    // Placed by outline edge so empty and filled groups sit the same distance from the line
    const placeRootGroups = (roots, isBelowLine) => {
      const distances = packOutward(
        roots.map((group) => ({
          left: group.left,
          right: group.right,
          height: group.contentHeight,
          gap: group.isFitted ? GROUP_FIT_GAP : interGroupGap,
        })),
        { gap: interGroupGap, sideGap: GROUP_FIT_SIDE_GAP }
      );
      return roots.map((group, index) => {
        const distance = GROUP_LINE_CLEARANCE + distances[index];
        const top = isBelowLine
          ? TEMP_BASE_LINE_Y + distance
          : TEMP_BASE_LINE_Y - distance - group.contentHeight;
        return { ...group, bandTop: top, yOffset: top - group.bandTop };
      });
    };
    const aboveLineLayouts = placeRootGroups(rootGroupLayouts.filter((g) => !g.belowLine), false);
    // below the line the stack runs the other way, matching the panel list
    const belowLineLayouts = placeRootGroups(rootGroupLayouts.filter((g) => g.belowLine).sort(lineOutward), true);

    // Calculate dynamic timeline height based on temporary layout
    const aboveLineTopExtents = aboveLineLayouts.map((g) => g.bandTop);
    const maxGroupTop = aboveLineTopExtents.length > 0
      ? Math.min(...aboveLineTopExtents)
      : TEMP_BASE_LINE_Y;
    const tempEraTop = TEMP_BASE_LINE_Y + ERA_OFFSET;
    const maxEraTop = eras.length > 0 ? tempEraTop : TEMP_BASE_LINE_Y;

    const topExtent = Math.min(maxGroupTop, maxEraTop);
    const aboveBaseline = TEMP_BASE_LINE_Y - topExtent;
    const ERA_GAP = 0;
    const eraOffsets = assignEraLanes(adjustedEras, ERA_BAND_HEIGHT, ERA_GAP);
    const maxEraBottom = adjustedEras.length > 0
      ? Math.max(...adjustedEras.map((era) => {
          const sizeMultiplier = era.eraSize === "extra-thick" ? 3 : era.eraSize === "thick" ? 2 : 1;
          return (eraOffsets.get(era.id) ?? 0) + ERA_BAND_HEIGHT * sizeMultiplier;
        }))
      : 0;

    const belowLineBottomExtents = belowLineLayouts.map((g) => g.bandTop + g.contentHeight);
    const belowLineGroupsExtent = belowLineBottomExtents.length > 0
      ? Math.max(...belowLineBottomExtents) - TEMP_BASE_LINE_Y
      : 0;

    const eraSpace = adjustedEras.length > 0
      ? ERA_OFFSET + maxEraBottom + 8
      : 0;
    const belowBaseline = belowLineGroupsExtent + eraSpace
      + (belowLineGroupsExtent === 0 && eraSpace === 0 ? 30 : 0);

    const calculatedHeight = aboveBaseline + belowBaseline;
    const BASE_LINE_Y = calculatedHeight;
    // The axis sits at calculatedHeight with eras and below-line groups under it; exports use this extent
    const EXPORT_PAD = 40;
    const exportTop = Math.max(0, BASE_LINE_Y - aboveBaseline - EXPORT_PAD);
    const exportBottom = BASE_LINE_Y + belowBaseline + EXPORT_PAD;

    // Tops are offsets from the line, so the final layout is the first pass moved to the real one.
    // A child also moves with every group it is inside of.
    const groupLayouts = [];
    const finishGroup = ({ tempSpans, tempEvents, children, yOffset, bandTop, ...group }, parentDy) => {
      const dy = parentDy + yOffset;
      const place = (item) => ({ ...item, groupId: group.id, top: item.top + dy });
      const extentTop = bandTop + parentDy;
      groupLayouts.push({
        ...group,
        finalSpans: tempSpans.map(place),
        finalEvents: tempEvents.map(place),
        extentTop,
        extentBottom: extentTop + group.contentHeight,
      });
      children.forEach((child) => finishGroup(child, dy));
    };
    [...aboveLineLayouts, ...belowLineLayouts].forEach((group) => finishGroup(group, BASE_LINE_Y - TEMP_BASE_LINE_Y));
    groupLayouts.sort((a, b) => a.depth - b.depth || (a.order ?? 0) - (b.order ?? 0));

    const finalSpans = [];
    const finalEvents = [];
    const collapsedItems = [];
    groupLayouts.forEach((group) => {
      finalSpans.push(...group.finalSpans);
      finalEvents.push(...group.finalEvents);
      if (group.isCollapsed) collapsedItems.push(...group.allItems.map((item) => ({ item, barId: group.id })));
    });
    // Without its parent drawn, an extending span is drawn as a plain one
    const collapsedIds = new Set(collapsedItems.map(({ item }) => item.id));
    const spanChildPlacement = Object.fromEntries(
      Object.entries(globalSpanChildPlacement).filter(([, placement]) => !collapsedIds.has(placement.parentId))
    );
    const spanMergePlacement = globalSpanMergePlacement;

    const tlStartPx = file.start != null ? yearToPx(file.start) : null;
    const tlEndPx = file.end != null ? yearToPx(file.end) : null;
    const ERA_FUZZ = 24; 
    const finalEras = adjustedEras.map((era) => {
      const rawLeft = yearToPx(era.start);
      const rawRight = yearToPx(era.end);
      const clampedLeft = tlStartPx != null ? Math.max(rawLeft, tlStartPx) : rawLeft;
      const clampedRight = tlEndPx != null ? Math.min(rawRight, tlEndPx) : rawRight;
      const laneOffset = eraOffsets.get(era.id) ?? 0;
      const sizeMultiplier = era.eraSize === "extra-thick" ? 3 : era.eraSize === "thick" ? 2 : 1;
      const top = Math.floor(BASE_LINE_Y + belowLineGroupsExtent + ERA_OFFSET + laneOffset);
      const left = Math.floor(clampedLeft);
      const width = Math.ceil(clampedRight) - left;
      const height = ERA_BAND_HEIGHT * sizeMultiplier;
      const fuzzStart = era.fuzzyStart === true && clampedLeft === rawLeft ? ERA_FUZZ : 0;
      const fuzzEnd = era.fuzzyEnd === true && clampedRight === rawRight ? ERA_FUZZ : 0;
      let fuzz = null;
      if (fuzzStart || fuzzEnd) {
        const fuzzWidth = width + fuzzStart + fuzzEnd;
        let fadeInPx = fuzzStart * 2;
        let fadeOutPx = fuzzEnd * 2;
        if (fadeInPx + fadeOutPx > fuzzWidth) {
          const scale = fuzzWidth / (fadeInPx + fadeOutPx);
          fadeInPx *= scale;
          fadeOutPx *= scale;
        }
        fuzz = { left: left - fuzzStart, width: fuzzWidth, fadeInPx, fadeOutPx };
      }
      return {
        ...era,
        height,
        left,
        width,
        top,
        fuzz,
      };
    }).filter((era) => era.width > 0);
    // abutting fuzzy edges: keep the earlier era solid under the later one's fade-in so the crossfade stays opaque
    for (const era of finalEras) {
      if (!era.fuzz?.fadeOutPx) continue;
      const endPx = yearToPx(era.end);
      const next = finalEras.find((o) => o !== era && o.fuzz?.fadeInPx > 0
        && Math.abs(yearToPx(o.start) - endPx) < 0.5
        && (eraOffsets.get(o.id) ?? 0) === (eraOffsets.get(era.id) ?? 0));
      if (next) era.fuzz.fadeOutPx = 0;
    }
    // later fuzz layers paint on top so fade-ins blend over the solid underlap
    finalEras.sort((a, b) => a.start - b.start);

    return {
      file,
      groupLayouts,
      spanChildPlacement,
      spanMergePlacement,
      finalSpans,
      finalEvents,
      collapsedItems,
      finalEras,
      PX_PER_YEAR,
      timelineWidth,
      yearToPx,
      calculatedHeight,
      BASE_LINE_Y,
      exportTop,
      exportBottom,
      normalizedScaleSections,
      compressedMin,
      compressedMax,
      TIMELINE_PADDING,
      decompressYear,
      evFontSize,
      evHeight,
    };
  }, [timelineData, pinnedTags, tagProperties, showMap, parsedChipQuery, filterContext, resolvedFont, fontReady, detailOverride, filterNotes]);

  const ticks = useMemo(() => {
    const minYear = file?.start;
    const maxYear = file?.end;
    if (!Number.isFinite(minYear) || !Number.isFinite(maxYear) || maxYear < minYear) {
      return [];
    }

    const nextTicks = [];
    const safeScale = Math.max(currentScale, 0.01);
    const screenPxPerYear = PX_PER_YEAR * safeScale;
    const screenPxPerMonth = screenPxPerYear / 12;
    const screenPxPerDay = screenPxPerYear / 365.2425;
    const useCalendar = file?.useCalendar === true && minYear >= 0 && maxYear <= 9999;
    const tickDensityMult = Math.max(0.01, file?.tickDensity ?? 1);
    const targetTickPx = 24 / tickDensityMult;
    const targetDayTickPx = 72 / tickDensityMult;
    const targetMonthTickPx = 96 / tickDensityMult;
    const targetYearTickPx = useCalendar ? targetTickPx : 96 / tickDensityMult;
    const maxDayInterval = 7;
    const epsilon = 1e-6;
    const visibleSegments = [];
    let cursor = minYear;
    normalizedScaleSections.forEach((section) => {
      const start = Math.max(minYear, section.start);
      const end = Math.min(maxYear, section.end);
      if (end <= start + epsilon) return;
      if (cursor < start - epsilon) {
        visibleSegments.push({ start: cursor, end: start, scale: 1 });
      }
      visibleSegments.push({ start, end, scale: section.scale });
      cursor = Math.max(cursor, end);
    });
    if (cursor < maxYear - epsilon) {
      visibleSegments.push({ start: cursor, end: maxYear, scale: 1 });
    }
    if (visibleSegments.length === 0) {
      visibleSegments.push({ start: minYear, end: maxYear, scale: 1 });
    }

    const pushTick = (tick) => {
      const value = Number(tick.value);
      if (!Number.isFinite(value) || value < minYear - epsilon || value > maxYear + epsilon) return;
      const normalizedValue = Number(value.toFixed(9));
      const last = nextTicks[nextTicks.length - 1];
      if (last && Math.abs(last.value - normalizedValue) < 1e-6) return;
      nextTicks.push({ ...tick, value: normalizedValue });
    };

    // Round tick labels are picked in displayed years; the missing year 0 lands on 1 CE
    const noYearZero = file?.noYearZero === true;
    const tickValueForYear = (year) => (!noYearZero ? year : year < 0 ? year + 1 : Math.max(year, 1));

    if (file?.scaleType === "logarithmic") {
      const lf = Math.max(1, Number(file?.logScaleFactor) || 10);
      const ls = maxYear - minYear;
      const logDecompress = (c) => {
        if (ls <= 0) return c;
        const u = (c - minYear) / ls;
        return minYear + ls * (1 - (Math.pow(1 + lf, 1 - u) - 1) / lf);
      };
      const compFineStep = targetYearTickPx / Math.max(PX_PER_YEAR * safeScale, 1e-9) / 10;
      for (let compPos = minYear; compPos <= maxYear + epsilon; compPos += compFineStep) {
        const clampedComp = Math.min(compPos, maxYear);
        const realYear = axisToDisplayYear(logDecompress(clampedComp), noYearZero);
        const absYear = Math.max(Math.abs(realYear), 1);
        const magnitude = Math.floor(Math.log10(absYear));
        const roundTo = Math.pow(10, Math.max(0, magnitude - 2));
        const niceTick = Math.round(realYear / roundTo) * roundTo;
        pushTick({ value: tickValueForYear(niceTick) });
      }
      nextTicks.sort((a, b) => a.value - b.value);
      return nextTicks;
    }

    for (const segment of visibleSegments) {
      if (segment.scale <= 0) continue;
      const localScreenPxPerYear = screenPxPerYear * segment.scale;
      const localScreenPxPerMonth = screenPxPerMonth * segment.scale;
      const localScreenPxPerDay = screenPxPerDay * segment.scale;

      if (useCalendar) {
        const dayInterval = Math.max(1, Math.ceil(targetDayTickPx / Math.max(localScreenPxPerDay, 0.000001)));
        if (dayInterval <= maxDayInterval) {
          const start = fractionalYearToDate(segment.start);
          const dateCursor = new Date(Date.UTC(start.year, start.month - 1, start.day));
          for (let i = 0; i < 5000; i += 1) {
            const y = dateCursor.getUTCFullYear();
            const m = dateCursor.getUTCMonth() + 1;
            const d = dateCursor.getUTCDate();
            const value = y + (m - 1) / 12 + (d - 1) / (daysInMonth(y, m) * 12);
            if (value > segment.end + epsilon) break;
            if (value >= segment.start - epsilon) {
              pushTick({ value, label: `${monthLabels()[m - 1]} ${d}` });
            }
            dateCursor.setUTCDate(dateCursor.getUTCDate() + dayInterval);
          }
          continue;
        }

        const monthInterval = Math.max(1, Math.ceil(targetMonthTickPx / Math.max(localScreenPxPerMonth, 0.000001)));
        if (monthInterval <= 12) {
          const start = fractionalYearToDate(segment.start);
          const end = fractionalYearToDate(segment.end);
          const startAbsMonth = start.year * 12 + (start.month - 1);
          const endAbsMonth = end.year * 12 + (end.month - 1);
          for (let absMonth = startAbsMonth; absMonth <= endAbsMonth; absMonth += monthInterval) {
            const y = Math.floor(absMonth / 12);
            const monthIndex = absMonth % 12;
            const value = y + monthIndex / 12;
            if (value < segment.start - epsilon || value > segment.end + epsilon) continue;
            pushTick({ value, label: `${monthLabels()[monthIndex]} ${y}` });
          }
          continue;
        }
      }

      let step = pickStep(targetYearTickPx / Math.max(localScreenPxPerYear, 0.000001));
      if (Math.max(Math.abs(minYear), Math.abs(maxYear)) >= 100) step = Math.max(1, step);
      const firstYear = axisToDisplayYear(segment.start, noYearZero);
      const lastYear = axisToDisplayYear(segment.end, noYearZero);
      const startTick = Math.ceil(firstYear / step) * step;
      for (let year = startTick; year <= lastYear + epsilon; year += step) {
        const y = tickValueForYear(year);
        if (y < segment.start - epsilon || y > segment.end + epsilon) continue;
        pushTick({ value: y });
      }
    }

    nextTicks.sort((a, b) => a.value - b.value);
    return nextTicks;
  }, [file, PX_PER_YEAR, currentScale, normalizedScaleSections]);

  const finalSpanById = useMemo(
    () => new Map(finalSpans.map((span) => [span.id, span])),
    [finalSpans]
  );
  const groupLayoutById = useMemo(
    () => new Map(groupLayouts.map((group) => [group.id, group])),
    [groupLayouts]
  );
  const extensionParentRoundedSet = useMemo(() => {
    const ids = new Set();
    finalSpans.forEach((childSpan) => {
      const placement = spanChildPlacement[childSpan.id];
      if (!placement || placement.mode !== "extend") return;
      const parentSpan = finalSpanById.get(placement.parentId);
      if (!parentSpan) return;
      const childH = childSpan.spanHeight ?? 20;
      const parentH = parentSpan.spanHeight ?? 20;
      const parentIsLarger = parentH > childH + 0.1;
      if (parentIsLarger && parentSpan.spanSize !== "thin") {
        ids.add(parentSpan.id);
      }
    });
    return ids;
  }, [finalSpans, spanChildPlacement, finalSpanById]);
  const spanRenderTopById = useMemo(() => {
    const tops = new Map(finalSpans.map((span) => [span.id, span.top]));
    const adjacency = new Map();
    finalSpans.forEach((span) => adjacency.set(span.id, new Set()));
    finalSpans.forEach((span) => {
      const placement = spanChildPlacement[span.id];
      if (!placement || !isSameRowMode(placement.mode)) return;
      const parentId = placement.parentId;
      if (!adjacency.has(parentId)) return;
      adjacency.get(span.id)?.add(parentId);
      adjacency.get(parentId)?.add(span.id);
    });

    const visited = new Set();
    finalSpans.forEach((startSpan) => {
      if (visited.has(startSpan.id)) return;
      const stack = [startSpan.id];
      const componentIds = [];
      while (stack.length > 0) {
        const id = stack.pop();
        if (!id || visited.has(id)) continue;
        visited.add(id);
        componentIds.push(id);
        adjacency.get(id)?.forEach((nextId) => {
          if (!visited.has(nextId)) stack.push(nextId);
        });
      }
      if (componentIds.length <= 1) return;

      const componentSpans = componentIds
        .map((id) => finalSpanById.get(id))
        .filter(Boolean);
      if (componentSpans.length <= 1) return;

      // Keep the largest span fixed in its lane; center smaller spans around it.
      const anchor = componentSpans.reduce((best, current) => {
        const bestH = best?.spanHeight ?? 20;
        const currentH = current?.spanHeight ?? 20;
        return currentH > bestH ? current : best;
      }, componentSpans[0]);
      const anchorH = anchor?.spanHeight ?? 20;
      const anchorTop = tops.get(anchor.id) ?? anchor.top;
      const anchorCenter = anchorTop + anchorH / 2;

      componentSpans.forEach((span) => {
        const spanH = span.spanHeight ?? 20;
        if (span.id === anchor.id || spanH >= anchorH - 0.1) {
          tops.set(span.id, span.top);
          return;
        }
        tops.set(span.id, anchorCenter - spanH / 2);
      });
    });

    return tops;
  }, [finalSpans, spanChildPlacement, finalSpanById]);
  const collapsedBarByItemId = useMemo(() => new Map(collapsedItems.map(({ item, barId }) => [item.id, barId])), [collapsedItems]);
  const spanColorById = useMemo(
    () => new Map([...finalSpans, ...collapsedItems.map(({ item }) => item)].map((item) => [item.id, item.color])),
    [finalSpans, collapsedItems]
  );
  const connectionPairs = useMemo(
    () => redirectPairs(buildConnectionPairs([...finalSpans, ...finalEvents, ...collapsedItems.map(({ item }) => item)]), collapsedBarByItemId),
    [finalSpans, finalEvents, collapsedItems, collapsedBarByItemId]
  );
  // A parent that ended before the child starts gets a line across the gap instead of a branch connector
  const { branchLinks, gapRelationPairs } = useMemo(() => {
    const links = [];
    const pairs = [];
    const addLink = (span, parent) => {
      if (parent.end < span.start - 1e-6) pairs.push({ fromId: parent.id, toId: span.id, reversed: false, plain: true });
      else links.push({ span, parentSpan: parent });
    };
    for (const span of finalSpans) {
      const placement = spanChildPlacement[span.id];
      const parent = placement && finalSpanById.get(placement.parentId);
      if (parent && placement.mode !== "extend") addLink(span, parent);
      for (const id of getExtraParents(span)) {
        const extra = finalSpanById.get(id);
        if (extra) addLink(span, extra);
      }
    }
    return { branchLinks: links, gapRelationPairs: pairs };
  }, [finalSpans, spanChildPlacement, finalSpanById]);
  const branchChildIds = useMemo(() => new Set(branchLinks.map(({ span }) => span.id)), [branchLinks]);
  // Spans linked both upward and downward: each connector stops mid-span so neither fills in the other's curve
  const { splitBranchIds, splitMergeIds } = useMemo(() => {
    const topOf = (span) => spanRenderTopById.get(span.id) ?? span.top;
    const idsLinkedBothWays = (links) => {
      const up = new Set();
      const down = new Set();
      for (const { span, parentSpan } of links) {
        const delta = topOf(parentSpan) - topOf(span);
        if (Math.abs(delta) >= 0.5) (delta < 0 ? up : down).add(span.id);
      }
      return new Set([...up].filter((id) => down.has(id)));
    };
    const mergeLinks = finalSpans.flatMap((span) => (spanMergePlacement[span.id]?.parentIds ?? [])
      .map((id) => ({ span, parentSpan: finalSpanById.get(id) }))
      .filter(({ parentSpan }) => parentSpan?.width > 0));
    return { splitBranchIds: idsLinkedBothWays(branchLinks), splitMergeIds: idsLinkedBothWays(mergeLinks) };
  }, [branchLinks, finalSpans, spanMergePlacement, finalSpanById, spanRenderTopById]);
  // Event boxes vary with thumbnails, font size, wrapping and theme padding, so arrows use the drawn size
  const [eventBoxSizes, setEventBoxSizes] = useState(() => new Map());
  // Arrows route around every event, so with connections each new layout is drawn in full once to measure it
  const [measuredEvents, setMeasuredEvents] = useState(null);
  const drawAll = drawAllForExport || (connectionPairs.length > 0 && measuredEvents !== finalEvents);
  useLayoutEffect(() => {
    const root = timelineRef.current;
    if (!root || connectionPairs.length === 0) return;
    const next = new Map();
    root.querySelectorAll(".group-layer .event[data-id]").forEach((el) => {
      next.set(el.dataset.id, { width: el.offsetWidth, height: el.offsetHeight });
    });
    setEventBoxSizes((prev) => {
      if (prev.size === next.size && [...next].every(([id, size]) => prev.get(id)?.width === size.width && prev.get(id)?.height === size.height)) return prev;
      return next;
    });
    setMeasuredEvents(finalEvents);
  }, [connectionPairs, finalEvents, fontReady]);
  const isDrawn = (left, right, top = -Infinity, bottom = Infinity) => {
    if (drawAll) return true;
    if (!drawWindow) return false;
    return !(right < drawWindow.left || left > drawWindow.right || bottom < drawWindow.top || top > drawWindow.bottom);
  };
  const isSpanDrawn = (span) => span.id === selectedId || isDrawn(
    span.left,
    span.left + span.width + (span.labelOutside ? OUTSIDE_LABEL_PX : 0),
    span.top,
    span.top + (span.spanHeight ?? 20)
  );
  const isLinkDrawn = (x, span, other) => isDrawn(
    x,
    x,
    Math.min(span.top, other?.top ?? span.top),
    Math.max(span.top, other?.top ?? span.top)
  );
  // Selecting an element pans to its DOM node, so the selected one is always there
  const isEventDrawn = (event) => event.id === selectedId || isDrawn(
    event._x - event._boxWidth / 2,
    event._x + event._boxWidth / 2,
    event.top,
    event.top + (event._boxHeight || 29)
  );
  const connectionArrows = useMemo(() => {
    if (connectionPairs.length + gapRelationPairs.length === 0) return [];
    const boxes = new Map();
    const colors = new Map();
    for (const span of finalSpans) {
      if (span.width <= 0) continue;
      boxes.set(span.id, { left: span.left, width: span.width, top: spanRenderTopById.get(span.id) ?? span.top, height: span.spanHeight ?? 20 });
      colors.set(span.id, span.color);
    }
    for (const event of finalEvents) {
      // events outside the timeline's range aren't drawn, so they have no measured size and get no arrows
      const drawn = eventBoxSizes.get(event.id);
      if (!drawn) continue;
      const stem = groupLayoutById.get(event.groupId)?.belowLine ? "top" : "bottom";
      boxes.set(event.id, { left: event._x - drawn.width / 2, width: drawn.width, top: event.top, height: drawn.height, stem });
      colors.set(event.id, event.color || spanColorById.get(event.parents?.[0]));
    }
    for (const group of groupLayouts) {
      if (!group.isCollapsed) continue;
      const left = Math.max(0, group.left);
      boxes.set(group.id, { left, width: Math.min(timelineWidth, group.right + BAND_BORDERS_PX) - left, top: group.extentTop, height: group.contentHeight + BAND_BORDERS_PX });
      // group colors are often too pale for a thin line
      colors.set(group.id, group.allItems.find((item) => item.color)?.color || group.bgColor);
    }
    return buildConnectionArrows([...connectionPairs, ...gapRelationPairs], boxes, { curved: file?.curvedConnections === true }).map((arrow) => ({
      ...arrow,
      key: `${arrow.plain ? "relation" : "connection"}:${arrow.fromId}->${arrow.toId}`,
      // like branch connectors, a relation line takes the child's color
      color: colors.get(arrow.plain ? arrow.toId : arrow.fromId) || "var(--secondary-text)",
    }));
  }, [connectionPairs, gapRelationPairs, finalSpans, finalEvents, eventBoxSizes, spanRenderTopById, spanColorById, groupLayouts, groupLayoutById, timelineWidth, file?.curvedConnections]);
  // Parents come before their children, so the innermost match for a point is the last one
  const groupBandBoxes = useMemo(() => groupLayouts.map((group) => ({
    groupId: group.id,
    top: Math.max(0, group.extentTop),
    height: Math.max(1, group.extentBottom - group.extentTop),
    left: group.left,
    right: group.right,
    isFitted: group.isFitted,
    belowLine: group.belowLine,
  })), [groupLayouts]);
  const groupLineEdgeById = useMemo(
    () => new Map(groupBandBoxes.map((box) => [box.groupId, box.belowLine ? box.top : box.top + box.height])),
    [groupBandBoxes]
  );
  const renderLegacyLayers = file?.debugLegacyLayers === true;

  useLayoutEffect(() => {
    const timelineEl = timelineRef.current;
    if (!timelineEl) return;
    const spanNodes = [...timelineEl.querySelectorAll(".span-item")];
    // Measure with years visible so the decision is consistent. Reads stay apart from writes: mixing them reflows per span.
    spanNodes.forEach((spanNode) => spanNode.classList.remove("hide-span-years"));
    const truncatedNodes = spanNodes.filter((spanNode) => {
      const titleNode = spanNode.querySelector(".span-title");
      if (!titleNode || !spanNode.querySelector(".span-years")) return false;
      return titleNode.scrollWidth - titleNode.clientWidth > 1;
    });
    truncatedNodes.forEach((spanNode) => spanNode.classList.add("hide-span-years"));
  }, [
    drawWindow,
    drawAll,
    finalSpans,
    groupLayouts,
    renderLegacyLayers,
    selectedId,
    file?.useCalendar,
    file?.hideDecimals,
    file?.negID,
    file?.posID,
    file?.noYearZero,
    file?.approxID,
    file?.showDurations,
  ]);

  // Notify parent of height changes
  useEffect(() => {
    if (onHeightChange) {
      onHeightChange(calculatedHeight);
    }
  }, [calculatedHeight, onHeightChange]);

  useEffect(() => {
    // Skip during animation - year label is updated directly via DOM
    if (isPlaying) return;

    const next = getSliderYear(sliderValue);
    if (!next) return;
    if (next.year !== lastViewportYearRef.current) {
      lastViewportYearRef.current = next.year;
      publishViewportYear(next.year);
    }
    lastSliderLabelRef.current = next.label;
    setSliderYearLabel(next.label);
    // Painting while panning leaves the DOM ahead of the state React compares against
    if (yearLabelRef.current && !sliderCommitTimerRef.current) yearLabelRef.current.textContent = next.label;
  }, [
    sliderValue,
    isPlaying,
    currentScale,
    timelineWidth,
    PX_PER_YEAR,
    compressedMin,
    compressedMax,
    TIMELINE_PADDING,
    decompressYear,
    file,
    publishViewportYear,
  ]);

  // Keep the timeline anchored when height changes
  useLayoutEffect(() => {
    const prev = prevCalculatedHeightRef.current;
    if (prev !== null && prev !== calculatedHeight) {
      const scale = scaleRef.current;
      translateRef.current.y += (prev - calculatedHeight) * scale;
      applyTransform();
    }
    prevCalculatedHeightRef.current = calculatedHeight;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calculatedHeight]);

  // A toggled group keeps its title under the pointer
  useLayoutEffect(() => {
    const anchor = toggledGroupRef.current;
    if (!anchor) return;
    const box = groupBandBoxes.find((item) => item.groupId === anchor.groupId);
    if (!box || groupLayoutById.get(anchor.groupId)?.isCollapsed !== anchor.isCollapsed) return;
    toggledGroupRef.current = null;
    translateRef.current.y = anchor.screenY - box.top * scaleRef.current;
    applyTransform();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupBandBoxes, groupLayoutById]);

  // Re-anchor horizontal pan after a detail level change rescales time spacing
  useLayoutEffect(() => {
    const anchor = detailAnchorRef.current;
    const container = containerRef.current;
    if (!anchor || !container) return;
    detailAnchorRef.current = null;
    const nextCanvasX = TIMELINE_PADDING + (anchor.canvasX - TIMELINE_PADDING) * anchor.ratio;
    translateRef.current.x = anchor.localX - nextCanvasX * scaleRef.current;
    const { minX, maxX, range } = getPanBounds(container);
    translateRef.current.x = Math.min(maxX, Math.max(minX, translateRef.current.x));
    applyTransform();
    if (!isPlaying && range > 0) {
      queueSliderValue(Math.min(100, Math.max(0, ((maxX - translateRef.current.x) / range) * 100)));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [PX_PER_YEAR]);

  const applyTransform = () => {
    const timelineEl = timelineRef.current;
    if (!timelineEl) return;

    const { x, y } = translateRef.current;
    const scale = scaleRef.current;
    timelineEl.style.transformOrigin = "0 0";
    timelineEl.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    // Counter-scale group band labels
    const GROUP_LABEL_MAX_INV_SCALE = 2;
    // Set on the bands only: an inherited variable on the canvas restyles every element in it
    groupBandsRef.current?.style.setProperty(
      "--group-label-inv-scale",
      String(Math.min(1 / scale, GROUP_LABEL_MAX_INV_SCALE))
    );
    drawGridRef.current?.();
    updateDrawWindow();
  };

  const updateDrawWindow = () => {
    const { width, height } = viewportSizeRef.current;
    if (!width || !height) return;
    const scale = scaleRef.current;
    const viewWidth = width / scale;
    const viewHeight = height / scale;
    const left = -translateRef.current.x / scale;
    const top = -translateRef.current.y / scale;
    const current = drawWindowRef.current;
    if (
      current &&
      current.viewWidth <= viewWidth * 1.5 &&
      left - viewWidth * DRAW_SLACK >= current.left &&
      left + viewWidth * (1 + DRAW_SLACK) <= current.right &&
      top - viewHeight * DRAW_SLACK >= current.top &&
      top + viewHeight * (1 + DRAW_SLACK) <= current.bottom
    ) return;
    const next = {
      viewWidth,
      left: left - viewWidth * DRAW_MARGIN - DRAW_BLEED_PX,
      right: left + viewWidth * (1 + DRAW_MARGIN) + DRAW_BLEED_PX,
      top: top - viewHeight * DRAW_MARGIN - DRAW_BLEED_PX,
      bottom: top + viewHeight * (1 + DRAW_MARGIN) + DRAW_BLEED_PX,
    };
    drawWindowRef.current = next;
    setDrawWindow(next);
  };

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const sync = () => {
      viewportSizeRef.current = { width: container.clientWidth, height: container.clientHeight };
      drawGridRef.current?.();
      updateDrawWindow();
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Not callable from an effect body: flushSync can't render there
  const drawEverything = () => {
    drawAllCountRef.current += 1;
    flushSync(() => setDrawAllForExport(true));
    return () => {
      drawAllCountRef.current -= 1;
      if (drawAllCountRef.current === 0) setDrawAllForExport(false);
    };
  };

  const queueSliderValue = (nextValue) => {
    pendingSliderValueRef.current = nextValue;
    if (sliderRafRef.current) return;
    sliderRafRef.current = requestAnimationFrame(() => {
      sliderRafRef.current = null;
      const value = pendingSliderValueRef.current;
      pendingSliderValueRef.current = null;
      if (typeof value === "number") {
        const delta = Math.abs(value - sliderValueRef.current);
        if (delta >= 0.001) moveSliderRef.current(value);
      }
    });
  };

  const getSliderYear = (value) => {
    const container = containerRef.current;
    if (!container) return null;
    const { maxX, range } = getPanBounds(container);
    const centerPx = (value / 100) * range - maxX + container.clientWidth / 2;
    const compressedYear = (centerPx / scaleRef.current - TIMELINE_PADDING) / PX_PER_YEAR + compressedMin;
    const rawYear = decompressYear(Math.min(Math.max(compressedYear, compressedMin), compressedMax));
    const showCalendar = file?.useCalendar === true;
    const year = showCalendar ? snapToDayGrid(rawYear) : Math.round(rawYear);
    return { year, label: formatYear(year, file.negID, file.posID, showCalendar, file.hideDecimals) };
  };

  const getSliderIndicator = (value) => {
    const container = containerRef.current;
    if (!container) return { left: "50%", width: "10%" };
    const viewportWidth = container.clientWidth;
    const extra = Math.max(0, viewportWidth / 2 - TIMELINE_PADDING * scaleRef.current);
    const totalScrollable = timelineWidth * scaleRef.current + extra * 2;
    const widthPercent = Math.min(100, (viewportWidth / totalScrollable) * 100);
    return { left: `${widthPercent / 2 + (value / 100) * (100 - widthPercent)}%`, width: `${widthPercent}%` };
  };

  // Slider state re-renders the canvas, so it only catches up once panning settles. The map filters by it, so there it stays live.
  const sliderCommitTimerRef = useRef(null);
  const moveSlider = (value) => {
    sliderValueRef.current = value;
    if (showMap) {
      setSliderValue(value);
      return;
    }
    if (sliderElementRef.current) sliderElementRef.current.value = value;
    if (viewportIndicatorRef.current) viewportIndicatorRef.current.style.left = getSliderIndicator(value).left;
    const label = getSliderYear(value)?.label;
    if (yearLabelRef.current && label !== undefined) yearLabelRef.current.textContent = label;
    clearTimeout(sliderCommitTimerRef.current);
    sliderCommitTimerRef.current = setTimeout(() => {
      sliderCommitTimerRef.current = null;
      setSliderValue(sliderValueRef.current);
    }, SLIDER_COMMIT_MS);
  };
  const moveSliderRef = useRef(moveSlider);
  moveSliderRef.current = moveSlider;
  useEffect(() => () => clearTimeout(sliderCommitTimerRef.current), []);

  const getPanBounds = (container) => {
    const scale = scaleRef.current;
    const scaledTimelineWidth = timelineWidth * scale;
    const viewportWidth = container.clientWidth;
    const baseMaxPan = Math.max(0, scaledTimelineWidth - viewportWidth);
    const extra = Math.max(0, viewportWidth / 2 - TIMELINE_PADDING * scale);
    return {
      minX: -baseMaxPan - extra,
      maxX: extra,
      range: baseMaxPan + extra * 2,
    };
  };



  const zoomToPoint = (zoomFactor, mouseX, mouseY, { commitState = true } = {}) => {
    const container = containerRef.current;
    if (!container) return;

    const oldScale = scaleRef.current;
    const rect = container.getBoundingClientRect();
    const localX = mouseX - rect.left;
    const localY = mouseY - rect.top;

    const canvasX = (localX - translateRef.current.x) / oldScale;
    const canvasY = (localY - translateRef.current.y) / oldScale;

    const newScale = Math.min(Math.max(oldScale * zoomFactor, 0.1), 5);
    scaleRef.current = newScale;

    translateRef.current.x = localX - canvasX * newScale;
    translateRef.current.y = localY - canvasY * newScale;

    const { minX, maxX } = getPanBounds(container);
    translateRef.current.x = Math.min(maxX, Math.max(minX, translateRef.current.x));

    applyTransform();
    if (commitState) {
      setCurrentScale(newScale);
      if (onZoomChange) onZoomChange(newScale);
    }
  };

  const modifierWheelRef = useRef(null);
  // Stable so the memoized MapView doesn't re-render on every TimelineView render
  const stableModifierWheel = useCallback((e) => modifierWheelRef.current(e), []);

  const panTimelineFromWheel = ({ deltaX = 0, deltaY = 0, shiftKey = false }) => {
    const container = containerRef.current;
    if (!container) return;

    if (shiftKey) {
      panVelocityRef.current.y += deltaY * 0.3;
    } else if (Math.abs(deltaX) > Math.abs(deltaY)) {
      panVelocityRef.current.x += deltaX * 0.3;
    } else {
      panVelocityRef.current.x += deltaY * 0.3;
    }

    if (shiftKey) {
      translateRef.current.y -= deltaY;
    } else if (Math.abs(deltaX) > Math.abs(deltaY)) {
      translateRef.current.x -= deltaX;
    } else {
      translateRef.current.x -= deltaY;
    }

    const { minX, maxX, range } = getPanBounds(container);
    translateRef.current.x = Math.min(maxX, Math.max(minX, translateRef.current.x));
    applyTransform();

    if (!isPlaying && range > 0) {
      const panPercentage = ((maxX - translateRef.current.x) / range) * 100;
      queueSliderValue(Math.min(100, Math.max(0, panPercentage)));
    }

    if (panMomentumRafRef.current) cancelAnimationFrame(panMomentumRafRef.current);
    const tick = () => {
      panVelocityRef.current.x *= 0.75;
      panVelocityRef.current.y *= 0.75;
      if (Math.abs(panVelocityRef.current.x) < 0.1 && Math.abs(panVelocityRef.current.y) < 0.1) {
        panMomentumRafRef.current = null;
        return;
      }
      const c = containerRef.current;
      if (!c) { panMomentumRafRef.current = null; return; }
      translateRef.current.x -= panVelocityRef.current.x;
      translateRef.current.y -= panVelocityRef.current.y;
      const { minX: mn, maxX: mx, range: r } = getPanBounds(c);
      translateRef.current.x = Math.min(mx, Math.max(mn, translateRef.current.x));
      applyTransform();
      if (!isPlaying && r > 0) {
        const pct = ((mx - translateRef.current.x) / r) * 100;
        queueSliderValue(Math.min(100, Math.max(0, pct)));
      }
      panMomentumRafRef.current = requestAnimationFrame(tick);
    };
    panMomentumRafRef.current = requestAnimationFrame(tick);
  };

  const zoomTimelineFromWheel = ({ deltaY = 0, clientX, clientY }) => {
    zoomVelocityRef.current += deltaY * 0.3;
    zoomMomentumOriginRef.current = { x: clientX, y: clientY };

    zoomToPoint(Math.pow(0.999, deltaY), clientX, clientY);

    if (zoomMomentumRafRef.current) cancelAnimationFrame(zoomMomentumRafRef.current);
    const tick = () => {
      zoomVelocityRef.current *= 0.75;
      if (Math.abs(zoomVelocityRef.current) < 0.1) {
        zoomMomentumRafRef.current = null;
        applyTransform();
        setCurrentScale(scaleRef.current);
        if (onZoomChange) onZoomChange(scaleRef.current);
        return;
      }
      const { x, y } = zoomMomentumOriginRef.current;
      zoomToPoint(Math.pow(0.999, zoomVelocityRef.current), x, y, { commitState: false });
      zoomMomentumRafRef.current = requestAnimationFrame(tick);
    };
    zoomMomentumRafRef.current = requestAnimationFrame(tick);
  };

  committedDetailRef.current = timelineData.file?.detailLevel ?? 1;

  // Queue a detail level change that keeps the canvas point under localX fixed
  const setDetailAnchored = (next, localX) => {
    const current = detailOverrideRef.current ?? committedDetailRef.current;
    if (next === current) return;
    const pending = detailAnchorRef.current;
    detailAnchorRef.current = pending
      ? { ...pending, ratio: pending.ratio * (next / current) }
      : { localX, canvasX: (localX - translateRef.current.x) / scaleRef.current, ratio: next / current };
    detailOverrideRef.current = next;
    setDetailOverride(next);
  };

  const scaleTimelineHorizontallyFromWheel = ({ delta = 0, clientX }) => {
    detailDeltaRef.current += delta;
    detailClientXRef.current = clientX;
    if (detailRafRef.current) return;
    detailRafRef.current = requestAnimationFrame(() => {
      detailRafRef.current = null;
      const container = containerRef.current;
      if (!container) return;
      const localX = detailClientXRef.current - container.getBoundingClientRect().left;
      const current = detailOverrideRef.current ?? committedDetailRef.current;
      setDetailAnchored(clamp(current * Math.pow(0.999, detailDeltaRef.current), DETAIL_MIN, DETAIL_MAX), localX);
      detailDeltaRef.current = 0;

      clearTimeout(detailCommitTimerRef.current);
      detailCommitTimerRef.current = setTimeout(() => {
        if (detailOverrideRef.current == null || readOnly || !onDetailLevelChange) return;
        setDetailAnchored(Math.round(detailOverrideRef.current * 100) / 100, localX);
        const level = detailOverrideRef.current;
        detailOverrideRef.current = null;
        setDetailOverride(null);
        onDetailLevelChange(level);
      }, 500);
    });
  };

  // Alt+wheel stretches time and Ctrl/Cmd+wheel (pinch included) magnifies; the app setting swaps the two.
  // Ctrl/Cmd+Shift+wheel pans, so the timeline can still be scrolled from over its map.
  const handleModifierWheel = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod && !e.altKey) return false;
    // Shift+wheel arrives as deltaX in Chromium, so fall back to it
    const delta = e.shiftKey ? e.deltaY || e.deltaX : e.deltaY;
    if (mod && e.shiftKey) {
      panTimelineFromWheel({ deltaX: e.deltaX, deltaY: e.deltaY });
    } else if (e.altKey !== zoomStretchesTime) {
      scaleTimelineHorizontallyFromWheel({ delta, clientX: e.clientX });
    } else {
      zoomTimelineFromWheel({ deltaY: delta, clientX: e.clientX, clientY: e.clientY });
    }
    return true;
  };
  modifierWheelRef.current = handleModifierWheel;

  useEffect(() => () => {
    clearTimeout(detailCommitTimerRef.current);
    if (detailRafRef.current) cancelAnimationFrame(detailRafRef.current);
  }, []);

  const handleZoomIn = () => {
    if (showMap) { mapViewRef.current?.zoomIn(); return; }
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    zoomToPoint(1.1, rect.left + rect.width / 2, rect.top + rect.height / 2);
  };

  const handleZoomOut = () => {
    if (showMap) { mapViewRef.current?.zoomOut(); return; }
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    zoomToPoint(0.9, rect.left + rect.width / 2, rect.top + rect.height / 2);
  };

  const handleToggleFilterMenu = (e) => {
    e.stopPropagation();
    if (filterMenu) {
      setFilterMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    setFilterMenu({
      x: rect.left,
      y: rect.bottom + 4,
      align: "left",
      anchorLeft: rect.left,
      ready: false,
    });
  };

  useEffect(() => {
    if (!filterMenu || !filterMenuRef.current) return;
    const menuRect = filterMenuRef.current.getBoundingClientRect();
    const padding = 8;
    const maxX = window.innerWidth - menuRect.width - padding;
    const maxY = window.innerHeight - menuRect.height - padding;
    const preferredX = filterMenu.align === "left" && Number.isFinite(filterMenu.anchorLeft)
      ? filterMenu.anchorLeft - menuRect.width
      : filterMenu.x;
    const nextX = Math.min(Math.max(padding, preferredX), Math.max(padding, maxX));
    const nextY = Math.min(Math.max(padding, filterMenu.y), Math.max(padding, maxY));
    if (nextX !== filterMenu.x || nextY !== filterMenu.y || !filterMenu.ready) {
      setFilterMenu((prev) =>
        prev ? { ...prev, x: nextX, y: nextY, ready: true } : prev
      );
    }
  }, [filterMenu]);

  // Close filter menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!filterMenu) return;

    const handleClickOutside = (e) => {
      const clickedInsideMenu = filterMenuRef.current?.contains(e.target);
      const clickedFilterButton = filterButtonRef.current?.contains(e.target);
      if (!clickedInsideMenu && !clickedFilterButton) {
        setFilterMenu(null);
      }
    };
    const handleKeyDown = (e) => { if (e.key === "Escape") setFilterMenu(null); };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [filterMenu]);

  useEffect(() => {
    if (!filterModalOpen) return;
    const handleKeyDown = (e) => { if (e.key === "Escape") setFilterModalOpen(false); };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [filterModalOpen]);

  const commitFilterHistory = useCallback((q) => {
    const query = (q ?? "").trim();
    if (!query) return;
    setFilterHistory((prev) => {
      // Drop entries the new query extends, so growing one filter doesn't fill history with its drafts
      const next = [query, ...prev.filter((x) => x !== query && !query.startsWith(x))].slice(0, FILTER_HISTORY_MAX);
      try { window.localStorage.setItem(FILTER_HISTORY_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
      return next;
    });
  }, []);

  const removeFilterHistory = useCallback((q) => {
    setFilterHistory((prev) => {
      const next = prev.filter((x) => x !== q);
      try { window.localStorage.setItem(FILTER_HISTORY_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
      return next;
    });
  }, []);

  useEffect(() => { filterQueryRef.current = chipsQuery; }, [chipsQuery]);
  const filterUiOpen = Boolean(filterMenu) || filterModalOpen;
  useEffect(() => {
    if (!filterUiOpen && filterQueryRef.current.trim()) commitFilterHistory(filterQueryRef.current);
  }, [filterUiOpen, commitFilterHistory]);

  // Commit-on-close alone loses filters the user clears before closing
  useEffect(() => {
    if (!filterUiOpen) return undefined;
    const query = chipsQuery.trim();
    if (!query) return undefined;
    const timer = setTimeout(() => commitFilterHistory(query), 1500);
    return () => clearTimeout(timer);
  }, [chipsQuery, filterUiOpen, commitFilterHistory]);

  const nextChipId = () => { filterChipIdRef.current += 1; return `chip-${filterChipIdRef.current}`; };
  const addFilterChip = (chip) =>
    setFilterChips((prev) => [...prev, { id: nextChipId(), negated: false, join: "and", ...chip }]);
  const removeFilterChip = (id) => setFilterChips((prev) => prev.filter((c) => c.id !== id));
  const toggleChipNegate = (id) =>
    setFilterChips((prev) => prev.map((c) => (c.id === id ? { ...c, negated: !c.negated } : c)));
  const toggleChipJoin = (id) =>
    setFilterChips((prev) => prev.map((c) => (c.id === id ? { ...c, join: c.join === "or" ? "and" : "or" } : c)));
  const toggleTypeChip = (value) =>
    setFilterChips((prev) =>
      prev.some((c) => c.kind === "type" && c.value === value)
        ? prev.filter((c) => !(c.kind === "type" && c.value === value))
        : [...prev, { id: nextChipId(), kind: "type", value, negated: false, join: "and" }]);
  const addDateChip = () => {
    const v = filterDateVal.trim();
    if (!v) return;
    addFilterChip({ kind: "date", op: filterDateOp, value: v });
    setFilterDateVal("");
  };
  const isTagChip = (chip, tag) =>
    chip.kind === "tag" && !chip.negated && normalizeTag(chip.value) === normalizeTag(tag);
  const isTagChipped = (tag) => filterChips.some((c) => isTagChip(c, tag));
  const toggleTagChip = (tag) =>
    setFilterChips((prev) =>
      prev.some((c) => isTagChip(c, tag))
        ? prev.filter((c) => !isTagChip(c, tag))
        : [...prev, { id: nextChipId(), kind: "tag", value: tag, negated: false, join: "and" }]);

  // Tag shift-clicked in the sidebar
  const lastTagRequestRef = useRef(tagFilterRequest?.n ?? 0);
  useEffect(() => {
    const n = tagFilterRequest?.n ?? 0;
    if (!n || n === lastTagRequestRef.current) return;
    lastTagRequestRef.current = n;
    toggleTagChip(tagFilterRequest.tag);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagFilterRequest]);

  const isFamilyFocused = (spanId) =>
    filterChips.some((c) => c.kind === "family" && !c.negated && c.value === spanId);
  // One family chip at a time, so re-clicking the focused span clears it
  const toggleFamilyChip = (spanId, title) => {
    const focused = isFamilyFocused(spanId);
    setFilterChips((prev) => {
      const rest = prev.filter((c) => c.kind !== "family");
      if (focused) return rest;
      return [...rest, { id: nextChipId(), kind: "family", value: spanId, label: title, negated: false, join: "and" }];
    });
    if (focused) return;
    // A compact viewer hides the canvas behind the right panel
    if (!suppressFocusSelect) handleSelect(spanId);
    pendingCenterRef.current = spanId;
  };

  // Coordinate picker opened from the right panel switches to map view
  const lastCoordPickRequestRef = useRef(coordPickRequest?.n ?? 0);
  useEffect(() => {
    const n = coordPickRequest?.n ?? 0;
    if (!n || n === lastCoordPickRequestRef.current) return;
    lastCoordPickRequestRef.current = n;
    if (file.useMaps) setShowMap(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordPickRequest]);

  // Span focused from the sidebar
  const lastFocusRequestRef = useRef(focusSpanRequest?.n ?? 0);
  useEffect(() => {
    const n = focusSpanRequest?.n ?? 0;
    if (!n || n === lastFocusRequestRef.current) return;
    lastFocusRequestRef.current = n;
    toggleFamilyChip(focusSpanRequest.id, focusSpanRequest.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSpanRequest]);
  // Touch stand-in for shift-click; editor long-press already opens the context menu
  const longPressTimerRef = useRef(null);
  const longPressOriginRef = useRef({ x: 0, y: 0 });
  const longPressFiredRef = useRef(false);

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const spanLongPressProps = (span) => {
    if (!readOnly) return null;
    return {
      onTouchStart: (e) => {
        cancelLongPress();
        longPressFiredRef.current = false;
        if (e.touches.length !== 1) return;
        longPressOriginRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        longPressTimerRef.current = setTimeout(() => {
          longPressTimerRef.current = null;
          longPressFiredRef.current = true;
          navigator.vibrate?.(12);
          toggleFamilyChip(span.id, span.title);
        }, LONG_PRESS_MS);
      },
      onTouchMove: (e) => {
        const touch = e.touches[0];
        if (!touch) return;
        const origin = longPressOriginRef.current;
        if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > LONG_PRESS_MOVE_PX) {
          cancelLongPress();
        }
      },
      onTouchEnd: cancelLongPress,
      onTouchCancel: cancelLongPress,
      // Suppress the browser's own long-press menu
      onContextMenu: (e) => {
        if (longPressTimerRef.current || longPressFiredRef.current) e.preventDefault();
      },
    };
  };

  const clearFilterChips = () => { setFilterChips([]); setFilterText(""); setFilterDateVal(""); };
  const clearAllFilters = () => { clearFilterChips(); onClearTags?.(); };

  const renderFilterMenuContent = (isModal) => {
    const hasOr = filterChips.some((c, i) => i > 0 && c.join === "or");
    const historyNeedle = filterText.trim().toLowerCase();
    const historyMatches = filterHistory.filter((q) => !historyNeedle || q.toLowerCase().includes(historyNeedle));
    return (
    <>
      <div className="fm-header">
        <span className="fm-header-title"><ListFilter size={12} /> {t("filters.title", "Filters")}</span>
        {isModal ? (
          <button
            type="button"
            className="fm-header-btn"
            onClick={() => setFilterModalOpen(false)}
            title={t("common:actions.close", "Close")}
            aria-label={t("filters.close", "Close filters")}
          >
            <X size={14} />
          </button>
        ) : (
          <button
            type="button"
            className="fm-header-btn"
            onClick={() => { setFilterMenu(null); setFilterModalOpen(true); }}
            title={t("common:actions.expand", "Expand")}
            aria-label={t("filters.expand", "Open filters in a larger panel")}
          >
            <Maximize2 size={16} />
          </button>
        )}
      </div>
      <div className="fm-query-section">
        <div className="fm-field-wrap">
        <div
          className="fm-field"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) { e.preventDefault(); filterInputRef.current?.focus(); }
          }}
        >
          {filterChips.map((chip, i) => {
            const startsGroup = i === 0 || chip.join === "or";
            const endsGroup = i === filterChips.length - 1 || filterChips[i + 1].join === "or";
            return (
            <Fragment key={chip.id}>
              {i > 0 && (
                <button
                  type="button"
                  className="fm-join"
                  title={t("filters.toggleAndOr", "Toggle AND / OR")}
                  onClick={() => toggleChipJoin(chip.id)}
                >{chip.join === "or" ? "OR" : "AND"}</button>
              )}
              {hasOr && startsGroup && !endsGroup && <span className="fm-paren">(</span>}
              <span className={`fm-fchip fm-fchip-${chip.kind}${chip.negated ? " is-negated" : ""}`}>
                <button
                  type="button"
                  className="fm-fchip-label"
                  title={chip.negated ? t("filters.include", "Include (remove ~)") : t("filters.exclude", "Exclude (~)")}
                  onClick={() => toggleChipNegate(chip.id)}
                >{filterChipLabel(chip)}</button>
                <button
                  type="button"
                  className="fm-fchip-remove"
                  aria-label={t("filters.remove", "Remove filter")}
                  onClick={() => removeFilterChip(chip.id)}
                >×</button>
              </span>
              {hasOr && endsGroup && !startsGroup && <span className="fm-paren">)</span>}
            </Fragment>
            );
          })}
          <input
            ref={filterInputRef}
            autoFocus
            className="fm-field-input"
            placeholder={filterChips.length ? t("filters.placeholderShort", "Filter…") : t("filters.placeholder", "Filter elements…")}
            value={filterText}
            onChange={(e) => { setFilterText(e.target.value); setHistoryOpen(true); }}
            onFocus={() => setHistoryOpen(true)}
            onClick={() => setHistoryOpen(true)}
            onBlur={() => setHistoryOpen(false)}
            spellCheck={false}
            autoComplete="off"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const v = stripQuotes(filterText.trim());
                if (v) {
                  addFilterChip(chipFromInput(v));
                  setFilterText("");
                }
                setHistoryOpen(false);
                return;
              }
              if (e.key === "Backspace" && !filterText && filterChips.length) {
                setFilterChips((prev) => prev.slice(0, -1));
                return;
              }
              if (e.key === "Escape" && historyOpen) { e.stopPropagation(); setHistoryOpen(false); return; }
              if (e.key === "Escape" && filterText) { e.stopPropagation(); setFilterText(""); }
            }}
          />
        </div>
        {historyOpen && historyMatches.length > 0 && (
          <div className="fm-history-dropdown">
            <div className="fm-history-dropdown-header"><History size={10} /> Recent filters</div>
            {historyMatches.map((q) => (
              <div key={q} className="fm-history-item">
                <button
                  type="button"
                  className="fm-history-item-text"
                  title={q}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setFilterChips(chipsFromQuery(q, nextChipId));
                    setFilterText("");
                    setHistoryOpen(false);
                    filterInputRef.current?.focus();
                  }}
                >{q}</button>
                <button
                  type="button"
                  className="fm-history-item-x"
                  title={t("filters.removeFromHistory", "Remove from history")}
                  aria-label={`Remove "${q}" from history`}
                  onMouseDown={(e) => { e.preventDefault(); removeFilterHistory(q); }}
                >×</button>
              </div>
            ))}
          </div>
        )}
        </div>
        <div className="fm-chip-row">
          <span className="fm-chip-label">{t("filters.labels.type", "TYPE")}</span>
          {FILTER_TYPE_TERMS.map((value) => {
            const active = filterChips.some((c) => c.kind === "type" && c.value === value);
            return (
              <button
                key={value}
                type="button"
                className={`fm-chip${active ? " is-active" : ""}`}
                aria-pressed={active}
                onClick={() => toggleTypeChip(value)}
              >{value.replace(":", ": ")}</button>
            );
          })}
        </div>
        <div className="fm-chip-row">
          <span className="fm-chip-label">{t("filters.labels.date", "DATE")}</span>
          <div className="fm-date-ops">
            {FILTER_DATE_OPS.map(([op, glyph]) => (
              <button
                key={op}
                type="button"
                className={`fm-date-op${filterDateOp === op ? " is-active" : ""}`}
                aria-pressed={filterDateOp === op}
                onClick={() => setFilterDateOp(op)}
              >{glyph}</button>
            ))}
          </div>
          <input
            className="fm-date-input"
            placeholder={t("filters.datePlaceholder", "year / date")}
            value={filterDateVal}
            onChange={(e) => setFilterDateVal(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            onKeyDown={(e) => { if (e.key === "Enter") addDateChip(); }}
          />
          <button
            type="button"
            className="fm-date-add"
            title={t("filters.addDateFilter", "Add date filter")}
            disabled={!filterDateVal.trim()}
            onClick={addDateChip}
          >+</button>
        </div>
      </div>
      <div className="fm-tags-header">
        <span className="fm-tags-title">{t("filters.labels.tags", "TAGS")}</span>
        <span className="fm-tags-subtitle">{t("filters.labels.tagsHint", "CLICK TO FILTER · SHIFT+CLICK TO QUERY")}</span>
        <span className="fm-tags-count">{t("filters.tagCount", { count: allTags.length, defaultValue_one: "{{count}} tag", defaultValue_other: "{{count}} tags" })}</span>
      </div>
      <div className="filter-menu-dropdown">
        {allTags.length === 0 && (
          <div className="filter-menu-empty">{t("sidebar.tags.none", "No tags found")}</div>
        )}
        {allTags.map((tag) => {
          const isShown = activeTags.includes(tag);
          const isHidden = hiddenTags.includes(tag);
          const isPinned = pinnedTags.includes(tag);
          const count = timelineData?.elements?.filter((el) => el.tags?.includes(tag)).length || 0;
          const inQuery = isTagChipped(tag);
          const property = tagProperties.get(tag);
          const PropertyIcon = getPropertyIcon(property);
          return (
            <div
              key={tag}
              className={`sb-tag-row${isHidden ? " is-hidden" : ""}${isShown ? " is-selected" : ""}${inQuery ? " is-in-query" : ""}`}
              onMouseDown={blockShiftSelect}
              onClick={(e) => { if (e.shiftKey) toggleTagChip(tag); else onToggleTag?.(tag); }}
              title={t("filters.tagHint", "{{action}} · Shift-click to {{queryAction}} the query", { action: isShown ? t("filters.removeTagFilter", "Remove tag filter") : t("filters.filterByTag", "Filter by this tag"), queryAction: inQuery ? t("filters.removeFromQuery", "remove from") : t("filters.addToQuery", "add to") })}
            >
              <span className="sb-tag-name">{PropertyIcon ? <PropertyIcon size={12} className="fm-property-icon" aria-label={property.name} /> : <span className="sb-tag-hash">#</span>}{tag}</span>
              <span className="sb-tag-count">{count}</span>
              <div className="sb-tag-actions">
                <button
                  type="button"
                  className={`filter-menu-icon-btn filter-menu-hide-btn${isHidden ? " is-active" : ""}`}
                  onClick={(e) => { e.stopPropagation(); onToggleHiddenTag?.(tag); }}
                  title={isHidden ? t("filters.showTag", "Show tag") : t("filters.hideTag", "Hide tag")}
                >
                  {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
                </button>
                <button
                  type="button"
                  className={`filter-menu-icon-btn filter-menu-pin-btn${isPinned ? " is-pinned" : ""}`}
                  onClick={(e) => { e.stopPropagation(); onTogglePinnedTag?.(tag); }}
                  title={isPinned ? t("filters.removeLabel", "Remove label") : t("filters.useAsLabel", "Use as label")}
                >
                  <Tag size={12} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="fm-preview">
        <span className="fm-preview-label">{t("filters.labels.query", "QUERY")}</span>
        <code className="fm-preview-text">{fullFilterQuery || t("filters.noActiveFilter", "No active filter")}</code>
      </div>
      <div className="fm-footer">
        <button
          className="fm-footer-clear"
          type="button"
          onClick={clearAllFilters}
        >
          {t("common:actions.clear", "Clear")}
        </button>
        <span className="fm-footer-count">
          <Trans i18nKey="filters.shownCount" ns="timeline" count={shownElementCount}><strong>{{ count: shownElementCount }}</strong> shown</Trans>
        </span>
        <a
          className="fm-footer-syntax"
          title={t("filters.syntaxHelp", "Filter syntax help")}
          href="https://www.timelines.studio/wiki/Searching"
          target="_blank"
          rel="noopener noreferrer"
        >
          <HelpCircle size={11} /> {t("filters.syntax", "syntax")}
        </a>
      </div>
    </>
    );
  };

  // Reset viewport when switching to a different timeline
  const prevFileIdRef = useRef(file?.id);
  useEffect(() => {
    if (file?.id && file.id !== prevFileIdRef.current) {
      translateRef.current = { x: 0, y: 0 };
      scaleRef.current = 1;
      prevCalculatedHeightRef.current = null;
      clearTimeout(detailCommitTimerRef.current);
      detailOverrideRef.current = null;
      detailAnchorRef.current = null;
      setDetailOverride(null);
    }
    prevFileIdRef.current = file?.id;
  }, [file?.id]);

  // DPI + zoom/pan effect
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Initialize: position the timeline line in the upper-center of the viewport
    if (translateRef.current.x === 0 && translateRef.current.y === 0) {
      translateRef.current.y = container.clientHeight * 0.55 - BASE_LINE_Y;
      applyTransform();
    }

    // Notify parent of initial zoom
    if (onZoomChange) {
      onZoomChange(scaleRef.current);
    }

    // Zoom to cursor with transforms
    const handleWheel = (e) => {
      if (e.target?.closest?.(".timeline-context-menu")) {
        return;
      }

      // MapView handles wheels over the map and forwards modifier ones here itself
      if (e.target.closest(MAP_SURFACE_SELECTOR)) return;

      e.preventDefault();
      if (modifierWheelRef.current?.(e)) {
        e.stopPropagation();
        return;
      }
      panTimelineFromWheel({
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        shiftKey: e.shiftKey,
      });
    };

    // Pan with mouse drag
    const handleMouseDown = (e) => {
      const isMiddleClick = e.button === 1;
      const isLeftClick = e.button === 0;
      const isShiftPan = isLeftClick && e.shiftKey;
      const interactiveSelector = [
        ".event",
        ".span-item",
        ".era-item",
        MAP_SURFACE_SELECTOR,
        ".timeline-canvas-bar",
        ".timeline-canvas-button",
        ".timeline-slider",
        ".timeline-slider-container",
        ".timeline-context-menu",
      ].join(", ");
      const clickedInteractive = e.target.closest(interactiveSelector);
      const clickedFormControl = e.target.closest("input, textarea, button, select, a");
      const allowLeftDrag = isLeftClick && !clickedInteractive && !clickedFormControl;

      // Allow middle mouse, shift+left, or left-drag on empty canvas.
      if (isMiddleClick || isShiftPan || allowLeftDrag) {
        e.preventDefault();
        isPanningRef.current = true;
        lastPanPositionRef.current = { x: e.clientX, y: e.clientY };
        container.style.cursor = 'grabbing';
      }
    };

    const handleMouseMove = (e) => {
      if (!isPanningRef.current) return;

      const dx = e.clientX - lastPanPositionRef.current.x;
      const dy = e.clientY - lastPanPositionRef.current.y;

      translateRef.current.x += dx;
      translateRef.current.y += dy;

      // Clamp horizontal pan to timeline bounds
      const { minX, maxX, range } = getPanBounds(container);
      translateRef.current.x = Math.min(maxX, Math.max(minX, translateRef.current.x));

      lastPanPositionRef.current = { x: e.clientX, y: e.clientY };
      applyTransform();

      // Update slider when panning horizontally
      if (!isPlaying && range > 0) {
        const panPercentage = ((maxX - translateRef.current.x) / range) * 100;
        queueSliderValue(Math.min(100, Math.max(0, panPercentage)));
      }
    };

    const handleMouseUp = () => {
      if (isPanningRef.current) {
        isPanningRef.current = false;
        container.style.cursor = '';
      }
    };

    // No preventDefault on touchstart so taps still become clicks (selection)
    const touchExcludeSelector = [
      MAP_SURFACE_SELECTOR,
      ".timeline-canvas-bar",
      ".timeline-slider-container",
      ".timeline-context-menu",
      "input", "textarea", "button", "select", "a",
    ].join(", ");
    let touchPanning = false;
    let pinching = false;
    let lastTouch = { x: 0, y: 0 };
    let pinchDist = 0;
    let pinchMid = { x: 0, y: 0 };
    const midpointOf = (a, b) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
    const distanceOf = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

    const applyTouchPan = (dx, dy) => {
      translateRef.current.x += dx;
      translateRef.current.y += dy;
      const { minX, maxX, range } = getPanBounds(container);
      translateRef.current.x = Math.min(maxX, Math.max(minX, translateRef.current.x));
      applyTransform();
      if (!isPlaying && range > 0) {
        const panPercentage = ((maxX - translateRef.current.x) / range) * 100;
        queueSliderValue(Math.min(100, Math.max(0, panPercentage)));
      }
    };

    const handleTouchStart = (e) => {
      if (e.target.closest(touchExcludeSelector)) return;
      if (e.touches.length === 2) {
        pinching = true;
        touchPanning = false;
        pinchDist = distanceOf(e.touches[0], e.touches[1]);
        pinchMid = midpointOf(e.touches[0], e.touches[1]);
      } else if (e.touches.length === 1) {
        touchPanning = true;
        lastTouch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    };

    const handleTouchMove = (e) => {
      if (pinching && e.touches.length >= 2) {
        e.preventDefault();
        const dist = distanceOf(e.touches[0], e.touches[1]);
        const mid = midpointOf(e.touches[0], e.touches[1]);
        if (pinchDist > 0 && dist > 0) {
          zoomToPoint(dist / pinchDist, mid.x, mid.y, { commitState: false });
        }
        applyTouchPan(mid.x - pinchMid.x, mid.y - pinchMid.y);
        pinchDist = dist;
        pinchMid = mid;
      } else if (touchPanning && e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        applyTouchPan(t.clientX - lastTouch.x, t.clientY - lastTouch.y);
        lastTouch = { x: t.clientX, y: t.clientY };
      }
    };

    const handleTouchEnd = (e) => {
      if (pinching && e.touches.length < 2) {
        pinching = false;
        setCurrentScale(scaleRef.current);
        if (onZoomChange) onZoomChange(scaleRef.current);
        if (e.touches.length === 1) {
          touchPanning = true;
          lastTouch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }
      }
      if (e.touches.length === 0) touchPanning = false;
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    container.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    container.addEventListener("touchstart", handleTouchStart, { passive: true });
    container.addEventListener("touchmove", handleTouchMove, { passive: false });
    container.addEventListener("touchend", handleTouchEnd);
    container.addEventListener("touchcancel", handleTouchEnd);

    return () => {
      container.removeEventListener("wheel", handleWheel);
      container.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      container.removeEventListener("touchstart", handleTouchStart);
      container.removeEventListener("touchmove", handleTouchMove);
      container.removeEventListener("touchend", handleTouchEnd);
      container.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, [onZoomChange, timelineWidth, isPlaying]);

  // Selecting something inside a collapsed group opens it, once per selection so the group can be collapsed again
  const revealedSelectionRef = useRef(null);
  useEffect(() => {
    const selectionKey = selectedId ?? selectedGroupId;
    if (!selectionKey) revealedSelectionRef.current = null;
    if (!selectionKey || showMap || revealedSelectionRef.current === selectionKey) return;
    const item = [...finalSpans, ...finalEvents, ...collapsedItems.map((entry) => entry.item)].find(({ id }) => id === selectedId);
    // A new element can be selected before it is laid out
    if (selectedId && !item) return;
    revealedSelectionRef.current = selectionKey;
    const collapsedIds = getCollapsedAncestors(file?.groups ?? [], item?.groupId ?? selectedGroupId, { includeSelf: Boolean(item) });
    if (collapsedIds.length > 0) onSetGroupsCollapsed(collapsedIds, false);
  }, [selectedId, selectedGroupId, showMap, file, finalSpans, finalEvents, collapsedItems, onSetGroupsCollapsed]);
  const isSelectionCollapsed = collapsedBarByItemId.has(selectedId);

  // Pan to selected item with smooth animation
  useLayoutEffect(() => {
    if (showMap || !selectedId) return;

    const container = containerRef.current;
    const timelineEl = timelineRef.current;
    if (!container || !timelineEl) return;

    // reapply transform when exiting map
    applyTransform();

    const dom = timelineEl.querySelector(`[data-id="${selectedId}"]`);
    if (!dom) return;

    // Get element position in timeline coordinates
    const rect = dom.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();

    const isSpan = dom.classList.contains('span-item');

    // Calculate target position
    let elementTargetX, elementTargetY;

    if (isSpan) {
      // For spans, go to the start (left edge)
      elementTargetX = rect.left - containerRect.left;
      elementTargetY = rect.top + rect.height / 2 - containerRect.top;
    } else {
      // For events and eras, center the element
      elementTargetX = rect.left + rect.width / 2 - containerRect.left;
      elementTargetY = rect.top + rect.height / 2 - containerRect.top;
    }

    const rightOffset = isRightPanelOpen ? rightPanelWidth : 0;
    const leftOffset = isLeftPanelOpen ? leftPanelWidth : 0;
    const viewportCenterX = leftOffset + (containerRect.width - leftOffset - rightOffset) / 2;
    const viewportCenterY = containerRect.height / 2;

    // Calculate target translate values
    let targetX = translateRef.current.x + (viewportCenterX - elementTargetX);
    const targetY = translateRef.current.y + (viewportCenterY - elementTargetY);

    // Clamp target position to scroll bounds
    const { minX, maxX } = getPanBounds(container);
    targetX = Math.min(maxX, Math.max(minX, targetX));

    // Animate to target position
    const startX = translateRef.current.x;
    const startY = translateRef.current.y;
    const duration = SELECTION_SLIDE_MS;
    const startTime = performance.now();

    const animate = (currentTime) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);

      // Ease out cubic for smooth deceleration
      const easeProgress = 1 - Math.pow(1 - progress, 3);

      translateRef.current.x = startX + (targetX - startX) * easeProgress;
      translateRef.current.y = startY + (targetY - startY) * easeProgress;

      applyTransform();

      // Update scrollbar during animation
      if (!isPlaying) {
        const { maxX, range } = getPanBounds(container);

        if (range > 0) {
          const panPercentage = ((maxX - translateRef.current.x) / range) * 100;
          queueSliderValue(Math.min(100, Math.max(0, panPercentage)));
        }
      }

      if (progress < 1) {
        rafId = requestAnimationFrame(animate);
      }
    };

    let rafId = requestAnimationFrame(animate);
    return () => { if (rafId) cancelAnimationFrame(rafId); };
  }, [selectedId, isSelectionCollapsed, showMap, isRightPanelOpen, isLeftPanelOpen]);

  // Scrollbar position to selected element's year in map view
  useEffect(() => {
    if (!showMap || !selectedId) return;
    const el = timelineData?.elements?.find((e) => e.id === selectedId);
    if (!el) return;
    const targetYear = el.type === "event" ? el.date : el.start;
    if (!Number.isFinite(targetYear)) return;
    const container = containerRef.current;
    if (!container) return;
    const { maxX, range } = getPanBounds(container);
    if (range <= 0) return;
    const yearPx = yearToPx(targetYear);
    const viewportWidth = container.clientWidth;
    const targetX = Math.min(maxX, Math.max(maxX - range, viewportWidth / 2 - yearPx * scaleRef.current));
    const pct = Math.min(100, Math.max(0, (maxX - targetX) / range * 100));
    queueSliderValue(pct);
  }, [selectedId, showMap]);

  // Close context menu on click outside or Escape
  useEffect(() => {
    if (!contextMenu) return;

    const handleClickOutside = (e) => {
      const menu = document.querySelector('.timeline-context-menu');
      if (menu && !menu.contains(e.target)) {
        setContextMenu(null);
      }
    };
    const handleKeyDown = (e) => { if (e.key === "Escape") setContextMenu(null); };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [contextMenu]);

  const handleContextMenu = (e) => {
    if (readOnly) return;
    const target = e.target;
    if (target?.closest?.(MAP_SURFACE_SELECTOR)) {
      return;
    }
    const elementNode = target.closest('.event, .span-item, .era-item');
    const elementId = elementNode?.getAttribute('data-id');
    const element = elementId
      ? timelineData.elements.find((el) => el.id === elementId)
      : null;

    let groupId = null;
    let clickYear = null;
    const timelineEl = timelineRef.current;
    if (timelineEl) {
      const timelineRect = timelineEl.getBoundingClientRect();
      const scale = scaleRef.current || 1;
      const clickYInTimeline = (e.clientY - timelineRect.top) / scale;
      const clickXInTimeline = (e.clientX - timelineRect.left) / scale;
      const matched = groupBandBoxes.findLast(
        (box) => clickYInTimeline >= box.top && clickYInTimeline <= box.top + box.height
          && clickXInTimeline >= box.left && clickXInTimeline <= box.right
      );
      groupId = matched?.groupId || null;
      const compressed = (clickXInTimeline - TIMELINE_PADDING) / PX_PER_YEAR + compressedMin;
      const clamped = Math.min(Math.max(compressed, compressedMin), compressedMax);
      const rawClickYear = decompressYear(clamped);
      clickYear = file?.useCalendar === true ? snapToDayGrid(rawClickYear) : Math.round(rawClickYear);
    }

    e.preventDefault();

    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      element,
      groupId,
      clickYear,
      bandGroup: element ? null : file?.groups?.find((g) => g.id === groupIdAtBandHandle(e.clientX, e.clientY)),
    });
  };

  const handleMapContextMenu = useCallback(({ x, y, lat, lng }) => {
    if (readOnly) return;
    setContextMenu({
      x,
      y,
      element: null,
      groupId: null,
      clickYear: null,
      lat,
      lng,
    });
  }, [readOnly]);

  const handleMenuAction = (action) => {
    setContextMenu(null);
    action();
  };

  // One html2canvas render shared by PNG export, export previews and video. Export-only changes
  // (no zoom/pan transform, background override) are made on html2canvas's clone, never the live
  // view, so the timeline doesn't jump while exporting.
  // region: optional { x, width, y?, height? } in timeline px (y from exportTop) to render only that
  // slice. Canvas size limits then apply to the slice, so small ranges stay sharp at large sizes.
  const renderTimelineCanvas = async ({ scale, transparentBg = false, customBg = null, region = null }) => {
    const timelineEl = timelineRef.current;
    if (!timelineEl) throw new Error('Timeline is not ready');
    const html2canvas = (await import('html2canvas')).default;
    const release = drawEverything();
    try {
      return await renderDrawnCanvas(html2canvas, timelineEl, { scale, transparentBg, customBg, region });
    } finally {
      release();
    }
  };
  const renderDrawnCanvas = async (html2canvas, timelineEl, { scale, transparentBg, customBg, region }) => {
    const fullWidth = timelineEl.scrollWidth;
    const fullHeight = exportBottom - exportTop;
    const regionX = region ? Math.max(0, Math.min(fullWidth - 1, Math.floor(region.x))) : 0;
    const width = region ? Math.max(1, Math.min(fullWidth - regionX, Math.ceil(region.width))) : fullWidth;
    const regionY = region?.height ? Math.max(0, Math.min(fullHeight - 1, Math.floor(region.y ?? 0))) : 0;
    const height = region?.height ? Math.max(1, Math.min(fullHeight - regionY, Math.ceil(region.height))) : fullHeight;
    const safeScale = Math.min(
      scale,
      MAX_EXPORT_CANVAS_DIM / width,
      MAX_EXPORT_CANVAS_DIM / height,
      Math.sqrt(MAX_EXPORT_CANVAS_AREA / (width * height)),
    );

    // The crop window must be where the timeline sits without its transform, matching the clone.
    // Measured and restored in the same task, so nothing is painted in between.
    const liveTransform = timelineEl.style.transform;
    timelineEl.style.transform = 'none';
    const rect = timelineEl.getBoundingClientRect();
    timelineEl.style.transform = liveTransform;

    const appBg = getComputedStyle(document.documentElement).getPropertyValue('--app-bg').trim();
    const canvas = await html2canvas(timelineEl, {
      backgroundColor: transparentBg ? null : (customBg || appBg),
      scale: safeScale,
      useCORS: true,
      logging: false,
      x: rect.left + window.scrollX + regionX,
      y: rect.top + window.scrollY + exportTop + regionY,
      width,
      height,
      windowWidth: fullWidth,
      windowHeight: exportBottom,
      onclone: (clonedDocument, clonedTimeline) => {
        clonedTimeline.style.transform = 'none';
        clonedTimeline.style.transformOrigin = '';
        if (transparentBg) {
          clonedDocument.documentElement.style.setProperty('--app-bg', 'transparent');
        } else if (customBg) {
          clonedDocument.documentElement.style.setProperty('--app-bg', customBg);
        }
        normalizeHtml2CanvasColors(clonedDocument, clonedTimeline);
        flattenTranslatedClips(clonedDocument, clonedTimeline);
        replaceObjectFitImages(clonedDocument, clonedTimeline);
      },
    });
    return { canvas, scale: safeScale, regionX, width, height, appBg };
  };
  // Vertical band (timeline px, padded) holding what's actually drawn between xStart and xEnd. A small
  // range often uses only a few of the timeline's rows, so exports trim to this band to keep the
  // content centred in the frame. Found from the last export preview's pixels rather than the DOM,
  // so only drawn content counts: each column is compared with its own usual colour (the median of
  // sampled rows), which makes full-height grid lines read as background.
  const previewScanRef = useRef(null); // { canvas, scale: scan px per timeline px, height, cache }
  const measureContentBounds = (xStart, xEnd) => {
    const scan = previewScanRef.current;
    if (!scan) return null;
    const cacheKey = `${Math.round(xStart)}:${Math.round(xEnd)}`;
    if (scan.cache.has(cacheKey)) return scan.cache.get(cacheKey);

    const { canvas, scale, height: fullHeight } = scan;
    const x0 = Math.max(0, Math.min(canvas.width - 1, Math.floor(xStart * scale)));
    const x1 = Math.max(x0 + 1, Math.min(canvas.width, Math.ceil(xEnd * scale)));
    const w = x1 - x0;
    const h = canvas.height;
    const data = canvas.getContext('2d').getImageData(x0, 0, w, h).data;

    const SAMPLES = 15;
    const background = new Uint8ClampedArray(w * 4);
    const channel = new Array(SAMPLES);
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        for (let i = 0; i < SAMPLES; i++) {
          const y = Math.round((i * (h - 1)) / (SAMPLES - 1));
          channel[i] = data[(y * w + x) * 4 + c];
        }
        channel.sort((p, q) => p - q);
        background[x * 4 + c] = channel[SAMPLES >> 1];
      }
    }

    const minCount = Math.max(2, Math.round(w * 0.002));
    const isContentRow = (y) => {
      let count = 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const j = x * 4;
        if (Math.max(
          Math.abs(data[i] - background[j]),
          Math.abs(data[i + 1] - background[j + 1]),
          Math.abs(data[i + 2] - background[j + 2]),
          Math.abs(data[i + 3] - background[j + 3]),
        ) > 24 && ++count >= minCount) return true;
      }
      return false;
    };
    let top = 0;
    while (top < h && !isContentRow(top)) top++;
    let bottom = h - 1;
    while (bottom > top && !isContentRow(bottom)) bottom--;

    const pad = 24;
    const bounds = top >= h
      ? null
      : { top: Math.max(0, top / scale - pad), bottom: Math.min(fullHeight, (bottom + 1) / scale + pad) };
    scan.cache.set(cacheKey, bounds);
    return bounds;
  };

  // Keeps a downscaled copy of a preview render to scan; called whenever a preview is generated
  const rememberPreviewForScan = (canvas, elementWidth, elementHeight) => {
    const factor = Math.min(1, 4000 / canvas.width);
    const copy = document.createElement('canvas');
    copy.width = Math.max(1, Math.round(canvas.width * factor));
    copy.height = Math.max(1, Math.round(canvas.height * factor));
    copy.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0, copy.width, copy.height);
    previewScanRef.current = { canvas: copy, scale: copy.width / elementWidth, height: elementHeight, cache: new Map() };
  };
  const rememberPreviewForScanRef = useRef(rememberPreviewForScan);
  rememberPreviewForScanRef.current = rememberPreviewForScan;

  // Read through a ref by the imperative handle below, which isn't rebuilt every render
  const renderTimelineCanvasRef = useRef(renderTimelineCanvas);
  renderTimelineCanvasRef.current = renderTimelineCanvas;
  const measureContentBoundsRef = useRef(measureContentBounds);
  measureContentBoundsRef.current = measureContentBounds;

  const handleDownloadPNG = async () => {
    const opts = exportPngOptions || {};
    const report = (percent, stage) => onExportProgress?.({ percent, stage });
    let stopCreep = null;
    let release = null;
    report(2, t('exportProgress.preparing', 'Preparing export...'));

    try {
      // Runs from an effect, where drawEverything can't render yet
      await Promise.resolve();
      release = drawEverything();
      const timelineEl = timelineRef.current;
      if (!timelineEl) throw new Error('Timeline is not ready');

      const requestedStartYear = Number(opts.exportStartYear);
      const requestedEndYear = Number(opts.exportEndYear);
      const hasCustomRange = Number.isFinite(requestedStartYear) && Number.isFinite(requestedEndYear);
      const sourceStartPxBase = hasCustomRange ? yearToPx(Math.min(requestedStartYear, requestedEndYear)) : 0;
      const sourceEndPxBase = hasCustomRange ? yearToPx(Math.max(requestedStartYear, requestedEndYear)) : timelineEl.scrollWidth;
      const sourceWidthPxBase = Math.max(1, sourceEndPxBase - sourceStartPxBase);
      const targetW = opts.targetWidth || null;
      const targetH = opts.targetHeight || null;

      // With a preset width, render the selected range at exactly that width
      const requestedScale = targetW ? targetW / sourceWidthPxBase : 2;

      const renderingStage = t('exportProgress.rendering', 'Rendering timeline...');
      report(8, renderingStage);
      stopCreep = creepProgress(8, 65, renderingStage, report);
      const bounds = measureContentBounds(sourceStartPxBase, sourceEndPxBase);
      const { canvas, appBg } = await renderTimelineCanvas({
        scale: requestedScale,
        transparentBg: opts.transparentBg,
        customBg: opts.customBg,
        region: {
          x: sourceStartPxBase,
          width: sourceWidthPxBase,
          y: bounds?.top ?? 0,
          height: bounds ? bounds.bottom - bounds.top : null,
        },
      });
      stopCreep();
      stopCreep = null;
      report(70, t('exportProgress.compositing', 'Compositing image...'));

      const fillColor = opts.customBg || appBg;
      const paintBackground = (ctx, w, h) => {
        if (opts.transparentBg) ctx.clearRect(0, 0, w, h);
        else {
          ctx.fillStyle = fillColor;
          ctx.fillRect(0, 0, w, h);
        }
      };

      let finalCanvas = canvas;

      // Output exactly the requested size: scale the timeline to fit inside it (never crop content)
      // and centre it, padding the rest with the background
      if (targetW || targetH) {
        const outW = targetW || finalCanvas.width;
        const outH = targetH || Math.max(1, Math.round((finalCanvas.height * outW) / finalCanvas.width));
        if (outW !== finalCanvas.width || outH !== finalCanvas.height) {
          const fit = Math.min(outW / finalCanvas.width, outH / finalCanvas.height);
          const drawW = Math.round(finalCanvas.width * fit);
          const drawH = Math.round(finalCanvas.height * fit);
          const out = document.createElement('canvas');
          out.width = outW;
          out.height = outH;
          const ctx = out.getContext('2d');
          paintBackground(ctx, outW, outH);
          ctx.drawImage(finalCanvas, Math.round((outW - drawW) / 2), Math.round((outH - drawH) / 2), drawW, drawH);
          finalCanvas = out;
        }
      }

      const titleStyle = opts.titleStyle || 'title-logo';
      if (opts.showTitle && (titleStyle === 'logo-only' || Boolean(opts.title))) {
        drawTitleWatermark(finalCanvas.getContext('2d'), finalCanvas.width, finalCanvas.height, {
          title: opts.title,
          titleStyle,
          position: opts.titlePosition || 'bottom-right',
        });
      }

      report(88, t('exportProgress.encoding', 'Encoding PNG...'));
      const blob = await new Promise((resolve) => finalCanvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Canvas may be too large for this resolution');

      const exportFilename = opts.filename || file?.id || 'timeline';
      const saved = await saveExportFile(blob, `${exportFilename}.png`, { filterName: 'PNG Image', extension: 'png' });
      if (saved?.canceled) {
        onExportComplete?.({ canceled: true });
        return;
      }
      if (!saved?.success) throw new Error(saved?.error || 'Could not save the file');

      report(100, t('exportProgress.saved', 'Saved'));
      onExportComplete?.({ success: true });
    } catch (error) {
      console.error('Error generating PNG:', error);
      onExportComplete?.({ success: false, error: error.message });
    } finally {
      if (stopCreep) stopCreep();
      release?.();
    }
  };

  const applySliderValue = (value) => {
    if (!Number.isFinite(value)) return;
    if (Math.abs(value - sliderValueRef.current) < 0.01) return;
    if (showMap) sliderInputRef.current = true;
    moveSlider(value);

    const container = containerRef.current;
    if (!container) return;

    const { minX: _minX, maxX, range } = getPanBounds(container);
    const panPosition = maxX - (value / 100) * range;

    translateRef.current.x = panPosition;
    applyTransform();
  };

  const handleSliderChange = (e) => {
    if (e?.nativeEvent && e.nativeEvent.isTrusted === false) return;
    applySliderValue(parseFloat(e.target.value));
  };

  // Touch drags never reach the range input (its thumb is hidden), so map touch X to a value directly
  const handleSliderTouch = (e) => {
    const touch = e.touches[0];
    const rect = sliderElementRef.current?.getBoundingClientRect();
    if (!touch || !rect || rect.width <= 0) return;
    applySliderValue(Math.min(100, Math.max(0, ((touch.clientX - rect.left) / rect.width) * 100)));
  };

  const handlePlayPause = useCallback(() => {
    if (isPlaying) {
      // Sync React state with current DOM values when pausing
      setSliderValue(sliderValueRef.current);
      if (yearLabelRef.current) {
        setSliderYearLabel(yearLabelRef.current.textContent || "");
      }
      if (lastViewportYearRef.current !== null) {
        publishViewportYear(lastViewportYearRef.current);
      }
    } else {
      // already parked at the finish line? rewind to the other end so play actually plays something
      const container = containerRef.current;
      if (container) {
        const { minX, maxX, range } = getPanBounds(container);
        const reverse = playbackPrefsRef.current.reverse;
        const x = translateRef.current.x;
        if (range > 0 && (reverse ? x >= maxX - 0.5 : x <= minX + 0.5)) {
          translateRef.current.x = reverse ? minX : maxX;
          applyTransform();
        }
      }
    }
    setIsPlaying(!isPlaying);
  }, [isPlaying, publishViewportYear]); // eslint-disable-line react-hooks/exhaustive-deps

  const updatePlaybackPrefs = useCallback((patch) => {
    setPlaybackPrefs((prev) => {
      const next = { ...prev, ...patch };
      try { window.localStorage.setItem(PLAYBACK_PREFS_KEY, JSON.stringify(next)); } catch { /* storage said no, we move on */ }
      return next;
    });
  }, []);

  const stepPlaybackSpeed = useCallback((delta) => {
    const index = PLAYBACK_SPEEDS.indexOf(playbackPrefsRef.current.speed);
    const nextIndex = Math.min(PLAYBACK_SPEEDS.length - 1, Math.max(0, (index === -1 ? 2 : index) + delta));
    updatePlaybackPrefs({ speed: PLAYBACK_SPEEDS[nextIndex] });
  }, [updatePlaybackPrefs]);

  const togglePlaybackReverse = useCallback(() => {
    updatePlaybackPrefs({ reverse: !playbackPrefsRef.current.reverse });
  }, [updatePlaybackPrefs]);

  const togglePlaybackLoop = useCallback(() => {
    updatePlaybackPrefs({ loop: !playbackPrefsRef.current.loop });
  }, [updatePlaybackPrefs]);

  // Close the playback menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!isPlaybackMenuOpen) return;
    const handleClickOutside = (e) => {
      if (playbackMenuRef.current?.contains(e.target) || playbackMenuButtonRef.current?.contains(e.target)) return;
      setIsPlaybackMenuOpen(false);
    };
    const handleKeyDown = (e) => { if (e.key === "Escape") setIsPlaybackMenuOpen(false); };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isPlaybackMenuOpen]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const target = e.target;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      const bind = keybinds.play ?? { keys: ["Space"] };
      const keys = bind.keys.map((k) => k.toLowerCase());
      const mainKey = keys.find((k) => !["ctrl","alt","shift"].includes(k));
      if (!mainKey) return;
      const eventKey = e.key === " " ? "space" : e.key.toLowerCase();
      if (eventKey !== mainKey) return;
      const needsCtrl = keys.includes("ctrl");
      const needsAlt = keys.includes("alt");
      const needsShift = keys.includes("shift");
      const isMac = navigator.platform.includes("Mac");
      if (needsCtrl !== (isMac ? e.metaKey : e.ctrlKey)) return;
      if (needsAlt !== e.altKey) return;
      if (needsShift !== e.shiftKey) return;
      e.preventDefault();
      handlePlayPause();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handlePlayPause, keybinds]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const target = e.target;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) return;
      if (matchesKeybind(e, keybinds.playReverse)) {
        e.preventDefault();
        togglePlaybackReverse();
      } else if (matchesKeybind(e, keybinds.playSlower)) {
        e.preventDefault();
        stepPlaybackSpeed(-1);
      } else if (matchesKeybind(e, keybinds.playFaster)) {
        e.preventDefault();
        stepPlaybackSpeed(1);
      } else if (matchesKeybind(e, keybinds.playLoop)) {
        e.preventDefault();
        togglePlaybackLoop();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [keybinds, togglePlaybackReverse, stepPlaybackSpeed, togglePlaybackLoop]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const target = e.target;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key?.toLowerCase();
      const code = e.code?.toLowerCase();
      if (key === "=" || key === "+" || code === "equal" || code === "numpadadd") {
        e.preventDefault();
        handleZoomIn();
      } else if (key === "-" || key === "_" || code === "minus" || code === "numpadsubtract") {
        e.preventDefault();
        handleZoomOut();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleZoomIn, handleZoomOut]);

  const scrollToElementId = (elementId) => {
    const el = timelineData?.elements?.find((e) => e.id === elementId);
    if (!el) return;
    const targetYear = el.type === "event" ? el.date : (el.start + el.end) / 2;
    if (!Number.isFinite(targetYear)) return;
    const container = containerRef.current;
    if (!container) return;
    const yearPx = yearToPx(targetYear);
    const scale = scaleRef.current;
    const viewportWidth = container.clientWidth;
    const scaledTimelineWidth = timelineWidth * scale;
    const baseMaxPan = Math.max(0, scaledTimelineWidth - viewportWidth);
    const extra = Math.max(0, viewportWidth / 2 - TIMELINE_PADDING * scale);
    const newX = viewportWidth / 2 - yearPx * scale;
    translateRef.current.x = Math.min(extra, Math.max(-baseMaxPan - extra, newX));
    applyTransform();
  };
  const scrollToElementRef = useRef(scrollToElementId);
  scrollToElementRef.current = scrollToElementId;

  // Focus rebuilds the layout, so center once the filtered timeline has rendered
  const pendingCenterRef = useRef(null);
  useEffect(() => {
    const id = pendingCenterRef.current;
    if (!id) return;
    pendingCenterRef.current = null;
    scrollToElementId(id);
  });

  const stopPlayback = () => {
    if (isPlaying) {
      setSliderValue(sliderValueRef.current);
      if (yearLabelRef.current) {
        setSliderYearLabel(yearLabelRef.current.textContent || "");
      }
      if (lastViewportYearRef.current !== null) {
        publishViewportYear(lastViewportYearRef.current);
      }
      setIsPlaying(false);
    }
  };

  const handleSelect = (id) => {
    stopPlayback();
    onSelect?.(id);
  };

  // Bands sit below the eras layer and never receive clicks, so hit-test their outline and title
  const groupIdAtBandHandle = (x, y) => {
    for (const band of [...(groupBandsRef.current?.children ?? [])].reverse()) {
      if (band.classList.contains("is-collapsed") && isInRect(band.getBoundingClientRect(), x, y)) return band.dataset.groupId;
      const label = band.querySelector(".group-band-label")?.getBoundingClientRect();
      if (label && isInRect(label, x, y)) return band.dataset.groupId;
      const box = band.getBoundingClientRect();
      const reach = Math.min(BAND_OUTLINE_REACH_PX, box.height / 4);
      const isNear = x >= box.left - reach && x <= box.right + reach && y >= box.top - reach && y <= box.bottom + reach;
      const isInside = x > box.left + reach && x < box.right - reach && y > box.top + reach && y < box.bottom - reach;
      if (isNear && !isInside) return band.dataset.groupId;
    }
    return null;
  };

  const groupIdAtToggle = (x, y) => {
    const toggle = [...(groupBandsRef.current?.querySelectorAll(".group-band-toggle") ?? [])]
      .findLast((node) => isInRect(node.getBoundingClientRect(), x, y, 3));
    return toggle?.closest(".group-bg-band").dataset.groupId ?? null;
  };

  const toggleGroupCollapsed = (groupId) => {
    const box = groupBandBoxes.find((item) => item.groupId === groupId);
    if (!box) return;
    const isCollapsed = !groupLayoutById.get(groupId).isCollapsed;
    if (isCollapsed) {
      const insideIds = getGroupSubtreeIds(file?.groups ?? [], groupId);
      const selectedItem = finalSpanById.get(selectedId) ?? finalEvents.find((event) => event.id === selectedId);
      const isSelectionInside = selectedItem ? insideIds.has(selectedItem.groupId) : selectedGroupId !== groupId && insideIds.has(selectedGroupId);
      if (isSelectionInside) handleSelect(null);
    }
    toggledGroupRef.current = { groupId, isCollapsed, screenY: translateRef.current.y + box.top * scaleRef.current };
    onSetGroupsCollapsed([groupId], isCollapsed);
  };

  const isCanvasTarget = (e) => e.target === e.currentTarget || Boolean(e.target.closest(".timeline, .grid-year-labels-overlay"));

  const handleCanvasMouseMove = (e) => {
    if (isPanningRef.current || !onSelectGroup) return;
    const isOverHandle = isCanvasTarget(e) && groupIdAtBandHandle(e.clientX, e.clientY);
    e.currentTarget.style.cursor = isOverHandle ? "pointer" : "";
  };

  const handleCanvasClick = (e) => {
    if (!isCanvasTarget(e)) return;
    const press = canvasPressRef.current;
    const wasDragged = press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4;
    const toggledId = wasDragged ? null : groupIdAtToggle(e.clientX, e.clientY);
    if (toggledId) {
      stopPlayback();
      toggleGroupCollapsed(toggledId);
      return;
    }
    const groupId = onSelectGroup && !wasDragged ? groupIdAtBandHandle(e.clientX, e.clientY) : null;
    if (groupId) {
      stopPlayback();
      onSelectGroup(groupId);
      return;
    }
    if (!file?.keepSelection) handleSelect(null);
  };

  // Animation effect
  useEffect(() => {
    if (!isPlaying) {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
      lastPlayTimeRef.current = null;
      return;
    }

    // Capture values at animation start to avoid dependency issues
    const capturedPxPerYear = PX_PER_YEAR;
    const capturedPadding = TIMELINE_PADDING;
    const capturedMin = compressedMin;
    const capturedMax = compressedMax;
    const capturedDecompress = decompressYear;
    const capturedFile = file;
    const capturedTimelineWidth = timelineWidth;

    const animate = (time) => {
      const container = containerRef.current;
      if (!container) return;

      const { minX, maxX, range } = getPanBounds(container);

      if (range <= 0) {
        setIsPlaying(false);
        return;
      }

      if (lastPlayTimeRef.current === null) {
        lastPlayTimeRef.current = time;
      }

      const deltaMs = time - lastPlayTimeRef.current;
      lastPlayTimeRef.current = time;

      const { speed, reverse } = playbackPrefsRef.current;
      const deltaPx = (PLAYBACK_BASE_PX_PER_SEC * speed * deltaMs) / 1000;

      // reverse just means walking backwards through time. very doable, ask any historian
      let nextX = translateRef.current.x + (reverse ? deltaPx : -deltaPx);
      nextX = Math.min(maxX, Math.max(minX, nextX));
      translateRef.current.x = nextX;
      applyTransform();

      const panPercentage = ((maxX - nextX) / range) * 100;
      const clampedPercentage = Math.min(100, Math.max(0, panPercentage));

      // Update slider directly via DOM during animation
      if (sliderElementRef.current) {
        sliderElementRef.current.value = clampedPercentage;
      }
      sliderValueRef.current = clampedPercentage;

      // Update viewport indicator position directly via DOM
      if (viewportIndicatorRef.current) {
        const scale = scaleRef.current;
        const viewportWidth = container.clientWidth;
        const scaledTimelineWidth = capturedTimelineWidth * scale;
        const extra = Math.max(0, viewportWidth / 2 - capturedPadding * scale);
        const totalScrollable = scaledTimelineWidth + extra * 2;
        const viewportWidthPercent = Math.min(100, (viewportWidth / totalScrollable) * 100);
        const halfWidth = viewportWidthPercent / 2;
        const safeRange = 100 - viewportWidthPercent;
        const mappedPosition = halfWidth + (clampedPercentage / 100) * safeRange;
        viewportIndicatorRef.current.style.left = `${mappedPosition}%`;
      }

      // Update year label directly via DOM during animation
      const scale = scaleRef.current;
      const viewportWidth = container.clientWidth;
      const centerPx = -nextX + viewportWidth / 2;
      const timelineX = centerPx / scale;
      const compressedYear = (timelineX - capturedPadding) / capturedPxPerYear + capturedMin;
      const clampedCompressed = Math.min(Math.max(compressedYear, capturedMin), capturedMax);
      const rawYear = capturedDecompress(clampedCompressed);
      const showCalendar = capturedFile?.useCalendar === true;
      const snappedYear = showCalendar ? snapToDayGrid(rawYear) : Math.round(rawYear);
      const nextLabel = formatYear(snappedYear, capturedFile.negID, capturedFile.posID, showCalendar, capturedFile.hideDecimals);

      if (yearLabelRef.current && nextLabel !== lastSliderLabelRef.current) {
        lastSliderLabelRef.current = nextLabel;
        yearLabelRef.current.textContent = nextLabel;
      }

      // Keep the map filter responsive during autoplay without forcing App-level updates every frame.
      if (snappedYear !== lastViewportYearRef.current) {
        lastViewportYearRef.current = snappedYear;
        setMapViewportYear((current) => (current === snappedYear ? current : snappedYear));
      }

      if (reverse ? nextX >= maxX - 0.5 : nextX <= minX + 0.5) {
        if (playbackPrefsRef.current.loop) {
          // hit the end with loop on, back to the start for another lap
          translateRef.current.x = reverse ? minX : maxX;
          applyTransform();
          animationFrameRef.current = requestAnimationFrame(animate);
          return;
        }
        // Sync React state when animation ends
        setSliderValue(clampedPercentage);
        setSliderYearLabel(nextLabel);
        publishViewportYear(snappedYear);
        setIsPlaying(false);
        return;
      }

      animationFrameRef.current = requestAnimationFrame(animate);
    };

    animationFrameRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [isPlaying]);

  // Update pan position when slider value changes during animation
  useEffect(() => {
    if (isPlaying) return;
    if (!sliderInputRef.current) return;
    sliderInputRef.current = false;

    const container = containerRef.current;
    if (!container) return;

    const { maxX, range } = getPanBounds(container);
    const panPosition = maxX - (sliderValue / 100) * range;

    translateRef.current.x = panPosition;
    applyTransform();
  }, [sliderValue, isPlaying, timelineWidth]);

  // Update slider based on current pan position
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (isPlaying) return; // Don't update if playing to avoid conflicts

    const { maxX, range } = getPanBounds(container);

    if (range <= 0) {
      if (Math.abs(sliderValueRef.current) >= 0.001) queueSliderValue(0);
      return;
    }

    // Calculate current pan percentage (translateRef.x is negative when panned right)
    const panPercentage = Math.min(100, Math.max(0, ((maxX - translateRef.current.x) / range) * 100));
    if (Math.abs(panPercentage - sliderValueRef.current) >= 0.001) {
      queueSliderValue(panPercentage);
    }
  }, [currentScale, isPlaying, timelineWidth]);

  // Trigger PNG download when requested from outside (e.g., Sidebar)
  const lastPngTriggerRef = useRef(downloadPngTrigger);
  useEffect(() => {
    if (downloadPngTrigger > 0 && downloadPngTrigger !== lastPngTriggerRef.current) {
      lastPngTriggerRef.current = downloadPngTrigger;
      handleDownloadPNG();
    }
  }, [downloadPngTrigger]);

  const scrollToGroupId = (groupId) => {
    const container = containerRef.current;
    if (!container) return;
    const box = groupBandBoxes.find((b) => b.groupId === groupId);
    if (!box) {
      const collapsedIds = getCollapsedAncestors(file?.groups ?? [], groupId);
      if (collapsedIds.length === 0) return;
      pendingGroupScrollRef.current = groupId;
      onSetGroupsCollapsed(collapsedIds, false);
      return;
    }
    const scale = scaleRef.current;
    const centerY = box.top + box.height / 2;
    const startX = translateRef.current.x;
    const startY = translateRef.current.y;
    const { minX, maxX, range } = getPanBounds(container);
    const targetX = box.isFitted
      ? Math.min(maxX, Math.max(minX, container.clientWidth / 2 + sliderOffset / 2 - ((box.left + box.right) / 2) * scale))
      : startX;
    const targetY = container.clientHeight / 2 - centerY * scale;
    const startTime = performance.now();
    let lastX = startX;
    let lastY = startY;
    cancelAnimationFrame(groupSlideRafRef.current);
    cancelAnimationFrame(panMomentumRafRef.current);
    panMomentumRafRef.current = null;
    const animate = (now) => {
      // Something else moved the view, so let it win
      if (translateRef.current.x !== lastX || translateRef.current.y !== lastY || scaleRef.current !== scale) return;
      const progress = Math.min(Math.max(0, now - startTime) / SELECTION_SLIDE_MS, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      lastX = startX + (targetX - startX) * eased;
      lastY = startY + (targetY - startY) * eased;
      translateRef.current.x = lastX;
      translateRef.current.y = lastY;
      applyTransform();
      if (range > 0) queueSliderValue(Math.min(100, Math.max(0, ((maxX - lastX) / range) * 100)));
      if (progress < 1) groupSlideRafRef.current = requestAnimationFrame(animate);
    };
    groupSlideRafRef.current = requestAnimationFrame(animate);
  };
  const scrollToGroupRef = useRef(scrollToGroupId);
  scrollToGroupRef.current = scrollToGroupId;

  // Opening the groups around it rebuilds the layout, so scroll once it has rendered
  const pendingGroupScrollRef = useRef(null);
  useEffect(() => {
    const groupId = pendingGroupScrollRef.current;
    if (!groupId || !groupBandBoxes.some((box) => box.groupId === groupId)) return;
    pendingGroupScrollRef.current = null;
    scrollToGroupRef.current(groupId);
  }, [groupBandBoxes]);

  useImperativeHandle(ref, () => ({
    captureCardSnapshot: (options) => {
      const timelineEl = timelineRef.current;
      if (!timelineEl) return null;
      const release = drawEverything();
      try {
        return readCardSnapshot(
          timelineEl,
          scaleRef.current,
          timelineEl.scrollWidth,
          exportBottom,
          options?.background,
        );
      } finally {
        release();
      }
    },
    // Full-timeline render at a chosen scale (capped by canvas limits) for video export
    renderExportCanvas: (options) => renderTimelineCanvasRef.current(options),
    renameTagInFilter: (from, to) => setFilterChips((prev) =>
      prev.map((c) => (c.kind === "tag" && normalizeTag(c.value) === normalizeTag(from) ? { ...c, value: to } : c))),
    getDetailLevel: () => detailOverrideRef.current ?? committedDetailRef.current,
    // Temporary horizontal scale (the Ctrl+Shift+scroll detail level) for exports; never saved.
    // null restores the timeline's own level. Resolves once the re-laid-out timeline has painted.
    setExportDetailLevel: (level) => {
      clearTimeout(detailCommitTimerRef.current);
      detailAnchorRef.current = null;
      detailOverrideRef.current = level == null ? null : clamp(level, DETAIL_MIN, DETAIL_MAX);
      setDetailOverride(detailOverrideRef.current);
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    },
    generatePreview: async (options) => {
      const timelineEl = timelineRef.current;
      if (!timelineEl) return null;

      await Promise.resolve();
      const release = drawEverything();
      try {
        const elWidth = timelineEl.scrollWidth;
        const elHeight = exportBottom - exportTop;
        const maxPreviewWidth = Number(options?.maxWidth);
        const maxPreviewHeight = Number(options?.maxHeight);
        const { canvas } = await renderTimelineCanvasRef.current({
          scale: Math.min(
            1,
            Number.isFinite(maxPreviewWidth) ? maxPreviewWidth / elWidth : 1,
            Number.isFinite(maxPreviewHeight) ? maxPreviewHeight / elHeight : 1,
          ),
          transparentBg: options?.transparentBg,
          customBg: options?.customBg,
        });
        rememberPreviewForScanRef.current(canvas, elWidth, elHeight);

        const minYear = file?.start ?? 0;
        const maxYear = file?.end ?? 2024;

        // Use original (unscaled) element width for coordinate mapping
        const coordWidth = elWidth;

        return {
          imageUrl: canvas.toDataURL('image/png'),
          canvasWidth: canvas.width,
          canvasHeight: canvas.height,
          elementWidth: elWidth,
          elementHeight: elHeight,
          // { top, bottom } in element px for a range given in percent of the width
          contentBounds: (startPercent, endPercent) =>
            measureContentBoundsRef.current((startPercent / 100) * elWidth, (endPercent / 100) * elWidth),
          timelineWidth,
          minYear,
          maxYear,
          yearToPercent: (year) => {
            const px = yearToPx(year);
            return (px / coordWidth) * 100;
          },
          percentToYear: (percent) => {
            const px = (percent / 100) * coordWidth;
            const compressedYear = (px - TIMELINE_PADDING) / PX_PER_YEAR + compressedMin;
            const clampedCompressed = Math.min(Math.max(compressedYear, compressedMin), compressedMax);
            const year = decompressYear(clampedCompressed);
            return Math.round(year * 100) / 100;
          },
        };
      } catch (error) {
        console.error('Error generating preview:', error);
        return null;
      } finally {
        release();
      }
    },
    scrollToElement: (elementId) => scrollToElementRef.current(elementId),

    scrollToGroup: (groupId) => scrollToGroupRef.current(groupId),
  }), [exportTop, exportBottom, yearToPx, timelineWidth, file, TIMELINE_PADDING, PX_PER_YEAR, compressedMin, compressedMax, decompressYear]);

  // Reapply transform when timeline DOM is recreated after switching back from map view
  useLayoutEffect(() => {
    if (!showMap) {
      applyTransform();
    }
  }, [showMap]);

  const todayMarkerPx = useMemo(() => {
    if (!file?.showTodayLine) return null;
    const todayVal = todayFractionalYear();
    if (file.start != null && todayVal < file.start) return null;
    if (file.end != null && todayVal > file.end) return null;
    const px = yearToPx(todayVal);
    if (!Number.isFinite(px) || px < 0 || px > timelineWidth) return null;
    return px;
  }, [file, yearToPx, timelineWidth]);

  // Auto-exit map view if maps are disabled in settings
  useEffect(() => {
    if (!file.useMaps && showMap) {
      setShowMap(false);
    }
  }, [file.useMaps, showMap, setShowMap]);

  // Sync slider element with state (for non-animation updates like panning)
  useEffect(() => {
    if (sliderCommitTimerRef.current) return;
    sliderValueRef.current = sliderValue;
    if (sliderElementRef.current && !isPlaying && !sliderInputRef.current) {
      sliderElementRef.current.value = sliderValue;
    }
  }, [sliderValue, isPlaying]);

  useEffect(() => {
    return () => {
      if (sliderRafRef.current) {
        cancelAnimationFrame(sliderRafRef.current);
        sliderRafRef.current = null;
      }
      pendingSliderValueRef.current = null;
    };
  }, []);

  const tickDensityMult = Math.max(0.01, file?.tickDensity ?? 1);
  const MIN_TICK_GAP = (file?.useCalendar === true ? 6 : 24) / tickDensityMult;
  const getLocalYearScale = (year) => {
    const section = normalizedScaleSections.find((s) => year >= s.start && year <= s.end);
    return section ? Math.max(section.scale, 0.0001) : 1;
  };
  const tickGapForYear = (year) => {
    const ls = getLocalYearScale(year);
    return ls < 1 ? MIN_TICK_GAP / ls : MIN_TICK_GAP;
  };
  const tickMarks = useMemo(() => {
    const MIN_LABEL_GAP = Math.max(4, 8 / tickDensityMult);
    const CHAR_WIDTH = 7.5;
    let lastLabelRight = -Infinity;
    let lastTickPx = -Infinity;
    const marks = [];
    for (const tick of ticks) {
      const px = yearToPx(tick.value);
      if (px < lastTickPx + tickGapForYear(tick.value)) continue;
      lastTickPx = px;
      const label = tick.label ?? formatYear(tick.value, file.negID, file.posID, file?.useCalendar === true, file.hideDecimals);
      const halfWidth = (label.length * CHAR_WIDTH) / 2;
      const showLabel = px - halfWidth >= lastLabelRight + MIN_LABEL_GAP;
      if (showLabel) lastLabelRight = px + halfWidth;
      marks.push({ value: tick.value, px, label, showLabel, tickLabel: tick.label });
    }
    return marks;
    // tickGapForYear only reads the file and the scale sections, which yearToPx is rebuilt with
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticks, yearToPx, file]);

  // Drawn outside React so the grid moves in the same frame as the canvas
  const drawGrid = () => {
    const { width, height } = viewportSizeRef.current;
    const { x } = translateRef.current;
    const scale = scaleRef.current;
    const overlay = gridLabelsRef.current;
    if (overlay) {
      overlay.style.transform = `translateX(${x}px)`;
      overlay.querySelectorAll(".today-line-year-label").forEach((el) => {
        el.style.left = `${Number(el.dataset.px) * scale + 4}px`;
      });
    }
    const path = gridLinesRef.current;
    const labelsEl = gridYearLabelsRef.current;
    if (!path || !labelsEl) return;

    const LABEL_REACH = 40;
    const minPx = (-x - LABEL_REACH) / scale;
    const maxPx = (width - x) / scale + 2;
    let d = "";
    for (let i = firstMarkFrom(tickMarks, minPx); i < tickMarks.length && tickMarks[i].px <= maxPx; i++) {
      // 0.2 lines it up with .grid-line, which exports use
      d += `M${(x + (Math.round(tickMarks[i].px) - 0.2) * scale).toFixed(2)} 0V${height}`;
    }
    path.setAttribute("d", d);
    path.setAttribute("stroke-width", String(2 * scale));

    const drawn = gridDrawnRef.current;
    if (drawn.container !== labelsEl) {
      drawn.container = labelsEl;
      drawn.nodes = new Map();
    }
    const marksChanged = drawn.marks !== tickMarks;
    const labelsMoved = marksChanged || drawn.scale !== scale;
    if (labelsMoved) {
      const minGap = 14 + Math.max(6, 20 / tickDensityMult);
      let lastX = -Infinity;
      drawn.labelMarks = tickMarks.filter(({ px }) => {
        if (px * scale < lastX + minGap) return false;
        lastX = px * scale;
        return true;
      });
    }
    const visible = new Set();
    for (let i = firstMarkFrom(drawn.labelMarks, minPx); i < drawn.labelMarks.length && drawn.labelMarks[i].px <= maxPx; i++) {
      const mark = drawn.labelMarks[i];
      visible.add(mark.value);
      let nodes = drawn.nodes.get(mark.value);
      const isNew = !nodes;
      if (isNew) {
        nodes = ["top", "bottom"].map((edge) => {
          const el = document.createElement("div");
          el.className = `grid-year-label grid-year-label-${edge}`;
          return labelsEl.appendChild(el);
        });
        drawn.nodes.set(mark.value, nodes);
      }
      if (isNew || marksChanged) {
        const label = mark.tickLabel ?? formatYear(mark.value, file.negID, file.posID, false, file.hideDecimals);
        nodes.forEach((el) => { if (el.textContent !== label) el.textContent = label; });
      }
      if (isNew || labelsMoved) {
        nodes.forEach((el) => { el.style.left = `${mark.px * scale + 4}px`; });
      }
    }
    drawn.nodes.forEach((nodes, value) => {
      if (visible.has(value)) return;
      nodes.forEach((el) => el.remove());
      drawn.nodes.delete(value);
    });
    drawn.marks = tickMarks;
    drawn.scale = scale;
  };
  drawGridRef.current = drawGrid;

  useLayoutEffect(() => {
    if (!showMap && (file.showGrid || file.showTodayLine)) {
      applyTransform();
    }
  }, [tickMarks, file.showGrid, file.showTodayLine, drawAllForExport]);

  const breakRendering = useMemo(() => {
    const GAP_WIDTH = 24;
    const GAP_OVERLAP = 2;
    const EPSILON = 0.5;
    const zeroScaleBreaks = [];
    const axisBreakMarkers = [];

    const pushAxisBreak = (px, key) => {
      if (!Number.isFinite(px)) return;
      if (axisBreakMarkers.some((item) => Math.abs(item.px - px) < EPSILON)) return;
      axisBreakMarkers.push({ px, key });
    };

    normalizedScaleSections.forEach((section, index) => {
      if (section.scale === 0) {
        const px = yearToPx(section.start);
        if (!Number.isFinite(px)) return;
        zeroScaleBreaks.push({
          key: `scale-gap-${index}`,
          px,
          width: GAP_WIDTH,
          overlap: GAP_OVERLAP,
          startLabel: formatYear(section.start, file.negID, file.posID, false, file.hideDecimals),
          endLabel: formatYear(section.end, file.negID, file.posID, false, file.hideDecimals),
        });
        return;
      }
      if (section.showBreak === false) return;
      pushAxisBreak(yearToPx(section.start), `scale-break-${index}-start`);
      pushAxisBreak(yearToPx(section.end), `scale-break-${index}-end`);
    });

    return { zeroScaleBreaks, axisBreakMarkers };
  }, [normalizedScaleSections, yearToPx, file.negID, file.posID, file.hideDecimals]);
  const timelineBreakMaskBg = file?.useSecondaryBg ? "var(--surface)" : "var(--app-bg)";
  const durationOf = (el) => file?.showDurations === true
    ? formatDuration(el.start, el.end, file?.useCalendar === true, file?.hideDecimals, file?.durationUnit)
    : null;
  const timeSinceOf = (event) => {
    if (file?.showElapsed !== true) return null;
    const since = formatTimeSince(event.date, file?.useCalendar === true, file?.hideDecimals, file?.durationUnit);
    if (!since) return null;
    if (since.isToday) return t("timeSince.today", "Today");
    return since.future
      ? t("timeSince.future", "in {{time}}", { time: since.time })
      : t("timeSince.ago", "{{time}} ago", { time: since.time });
  };

  // Resolve CSS variables to hex for inline styles (avoids color-mix / color() which html2canvas can't parse)
  const rootStyles = getComputedStyle(document.documentElement);
  const resolvedActiveBg = rootStyles.getPropertyValue('--accent-color').trim();
  const resolvedElementBg = rootStyles.getPropertyValue('--ui-muted').trim();
  const resolvedSecondaryBg = rootStyles.getPropertyValue('--surface').trim();

  return (
    <>
    <div
      ref={containerRef}
      className={`timeline-scroll${file?.fixedEventHeight ? ' fixed-event-height' : ''}`}
      style={file?.useSecondaryBg ? { backgroundColor: "var(--surface)" } : undefined}
      onPointerDown={(e) => { canvasPressRef.current = { x: e.clientX, y: e.clientY }; }}
      onMouseMove={handleCanvasMouseMove}
      onClick={handleCanvasClick}
      onContextMenu={handleContextMenu}
    >
      {!fontReady && !showMap && <div className="timeline-loading">Loading…</div>}
      {!showMap && (
        <>
          {(file.showGrid || todayMarkerPx != null) && (
            <div ref={gridLabelsRef} className="grid-year-labels-overlay">
              {file.showGrid && <div ref={gridYearLabelsRef} />}
              {todayMarkerPx != null && (
                <>
                  <div
                    className="grid-year-label grid-year-label-top today-line-year-label"
                    data-px={todayMarkerPx}
                    style={{ left: `${todayMarkerPx * scaleRef.current + 4}px` }}
                  >
                    Today
                  </div>
                  <div
                    className="grid-year-label grid-year-label-bottom today-line-year-label"
                    data-px={todayMarkerPx}
                    style={{ left: `${todayMarkerPx * scaleRef.current + 4}px` }}
                  >
                    Today
                  </div>
                </>
              )}
            </div>
          )}

          {file.showGrid && !drawAllForExport && (
            <svg className="grid-lines" aria-hidden="true">
              <path ref={gridLinesRef} />
            </svg>
          )}

          <div
            ref={timelineRef}
            className="timeline"
            style={{ width: `${timelineWidth}px`, height: `${calculatedHeight * 2}px` }}
          >
        {/* Timeline line with scale section gaps */}
        {breakRendering.zeroScaleBreaks.length === 0 ? (
          <div className="timeline-line" style={{ top: `${BASE_LINE_Y}px` }} />
        ) : (
          <div className="timeline-line-segments" style={{ top: `${BASE_LINE_Y}px` }}>
            {(() => {
              const segments = [];
              let lastEnd = -100;

              breakRendering.zeroScaleBreaks.forEach((gapBreak) => {

                  segments.push(
                    <div
                      key={`${gapBreak.key}-segment-before`}
                      className="timeline-line-segment"
                      style={{
                        left: `${lastEnd}px`,
                        width: `${gapBreak.px - lastEnd - gapBreak.width / 2 + gapBreak.overlap}px`,
                      }}
                    />
                  );

                  segments.push(
                    <div
                      key={gapBreak.key}
                      className="timeline-scale-break-indicator"
                      style={{
                        left: `${gapBreak.px - gapBreak.width / 2}px`,
                        width: `${gapBreak.width}px`,
                        backgroundColor: timelineBreakMaskBg,
                      }}
                    >
                      <svg viewBox="0 0 20 10" preserveAspectRatio="none">
                        <path
                          d="M0,5 L4,5 L7,1 L10,9 L13,1 L16,5 L20,5"
                          stroke="var(--text-primary)"
                          strokeWidth="2.5"
                          strokeLinecap="square"
                          strokeLinejoin="miter"
                          fill="none"
                        />
                      </svg>
                      <div className="timeline-scale-break-label">{gapBreak.startLabel} – {gapBreak.endLabel}</div>
                    </div>
                  );

                  lastEnd = gapBreak.px + gapBreak.width / 2 - gapBreak.overlap;
                });

              segments.push(
                <div
                  key="segment-final"
                  className="timeline-line-segment"
                  style={{
                    left: `${lastEnd}px`,
                    right: '0',
                  }}
                />
              );

              return segments;
            })()}
          </div>
        )}
        {breakRendering.axisBreakMarkers.map((marker) => (
          <div
            key={marker.key}
            className="axis-break"
            style={{
              left: `${marker.px}px`,
              top: `${BASE_LINE_Y - 6}px`,
            }}
          >
            <svg
              viewBox="0 0 16 12"
              preserveAspectRatio="none"
            >
              <path
                d="M3,10 L7,2 M9,10 L13,2"
                stroke="var(--text-primary)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="miter"
                fill="none"
              />
            </svg>
          </div>
        ))}

        {/* Today marker */}
        {todayMarkerPx != null && (
          <div className="today-line" style={{ left: `${todayMarkerPx}px` }} />
        )}

        <div className="eras-layer">
          {finalEras.map((era) => {
            if (!era.fuzz) return null;
            const fuzzMask = `linear-gradient(to right, transparent 0, #000 ${era.fuzz.fadeInPx}px, #000 calc(100% - ${era.fuzz.fadeOutPx}px), transparent 100%)`;
            return (
              <div
                key={`fuzz-${era.id}`}
                className="era-fuzz"
                style={{
                  left: `${era.fuzz.left}px`,
                  width: `${era.fuzz.width}px`,
                  height: `${era.height}px`,
                  top: `${era.top}px`,
                  background: `${era.color || "var(--light-bg)"}`,
                  WebkitMaskImage: fuzzMask,
                  maskImage: fuzzMask,
                }}
              />
            );
          })}
          {finalEras.map((era) => {
            const isSelected = selectedId === era.id;
            const eraTextColor = getReadableTextColor(era.color || "var(--light-bg)");
            return (
              <div
                key={era.id}
                data-id={era.id}
                className={`era-item ${isSelected ? "is-selected" : ""}${era.sourceLink ? " has-source-link" : ""}`}
                style={{
                  left: `${era.left}px`,
                  width: `${era.width}px`,
                  height: `${era.height}px`,
                  top: `${era.top}px`,
                  background: era.fuzz ? "transparent" : `${era.color || "var(--light-bg)"}`,
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSelect(era.id);
                }}
              >
                {era.hideDetails !== true && (
                  <span className="era-title-wrap">
                    {era.icon && ICON_MAP[era.icon] && (() => { const I = ICON_MAP[era.icon]; return <I size={10} className="era-title-icon" style={{ color: eraTextColor }} />; })()}
                    <span
                      className="era-title"
                      style={{ color: eraTextColor, opacity: 1 }}
                    >
                      {era.title}
                    </span>
                    {(() => {
                      const duration = durationOf(era);
                      return duration ? <span className="era-duration" style={{ color: eraTextColor }}>{duration}</span> : null;
                    })()}
                    {era.sourceLink && (
                      <a className="era-source-link" href={era.sourceLink} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title={t("openSource", "Open source")} style={{ color: eraTextColor }}><ExternalLink size={8} strokeWidth={2.5} /></a>
                    )}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Connectors layer - behind everything */}
        <div className="connectors-layer">
          {!file?.hideSpanConnectors && branchLinks.map(({ span, parentSpan }) => {
            const spanH = span.spanHeight ?? 20;
            const thinConnectorMode = file?.thinConnectors === true;
            const connectorThicknessBase = thinConnectorMode ? 11 : (spanH + 1);

            if (span.width <= 0) return null;
            if (!isLinkDrawn(span.left, span, parentSpan)) return null;

            // Calculate actual visual distance for connector height and offset
            let connectorHeight = undefined;
            let connectorTransform = undefined;
            let proximityPenalty = 2000;
            const spanTop = spanRenderTopById.get(span.id) ?? span.top;
            const parentTopRender = spanRenderTopById.get(parentSpan.id) ?? parentSpan.top;
            const isTopChild = spanTop < parentTopRender;
            const isBottomChild = spanTop > parentTopRender;
            const connectorOffsetX = connectorThicknessBase;
            const laneDifference = Math.abs(span.lane - parentSpan.lane);
            if (Number.isFinite(parentTopRender)) {
              const childTop = spanTop;
              const parentTop = parentTopRender;
              const deltaTop = parentTop - childTop;
              proximityPenalty = Math.min(2000, Math.abs(Math.round(deltaTop)));
              const parentH = parentSpan.spanHeight ?? 20;
              // Thin connector mode: treat as connecting to a thin span
              const thinH = Math.round(spanH / 2);
              const childTrimPx = splitBranchIds.has(span.id) ? splitTrim(spanH)
                : (thinConnectorMode && span.spanSize !== "thin") ? (spanH - thinH) / 2 : 0;
              if (Math.abs(deltaTop) < 0.5) {
                connectorHeight = "0px";
                connectorTransform = undefined;
              } else if (laneDifference <= 1) {
                if (deltaTop >= 0) {
                  // Top child, 1 lane
                  connectorHeight = `${Math.max(0, deltaTop + 1 - childTrimPx)}px`;
                  if (childTrimPx > 0) connectorTransform = `translateY(${childTrimPx}px)`;
                } else {
                  // Bottom child, 1 lane
                  const transformY = deltaTop + parentH - 1;
                  connectorHeight = `${Math.max(0, -deltaTop + spanH - parentH + 1 - childTrimPx)}px`;
                  connectorTransform = `translateY(${transformY}px)`;
                }
              } else {
                if (deltaTop >= 0) {
                  // Top child, >1 lane
                  const extraTrim = Math.round(spanH / 2) + 2;
                  connectorHeight = `${Math.max(0, deltaTop + spanH - extraTrim - childTrimPx)}px`;
                  connectorTransform = childTrimPx > 0
                    ? `translateY(${childTrimPx}px)` : "translate(0px, 0px)";
                } else {
                  // Bottom child, >1 lane
                  const parentTrim = Math.round(parentH / 2) + 2;
                  connectorHeight = `${Math.max(0, -deltaTop + spanH - parentTrim - childTrimPx)}px`;
                  connectorTransform = `translate(0px, ${deltaTop + parentTrim}px)`;
                }
              }
            }

            const connectorLeft = span.left - connectorOffsetX;
            const connectorThickness = connectorThicknessBase;
            const connectorZIndex = 5000 - proximityPenalty * 2 - connectorThickness * 10;
            const thinRadius = thinConnectorMode ? Math.round(connectorThicknessBase * 0.45) : undefined;

            return (
              <div
                key={`connector-${span.id}-${parentSpan.id}`}
                style={{
                  position: 'absolute',
                  left: `${connectorLeft}px`,
                  top: `${spanTop}px`,
                  zIndex: connectorZIndex,
                  pointerEvents: 'none',
                }}
              >
                {isTopChild && (
                  <div
                    className="span-connector-top"
                    style={{
                      backgroundColor: span.color || "var(--secondary-text)",
                      paddingTop: connectorHeight,
                      transform: connectorTransform,
                      width: `${connectorThicknessBase}px`,
                      ...(thinRadius != null && { borderTopLeftRadius: `${thinRadius}px` }),
                    }}
                  />
                )}
                {isBottomChild && (
                  <div
                    className="span-connector-bottom"
                    style={{
                      backgroundColor: span.color || "var(--secondary-text)",
                      paddingTop: connectorHeight,
                      transform: connectorTransform,
                      width: `${connectorThicknessBase}px`,
                      ...(thinRadius != null && { borderBottomLeftRadius: `${thinRadius}px` }),
                    }}
                  />
                )}
              </div>
            );
          })}
          {/* Extension connectors - align mixed-size extension chains by center */}
          {finalSpans.map((span) => {
            const placement = spanChildPlacement[span.id];
            if (!placement || placement.mode !== "extend") return null;
            const parentSpan = finalSpanById.get(placement.parentId);
            if (!parentSpan) return null;
            if (span.width <= 0 || parentSpan.width <= 0) return null;
            if (!isLinkDrawn(span.left, span, parentSpan)) return null;

            const spanH = span.spanHeight ?? 20;
            const parentH = parentSpan.spanHeight ?? 20;
            const childTop = spanRenderTopById.get(span.id) ?? span.top;
            const parentTop = spanRenderTopById.get(parentSpan.id) ?? parentSpan.top;
            const childCenter = childTop + spanH / 2;
            const parentCenter = parentTop + parentH / 2;
            const centerDelta = childCenter - parentCenter;
            if (Math.abs(centerDelta) < 0.75) return null;

            const connectorTop = Math.min(childCenter, parentCenter);
            const connectorHeight = Math.abs(centerDelta);
            const connectorWidth = file?.thinConnectors === true
              ? 3
              : Math.max(3, Math.min(7, Math.round(Math.min(spanH, parentH) * 0.28)));
            const connectorLeft = span.left - Math.floor(connectorWidth / 2);
            const connectorColor = span.color || parentSpan.color || "var(--secondary-text)";
            const proximityPenalty = Math.min(2000, Math.abs(Math.round(centerDelta)));
            const connectorZIndex = 5000 - proximityPenalty * 2 - connectorWidth * 10;

            return (
              <div
                key={`extension-connector-${span.id}`}
                style={{
                  position: "absolute",
                  left: `${connectorLeft}px`,
                  top: `${connectorTop}px`,
                  width: `${connectorWidth}px`,
                  height: `${connectorHeight}px`,
                  borderRadius: `${Math.ceil(connectorWidth / 2)}px`,
                  backgroundColor: connectorColor,
                  pointerEvents: "none",
                  zIndex: connectorZIndex,
                }}
              />
            );
          })}
          {/* Merge connectors - at the END of child spans, flipped horizontally */}
          {!file?.hideSpanConnectors && finalSpans.flatMap((span) => (spanMergePlacement[span.id]?.parentIds ?? []).map((mergeParentId) => {
            const mergeSpanH = span.spanHeight ?? 20;
            const mergeParent = finalSpanById.get(mergeParentId);
            if (!mergeParent) return null;
            if (span.width <= 0 || mergeParent.width <= 0) return null;
            if (!isLinkDrawn(span.left + span.width, span, mergeParent)) return null;
            const thinConnectorMode = file?.thinConnectors === true;

            // Use actual rendered positions for direction detection (works across groups)
            const childTop = spanRenderTopById.get(span.id) ?? span.top;
            const parentTop = spanRenderTopById.get(mergeParent.id) ?? mergeParent.top;
            const deltaTop = parentTop - childTop;

            // Skip if same position (no vertical distance to span)
            if (Math.abs(deltaTop) < 0.5) return null;

            const isAboveParent = deltaTop > 0; // child is above (lower top value)
            const isBelowParent = deltaTop < 0;
            const laneDifference = Math.abs(span.lane - mergeParent.lane);

            let mergeConnectorHeight = undefined;
            let mergeConnectorOffset = undefined;
            const proximityPenalty = Math.min(2000, Math.abs(Math.round(deltaTop)));
            const parentH = mergeParent.spanHeight ?? 20;
            // Thin connector mode: treat as connecting to a thin span
            const mergeThinH = Math.round(mergeSpanH / 2);
            const mergeTrimPx = splitMergeIds.has(span.id) ? splitTrim(mergeSpanH)
              : (thinConnectorMode && span.spanSize !== "thin") ? (mergeSpanH - mergeThinH) / 2 : 0;
            // Extend connector into parent's neck area when parent is also in thin mode
            const mergeParentTrimPx = (thinConnectorMode && mergeParent.spanSize !== "thin")
              ? (parentH - Math.round(parentH / 2)) / 2 : 0;

            if (laneDifference <= 1) {
              if (deltaTop >= 0) {
                mergeConnectorHeight = `${Math.max(0, deltaTop + 1 - mergeTrimPx + mergeParentTrimPx)}px`;
                if (mergeTrimPx > 0) mergeConnectorOffset = `${mergeTrimPx}px`;
              } else {
                const transformY = deltaTop + parentH - 1 - mergeParentTrimPx;
                mergeConnectorHeight = `${Math.max(0, -deltaTop + mergeSpanH - parentH + 1 - mergeTrimPx + mergeParentTrimPx)}px`;
                mergeConnectorOffset = `${transformY}px`;
              }
            } else {
              if (deltaTop >= 0) {
                const extraTrim = Math.round(mergeSpanH / 2) + 2;
                mergeConnectorHeight = `${Math.max(0, deltaTop + mergeSpanH - extraTrim - mergeTrimPx + mergeParentTrimPx)}px`;
                mergeConnectorOffset = mergeTrimPx > 0 ? `${mergeTrimPx}px` : "0px";
              } else {
                const parentTrim = Math.round(parentH / 2) + 2;
                mergeConnectorHeight = `${Math.max(0, -deltaTop + mergeSpanH - parentTrim - mergeTrimPx + mergeParentTrimPx)}px`;
                mergeConnectorOffset = `${deltaTop + parentTrim - mergeParentTrimPx}px`;
              }
            }

            const mergeConnectorWidth = thinConnectorMode ? 11 : Math.max(11, mergeSpanH + 1);
            const mergeAnchorAdjust = Math.max(0, Math.round((21 - mergeConnectorWidth) / 2));
            const thinMergeNudgeX = thinConnectorMode || span.spanSize === "thin" ? 5 : 0;
            const connectorLeft = span.left + span.width - mergeAnchorAdjust + thinMergeNudgeX;
            const mergeConnectorZIndex = 5000 - proximityPenalty * 2 - mergeConnectorWidth * 10;
            const mergeThinRadius = thinConnectorMode ? Math.round(mergeConnectorWidth * 0.45) : undefined;

            return (
              <div
                key={`merge-connector-${span.id}-${mergeParentId}`}
                style={{
                  position: 'absolute',
                  left: `${connectorLeft}px`,
                  top: `${childTop}px`,
                  zIndex: mergeConnectorZIndex,
                  pointerEvents: 'none',
                }}
              >
                {isAboveParent && (
                  <div
                    className="span-connector-merge-top"
                    style={{
                      backgroundColor: span.color || "var(--secondary-text)",
                      paddingTop: mergeConnectorHeight,
                      width: `${mergeConnectorWidth}px`,
                      transform: mergeConnectorOffset
                        ? `translateY(${mergeConnectorOffset})`
                        : undefined,
                      ...(mergeThinRadius != null && { borderTopRightRadius: `${mergeThinRadius}px` }),
                    }}
                  />
                )}
                {isBelowParent && (
                  <div
                    className="span-connector-merge-bottom"
                    style={{
                      backgroundColor: span.color || "var(--secondary-text)",
                      paddingTop: mergeConnectorHeight,
                      width: `${mergeConnectorWidth}px`,
                      transform: mergeConnectorOffset
                        ? `translateY(${mergeConnectorOffset})`
                        : undefined,
                      ...(mergeThinRadius != null && { borderBottomRightRadius: `${mergeThinRadius}px` }),
                    }}
                  />
                )}
              </div>
            );
          }))}
        </div>

        <div ref={groupBandsRef} className="group-bands-layer">
          {!file?.disableGroups && groupLayouts
            .filter((group) => group.visible)
            .map((group) => {
              const box = groupBandBoxes.find((item) => item.groupId === group.id);
              if (!box || group.hideBand) return null;
              const bandBackground = withAlpha(group.bgColor || resolvedActiveBg, 0.34);
              const bandBorderColor = withAlpha(group.bgColor || resolvedActiveBg, 0.86);
              const bandBorder = `var(--timeline-line-thickness) solid ${bandBorderColor}`;
              const bandLabelTextColor = getReadableTextColor(normalizeColor(group.bgColor || resolvedActiveBg));
              const canToggle = group.canCollapse && !drawAllForExport;
              const GroupToggleIcon = group.isCollapsed ? ChevronRight : ChevronDown;
              return (
                <div
                  key={`group-bg-${group.id}`}
                  data-group-id={group.id}
                  className={`group-bg-band${group.isFitted ? " is-fitted" : ""}${group.isCollapsed ? " is-collapsed" : ""}${selectedGroupId === group.id ? " is-selected" : ""}`}
                  style={{
                    ...(group.isFitted && { left: `${box.left}px`, width: `${box.right - box.left}px`, right: "auto" }),
                    top: `${box.top}px`,
                    height: `${box.height}px`,
                    backgroundColor: bandBackground,
                    border: bandBorder,
                  }}
                >
                  {group.title && (
                    <span
                      className="group-band-label"
                      style={{ backgroundColor: bandBorderColor, color: bandLabelTextColor }}
                    >
                      {canToggle && <GroupToggleIcon className="group-band-toggle" size={11} strokeWidth={2.5} />}
                      <span className="group-band-title">{group.title}</span>
                      {group.isCollapsed && <span className="group-band-count">{group.allItems.length}</span>}
                    </span>
                  )}
                </div>
              );
            })}
        </div>

        {connectionArrows.length > 0 && (
          <svg className="connections-layer" aria-hidden="true">
            {connectionArrows.map((arrow) => (
              <g key={arrow.key} style={{ color: arrow.color }}>
                {arrow.plain ? <path className="connection-line" d={arrow.d} /> : <>
                  <path className="connection-path" d={arrow.d} pathLength={fitDashLength(arrow.length)} />
                  <circle className="connection-origin" cx={arrow.start.x} cy={arrow.start.y} r="3" />
                  <path
                    className="connection-arrowhead"
                    d={`M 0 0 L ${-ARROW_HEAD_LENGTH} -4 L ${-ARROW_HEAD_LENGTH} 4 Z`}
                    transform={`translate(${arrow.tip.x} ${arrow.tip.y}) rotate(${arrow.angle})`}
                  />
                </>}
              </g>
            ))}
          </svg>
        )}

        {groupLayouts
          .filter((group) => group.visible)
          .map((group) => {
            const groupSpans = group.finalSpans;
            const groupEvents = group.finalEvents;
            const hasBand = !file?.disableGroups && !group.hideBand && groupBandBoxes.some((item) => item.groupId === group.id);
            return (
              <div
                key={`group-layer-${group.id}`}
                className="group-layer"
                style={{
                  zIndex: 100 + group.order,
                  // the band's 34% tint over the page, so outside span labels' glow blends into it
                  ...(hasBand && {
                    "--span-label-halo": `color-mix(in srgb, ${group.bgColor || resolvedActiveBg} 34%, var(--app-bg))`,
                  }),
                }}
              >
                <div className="spans-layer">
                  {groupSpans.map((span) => {
                    if (span.width <= 0 || !isSpanDrawn(span)) return null;
                    const isSelected = selectedId === span.id;
                    const spanTextColor = getReadableTextColor(span.color || "var(--secondary-text)");
                    const mergePlacement = spanMergePlacement[span.id];
                    const placement = spanChildPlacement[span.id];
                    const isExtension = placement?.mode === "extend";
                    const extensionParent = isExtension ? finalSpanById.get(placement.parentId) : null;
                    const spanH = span.spanHeight ?? 20;
                    const parentH = extensionParent ? (extensionParent.spanHeight ?? 20) : 20;
                    const extensionChildLarger =
                      isExtension &&
                      !!extensionParent &&
                      spanH > parentH + 0.1 &&
                      span.spanSize !== "thin";
                    const extensionParentLarger = extensionParentRoundedSet.has(span.id);
                    const hideSpanDetails = span.hideDetails === true;
                    const hideSpanName = hideSpanDetails || span.hideName === true;
                    const hideSpanYears = hideSpanDetails || span.hideYears === true;
                    const childInset = isExtension ? 1 : branchChildIds.has(span.id) ? 2 : 0;
                    const isBranchChild = !isExtension && branchChildIds.has(span.id);
                    const thinConnectorChild =
                      file?.thinConnectors === true &&
                      isBranchChild &&
                      span.spanSize !== "thin";
                    const thinConnectorMergeOut =
                      file?.thinConnectors === true &&
                      !!mergePlacement &&
                      span.spanSize !== "thin";
                    const neckLeft = thinConnectorChild ? 10 : 0;
                    const neckRight = thinConnectorMergeOut ? 10 : 0;
                    const mergeInset = mergePlacement ? 2 : 0;

                    return (
                      <div
                        key={span.id}
                        data-id={span.id}
                        className={`span-item ${isSelected ? "is-selected" : ""}${span.spanSize === "thin" ? " span-thin" : ""}${span.spanSize === "thick" ? " span-thick" : ""}${isExtension ? " span-extension" : ""}${extensionChildLarger ? " span-extension-child-larger" : ""}${extensionParentLarger ? " span-extension-parent-larger" : ""}${thinConnectorChild ? " span-thin-connector-child" : ""}${thinConnectorMergeOut ? " span-thin-connector-merge-out" : ""}${span.labelOutside ? " span-label-outside" : ""}${span.sourceLink ? " has-source-link" : ""}`}
                        style={{
                          "--span-fill": span.color || "var(--secondary-text)",
                          ...(getSpanFontSize(span) && { fontSize: `${getSpanFontSize(span)}px` }),
                          left: `${span.left - childInset + neckLeft}px`,
                          width: `${span.width + childInset + mergeInset - neckLeft - neckRight}px`,
                          top: `${spanRenderTopById.get(span.id) ?? span.top}px`,
                          height: `${span.spanHeight ?? 20}px`,
                          background: span.color || "var(--secondary-text)",
                        }}
                        {...spanLongPressProps(span)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (longPressFiredRef.current) { longPressFiredRef.current = false; return; }
                          if (e.shiftKey) { toggleFamilyChip(span.id, span.title); return; }
                          handleSelect(span.id);
                        }}
                      >
                        <>
                          {!hideSpanName && (
                            <span className="span-title" style={span.labelOutside ? undefined : { color: spanTextColor }}>{span.icon && ICON_MAP[span.icon] && (() => { const I = ICON_MAP[span.icon]; return <I size={getSpanFontSize(span) ? Math.round(getSpanFontSize(span) * 0.9) : 10} className="span-title-icon" />; })()}{span.title}</span>
                          )}
                          {span.sourceLink && !hideSpanName && (
                            <a className="span-source-link" href={span.sourceLink} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title={t("openSource", "Open source")} style={{ color: spanTextColor }}><ExternalLink size={9} strokeWidth={3} /></a>
                          )}
                          {!hideSpanYears && (
                            <span className="span-years" style={{ color: spanTextColor, opacity: 0.7 }}>
                              {formatApproxRange(span, displayDateTimeLabel(span.startLabel, span.startTime) ?? formatYear(span.start, file.negID, file.posID, file?.useCalendar === true, file.hideDecimals), displayDateTimeLabel(span.endLabel, span.endTime) ?? formatYear(span.end, file.negID, file.posID, file?.useCalendar === true, file.hideDecimals), file.approxID)}
                            </span>
                          )}
                          {!hideSpanYears && (() => {
                            const duration = durationOf(span);
                            return duration ? <span className="span-duration" style={{ color: spanTextColor, opacity: 0.7 }}>{duration}</span> : null;
                          })()}
                        </>
                        {(() => {
                          const visiblePinnedTags = (Array.isArray(span.tags) ? span.tags : [])
                            .filter((tag) => pinnedTags.includes(tag));
                          return (
                            <>
                              {visiblePinnedTags.length > 0 && (
                                <span className="pinned-tags" style={{ color: spanTextColor }}>
                                  {visiblePinnedTags.map((tag) => (
                                    <PinnedTag key={tag} tag={tag} property={tagProperties.get(tag)} color={tagColors[tag]} />
                                  ))}
                                </span>
                              )}
                            </>
                          );
                        })()}
                        {!hideSpanDetails && span.description && (
                          <span className="span-description" style={{ color: spanTextColor, opacity: 0.7 }}>
                            {span.description}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="events-layer">
                  {groupEvents.map((event) => {
                    if ((file.start != null && event.date < file.start) || (file.end != null && event.date > file.end)) return null;
                    if (!isEventDrawn(event)) return null;
                    const parentId = event.parents?.[0];
                    const parentColor = parentId ? spanColorById.get(parentId) : null;
                    const groupColor = groupLayoutById.get(event.groupId)?.bgColor;
                    const isSelected = selectedId === event.id;
                    const eventBorderStyle = event.eventBorderStyle || "solid";
                    const groupBlendBase = groupColor || resolvedActiveBg;
                    const mixedGroupColor = blendColors(groupBlendBase, resolvedElementBg, 0.6);
                    const borderColor = event.color || parentColor || (
                      file?.eventLinesToGroupBottom === true
                        ? mixedGroupColor
                        : "var(--secondary-text)"
                    );
                    const borderValue =
                      eventBorderStyle === "none"
                        ? "none"
                        : `2px ${eventBorderStyle} ${borderColor}`;
                    const effectiveParentColor = event.color || parentColor;
                    const eventBg = file?.spanColorEvents && effectiveParentColor
                      ? blendColors(effectiveParentColor, resolvedSecondaryBg, 0.2)
                      : undefined;
                    return (
                      <div
                        key={event.id}
                        data-id={event.id}
                        className={`event ${isSelected ? "is-selected" : ""}${event._isMultiLine ? " multi-lane" : ""}${event.hideYears === true && !(Array.isArray(event.tags) ? event.tags : []).some((t) => pinnedTags.includes(t)) ? " event-no-year" : ""}${event.sourceLink ? " has-source-link" : ""}${event.thumbnail && event.thumbnailStyle !== "banner" && event.thumbnailStyle !== "square-fill" && event.thumbnailStyle !== "circle-fill" ? " has-thumbnail" : ""}${event.thumbnail && event.thumbnailStyle === "banner" ? " has-thumbnail-banner" : ""}${event.thumbnail && event.thumbnailStyle === "square-fill" ? " has-thumbnail-square" : ""}${event.thumbnail && event.thumbnailStyle === "circle-fill" ? " has-thumbnail-circle" : ""}`}
                        style={{
                          ...getEventFontVars(event.fontSize, evFontSize, evHeight),
                          left: `${event._x}px`,
                          top: `${event.top}px`,
                          position: "absolute",
                          border: borderValue,
                          height: event._isMultiLine ? "auto" : undefined,
                          ...(eventBg && { backgroundColor: eventBg }),
                          ...(event._squareSize && { width: `${event._squareSize}px`, height: `${event._squareSize}px`, padding: 0 }),
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelect(event.id);
                        }}
                      >
                        {event.thumbnail && (event.thumbnailStyle === "square-fill" || event.thumbnailStyle === "circle-fill") ? (
                          <img className={event.thumbnailStyle === "circle-fill" ? "event-thumbnail-circle" : "event-thumbnail-square"} src={event.thumbnail} alt="" style={{ objectFit: event.thumbnailFit || "cover" }} onError={(e) => { e.target.style.display = 'none'; }} />
                        ) : (<>
                        {event.thumbnail && event.thumbnailStyle !== "banner" && <div className="event-thumbnail-tile" style={{ backgroundImage: `url("${event.thumbnail}")`, backgroundSize: event.thumbnailFit || "cover" }} />}
                        {event.thumbnail && event.thumbnailStyle === "banner" && <img className="event-thumbnail-banner" src={event.thumbnail} alt="" style={{ objectFit: event.thumbnailFit || "cover" }} />}
                        <div className={event.thumbnail && event.thumbnailStyle !== "banner" ? "event-text-content" : ""}>
                        <div className="event-title">{event.icon && ICON_MAP[event.icon] && (() => { const I = ICON_MAP[event.icon]; return <I size={resolveElementFontSize(event.fontSize) ?? evFontSize} className="event-title-icon" />; })()}{event.title}</div>
                        {event.sourceLink && (
                          <a
                            className="event-source-link"
                            href={event.sourceLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={t("openSource", "Open source")}
                          ><ExternalLink size={11} strokeWidth={2.7} /></a>
                        )}
                        {(event.hideYears !== true || (Array.isArray(event.tags) ? event.tags : []).some((t) => pinnedTags.includes(t))) && <div className="event-date">
                          {event.hideYears !== true && <span className="event-year">{withApproxLabel(displayDateTimeLabel(event.dateLabel, event.time) ?? formatYear(event.date, file.negID, file.posID, file?.useCalendar === true, file.hideDecimals), file.approxID, event.approximate === true)}{(() => { const since = timeSinceOf(event); return since ? <span className="event-elapsed">{since}</span> : null; })()}</span>}
                          {(() => {
                            const visiblePinnedTags = (Array.isArray(event.tags) ? event.tags : [])
                              .filter((tag) => pinnedTags.includes(tag));
                            if (visiblePinnedTags.length === 0) return null;
                            if (file?.fixedEventHeight) {
                              return (
                                <OverflowTags
                                  key={visiblePinnedTags.join(',')}
                                  tags={visiblePinnedTags}
                                  tagColors={tagColors}
                                  tagProperties={tagProperties}
                                />
                              );
                            }
                            return (
                              <span className="pinned-tags">
                                {visiblePinnedTags.map((tag) => (
                                  <PinnedTag key={tag} tag={tag} property={tagProperties.get(tag)} color={tagColors[tag]} />
                                ))}
                              </span>
                            );
                          })()}
                        </div>}
                        </div>
                        </>)}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

        {renderLegacyLayers && <div className="spans-layer">
          {finalSpans.map((span) => {
            if (span.width <= 0) return null;
            const isSelected = selectedId === span.id;
            const spanTextColor = getReadableTextColor(span.color || "var(--secondary-text)");

            const mergePlacement = spanMergePlacement[span.id];
            const placement = spanChildPlacement[span.id];
            const isExtension = placement?.mode === "extend";
            const extensionParent = isExtension ? finalSpanById.get(placement.parentId) : null;
            const spanH = span.spanHeight ?? 20;
            const parentH = extensionParent ? (extensionParent.spanHeight ?? 20) : 20;
            const extensionChildLarger =
              isExtension &&
              !!extensionParent &&
              spanH > parentH + 0.1 &&
              span.spanSize !== "thin";
            const extensionParentLarger = extensionParentRoundedSet.has(span.id);
            const hideSpanDetails = span.hideDetails === true;
            const hideSpanName = hideSpanDetails || span.hideName === true;
            const hideSpanYears = hideSpanDetails || span.hideYears === true;
            const childInset = isExtension ? 1 : branchChildIds.has(span.id) ? 2 : 0;
            const isBranchChild = !isExtension && branchChildIds.has(span.id);
            const thinConnectorChild =
              file?.thinConnectors === true &&
              isBranchChild &&
              span.spanSize !== "thin";
            const thinConnectorMergeOut =
              file?.thinConnectors === true &&
              !!mergePlacement &&
              span.spanSize !== "thin";
            const neckLeft = thinConnectorChild ? 10 : 0;
            const neckRight = thinConnectorMergeOut ? 10 : 0;
            const mergeInset = mergePlacement ? 2 : 0;

            return (
              <div
                key={span.id}
                data-id={span.id}
                className={`span-item ${isSelected ? "is-selected" : ""}${span.spanSize === "thin" ? " span-thin" : ""}${span.spanSize === "thick" ? " span-thick" : ""}${isExtension ? " span-extension" : ""}${extensionChildLarger ? " span-extension-child-larger" : ""}${extensionParentLarger ? " span-extension-parent-larger" : ""}${thinConnectorChild ? " span-thin-connector-child" : ""}${thinConnectorMergeOut ? " span-thin-connector-merge-out" : ""}${span.labelOutside ? " span-label-outside" : ""}`}
                style={{
                  "--span-fill": span.color || "var(--secondary-text)",
                  ...(getSpanFontSize(span) && { fontSize: `${getSpanFontSize(span)}px` }),
                  left: `${span.left - childInset + neckLeft}px`,
                  width: `${span.width + childInset + mergeInset - neckLeft - neckRight}px`,
                  top: `${spanRenderTopById.get(span.id) ?? span.top}px`,
                  height: `${span.spanHeight ?? 20}px`,
                  background: span.color || "var(--secondary-text)",
                }}
                {...spanLongPressProps(span)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (longPressFiredRef.current) { longPressFiredRef.current = false; return; }
                  if (e.shiftKey) { toggleFamilyChip(span.id, span.title); return; }
                  handleSelect(span.id);
                }}
              >
                <>
                  {!hideSpanName && (
                    <span className="span-title" style={span.labelOutside ? undefined : { color: spanTextColor }}>{span.title}</span>
                  )}
                  {!hideSpanYears && (
                    <span className="span-years" style={{ color: spanTextColor, opacity: 0.7 }}>
                      {formatApproxRange(span, displayDateTimeLabel(span.startLabel, span.startTime) ?? formatYear(span.start, file.negID, file.posID, file?.useCalendar === true, file.hideDecimals), displayDateTimeLabel(span.endLabel, span.endTime) ?? formatYear(span.end, file.negID, file.posID, file?.useCalendar === true, file.hideDecimals), file.approxID)}
                    </span>
                  )}
                  {!hideSpanYears && (() => {
                    const duration = durationOf(span);
                    return duration ? <span className="span-duration" style={{ color: spanTextColor, opacity: 0.7 }}>{duration}</span> : null;
                  })()}
                  {span.sourceLink && !hideSpanYears && (
                    <a className="span-source-link" href={span.sourceLink} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title={t("openSource", "Open source")} style={{ color: spanTextColor, opacity: 0.85 }}><ExternalLink size={9} strokeWidth={2.5} /></a>
                  )}
                </>
                {(() => {
                  const visiblePinnedTags = (Array.isArray(span.tags) ? span.tags : [])
                    .filter((tag) => pinnedTags.includes(tag));
                  if (visiblePinnedTags.length === 0) return null;
                  return (
                    <span className="pinned-tags" style={{ color: spanTextColor }}>
                      {visiblePinnedTags.map((tag) => (
                        <PinnedTag key={tag} tag={tag} property={tagProperties.get(tag)} color={tagColors[tag]} />
                      ))}
                    </span>
                  );
                })()}
                {!hideSpanDetails && span.description && (
                  <span className="span-description" style={{ color: spanTextColor, opacity: 0.7 }}>
                    {span.description}
                  </span>
                )}
              </div>
            );
          })}
        </div>}

        {/* Event lines layer - behind spans and events */}
        <div className="event-lines-layer">
          {finalEvents.map((event) => {
            if ((file.start != null && event.date < file.start) || (file.end != null && event.date > file.end)) return null;
            const eventLineStyle = event.eventLineStyle || "solid";
            if (eventLineStyle === "none") return null;

            const parentId = event.parents?.[0];
            const parentSpan = parentId
              ? finalSpanById.get(parentId)
              : null;

            if (collapsedBarByItemId.has(parentId) || (parentSpan && parentSpan.groupId !== event.groupId)) return null;

            const groupLayout = groupLayoutById.get(event.groupId);
            const isBelowLine = groupLayout?.belowLine === true;

            const fallbackTargetY =
              file?.eventLinesToGroupBottom === true
                ? (groupLineEdgeById.get(event.groupId) ?? BASE_LINE_Y)
                : BASE_LINE_Y;
            let targetY;
            if (isBelowLine) {
              targetY = parentSpan
                ? (spanRenderTopById.get(parentSpan.id) ?? parentSpan.top) + (parentSpan.spanHeight ?? 20)
                : fallbackTargetY;
            } else {
              targetY = parentSpan
                ? (spanRenderTopById.get(parentSpan.id) ?? parentSpan.top)
                : fallbackTargetY;
            }

            const effectiveBoxHeight = event._boxHeight || 29;
            const eventBottom = event.top + effectiveBoxHeight;
            if (!isDrawn(event._x, event._x, Math.min(event.top, targetY), Math.max(eventBottom, targetY))) return null;

            const parentColor = parentSpan?.color;
            const groupColor = groupLayout?.bgColor;
            const groupBlendBase = groupColor || resolvedActiveBg;
            const mixedGroupColor = blendColors(groupBlendBase, resolvedElementBg, 0.6);
            const lineColor = event.color || parentColor || (
              file?.eventLinesToGroupBottom === true
                ? mixedGroupColor
                : resolvedElementBg
            );
            const isDashed = eventLineStyle === "dashed";
            const isDotted = eventLineStyle === "dotted";
            const groupConnectedUnparented =
              file?.eventLinesToGroupBottom === true && !parentSpan;

            if (isBelowLine) {
              const lineHeight = Math.max(0, event.top - targetY);
              const dotYOffset = groupConnectedUnparented ? 2 : 0;
              return (
                <div
                  key={`event-line-${event.id}`}
                  className="event-line-container"
                  style={{
                    position: 'absolute',
                    left: `${event._x}px`,
                    top: `${targetY}px`,
                    pointerEvents: 'none',
                    zIndex: Math.round(event.top),
                  }}
                >
                  <div
                    className="event-line"
                    style={{
                      position: 'absolute',
                      left: '50%',
                      top: '0',
                      transform: 'translateX(-50%)',
                      width: isDashed || isDotted ? '0' : '2px',
                      height: `${lineHeight}px`,
                      background: isDashed || isDotted ? 'transparent' : lineColor,
                      borderLeft: isDashed
                        ? `2px dashed ${lineColor}`
                        : isDotted
                          ? `2px dotted ${lineColor}`
                          : 'none',
                    }}
                  />
                  <div
                    className="event-dot"
                    style={{
                      position: 'absolute',
                      left: '50%',
                      top: `${dotYOffset}px`,
                      transform: 'translate(-50%, -50%)',
                      width: '8px',
                      height: '8px',
                      background: lineColor,
                    }}
                  />
                </div>
              );
            }

            const lineHeight = Math.abs(eventBottom - targetY);
            const dotYOffset = groupConnectedUnparented ? 2 : 0;
            return (
              <div
                key={`event-line-${event.id}`}
                className="event-line-container"
                style={{
                  position: 'absolute',
                  left: `${event._x}px`,
                  top: `${eventBottom}px`,
                  pointerEvents: 'none',
                  zIndex: Math.round(event.top),
                }}
              >
                <div
                  className="event-line"
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '0',
                    transform: 'translateX(-50%)',
                    width: isDashed || isDotted ? '0' : '2px',
                    height: `${lineHeight}px`,
                    background: isDashed || isDotted ? 'transparent' : lineColor,
                    borderLeft: isDashed
                      ? `2px dashed ${lineColor}`
                      : isDotted
                        ? `2px dotted ${lineColor}`
                        : 'none',
                  }}
                />
                <div
                  className="event-dot"
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: `${lineHeight + dotYOffset}px`,
                    transform: 'translate(-50%, -50%)',
                    width: '8px',
                    height: '8px',
                    background: lineColor,
                  }}
                />
              </div>
            );
          })}
        </div>

        {renderLegacyLayers && <div className="events-layer">
          {finalEvents.map((event) => {
            if ((file.start != null && event.date < file.start) || (file.end != null && event.date > file.end)) return null;
            const parentId = event.parents?.[0];
            const parentSpan = parentId
              ? finalSpanById.get(parentId)
              : null;

            const parentColor = parentSpan?.color;
            const groupColor = groupLayoutById.get(event.groupId)?.bgColor;
            const isSelected = selectedId === event.id;
            const eventBorderStyle = event.eventBorderStyle || "solid";
            const groupBlendBase = groupColor || resolvedActiveBg;
            const mixedGroupColor = blendColors(groupBlendBase, resolvedElementBg, 0.6);
            const borderColor = event.color || parentColor || (
              file?.eventLinesToGroupBottom === true
                ? mixedGroupColor
                : resolvedElementBg
            );
            const borderValue =
              eventBorderStyle === "none"
                ? "none"
                : `2px ${eventBorderStyle} ${borderColor}`;
            return (
              <div
                key={event.id}
                data-id={event.id}
                className={`event ${isSelected ? "is-selected" : ""}${event._isMultiLine ? " multi-lane" : ""}${event.hideYears === true && !(Array.isArray(event.tags) ? event.tags : []).some((t) => pinnedTags.includes(t)) ? " event-no-year" : ""}${event.thumbnail && event.thumbnailStyle !== "banner" && event.thumbnailStyle !== "square-fill" && event.thumbnailStyle !== "circle-fill" ? " has-thumbnail" : ""}${event.thumbnail && event.thumbnailStyle === "banner" ? " has-thumbnail-banner" : ""}${event.thumbnail && event.thumbnailStyle === "square-fill" ? " has-thumbnail-square" : ""}${event.thumbnail && event.thumbnailStyle === "circle-fill" ? " has-thumbnail-circle" : ""}`}
                style={{
                  ...getEventFontVars(event.fontSize, evFontSize, evHeight),
                  left: `${event._x}px`,
                  top: `${event.top}px`,
                  position: "absolute",
                  border: borderValue,
                  height: event._isMultiLine ? "auto" : undefined,
                  ...(event._squareSize && { width: `${event._squareSize}px`, height: `${event._squareSize}px`, padding: 0 }),
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSelect(event.id);
                }}
              >
                {event.thumbnail && event.thumbnailStyle === "square-fill" ? (
                  <img className="event-thumbnail-square" src={event.thumbnail} alt="" style={{ objectFit: event.thumbnailFit || "cover" }} onError={(e) => { e.target.style.display = 'none'; }} />
                ) : (<>
                {event.thumbnail && event.thumbnailStyle !== "banner" && <div className="event-thumbnail-tile" style={{ backgroundImage: `url("${event.thumbnail}")`, backgroundSize: event.thumbnailFit || "cover" }} />}
                {event.thumbnail && event.thumbnailStyle === "banner" && <img className="event-thumbnail-banner" src={event.thumbnail} alt="" style={{ objectFit: event.thumbnailFit || "cover" }} />}
                <div className={event.thumbnail && event.thumbnailStyle !== "banner" ? "event-text-content" : ""}>
                <div className="event-title">{event.icon && ICON_MAP[event.icon] && (() => { const I = ICON_MAP[event.icon]; return <I size={resolveElementFontSize(event.fontSize) ?? evFontSize} className="event-title-icon" />; })()}{event.title}</div>
                {(event.hideYears !== true || (Array.isArray(event.tags) ? event.tags : []).some((t) => pinnedTags.includes(t))) && <div className="event-date">
                  {event.hideYears !== true && <span className="event-year">{withApproxLabel(displayDateTimeLabel(event.dateLabel, event.time) ?? formatYear(event.date, file.negID, file.posID, file?.useCalendar === true, file.hideDecimals), file.approxID, event.approximate === true)}{(() => { const since = timeSinceOf(event); return since ? <span className="event-elapsed">{since}</span> : null; })()}</span>}
                  {(() => {
                    const visiblePinnedTags = (Array.isArray(event.tags) ? event.tags : [])
                      .filter((tag) => pinnedTags.includes(tag));
                    if (visiblePinnedTags.length === 0) return null;
                    if (file?.fixedEventHeight) {
                      return (
                        <OverflowTags
                          key={visiblePinnedTags.join(',')}
                          tags={visiblePinnedTags}
                          tagColors={tagColors}
                          tagProperties={tagProperties}
                        />
                      );
                    }
                    return (
                      <span className="pinned-tags">
                        {visiblePinnedTags.map((tag) => (
                          <PinnedTag key={tag} tag={tag} property={tagProperties.get(tag)} />
                        ))}
                      </span>
                    );
                  })()}
                </div>}
                </div>
                </>)}
              </div>
            );
          })}
        </div>}

        {tickMarks.map(({ value, px, label, showLabel }) => {
            if (!isDrawn(px, px)) return null;
            const roundedPx = Math.round(px);
            return (
              <Fragment key={value}>
                {file.showGrid && drawAllForExport && (
                  <div
                    className="grid-line"
                    style={{ left: `${roundedPx}px` }}
                  />
                )}
                <div
                  className="tick"
                  style={{
                    left: `${roundedPx}px`,
                    top: `${BASE_LINE_Y - 5}px`,
                  }}
                >
                  <div className="tick-line" />
                  {showLabel && <div className="tick-label">{label}</div>}
                </div>
              </Fragment>
            );
        })}
          </div>
        </>
      )}

      {contextMenu && contextMenu.element && (
        <div
          className="timeline-context-menu"
          style={{
            position: 'fixed',
            left: `${contextMenu.x}px`,
            top: `${contextMenu.y}px`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => onEditElement?.(contextMenu.element.id))}
          >
            <Edit2 size={16} />
            <span>{t("contextMenu.edit", "Edit {{type}}", { type: t(`elementTypes.${contextMenu.element.type}`, contextMenu.element.type) })}</span>
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => onDuplicateElement?.(contextMenu.element.id))}
          >
            <CopyPlus size={16} />
            <span>{t("contextMenu.duplicate", "Duplicate {{type}}", { type: t(`elementTypes.${contextMenu.element.type}`, contextMenu.element.type) })}</span>
          </button>
          {(contextMenu.element.type === "event" || contextMenu.element.type === "span") && (
            <button
              className="context-menu-item"
              onClick={() => handleMenuAction(() => onConvertElement?.(contextMenu.element.id, contextMenu.element.type === "event" ? "span" : "event"))}
            >
              <ArrowLeftRight size={16} />
              <span>{contextMenu.element.type === "event" ? t("contextMenu.convertToSpan", "Convert to Span") : t("contextMenu.convertToEvent", "Convert to Event")}</span>
            </button>
          )}
          {contextMenu.element.type === "span" && (
            <button
              className="context-menu-item"
              title={t("contextMenu.focusHint", "Shift-click a span to do this without the menu")}
              onClick={() => handleMenuAction(() => toggleFamilyChip(contextMenu.element.id, contextMenu.element.title))}
            >
              <Crosshair size={16} />
              <span>{isFamilyFocused(contextMenu.element.id) ? t("contextMenu.clearFocus", "Clear Focus") : t("contextMenu.focusSpan", "Focus Span & Children")}</span>
            </button>
          )}
          <div className="context-menu-separator" />
          <button
            className="context-menu-item context-menu-item-danger"
            onClick={() => handleMenuAction(() => onDelete?.(contextMenu.element.id))}
          >
            <Trash2 size={16} />
            <span>{t("contextMenu.delete", "Delete {{type}}", { type: t(`elementTypes.${contextMenu.element.type}`, contextMenu.element.type) })}</span>
          </button>
        </div>
      )}

      {contextMenu && !contextMenu.element && (
        <div
          className="timeline-context-menu"
          style={{
            position: 'fixed',
            left: `${contextMenu.x}px`,
            top: `${contextMenu.y}px`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.bandGroup && (
            <>
              <GroupMenuItems
                group={contextMenu.bandGroup}
                canDelete={file.groups.length > 1}
                onAction={handleMenuAction}
                onApplyColorToElements={onApplyColorToElements}
                onUpdateGroup={onUpdateGroup}
                onDeleteGroup={onDeleteGroup}
                onAddGroup={onAddGroup}
                onToggleCollapsed={groupLayoutById.get(contextMenu.bandGroup.id)?.canCollapse ? toggleGroupCollapsed : undefined}
              />
              <div className="context-menu-separator" />
            </>
          )}
          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => onAddEvent(contextMenu.groupId, contextMenu.clickYear, { lat: contextMenu.lat, lng: contextMenu.lng }))}
          >
            <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 16, height: 16 }}>
              <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: "currentColor" }} />
            </span>
            <span>{t("contextMenu.addEvent", "Add Event")}</span>
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => onAddSpan(contextMenu.groupId, contextMenu.clickYear, { lat: contextMenu.lat, lng: contextMenu.lng }))}
          >
            <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 16, height: 16 }}>
              <span style={{ display: "inline-block", width: 12, height: 2, borderRadius: 1, background: "currentColor" }} />
            </span>
            <span>{t("contextMenu.addSpan", "Add Span")}</span>
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => onAddEra(contextMenu.clickYear, { lat: contextMenu.lat, lng: contextMenu.lng }))}
          >
            <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 16, height: 16 }}>
              <span style={{ display: "inline-block", width: 10, height: 10, border: "2px solid currentColor", borderRadius: 2 }} />
            </span>
            <span>{t("contextMenu.addEra", "Add Era")}</span>
          </button>

          <div className="context-menu-separator" />

          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => onDownloadJson?.())}
          >
            <FileJson size={16} />
            <span>{t("contextMenu.downloadJson", "Download .json")}</span>
          </button>
          {!showMap && (
            <>
              <button
                className="context-menu-item"
                onClick={() => handleMenuAction(() => onExportPng?.())}
              >
                <Image size={16} />
                <span>{t("sidebar.downloadPng", "Download .png")}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => handleMenuAction(() => onExportVideo?.())}
              >
                <Video size={16} />
                <span>{t("sidebar.exportVideo", "Export Video")}</span>
              </button>
            </>
          )}

          <div className="context-menu-separator" />

          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => onOpenSettings?.())}
          >
            <Settings size={16} />
            <span>{t("toolbar.settings", "Settings")}</span>
          </button>
        </div>
      )}

      {showMap && mapFailed && <div className="timeline-map-placeholder" />}

      {showMap && !mapFailed && (
        <Suspense fallback={<div className="timeline-map-placeholder" />}>
          <MapView
            ref={mapViewRef}
            elements={mapElements}
            propertyMarkers={propertyMarkers}
            selectedTag={selectedTag}
            onSelectTag={onSelectTag}
            onSelect={onSelect}
            onOpenContextMenu={handleMapContextMenu}
            onModifierWheel={stableModifierWheel}
            viewportYear={deferredMapViewportYear}
            selectedId={selectedId}
            fileConfig={file}
            pickMode={!!coordPickRequest?.id}
            onPickCoordinate={onCoordinatePicked}
            onUnavailable={() => {
              setMapFailed(true);
              onNotify?.(t("map.unavailable", "The map needs WebGL, which isn't available here"), "error", 3500);
            }}
            autoRotate={globeAutoRotate}
            globe={isGlobe}
            onUpdateLegPath={onPatchFile && !readOnly ? handleUpdateLegPath : undefined}
          />
        </Suspense>
      )}

      {showMap && (
        <div className="map-mode-control" style={{ right: `${zoomButtonOffset + 52}px` }}>
          <div className="map-mode-segment" role="group" aria-label={t("map.mode", "Map style")}>
            <button type="button" className={!isGlobe ? "is-active" : ""} aria-pressed={!isGlobe} onClick={() => setGlobeMode(false)} title={t("toolbar.flatMap", "Flat map")}>
              2D
            </button>
            <button type="button" className={isGlobe ? "is-active" : ""} aria-pressed={isGlobe} onClick={() => setGlobeMode(true)} title={t("toolbar.globe", "Globe")}>
              3D
            </button>
          </div>
          {isGlobe && (
            <button
              type="button"
              className={`map-mode-rotate${globeAutoRotate ? " is-active" : ""}`}
              aria-pressed={globeAutoRotate}
              aria-label={t("map.autoRotate", "Auto-rotate")}
              title={t("map.autoRotate", "Auto-rotate")}
              onClick={() => setGlobeAutoRotate((on) => !on)}
            >
              <RotateCw size={14} strokeWidth={2} />
            </button>
          )}
        </div>
      )}

      {showMap && coordPickRequest?.id && (
        <div className="map-pick-banner">
          <MapPin size={14} />
          <span>
            {coordPickRequest.title
              ? t("map.pickCoordinatesWithTitle", "Click the map to set coordinates for {{title}}", { title: coordPickRequest.title })
              : t("map.pickCoordinates", "Click the map to set coordinates")
            }
          </span>
          <span className="map-pick-banner-hint">{t("mapPick.escToCancel", "Esc to cancel")}</span>
        </div>
      )}

      <div className="timeline-canvas-bar" style={{ right: `${zoomButtonOffset}px` }}>
        <button
          type="button"
          className="timeline-canvas-button"
          onClick={handleZoomIn}
          aria-label={t("toolbar.zoomIn", "Zoom in")}
          data-tooltip={t("toolbar.zoomInTooltip", "Zoom in (+)")}
        >
          <Plus size={16} />
        </button>
        <button
          type="button"
          className="timeline-canvas-button"
          onClick={handleZoomOut}
          aria-label={t("toolbar.zoomOut", "Zoom out")}
          data-tooltip={t("toolbar.zoomOutTooltip", "Zoom out (-)")}
        >
          <Minus size={16} />
        </button>
        <div className="timeline-canvas-divider" />
        {isViewControlled && viewSwitcher}
        {timelineData?.file?.useMaps && !isViewControlled && (
          <button
            type="button"
            className="timeline-canvas-button"
            aria-label={showMap ? t("toolbar.timelineView", "Timeline View") : t("toolbar.mapView", "Map View")}
            data-tooltip={showMap ? t("toolbar.timelineView", "Timeline View") : t("toolbar.mapView", "Map View")}
            onClick={() => setShowMap((v) => !v)}
          >
            {showMap ? <GanttChartSquare size={16} /> : <MapIcon size={16} />}
          </button>
        )}
        {onSetViewMode && !isViewControlled && (
          <button
            type="button"
            className="timeline-canvas-button"
            onClick={() => onSetViewMode("spreadsheet")}
            aria-label={t("toolbar.spreadsheetView", "Spreadsheet view")}
            data-tooltip={t("toolbar.spreadsheetView", "Spreadsheet view")}
          >
            <Table2 size={16} />
          </button>
        )}
        <button
          type="button"
          className={`timeline-canvas-button${hasAnyFilter ? ' timeline-canvas-button-active' : ''}`}
          onClick={handleToggleFilterMenu}
          aria-label={t("toolbar.filter", "Filter")}
          data-tooltip={t("toolbar.filter", "Filter")}
          ref={filterButtonRef}
        >
          <ListFilter size={16} />
        </button>
        {!readOnly && (
          <button
            type="button"
            className="timeline-canvas-button"
            onClick={onOpenSettings}
            aria-label={t("toolbar.timelineSettings", "Timeline settings")}
            data-tooltip={t("toolbar.settings", "Settings")}
          >
            <Settings size={16} />
          </button>
        )}
      </div>

      {filterMenu && (
        <div
          ref={filterMenuRef}
          className="timeline-context-menu sidebar-filter-menu"
          style={{
            position: 'fixed',
            left: `${filterMenu.x}px`,
            top: `${filterMenu.y}px`,
            opacity: filterMenu.ready ? 1 : 0,
            pointerEvents: filterMenu.ready ? "auto" : "none",
          }}
        >
          {renderFilterMenuContent(false)}
        </div>
      )}

      {filterModalOpen && createPortal(
        <div
          className="fm-modal-backdrop"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setFilterModalOpen(false); }}
          onWheelCapture={(e) => e.stopPropagation()}
        >
          <div className="fm-modal">
            {renderFilterMenuContent(true)}
          </div>
        </div>,
        document.body
      )}

      <div
        className="timeline-slider-container"
        style={{ left: `calc(50% + ${sliderOffset / 2}px)` }}
      >
        <button
          className="slider-play-button"
          onClick={handlePlayPause}
          aria-label={isPlaying ? t("playback.pause", "Pause") : playbackPrefs.reverse ? t("playback.playReverse", "Play in reverse") : t("playback.play", "Play")}
          data-tooltip={btnTip(isPlaying ? t("playback.pause", "Pause") : playbackPrefs.reverse ? t("playback.playReverse", "Play in reverse") : t("playback.play", "Play"), keybinds.play)}
        >
          {isPlaying ? (
            <Pause size={16} strokeWidth={2} />
          ) : (
            // the triangle points the way time will go
            <Play size={16} strokeWidth={2} style={playbackPrefs.reverse ? { transform: "scaleX(-1)" } : undefined} />
          )}
        </button>
        <div className="slider-playback-options">
          <button
            ref={playbackMenuButtonRef}
            type="button"
            className={`slider-play-button slider-options-button${isPlaybackMenuOpen ? " is-open" : ""}`}
            onClick={() => setIsPlaybackMenuOpen((open) => !open)}
            aria-label={t("playback.options", "Playback options")}
            aria-haspopup="true"
            aria-expanded={isPlaybackMenuOpen}
            data-tooltip={isPlaybackMenuOpen ? undefined : t("playback.options", "Playback options")}
          >
            <SlidersHorizontal size={15} strokeWidth={2} />
            {/* a dot when speed or loop is off its default, so a changed setting never goes unnoticed */}
            {(playbackPrefs.speed !== 1 || playbackPrefs.loop) && <span className="slider-options-dot" aria-hidden="true" />}
          </button>
          {isPlaybackMenuOpen && (
            <div ref={playbackMenuRef} className="playback-menu" role="group" aria-label={t("playback.options", "Playback options")}>
              {/* shortcuts live in the hover titles so the panel stays clean */}
              <span className="playback-menu-label">{t("playback.direction", "Direction")}</span>
              <div className="playback-menu-segment" title={btnTip(t("playback.switchDirection", "Switch direction"), keybinds.playReverse)}>
                <button type="button" className={!playbackPrefs.reverse ? "is-active" : ""} aria-pressed={!playbackPrefs.reverse} onClick={() => updatePlaybackPrefs({ reverse: false })}>
                  <Play size={11} strokeWidth={2.25} />
                  {t("playback.forward", "Forward")}
                </button>
                <button type="button" className={playbackPrefs.reverse ? "is-active" : ""} aria-pressed={playbackPrefs.reverse} onClick={() => updatePlaybackPrefs({ reverse: true })}>
                  <Play size={11} strokeWidth={2.25} style={{ transform: "scaleX(-1)" }} />
                  {t("playback.reverse", "Reverse")}
                </button>
              </div>
              <span className="playback-menu-label">{t("playback.speed", "Speed")}</span>
              <div
                className="playback-menu-segment"
                title={`${btnTip(t("playback.slower", "Slower"), keybinds.playSlower)} · ${btnTip(t("playback.faster", "Faster"), keybinds.playFaster)}`}
              >
                {PLAYBACK_SPEEDS.map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    className={playbackPrefs.speed === speed ? "is-active" : ""}
                    aria-pressed={playbackPrefs.speed === speed}
                    onClick={() => updatePlaybackPrefs({ speed })}
                  >
                    {formatPlaybackSpeed(speed)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`playback-menu-toggle${playbackPrefs.loop ? " is-active" : ""}`}
                role="switch"
                aria-checked={playbackPrefs.loop}
                title={btnTip(t("playback.loop", "Loop"), keybinds.playLoop)}
                onClick={togglePlaybackLoop}
              >
                <Repeat size={12} strokeWidth={2.25} />
                <span className="playback-menu-label">{t("playback.loop", "Loop")}</span>
                <span className="playback-menu-switch" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        <div className="slider-track">
          <input
            ref={sliderElementRef}
            type="range"
            min="0"
            max="100"
            step="0.1"
            defaultValue={0}
            onChange={handleSliderChange}
            onTouchStart={handleSliderTouch}
            onTouchMove={handleSliderTouch}
            className="timeline-slider"
          />
          <div
            ref={viewportIndicatorRef}
            className="slider-viewport-indicator"
            style={getSliderIndicator(sliderValueRef.current)}
          />
        </div>
        <div ref={yearLabelRef} className="slider-year">{sliderYearLabel}</div>
      </div>
    </div>
    </>
  );
});

export default TimelineView;
