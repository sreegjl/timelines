import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Maximize2, Minimize2, Link, Waypoints, Trash2, ChevronLeft, ChevronRight, ChevronDown, Pencil, Calendar, Clock, FileText, BookOpen, ImagePlus, MapPin, RotateCcw, X, Image as ImageIcon, Shapes, MoveVertical, Minus, SquareDashed, CalendarOff, EyeOff, ArrowLeftToLine, ArrowRightToLine, ArrowLeft, ArrowRight, CaseSensitive, Plus } from "lucide-react";
import NoteEditor from "./NoteEditor";
import TimelineLinksSection from "./TimelineLinksSection";
import NoteFileName from "./NoteFileName";
import WikiSection from "./WikiSection";
import SourcesSection from "./SourcesSection";
import ApproxToggle from "./ApproxToggle";
import TagField from "./TagField";
import { useNoteManagement } from "../hooks/useNoteManagement";
import IconPicker from "./IconPicker";
import { ICON_MAP, getPropertyIcon } from "../config/elementIcons";
import { collectTags, getProperties, getTagProperties } from "../utils/tagDetails";
import { getElementPlace, getPlaces } from "../utils/propertyMarkers";
import { parseTimelineInput, fractionalYearToDate, displayDateTimeLabel, formatDateForInput, formatCalendarDate, formatDuration, formatTimeSince, formatTimeOfDay, isValidTimeOfDay, resolveLabeledDate, formatYearForInput } from "../utils/dateUtils";

const DYNAMIC_DATE_OPTIONS = [
  { label: "Today", value: "current" },
  { label: "This month", value: "current-month" },
  { label: "This year", value: "current-year" },
];

const timePad2 = (n) => String(n).padStart(2, "0");
const TIME_PRESET_SLOTS = Array.from({ length: 48 }, (_, i) => `${timePad2(Math.floor(i / 2))}:${i % 2 === 0 ? "00" : "30"}`);

const nearestTimePresetSlot = (timeValue) => {
  let minutesOfDay;
  if (isValidTimeOfDay(timeValue)) {
    const [h, m] = timeValue.split(":").map(Number);
    minutesOfDay = h * 60 + m;
  } else {
    const now = new Date();
    minutesOfDay = now.getHours() * 60 + now.getMinutes();
  }
  const rounded = Math.round(minutesOfDay / 30) * 30 % 1440;
  return `${timePad2(Math.floor(rounded / 60))}:${timePad2(rounded % 60)}`;
};

const ALL_TIME_SLOTS = Array.from({ length: 1440 }, (_, i) => `${timePad2(Math.floor(i / 60))}:${timePad2(i % 60)}`);
const TIME_TEXT_MATCH_LIMIT = 30;

const normTimeText = (s) => s.toLowerCase().replace(/\s+/g, "");

const timeSlotMatchesQuery = (slot, query) => {
  const [hStr, mStr] = slot.split(":");
  const keys = [slot, `${Number(hStr)}:${mStr}`];
  const display = formatTimeOfDay(slot);
  if (display) keys.push(display);
  return keys.some((k) => normTimeText(k).startsWith(query));
};

// Accepts "15:30", "3:30", "3:30pm", "3pm", "3 p.m."
const parseTypedTime = (raw) => {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  let m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (m) return `${timePad2(Number(m[1]))}:${m[2]}`;
  m = /^([1-9]|1[0-2])(?::([0-5]\d))?\s*([ap])\.?m?\.?$/.exec(s);
  if (m) {
    const h = (Number(m[1]) % 12) + (m[3] === "p" ? 12 : 0);
    return `${timePad2(h)}:${m[2] || "00"}`;
  }
  return null;
};
import { formatYear, withApproxLabel, formatApproxRange } from "../utils/timelineUtils";
import { resolveElementFontSize, ELEMENT_FONT_SIZE_MIN, ELEMENT_FONT_SIZE_MAX } from "../utils/elementFont";
import { parseCoordinates, parseCoordinate } from "../utils/coordinates";
import { TAG_MAX_LENGTH, isValidIdValue, isValidTagValue, normalizeTagValue, buildValidatedUpdate, wikiTitleForUnnamed } from "../utils/validation";
import { validationMessage } from "../i18n/validationMessages";
import { normalizeColor } from "../utils/colorUtils";
import ColorPicker from "./ColorPicker";
import { getExtraParents, getMergeParents, getSpanParents, withMergeParents, withSpanParents, withoutMergeParents, withoutSpanParents } from "../utils/spanLinks";
import { getGroupPaths, resolveGroups } from "../utils/groupUtils";
import { canConnect, getConnections, withConnections, withoutConnections } from "../utils/connections";



// Order of the groups in the "Add property" menu
const PROPERTY_GROUPS = ["custom", "location", "appearance", "visibility", "date", "connections"];

// Custom properties and links focus their own inputs
const ADDED_PROP_INPUT_IDS = {
  coordinates: "lat",
  fontSize: "fontSize",
  elementConnections: "connections",
};

const EVENT_STROKE_STYLE_OPTIONS = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
  { value: "none", label: "None" },
];

export default function RightPanel({
  onSelect,
  selectedElement,
  onUpdate,
  timelineData,
  editRequestId,
  editRequestFocus = null,
  onEditRequestHandled,
  isMaximized,
  onToggleMaximize,
  onFilterByTag,
  activeTags = [],
  onToggleTag,
  onSelectTag,
  onMoveTag,
  tagColors = {},
  onRequestDelete,
  onSelectPrevious,
  onSelectNext,
  prevElement,
  nextElement,
  readOnly = false,
  onClose,
  coordPickTargetId = null,
  onRequestCoordPick,
  onFollowLink,
  localLinksOnly = false,
  onNoteFileRenamed,
  stickyNoteEditorHeader = true,
}) {
  const { t } = useTranslation(["timeline", "common"]);
  // Listed statically so i18next-parser sees every option key.
  const dynamicDateLabels = useMemo(() => ({
    current: t("rightPanel.dynamicDates.today", "Today"),
    "current-month": t("rightPanel.dynamicDates.thisMonth", "This month"),
    "current-year": t("rightPanel.dynamicDates.thisYear", "This year"),
  }), [t]);
  const strokeStyleLabels = useMemo(() => ({
    solid: t("lineStyles.solid", "Solid"),
    dashed: t("lineStyles.dashed", "Dashed"),
    dotted: t("lineStyles.dotted", "Dotted"),
    none: t("lineStyles.none", "None"),
  }), [t]);
  const [formData, setFormData] = useState(null);
  const [validationErrors, setValidationErrors] = useState([]);
  const [isEditMode, setIsEditMode] = useState(false);
  const [isPanelDragOver, setIsPanelDragOver] = useState(false);
  const [isThumbnailUrlMode, setIsThumbnailUrlMode] = useState(false);
  const [thumbnailUrlInput, setThumbnailUrlInput] = useState("");
  // optional properties the user added this selection, shown even while still unset
  const [addedProps, setAddedProps] = useState([]);
  const [isAddPropOpen, setIsAddPropOpen] = useState(false);
  const pendingPropFocusRef = useRef(null);
  const [openSelectField, setOpenSelectField] = useState(null);
  const [isWikiAdding, setIsWikiAdding] = useState(false);
  const [isSourceAdding, setIsSourceAdding] = useState(false);

  const {
    noteInitialContent,
    isNoteLoading,
    noteExists,
    isNoteAddOpen,
    setIsNoteAddOpen,
    noteEditorRef,
    noteFocusPendingRef,
    noteWordCount,
    noteViewCallbackRef,
    handleTaskToggle,
    handleNoteSave,
    handleAddNote,
    handleAddExistingNote,
    handleDeleteNote,
    handleUnlinkNote,
    handleRenameNote,
    handlePickLocalImage,
    resolveNoteImageSrc,
    handlePickThumbnail,
    handleDropThumbnail,
  } = useNoteManagement({ selectedElement, timelineData, formData, setFormData, onUpdate, onNoteFileRenamed });
  const prevSelectedIdRef = useRef(null);
  const titleTextareaRef = useRef(null);
  const endInputRef = useRef(null);
  const pendingFocusRef = useRef(null);

  useLayoutEffect(() => {
    const el = titleTextareaRef.current;
    if (!el) return;
    const syncHeight = () => {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    };
    syncHeight();
    const parent = el.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(syncHeight);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [formData?.title, isEditMode]);
  const [spanParentQuery, setSpanParentQuery] = useState("");
  const [isSpanParentMenuOpen, setIsSpanParentMenuOpen] = useState(false);
  const spanParentMenuTimeoutRef = useRef(null);
  const [spanRelationType, setSpanRelationType] = useState("branch");
  const [isSpanRelationOpen, setIsSpanRelationOpen] = useState(false);
  const [mergeParentQuery, setMergeParentQuery] = useState("");
  const [isMergeParentMenuOpen, setIsMergeParentMenuOpen] = useState(false);
  const mergeParentMenuTimeoutRef = useRef(null);
  const [connectionQuery, setConnectionQuery] = useState("");
  const [isConnectionMenuOpen, setIsConnectionMenuOpen] = useState(false);
  const connectionMenuTimeoutRef = useRef(null);
  const [parentQuery, setParentQuery] = useState("");
  const [isParentMenuOpen, setIsParentMenuOpen] = useState(false);
  const parentMenuTimeoutRef = useRef(null);
  const [isNoteCollapsed, setIsNoteCollapsed] = useState(false);
  const [thumbnailMeta, setThumbnailMeta] = useState(null);
  const panelRef = useRef(null);
  const ID_MAX_LENGTH = 60;
  const showCalendarInputIcon = timelineData?.file?.useCalendar === true;
  const [calendarMenuField, setCalendarMenuField] = useState(null);
  const [timeMenuField, setTimeMenuField] = useState(null);
  const [timeTextDraft, setTimeTextDraft] = useState({});

  const applyDynamicDate = (field, keyword) => {
    const next = { ...formData, [field]: keyword };
    setFormData(next);
    commitDraft(next);
    setCalendarMenuField(null);
  };

  useEffect(() => {
    if (!calendarMenuField && !timeMenuField) return;
    const close = (e) => {
      // ignore clicks inside any date/time toggle or menu so toggling/selecting works
      if (e.target.closest?.(".dynamic-date-menu, .edit-input-icon-button-dynamic, .edit-time-chip")) return;
      setCalendarMenuField(null);
      setTimeMenuField(null);
    };
    const onKeyDown = (e) => {
      if (e.key !== "Escape") return;
      setCalendarMenuField(null);
      setTimeMenuField(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [calendarMenuField, timeMenuField]);

  const renderCalendarMenuButton = (field, fallbackValue) => (
    <>
      <button
        type="button"
        className={`edit-input-icon-button edit-input-icon-button-dynamic${calendarMenuField === field ? " is-open" : ""}`}
        aria-label={t("rightPanel.dateOptions.aria", "Open date options")}
        title={t("rightPanel.dateOptions.title", "Pick a date, or insert a dynamic date")}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setCalendarMenuField((v) => (v === field ? null : field))}
      >
        <Calendar size={14} className="edit-input-icon" aria-hidden="true" />
      </button>
      {calendarMenuField === field && (
        <div className="span-relation-dropdown-menu dynamic-date-menu edit-calendar-menu">
          <input
            type="date"
            className="edit-calendar-menu-input"
            autoFocus
            value={getPickerIsoValue(formData[field], fallbackValue)}
            min={calendarMinIso || undefined}
            max={calendarMaxIso || undefined}
            onChange={(e) => {
              handleCalendarPick(field, e.target.value);
              setCalendarMenuField(null);
            }}
          />
          {DYNAMIC_DATE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="span-relation-dropdown-item"
              onMouseDown={() => applyDynamicDate(field, opt.value)}
            >
              {dynamicDateLabels[opt.value] || opt.label}
            </button>
          ))}
        </div>
      )}
    </>
  );

  const renderTimeIconButton = (inputField, timeField, isSecondSlot) => {
    const timeValue = formData?.[timeField];
    const draft = timeTextDraft[inputField];
    const displayValue = draft ?? formatTimeOfDay(timeValue) ?? "";
    const query = normTimeText(draft ?? "");
    const visibleSlots = query
      ? ALL_TIME_SLOTS.filter((slot) => timeSlotMatchesQuery(slot, query)).slice(0, TIME_TEXT_MATCH_LIMIT)
      : TIME_PRESET_SLOTS;

    const clearDraft = () => setTimeTextDraft((prev) => {
      const next = { ...prev };
      delete next[inputField];
      return next;
    });

    const pickSlot = (slot) => {
      const next = { ...formData, [timeField]: slot };
      setFormData(next);
      commitDraft(next);
      clearDraft();
      setTimeMenuField(null);
    };

    const clearTime = () => {
      const next = { ...formData };
      delete next[timeField];
      setFormData(next);
      commitDraft(next);
      clearDraft();
      setTimeMenuField(null);
    };

    const commitTypedText = (raw) => {
      const parsed = parseTypedTime(raw);
      if (parsed) {
        const next = { ...formData, [timeField]: parsed };
        setFormData(next);
        commitDraft(next);
      } else if (!raw.trim()) {
        const next = { ...formData };
        delete next[timeField];
        setFormData(next);
        commitDraft(next);
      }
      clearDraft();
    };

    return (
      <>
        <button
          type="button"
          className={`edit-input-icon-button edit-input-icon-button-dynamic${isSecondSlot ? " edit-input-icon-button-slot2" : ""}${timeMenuField === inputField ? " is-open" : ""}`}
          aria-label={timeValue ? "Edit time" : "Add a time"}
          title={timeValue ? "Edit time of day" : "Add a time of day"}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setTimeMenuField((v) => (v === inputField ? null : inputField))}
        >
          <Clock size={14} className="edit-input-icon" aria-hidden="true" />
        </button>
        {timeMenuField === inputField && (
          <div className="span-relation-dropdown-menu dynamic-date-menu edit-time-menu">
            <div className="edit-time-menu-label">{t("fields.time", "Time")}</div>
            <input
              type="text"
              className="edit-time-menu-input"
              placeholder={t("rightPanel.timePlaceholder", "e.g. 3:30 PM")}
              value={displayValue}
              autoFocus
              onChange={(e) => {
                const val = e.target.value;
                setTimeTextDraft((prev) => ({ ...prev, [inputField]: val }));
              }}
              onBlur={(e) => commitTypedText(e.target.value)}
            />
            <div
              className="edit-time-preset-list"
              ref={(node) => {
                if (!node || query) return;
                const target = nearestTimePresetSlot(timeValue);
                node.querySelector(`[data-slot="${target}"]`)?.scrollIntoView({ block: "center" });
              }}
            >
              {visibleSlots.length > 0 ? visibleSlots.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  data-slot={slot}
                  className={`span-relation-dropdown-item${slot === timeValue ? " active" : ""}`}
                  onMouseDown={() => pickSlot(slot)}
                >
                  {formatTimeOfDay(slot)}
                </button>
              )) : (
                <div className="edit-time-preset-empty">{t("rightPanel.noMatchingTimes", "No matching times")}</div>
              )}
            </div>
            {timeValue && (
              <button
                type="button"
                className="span-relation-dropdown-item"
                onMouseDown={clearTime}
              >
                Clear time
              </button>
            )}
          </div>
        )}
      </>
    );
  };

  const renderTimeChip = (inputField, timeField) => {
    const displayTime = formatTimeOfDay(formData?.[timeField]);
    if (!displayTime) return null;
    return (
      <button
        type="button"
        className="edit-time-chip"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setTimeMenuField((v) => (v === inputField ? null : inputField))}
      >
        {displayTime}
      </button>
    );
  };

  const pushValidationError = (message) => {
    if (!message) return;
    setValidationErrors([message]);
  };

  const stripEditableEraSuffix = useCallback((input) => {
    const raw = String(input ?? "").trim();
    if (!raw) return "";
    const negSuffix = typeof timelineData?.file?.negID === "string" ? timelineData.file.negID.trim() : "";
    const posSuffix = typeof timelineData?.file?.posID === "string" ? timelineData.file.posID.trim() : "";
    let next = raw;

    if (negSuffix) {
      const spacedNegSuffix = ` ${negSuffix}`;
      if (next.endsWith(spacedNegSuffix)) {
        const base = next.slice(0, -spacedNegSuffix.length).trim();
        if (base && !base.startsWith("-")) {
          next = `-${base}`;
        } else {
          next = base;
        }
      }
    }

    if (posSuffix) {
      const spacedPosSuffix = ` ${posSuffix}`;
      if (next.endsWith(spacedPosSuffix)) {
        next = next.slice(0, -spacedPosSuffix.length).trim();
      }
    }

    return next;
  }, [
    timelineData?.file?.negID,
    timelineData?.file?.posID,
  ]);

  const formatEditableDateInput = useCallback((value, label) => {
    if (label != null && label !== "") return stripEditableEraSuffix(formatDateForInput(label));
    if (!Number.isFinite(value)) return value ?? "";
    return formatYear(
      value,
      null,
      null,
      timelineData?.file?.useCalendar === true,
      timelineData?.file?.hideDecimals
    );
  }, [
    stripEditableEraSuffix,
    timelineData?.file?.noYearZero,
    timelineData?.file?.useCalendar,
    timelineData?.file?.hideDecimals,
  ]);

  const getPickerIsoValue = useCallback((inputValue, fallbackValue) => {
    const parsed = parseTimelineInput(inputValue);
    const resolvedValue = Number.isFinite(parsed.value) ? parsed.value : fallbackValue;
    if (!Number.isFinite(resolvedValue)) return "";
    const { year, month, day } = fractionalYearToDate(resolvedValue);
    if (!Number.isFinite(year) || year < 0 || year > 9999) return "";
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }, []);

  const getTimelineLimitIsoValue = useCallback((value) => {
    if (!Number.isFinite(value)) return "";
    const { year, month, day } = fractionalYearToDate(value);
    if (!Number.isFinite(year) || year < 0 || year > 9999) return "";
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }, []);

  const calendarMinIso = showCalendarInputIcon
    ? getTimelineLimitIsoValue(timelineData?.file?.start)
    : "";
  const calendarMaxIso = showCalendarInputIcon
    ? getTimelineLimitIsoValue(timelineData?.file?.end)
    : "";

  const formatIsoAsEditableDate = useCallback((isoValue) => {
    const raw = String(isoValue ?? "").trim();
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return "";
    const [, year, month, day] = match;
    return formatCalendarDate(Number(year), Number(month), Number(day), "day");
  }, []);

  const handleCalendarPick = useCallback((field, isoValue) => {
    const formatted = formatIsoAsEditableDate(isoValue);
    if (!formatted) return;
    const nextDraft = { ...formData, [field]: formatted };
    setFormData(nextDraft);
    commitDraft(nextDraft);
  }, [formData, formatIsoAsEditableDate]);

  useEffect(() => {
    const anyOpen = isSpanParentMenuOpen || isMergeParentMenuOpen || isConnectionMenuOpen ||
      isParentMenuOpen || isSpanRelationOpen || isAddPropOpen || openSelectField;
    if (!anyOpen) return;
    const handleKeyDown = (e) => {
      if (e.key !== "Escape") return;
      setIsSpanParentMenuOpen(false);
      setIsMergeParentMenuOpen(false);
      setIsConnectionMenuOpen(false);
      setIsParentMenuOpen(false);
      setIsSpanRelationOpen(false);
      setIsAddPropOpen(false);
      setOpenSelectField(null);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isSpanParentMenuOpen, isMergeParentMenuOpen, isConnectionMenuOpen, isParentMenuOpen, isSpanRelationOpen, isAddPropOpen, openSelectField]);

  useEffect(() => {
    if (selectedElement) {
      const prevId = prevSelectedIdRef.current;
      const shouldPreserveEditMode = isEditMode;
      setFormData({
        ...selectedElement,
        dateInput: formatEditableDateInput(selectedElement.date, selectedElement.dateLabel),
        startInput: formatEditableDateInput(selectedElement.start, selectedElement.startLabel),
        endInput: formatEditableDateInput(selectedElement.end, selectedElement.endLabel),
      });
      const parentId = selectedElement.parents?.[0];
      const parentTitle = parentId
        ? timelineData?.elements?.find((el) => el.id === parentId)?.title || parentId
        : "";
      setParentQuery(parentTitle);
      setValidationErrors([]);
      if (prevId !== selectedElement.id) {
        setSpanRelationType(selectedElement.extendFrom ? "extend" : "branch");
        setIsThumbnailUrlMode(false);
        setThumbnailUrlInput("");
        setAddedProps([]);
        setIsAddPropOpen(false);
        setIsWikiAdding(false);
        setIsSourceAdding(false);
        if (!shouldPreserveEditMode) {
          setIsEditMode(false);
          setSpanParentQuery("");
          setIsSpanParentMenuOpen(false);
          setMergeParentQuery("");
          setIsMergeParentMenuOpen(false);
          setIsParentMenuOpen(false);
          setConnectionQuery("");
          setIsConnectionMenuOpen(false);
        }
      }
      prevSelectedIdRef.current = selectedElement.id;
    }
  }, [selectedElement, isEditMode, timelineData?.elements, formatEditableDateInput]);

  useEffect(() => {
    if (!isEditMode) {
      setSpanParentQuery("");
      setIsSpanParentMenuOpen(false);
      setMergeParentQuery("");
      setIsMergeParentMenuOpen(false);
      setIsParentMenuOpen(false);
      setConnectionQuery("");
      setIsConnectionMenuOpen(false);
    }
  }, [isEditMode]);



  useEffect(() => {
    if (!isEditMode) return;

    const handleOutsideClick = (event) => {
      const panel = panelRef.current;
      if (!panel || panel.contains(event.target)) {
        return;
      }
      if (formData) {
        commitDraft(formData);
        if (formData.noteFile) {
          noteEditorRef.current?.save();
        }
      }
    };

    document.addEventListener("mousedown", handleOutsideClick, true);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick, true);
    };
  }, [isEditMode, formData]);

  // Cleanup all menu timeouts on unmount
  useEffect(() => {
    return () => {
      if (spanParentMenuTimeoutRef.current) clearTimeout(spanParentMenuTimeoutRef.current);
      if (mergeParentMenuTimeoutRef.current) clearTimeout(mergeParentMenuTimeoutRef.current);
      if (connectionMenuTimeoutRef.current) clearTimeout(connectionMenuTimeoutRef.current);
      if (parentMenuTimeoutRef.current) clearTimeout(parentMenuTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (readOnly) return;
    if (!selectedElement || !editRequestId) return;
    if (selectedElement.id !== editRequestId) return;
    setIsEditMode(true);
    if (editRequestFocus) {
      pendingFocusRef.current = editRequestFocus;
    }
    onEditRequestHandled?.();
  }, [selectedElement, editRequestId, editRequestFocus, onEditRequestHandled, readOnly]);

  // focus and preselect the requested field once the edit form is mounted
  useEffect(() => {
    if (!isEditMode || !pendingFocusRef.current) return;
    const el = pendingFocusRef.current === "end" ? endInputRef.current : titleTextareaRef.current;
    if (!el) return;
    pendingFocusRef.current = null;
    el.focus();
    el.select();
  }, [isEditMode, formData?.id]);

  useEffect(() => {
    const inputId = ADDED_PROP_INPUT_IDS[pendingPropFocusRef.current];
    pendingPropFocusRef.current = null;
    if (inputId) panelRef.current?.querySelector(`#${inputId}`)?.focus();
  }, [addedProps]);

  const handleChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    if (field === "dateInput" || field === "parents") {
      setValidationErrors([]);
    }
  };

  // A pasted "3 August 1992" is rewritten straight away in the timeline's own date format
  const handleDatePaste = (e, field) => {
    const input = e.currentTarget;
    const pasted = e.clipboardData?.getData("text") ?? "";
    const next = input.value.slice(0, input.selectionStart) + pasted + input.value.slice(input.selectionEnd);
    const parsed = parseTimelineInput(next);
    if (!Number.isFinite(parsed.value)) return;
    const formatted = parsed.label ? formatEditableDateInput(parsed.value, parsed.label) : formatYearForInput(parsed.value);
    if (formatted === next) return;
    e.preventDefault();
    handleChange(field, formatted);
  };

  // A pasted pair fills both boxes; a single "0°7′39″W" goes to the box its hemisphere names
  const handleCoordPaste = (e, field) => {
    const pasted = e.clipboardData?.getData("text") ?? "";
    const pair = parseCoordinates(pasted);
    if (pair) {
      e.preventDefault();
      setFormData((prev) => ({ ...prev, lat: pair.lat, lng: pair.lng }));
      return;
    }
    const single = parseCoordinate(pasted);
    if (!single || String(single.value) === pasted.trim()) return;
    e.preventDefault();
    handleChange(single.axis ?? field, single.value);
  };

  const getSpanNumericStart = (span) => {
    const parsed = parseTimelineInput(span.startLabel ?? span.start, undefined, false);
    return parsed.value ?? span.start;
  };

  const getSpanNumericEnd = (span) => {
    const parsed = parseTimelineInput(span.endLabel ?? span.end, undefined, false);
    return parsed.value ?? span.end;
  };

  const parentRange = useMemo(() => {
    if (!formData || formData.type !== "span") return null;
    const parsedStart = parseTimelineInput(formData.startInput ?? formData.start);
    const parsedEnd = parseTimelineInput(formData.endInput ?? formData.end);
    const start = parsedStart.value ?? formData.start;
    const end = parsedEnd.value ?? formData.end;
    if (start === undefined || end === undefined || start === null || end === null) {
      return null;
    }
    return { start, end };
  }, [formData]);

  const parentCandidates = useMemo(() => {
    if (!timelineData || !formData || formData.type !== "event") return [];
    return timelineData.elements
      .filter((el) => el.type === "span")
      .map((span) => ({
        ...span,
        _start: getSpanNumericStart(span),
        _end: getSpanNumericEnd(span),
      }))
      .filter((span) => {
        if (!Number.isFinite(span._start) || !Number.isFinite(span._end)) return false;
        if (!formData.dateInput) return true;
        const parsedEventDate = parseTimelineInput(formData.dateInput).value;
        if (!Number.isFinite(parsedEventDate)) return true;
        return parsedEventDate >= span._start && parsedEventDate <= span._end;
      });
  }, [timelineData, formData]);

  const parentSuggestions = useMemo(() => {
    const needle = parentQuery.trim().toLowerCase();
    if (!needle) return parentCandidates;
    return parentCandidates.filter((span) =>
      span.id.toLowerCase().includes(needle) ||
      (span.title || "").toLowerCase().includes(needle)
    );
  }, [parentCandidates, parentQuery]);

  const eventParentSpan = useMemo(() => {
    if (formData?.type !== "event") return null;
    const parentId = formData?.parents?.[0];
    if (!parentId) return null;
    return timelineData?.elements?.find(el => el.id === parentId && el.type === "span") ?? null;
  }, [formData?.type, formData?.parents, timelineData?.elements]);

  const resolvedDefaultBorderColor = useMemo(() => {
    try {
      return getComputedStyle(document.documentElement).getPropertyValue('--ui-muted').trim() || '#888888';
    } catch {
      return '#888888';
    }
  }, []);

  const spanParentIds = useMemo(() => getSpanParents(formData), [formData]);
  const branchParentIds = [formData?.parent, ...getExtraParents(formData)].filter(Boolean);
  // Only the first parent can be extended from; any added after it are branches
  const isPickingExtend = spanRelationType === "extend" && spanParentIds.length === 0;

  // Span parent candidates: spans whose time range contains this span's START
  const spanParentCandidates = useMemo(() => {
    if (!timelineData || !formData || formData.type !== "span" || !parentRange) return [];
    return timelineData.elements
      .filter((el) => el.type === "span" && el.id !== formData.id && !spanParentIds.includes(el.id))
      .map((span) => ({
        ...span,
        _start: getSpanNumericStart(span),
        _end: getSpanNumericEnd(span),
      }))
      .filter((span) => Number.isFinite(span._start) && Number.isFinite(span._end) && parentRange.start >= span._start);
  }, [timelineData, formData, parentRange, spanParentIds]);

  const spanParentSuggestions = useMemo(() => {
    if (!spanParentQuery.trim()) return spanParentCandidates;
    const needle = spanParentQuery.trim().toLowerCase();
    return spanParentCandidates.filter((span) =>
      span.id.toLowerCase().includes(needle) ||
      (span.title || "").toLowerCase().includes(needle)
    );
  }, [spanParentCandidates, spanParentQuery]);

  const extendFromCandidates = useMemo(() => {
    if (!timelineData || !formData || formData.type !== "span" || !parentRange) return [];
    return timelineData.elements
      .filter((el) => el.type === "span" && el.id !== formData.id)
      .map((span) => ({
        ...span,
        _start: getSpanNumericStart(span),
        _end: getSpanNumericEnd(span),
      }))
      .filter((span) => Number.isFinite(span._end) && span._end - parentRange.start < 1e-6);
  }, [timelineData, formData, parentRange]);

  const extendFromSuggestions = useMemo(() => {
    if (!spanParentQuery.trim()) return extendFromCandidates;
    const needle = spanParentQuery.trim().toLowerCase();
    return extendFromCandidates.filter((span) =>
      span.id.toLowerCase().includes(needle) ||
      (span.title || "").toLowerCase().includes(needle)
    );
  }, [extendFromCandidates, spanParentQuery]);

  const extendEnabled = useMemo(() => {
    const selectedId = formData?.parent || formData?.extendFrom;
    if (!selectedId) return extendFromCandidates.length > 0;
    return extendFromCandidates.some((c) => c.id === selectedId);
  }, [formData?.parent, formData?.extendFrom, extendFromCandidates]);

  const mergeParentIds = useMemo(() => getMergeParents(formData), [formData]);

  const mergeParentCandidates = useMemo(() => {
    if (!timelineData || !formData || formData.type !== "span" || !parentRange) return [];
    return timelineData.elements
      .filter((el) => el.type === "span" && el.id !== formData.id && !mergeParentIds.includes(el.id))
      .map((span) => ({
        ...span,
        _start: getSpanNumericStart(span),
        _end: getSpanNumericEnd(span),
      }))
      .filter((span) => Number.isFinite(span._start) && Number.isFinite(span._end) && parentRange.end >= span._start && parentRange.end <= span._end);
  }, [timelineData, formData, parentRange, mergeParentIds]);

  const ownConnectionIds = useMemo(() => getConnections(formData), [formData]);
  const shownOwnConnectionIds = useMemo(() => {
    const byId = new Map((timelineData?.elements ?? []).map((el) => [el.id, el]));
    return ownConnectionIds.filter((id) => canConnect(formData, byId.get(id)));
  }, [timelineData, formData, ownConnectionIds]);
  // Elements that list this one in their own connections
  const incomingConnectionIds = useMemo(() => {
    if (!timelineData || !formData) return [];
    return timelineData.elements
      .filter((el) => canConnect(formData, el) && !ownConnectionIds.includes(el.id) && getConnections(el).includes(formData.id))
      .map((el) => el.id);
  }, [timelineData, formData, ownConnectionIds]);

  const connectionSuggestions = useMemo(() => {
    if (!timelineData || formData?.type !== "event") return [];
    const needle = connectionQuery.trim().toLowerCase();
    if (!needle) return [];
    const linked = new Set([formData.id, ...ownConnectionIds, ...incomingConnectionIds]);
    return timelineData.elements
      .filter((el) => el.type === "event" && !linked.has(el.id))
      .filter((el) => (el.title || el.id || "").toLowerCase().includes(needle))
      .slice(0, 50);
  }, [timelineData, formData, connectionQuery, ownConnectionIds, incomingConnectionIds]);

  const mergeParentSuggestions = useMemo(() => {
    if (!mergeParentQuery.trim()) return mergeParentCandidates;
    const needle = mergeParentQuery.trim().toLowerCase();
    return mergeParentCandidates.filter((span) =>
      span.id.toLowerCase().includes(needle) ||
      (span.title || "").toLowerCase().includes(needle)
    );
  }, [mergeParentCandidates, mergeParentQuery]);


  // Dropdown that opens the panel's own menu (not the OS-native select list), so every
  // picker in the panel opens the same kind of list
  const renderSelectMenu = ({ field, value, options, onPick, ariaLabel, id }) => {
    const isOpen = openSelectField === field;
    const current = options.find((o) => o.value === value) ?? options[0];
    return (
      <div className="edit-select-wrap select-menu">
        <button
          type="button"
          id={id}
          className="edit-select select-menu-btn"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-label={ariaLabel}
          onClick={() => setOpenSelectField((v) => (v === field ? null : field))}
        >
          {current?.preview}
          <span className="select-menu-label">{current?.label}</span>
        </button>
        {isOpen && (
          <>
            <div className="note-add-dropdown-backdrop" onClick={() => setOpenSelectField(null)} />
            <div className="span-relation-dropdown-menu select-menu-list" role="listbox">
              {options.map((option) => (
                <button
                  key={`${field}-${option.value}`}
                  type="button"
                  role="option"
                  aria-selected={value === option.value}
                  className={`span-relation-dropdown-item select-menu-item${value === option.value ? " active" : ""}`}
                  onClick={() => {
                    onPick(option.value);
                    setOpenSelectField(null);
                  }}
                >
                  {option.preview}
                  <span className="select-menu-label">{option.label}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    );
  };

  const renderEventStrokeStyleControl = (field, currentValue, ariaLabel, variant) => renderSelectMenu({
    field,
    value: currentValue || "solid",
    ariaLabel,
    options: EVENT_STROKE_STYLE_OPTIONS.map((option) => ({
      value: option.value,
      label: strokeStyleLabels[option.value] || option.label,
      preview: <span className={`event-style-preview event-style-preview-${variant} event-style-preview-${option.value}`} aria-hidden="true" />,
    })),
    onPick: (picked) => {
      const next = { ...formData, [field]: picked };
      setFormData(next);
      commitDraft(next);
    },
  });

  const tagCandidates = useMemo(() => {
    const eraTags = (timelineData?.elements ?? []).filter((el) => el.type === "era").flatMap((el) => el.tags ?? []);
    return [...new Set([...collectTags(timelineData), ...eraTags])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [timelineData]);

  // Eras never count toward a property's elements, so they keep plain tags only
  const isEraForm = formData?.type === "era";
  const properties = useMemo(() => (isEraForm ? [] : getProperties(timelineData?.file)), [isEraForm, timelineData?.file]);
  const tagProperties = useMemo(() => (isEraForm ? new Map() : getTagProperties(timelineData?.file)), [isEraForm, timelineData?.file]);
  const places = useMemo(() => getPlaces(timelineData?.file), [timelineData?.file]);
  const tagsIn = (property) => (Array.isArray(formData.tags) ? formData.tags : []).filter((tag) => tagProperties.get(tag) === property);
  const candidatesIn = (property) => (property
    ? [...tagProperties.keys()].filter((tag) => tagProperties.get(tag) === property).sort((a, b) => a.localeCompare(b))
    : tagCandidates.filter((tag) => !tagProperties.has(tag)));

  const addSpanParent = (spanId) => {
    if (!spanId) return;
    const next = withSpanParents(formData, [...spanParentIds, spanId]);
    setFormData(next);
    commitDraft(next);
    setSpanParentQuery("");
    setIsSpanParentMenuOpen(false);
  };

  const setExtendFrom = (spanId) => {
    if (!spanId) return;
    const { parent: _p, ...base } = formData;
    const next = { ...base, extendFrom: spanId };
    setFormData(next);
    commitDraft(next);
    setSpanParentQuery("");
    setIsSpanParentMenuOpen(false);
  };

  const removeSpanParent = (spanId) => {
    const next = withoutSpanParents(formData, new Set([spanId]));
    if (next.parent) setSpanRelationType("branch");
    setFormData(next);
    commitDraft(next);
  };

  const handleSpanParentBlur = () => {
    if (spanParentMenuTimeoutRef.current) {
      clearTimeout(spanParentMenuTimeoutRef.current);
    }
    spanParentMenuTimeoutRef.current = setTimeout(() => {
      setIsSpanParentMenuOpen(false);
    }, 120);
  };

  const addMergeParent = (spanId) => {
    if (!spanId) return;
    const next = withMergeParents(formData, [...mergeParentIds, spanId]);
    setFormData(next);
    commitDraft(next);
    setMergeParentQuery("");
    setIsMergeParentMenuOpen(false);
  };

  const removeMergeParent = (spanId) => {
    const next = withoutMergeParents(formData, new Set([spanId]));
    setFormData(next);
    commitDraft(next);
  };

  const addConnection = (id) => {
    const next = withConnections(formData, [...ownConnectionIds, id]);
    setFormData(next);
    commitDraft(next);
    setConnectionQuery("");
    setIsConnectionMenuOpen(false);
  };

  // Incoming connections are stored on the other element, so they are removed there
  const detachFromOthers = (ids) => {
    for (const id of ids) {
      const other = timelineData.elements.find((el) => el.id === id);
      if (other && getConnections(other).includes(formData.id)) onUpdate(withoutConnections(other, new Set([formData.id])));
    }
  };

  const removeConnection = (id) => {
    if (ownConnectionIds.includes(id)) {
      const next = withoutConnections(formData, new Set([id]));
      setFormData(next);
      commitDraft(next);
    }
    detachFromOthers([id]);
  };

  // The arrow points away from whichever element stores the connection, so flipping moves it
  const flipConnection = (id) => {
    if (ownConnectionIds.includes(id)) {
      const next = withoutConnections(formData, new Set([id]));
      setFormData(next);
      commitDraft(next);
      const other = timelineData.elements.find((el) => el.id === id);
      if (other) onUpdate(withConnections(other, [...getConnections(other), formData.id]));
    } else {
      detachFromOthers([id]);
      const next = withConnections(formData, [...ownConnectionIds, id]);
      setFormData(next);
      commitDraft(next);
    }
  };

  const commitCoord = (axis, raw) => {
    const next = { ...formData, [axis]: raw === "" ? null : Number(raw) };
    if (["lat", "lng"].every((key) => (next[key] ?? null) === (selectedElement[key] ?? null))) return;
    commitDraft(next);
  };

  const handleConnectionBlur = () => {
    if (connectionMenuTimeoutRef.current) clearTimeout(connectionMenuTimeoutRef.current);
    connectionMenuTimeoutRef.current = setTimeout(() => setIsConnectionMenuOpen(false), 120);
  };

  const handleMergeParentBlur = () => {
    if (mergeParentMenuTimeoutRef.current) {
      clearTimeout(mergeParentMenuTimeoutRef.current);
    }
    mergeParentMenuTimeoutRef.current = setTimeout(() => {
      setIsMergeParentMenuOpen(false);
    }, 120);
  };

  const handleParentBlur = () => {
    if (parentMenuTimeoutRef.current) {
      clearTimeout(parentMenuTimeoutRef.current);
    }
    const trimmed = parentQuery.trim();
    if (trimmed) {
      if (trimmed.length > ID_MAX_LENGTH) {
        pushValidationError(`Parent ID must be ${ID_MAX_LENGTH} characters or fewer.`);
        return;
      }
      if (!isValidIdValue(trimmed)) {
        pushValidationError("Parent ID can only include letters, numbers, hyphens, and underscores.");
        return;
      }
    }
    if (validationErrors.length) setValidationErrors([]);
    handleChange("parents", trimmed ? [trimmed] : []);
    commitDraft({ ...formData, parents: trimmed ? [trimmed] : [] });
    parentMenuTimeoutRef.current = setTimeout(() => {
      setIsParentMenuOpen(false);
    }, 120);
  };

  // Takes one tag or a comma-separated list ("war, politics, rome"); commas can't be part of a tag.
  // Adds them all in one commit, or none if any is invalid. Returns whether it succeeded.
  const addTags = (raw, property) => {
    const existing = Array.isArray(formData.tags) ? formData.tags : [];
    const nextTags = [...existing];
    const newToProperty = [];
    for (const part of String(raw).split(",")) {
      let normalized = normalizeTagValue(part);
      if (!normalized) continue;
      if (property) normalized = candidatesIn(property).find((tag) => tag.toLowerCase() === normalized.toLowerCase()) ?? normalized;
      if ([...normalized].length > TAG_MAX_LENGTH) {
        pushValidationError(`Tags must be ${TAG_MAX_LENGTH} characters or fewer.`);
        return false;
      }
      if (!isValidTagValue(normalized)) {
        pushValidationError('Tags cannot contain , # | ( ) ~ " < >');
        return false;
      }
      const current = tagProperties.get(normalized);
      if (property && current && current !== property) {
        pushValidationError(t("app:toasts.tagInProperty", "“{{tag}}” is already in {{property}}", { tag: normalized, property: current.name }));
        return false;
      }
      if (property && !current) newToProperty.push(normalized);
      if (!nextTags.includes(normalized)) nextTags.push(normalized);
    }
    if (validationErrors.length) setValidationErrors([]);
    if (nextTags.length > existing.length) {
      setFormData((prev) => ({ ...prev, tags: nextTags }));
      commitDraft({ ...formData, tags: nextTags });
    }
    newToProperty.forEach((tag) => onMoveTag?.(tag, property.id));
    return true;
  };

  const removeTag = (tag) => {
    const existing = Array.isArray(formData.tags) ? formData.tags : [];
    const nextTags = existing.filter((value) => value !== tag);
    setFormData((prev) => ({ ...prev, tags: nextTags }));
    commitDraft({ ...formData, tags: nextTags });
  };

  const handleSourcesChange = (nextSources, nextSourceLink) => {
    const next = { ...formData, sources: nextSources };
    if (nextSourceLink !== undefined) {
      if (nextSourceLink) next.sourceLink = nextSourceLink;
      else delete next.sourceLink;
    }
    if (!nextSources?.length) setIsSourceAdding(false);
    setFormData(next);
    commitDraft(next);
  };

  const commitDraft = (draft) => {
    let effectiveDraft = draft;

    const { errors, nextData } = buildValidatedUpdate(effectiveDraft, timelineData);
    if (errors.length > 0) {
      setValidationErrors(errors);
      return false;
    }

    setValidationErrors([]);
    if (onUpdate) {
      onUpdate(nextData);
    }
    return true;
  };

  const formatDisplayYear = useCallback((value) => (
    formatYear(
      value,
      timelineData?.file?.negID,
      timelineData?.file?.posID,
      timelineData?.file?.useCalendar === true,
      timelineData?.file?.hideDecimals
    )
  ), [
    timelineData?.file?.negID,
    timelineData?.file?.posID,
    timelineData?.file?.noYearZero,
    timelineData?.file?.useCalendar,
    timelineData?.file?.hideDecimals,
  ]);

  const toggleEditMode = useCallback(() => {
    setIsEditMode((prev) => {
      if (prev && formData?.noteFile) noteEditorRef.current?.save();
      return !prev;
    });
  }, [formData?.noteFile]);


  useEffect(() => {
    if (readOnly || !selectedElement) return;
    const handler = (e) => {
      if (e.key !== "e" && e.key !== "E") return;
      const target = e.target;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
      e.preventDefault();
      toggleEditMode();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedElement, toggleEditMode, readOnly]);

  const handleWikiUrlChange = (newUrl) => {
    const next = { ...formData };
    if (newUrl) {
      next.wikiUrl = newUrl;
      const wikiTitle = wikiTitleForUnnamed(formData.title, newUrl);
      if (wikiTitle) next.title = wikiTitle;
    } else {
      delete next.wikiUrl;
      setIsWikiAdding(false);
    }
    setFormData(next);
    commitDraft(next);
  };

  const showLegacyBreaks = timelineData?.file?.allowLegacyBreaks === true;
  const noteWordCountLabel = t("noteEditor.wordCount", {
    count: noteWordCount,
    defaultValue_one: "{{count}} word",
    defaultValue_other: "{{count}} words",
  });

  // Enter in a plain field jumps to the next one (name → date → …); Shift+Enter keeps a newline in the name
  const handleEnterToNext = (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const fields = [...(panelRef.current?.querySelectorAll("[data-enter-nav]") ?? [])];
    const next = fields[fields.indexOf(e.currentTarget) + 1];
    if (!next) {
      e.currentTarget.blur();
      return;
    }
    next.focus();
    next.select?.();
  };

  const applyDroppedThumbnail = async (file) => {
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'].includes(ext)) return;
    const filePath = window.electron?.getPathForFile?.(file) ?? file.path;
    const url = await handleDropThumbnail(filePath);
    if (!url) return;
    const next = { ...formData, thumbnail: url };
    setFormData(next);
    commitDraft(next);
  };

  const renderApproxToggle = (field, label) => (
    <ApproxToggle
      label={label}
      approxID={timelineData?.file?.approxID}
      isOn={formData[field] === true}
      onToggle={() => {
        const next = { ...formData };
        if (formData[field] === true) { delete next[field]; } else { next[field] = true; }
        setFormData(next);
        commitDraft(next);
      }}
    />
  );

  if (!selectedElement || !formData) {
    return (
      <div className="right-panel">
        <div className="right-panel-header">
          <h2>{t("rightPanel.noSelection", "No Selection")}</h2>
        </div>
      </div>
    );
  }

  // Optional properties stay out of the edit form until they have a value or are added
  const isEvent = formData.type === "event";
  const isSpan = formData.type === "span";
  const isEra = formData.type === "era";
  const typeLabels = {
    era: t("elementTypes.era", "Era"),
    event: t("elementTypes.event", "Event"),
    span: t("elementTypes.span", "Span"),
  };
  const connectionsLabel = t("fields.connectedEvents", "Connected Events");
  const hasOwnCoords = formData.lat != null || formData.lng != null;
  const place = getElementPlace(formData, places);
  const placeLabel = place && t("rightPanel.coordinatesFrom", "From {{name}}", { name: place.tag });
  const customPropKey = (property) => `property:${property.id}`;
  const optionalProps = [
    ...properties.map((property) => ({
      key: customPropKey(property),
      icon: getPropertyIcon(property),
      group: "custom",
      label: property.name,
      available: true,
      isSet: tagsIn(property).length > 0,
    })),
    { key: "coordinates", icon: MapPin, group: "location", label: t("fields.coordinates", "Coordinates"), available: !!timelineData?.file?.useMaps, isSet: hasOwnCoords || Boolean(place) },
    { key: "thumbnail", icon: ImageIcon, group: "appearance", label: t("fields.thumbnail", "Thumbnail"), available: isEvent, isSet: !!formData.thumbnail },
    { key: "icon", icon: Shapes, group: "appearance", label: t("fields.icon", "Icon"), available: true, isSet: !!formData.icon },
    { key: "fontSize", icon: CaseSensitive, group: "appearance", label: t("fields.fontSize", "Font Size"), available: isEvent || isSpan, isSet: formData.fontSize != null },
    { key: "size", icon: MoveVertical, group: "appearance", label: t("fields.size", "Size"), available: isSpan || isEra, isSet: !!(isSpan ? formData.spanSize : formData.eraSize) },
    { key: "lineStyle", icon: Minus, group: "appearance", label: t("fields.lineStyle", "Line Style"), available: isEvent, isSet: !!formData.eventLineStyle && formData.eventLineStyle !== "solid" },
    { key: "borderStyle", icon: SquareDashed, group: "appearance", label: t("fields.borderStyle", "Border Style"), available: isEvent, isSet: !!formData.eventBorderStyle && formData.eventBorderStyle !== "solid" },
    { key: "hideDate", icon: CalendarOff, group: "visibility", label: t("fields.hideDate", "Hide Date"), available: isEvent || isSpan, isSet: formData.hideYears === true },
    { key: "hideDetails", icon: EyeOff, group: "visibility", label: t("fields.hideDetails", "Hide Details"), available: isSpan || isEra, isSet: formData.hideDetails === true || (formData.hideName === true && formData.hideYears === true) },
    { key: "fuzzyStart", icon: ArrowLeftToLine, group: "date", label: t("fields.fuzzyStart", "Fuzzy Start"), available: isEra, isSet: formData.fuzzyStart === true },
    { key: "fuzzyEnd", icon: ArrowRightToLine, group: "date", label: t("fields.fuzzyEnd", "Fuzzy End"), available: isEra, isSet: formData.fuzzyEnd === true },
    { key: "elementConnections", icon: Waypoints, group: "connections", label: connectionsLabel, available: isEvent, isSet: shownOwnConnectionIds.length + incomingConnectionIds.length > 0 },
    { key: "links", icon: Link, group: "connections", label: t("links.label", "Connected Timelines"), available: true, isSet: Array.isArray(formData.links) && formData.links.length > 0 },
  ].filter((p) => p.available);
  // What clearing each optional property resets; solid is the stored default for event strokes
  const clearPropFields = {
    coordinates: { delete: ["lat", "lng"] },
    thumbnail: { delete: ["thumbnail", "thumbnailStyle", "thumbnailFit"] },
    icon: { delete: ["icon"] },
    fontSize: { delete: ["fontSize"] },
    size: { delete: ["spanSize", "eraSize"] },
    lineStyle: { set: { eventLineStyle: "solid" } },
    borderStyle: { set: { eventBorderStyle: "solid" } },
    hideDate: { delete: ["hideYears"] },
    hideDetails: { delete: ["hideDetails", "hideName"] },
    fuzzyStart: { delete: ["fuzzyStart"] },
    fuzzyEnd: { delete: ["fuzzyEnd"] },
    links: { delete: ["links"] },
    elementConnections: { delete: ["connections"] },
  };
  const removeProp = (key) => {
    const { delete: fields = [], set = {} } = clearPropFields[key] ?? {};
    const next = { ...formData, ...set };
    fields.forEach((f) => { delete next[f]; });
    const property = properties.find((p) => customPropKey(p) === key);
    if (property) next.tags = (next.tags ?? []).filter((tag) => tagProperties.get(tag) !== property);
    setFormData(next);
    commitDraft(next);
    if (key === "elementConnections") detachFromOthers(incomingConnectionIds);
    setAddedProps((prev) => prev.filter((k) => k !== key));
  };
  const renderRemoveProp = (key) => (
    <button
      type="button"
      className="edit-row-remove"
      title={t("rightPanel.removeProperty", "Remove property")}
      aria-label={t("rightPanel.removeProperty", "Remove property")}
      onClick={() => removeProp(key)}
    ><X size={12} /></button>
  );
  const isPropVisible = (key) => addedProps.includes(key) || optionalProps.some((p) => p.key === key && p.isSet);
  const hiddenProps = optionalProps.filter((p) => !isPropVisible(p.key));
  const propertyGroupLabels = {
    custom: t("rightPanel.propertyGroups.custom", "Custom"),
    location: t("rightPanel.propertyGroups.location", "Location"),
    appearance: t("rightPanel.propertyGroups.appearance", "Appearance"),
    visibility: t("rightPanel.propertyGroups.visibility", "Visibility"),
    date: t("rightPanel.propertyGroups.date", "Date"),
    connections: t("rightPanel.propertyGroups.connections", "Related"),
  };
  const hasSources = Array.isArray(formData.sources) && formData.sources.length > 0;
  const useWiki = !!timelineData?.file?.useWiki;
  const showWikiAttach = useWiki && !formData.wikiUrl && !isWikiAdding;
  const showSourceAttach = !hasSources && !isSourceAdding;

  // While editing an event, an image dropped anywhere on the panel becomes its thumbnail
  const acceptsImageDrop = isEditMode && isEvent && !readOnly;
  const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
  const panelDropHandlers = acceptsImageDrop ? {
    onDragOver: (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setIsPanelDragOver(true);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setIsPanelDragOver(false);
    },
    onDrop: (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setIsPanelDragOver(false);
      applyDroppedThumbnail(e.dataTransfer.files[0]);
    },
  } : {};

  return (
    <div
      ref={panelRef}
      className={`right-panel ${isMaximized ? "is-maximized" : ""}${isPanelDragOver ? " is-image-drag-over" : ""}`}
      {...panelDropHandlers}
    >
      {isPanelDragOver && (
        <div className="right-panel-drop-overlay" aria-hidden="true">
          <ImagePlus size={28} strokeWidth={1.5} />
          <span>{t("rightPanel.dropToSetThumbnail", "Drop to set thumbnail")}</span>
        </div>
      )}
      <div className="right-panel-header">
        <span className="rp-type-label">
          {typeLabels[formData.type] ?? (formData.type.charAt(0).toUpperCase() + formData.type.slice(1))}
        </span>
        <div className="right-panel-actions">
          {!readOnly && (
            <button
              className="close-button"
              type="button"
              onClick={toggleEditMode}
              title={isEditMode ? t("rightPanel.switchToOverview", "Switch to overview") : t("common:actions.edit", "Edit")}
            >
              {isEditMode ? <BookOpen size={18} /> : <Pencil size={18} />}
            </button>
          )}
          {onClose ? (
            <button
              className="close-button"
              onClick={onClose}
              title={t("rightPanel.closePanel", "Close panel")}
            >
              <X size={18} />
            </button>
          ) : (
            <button
              className="close-button"
              onClick={onToggleMaximize}
              title={isMaximized ? t("rightPanel.restorePanel", "Restore panel") : t("rightPanel.maximizePanel", "Maximize panel")}
            >
              {isMaximized ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
          )}
        </div>
      </div>

      <div className="right-panel-content">
        {!isEditMode ? (
          /* View Mode */
          <div className="view-mode">
            {/* Title */}
            <div className="view-group view-group-title">
              <label>{t("fields.name", "Name")}</label>
              <div className="view-separator" />
              <p className="view-title-with-icon">
                {formData.icon && (() => { const Icon = ICON_MAP[formData.icon]; return Icon ? <Icon size={14} className="view-title-icon" /> : null; })()}
                {formData.title}
              </p>
            </div>

            {/* Date/Start/End based on type */}
            {formData.type === "event" ? (
                <div className="view-group">
                  <label>{t("fields.date", "Date")}</label>
                  <div className="view-separator" />
                  <p>
                    {withApproxLabel(
                      displayDateTimeLabel(formData.dateLabel, formData.time) ?? formatDisplayYear(formData.date),
                      timelineData?.file?.approxID,
                      formData.approximate === true
                    )}
                  </p>
                </div>
            ) : (
              <div className="view-group">
                <label>{t("fields.date", "Date")}</label>
                <div className="view-separator" />
                <p>
                  {formatApproxRange(
                    formData,
                    displayDateTimeLabel(formData.startLabel, formData.startTime) ?? formatDisplayYear(formData.start),
                    displayDateTimeLabel(formData.endLabel, formData.endTime) ?? formatDisplayYear(formData.end),
                    timelineData?.file?.approxID,
                    " – "
                  )}
                </p>
              </div>
            )}

            {formData.type === "event" && timelineData?.file?.showElapsed === true && (() => {
              const since = formatTimeSince(
                resolveLabeledDate(formData.date, formData.dateLabel),
                timelineData?.file?.useCalendar === true,
                timelineData?.file?.hideDecimals,
                timelineData?.file?.durationUnit
              );
              if (!since) return null;
              const text = since.isToday
                ? t("timeSince.today", "Today")
                : since.future
                  ? t("timeSince.future", "in {{time}}", { time: since.time })
                  : t("timeSince.ago", "{{time}} ago", { time: since.time });
              return (
                <div className="view-group">
                  <label>{t("fields.timeSince", "Time Since")}</label>
                  <div className="view-separator" />
                  <p>{text}</p>
                </div>
              );
            })()}

            {/* Duration (spans and eras, when the timeline shows durations) */}
            {formData.type !== "event" && timelineData?.file?.showDurations === true && (() => {
              const duration = formatDuration(
                resolveLabeledDate(formData.start, formData.startLabel),
                resolveLabeledDate(formData.end, formData.endLabel),
                timelineData?.file?.useCalendar === true,
                timelineData?.file?.hideDecimals,
                timelineData?.file?.durationUnit
              );
              if (!duration) return null;
              return (
                <div className="view-group">
                  <label>{t("fields.duration", "Duration")}</label>
                  <div className="view-separator" />
                  <p>{duration}</p>
                </div>
              );
            })()}

            {/* Color (spans and eras only) */}

            {/* Parent (events only) */}
            {formData.type === "event" && formData.parents && formData.parents.length > 0 && formData.parents[0] && (
              <div className="view-group">
                <label>{t("fields.parent", "Parent")}</label>
                <div className="view-separator" />
                <button
                  type="button"
                  className="parent-link"
                  onClick={() => onSelect(formData.parents[0])}
                >
                  {timelineData.elements.find(el => el.id === formData.parents[0])?.title || formData.parents[0]}
                </button>
              </div>
            )}

            {/* Parent span (spans only) */}
            {formData.type === "span" && branchParentIds.length > 0 && (
              <div className="view-group">
                <label>{t("fields.parent", "Parent")}</label>
                <div className="view-separator" />
                <div className="view-link-list">
                  {branchParentIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="parent-link"
                      onClick={() => onSelect(id)}
                    >
                      {timelineData.elements.find(el => el.id === id)?.title || id}
                    </button>
                  ))}
                </div>
              </div>
            )}


            {/* Merge target (spans only) */}
            {formData.type === "span" && mergeParentIds.length > 0 && (
              <div className="view-group">
                <label>{t("fields.mergeInto", "Merge Into")}</label>
                <div className="view-separator" />
                <div className="view-link-list">
                  {mergeParentIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="parent-link"
                      onClick={() => onSelect(id)}
                    >
                      {timelineData.elements.find(el => el.id === id)?.title || id}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {formData.type === "span" && formData.extendFrom && (
              <div className="view-group">
                <label>{t("fields.extendFrom", "Extend From")}</label>
                <div className="view-separator" />
                <button
                  type="button"
                  className="parent-link"
                  onClick={() => onSelect(formData.extendFrom)}
                >
                  {timelineData.elements.find(el => el.id === formData.extendFrom)?.title || formData.extendFrom}
                </button>
              </div>
            )}

            {isEvent && shownOwnConnectionIds.length + incomingConnectionIds.length > 0 && (
              <div className="view-group">
                <label>{connectionsLabel}</label>
                <div className="view-separator" />
                <div className="view-link-list">
                  {[...shownOwnConnectionIds, ...incomingConnectionIds].map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="parent-link connection-link"
                      onClick={() => onSelect(id)}
                    >
                      {incomingConnectionIds.includes(id) ? <ArrowLeft size={12} /> : <ArrowRight size={12} />}
                      {timelineData.elements.find(el => el.id === id)?.title || id}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Tags */}
            {properties.filter((property) => tagsIn(property).length > 0).map((property) => {
              const Icon = getPropertyIcon(property);
              return (
                <div key={property.id} className="view-group">
                  <label className="property-label" title={property.name}>{property.name}</label>
                  <div className="view-separator" />
                  <div className="view-link-list view-property-list">
                    {tagsIn(property).map((tag) => (
                      <button key={tag} type="button" className="parent-link connection-link" onClick={() => onSelectTag?.(tag)}>
                        <Icon size={12} />
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
            {tagsIn(undefined).length > 0 && (
              <div className="view-group view-group-chips">
                <label>{t("fields.tags", "Tags")}</label>
                <div className="view-separator" />
                <div className="tag-chip-list">
                  {tagsIn(undefined).map((tag) => {
                    const isSelected = activeTags.includes(tag);
                    const tagColor = tagColors[tag];
                    return (
                      <button
                        key={tag}
                        type="button"
                        className={`tag-chip tag-chip-link${isSelected ? " is-selected" : ""}`}
                        onClick={() => {
                          if (onToggleTag) {
                            onToggleTag(tag);
                          } else {
                            onFilterByTag?.(tag);
                          }
                        }}
                      >
                        <span className="tag-chip-dot" style={{ background: tagColor || "var(--ui-muted)" }} />
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Group (events and spans only, view mode) */}
            {(formData.type === "event" || formData.type === "span") && (() => {
              const groups = timelineData?.file?.groups || [];
              const group = groups.find((g) => g.id === formData.groupId);
              return group ? (
                <div className="view-group">
                  <label>{t("fields.group", "Group")}</label>
                  <div className="view-separator" />
                  <p>{getGroupPaths(groups).get(group.id)}</p>
                </div>
              ) : null;
            })()}

            {timelineData?.file?.useMaps && (hasOwnCoords || place) && (
              <div className="view-group">
                <label>{t("fields.coordinates", "Coordinates")}</label>
                <div className="view-separator" />
                {hasOwnCoords
                  ? <p>{[formData.lat, formData.lng].filter((v) => v !== "" && v != null).join(", ")}</p>
                  : <p className="coords-from" title={`${place.lat}, ${place.lng}`}>{placeLabel}</p>}
              </div>
            )}

            <TimelineLinksSection
              element={formData}
              timelineData={timelineData}
              isEditMode={false}
              readOnly={readOnly}
              onFollowLink={onFollowLink}
              localOnly={localLinksOnly}
            />

            {formData.noteFile && (
              <>
                <div className="note-divider" />
                <button type="button" className="rp-note-header sources-collapse-btn" onClick={() => setIsNoteCollapsed(v => !v)}>
                  <span className="rp-note-label rp-note-label-note">{t("noteEditor.label", "Note")}</span>
                  <span className="sources-collapse-right">
                    {noteWordCount > 0 && <span className="rp-note-meta">{noteWordCountLabel}</span>}
                    <ChevronDown size={14} style={{transform: isNoteCollapsed ? 'rotate(-90deg)' : 'none', transition: 'transform 0.15s ease', color: 'var(--ui-muted)'}} />
                  </span>
                </button>
                {!isNoteCollapsed && (
                  <div
                    className="note-render"
                    ref={noteViewCallbackRef}
                    onClick={(e) => {
                      if (e.target.tagName !== "INPUT" || e.target.type !== "checkbox") return;
                      e.preventDefault();
                      const idx = parseInt(e.target.getAttribute("data-idx"), 10);
                      if (!isNaN(idx) && !readOnly) handleTaskToggle(idx);
                    }}
                  />
                )}
              </>
            )}

            <WikiSection
              key={`wiki-${selectedElement?.id}`}
              wikiUrl={formData.wikiUrl}
              useWiki={timelineData?.file?.useWiki}
              isEditMode={false}
              onUrlChange={handleWikiUrlChange}
            />

            <SourcesSection
              key={`sources-${selectedElement?.id}`}
              sources={formData.sources}
              sourceLink={formData.sourceLink}
              isEditMode={false}
              onSourcesChange={handleSourcesChange}
            />
          </div>
        ) : (
          /* Edit Mode */
          <form
            id="right-panel-edit-form"
            className="edit-form"
            onSubmit={(e) => e.preventDefault()}
          >
            {/* Validation Errors */}
            {validationErrors.length > 0 && (
              <div className="validation-errors">
                {validationErrors.map((error, idx) => (
                  <div key={idx} className="validation-error">
                    {validationMessage(error, t)}
                  </div>
                ))}
              </div>
            )}

            {/* Title */}
            <div className="form-group">
              <div className="edit-row edit-row-title">
                <label htmlFor="title">{t("fields.name", "Name")}</label>
                <div className="edit-separator" />
                <textarea
                  ref={titleTextareaRef}
                  id="title"
                  data-enter-nav
                  onKeyDown={handleEnterToNext}
                  value={formData.title}
                  onChange={(e) => handleChange("title", e.target.value)}
                  onBlur={(e) => commitDraft({ ...formData, title: e.target.value })}
                  className="edit-input edit-input-multiline"
                  maxLength={200}
                  rows={1}
                />
              </div>
            </div>

            {formData.type === "span" && (
              <div className="form-group">
                <div className="edit-row">
                  <label htmlFor="description">{t("fields.description", "Description")}</label>
                  <div className="edit-separator" />
                  <input
                    id="description"
                    type="text"
                    data-enter-nav
                    onKeyDown={handleEnterToNext}
                    value={formData.description || ""}
                    onChange={(e) => handleChange("description", e.target.value)}
                    onBlur={(e) => commitDraft({ ...formData, description: e.target.value })}
                    className="edit-input"
                    maxLength={200}
                    placeholder={t("fields.descriptionPlaceholder", "Short description...")}
                  />
                </div>
              </div>
            )}

            {/* Date/Start/End based on type */}
            {formData.type === "event" ? (
              <div className="form-group">
                <div className="edit-row">
                  <label htmlFor="date">{t("fields.date", "Date")}</label>
                  <div className="edit-separator" />
                  {(() => {
                    const showTimeIcon = parseTimelineInput(formData.dateInput).precision === "day";
                    const iconCount = (showCalendarInputIcon ? 1 : 0) + (showTimeIcon ? 1 : 0);
                    return (
                      <div className="edit-input-row">
                        <div className={`edit-input-shell${iconCount > 0 ? " has-left-icon" : ""}${iconCount > 1 ? " has-dynamic-icon" : ""}`}>
                          {showCalendarInputIcon && renderCalendarMenuButton("dateInput", selectedElement?.date)}
                          {showTimeIcon && renderTimeIconButton("dateInput", "time", showCalendarInputIcon)}
                          <input
                            id="date"
                            data-enter-nav
                            onKeyDown={handleEnterToNext}
                            type="text"
                            inputMode="numeric"
                            value={formData.dateInput ?? ""}
                            onChange={(e) => {
                              handleChange("dateInput", e.target.value);
                            }}
                            onBlur={(e) => commitDraft({ ...formData, dateInput: e.target.value })}
                            onPaste={(e) => handleDatePaste(e, "dateInput")}
                            className="edit-input"
                            maxLength={40}
                          />
                        </div>
                        {renderTimeChip("dateInput", "time")}
                        {renderApproxToggle("approximate", t("fields.approximate", "Approximate"))}
                      </div>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <>
                <div className="form-group">
                  <div className="edit-row">
                    <label htmlFor="start">{t("fields.startDate", "Start Date")}</label>
                    <div className="edit-separator" />
                    {(() => {
                      const showTimeIcon = parseTimelineInput(formData.startInput).precision === "day";
                      const iconCount = (showCalendarInputIcon ? 1 : 0) + (showTimeIcon ? 1 : 0);
                      return (
                        <div className="edit-input-row">
                          <div className={`edit-input-shell${iconCount > 0 ? " has-left-icon" : ""}${iconCount > 1 ? " has-dynamic-icon" : ""}`}>
                            {showCalendarInputIcon && renderCalendarMenuButton("startInput", selectedElement?.start)}
                            {showTimeIcon && renderTimeIconButton("startInput", "startTime", showCalendarInputIcon)}
                            <input
                              id="start"
                              data-enter-nav
                              onKeyDown={handleEnterToNext}
                              type="text"
                              inputMode="numeric"
                              value={formData.startInput ?? ""}
                              onChange={(e) => {
                                handleChange("startInput", e.target.value);
                              }}
                              onBlur={(e) => commitDraft({ ...formData, startInput: e.target.value })}
                              onPaste={(e) => handleDatePaste(e, "startInput")}
                              className="edit-input"
                              maxLength={40}
                            />
                          </div>
                          {renderTimeChip("startInput", "startTime")}
                          {renderApproxToggle("approxStart", t("fields.approximateStart", "Approximate Start"))}
                        </div>
                      );
                    })()}
                  </div>
                </div>
                <div className="form-group">
                  <div className="edit-row">
                    <label htmlFor="end">{t("fields.endDate", "End Date")}</label>
                    <div className="edit-separator" />
                    {(() => {
                      const showTimeIcon = parseTimelineInput(formData.endInput).precision === "day";
                      const iconCount = (showCalendarInputIcon ? 1 : 0) + (showTimeIcon ? 1 : 0);
                      return (
                        <div className="edit-input-row">
                          <div className={`edit-input-shell${iconCount > 0 ? " has-left-icon" : ""}${iconCount > 1 ? " has-dynamic-icon" : ""}`}>
                            {showCalendarInputIcon && renderCalendarMenuButton("endInput", selectedElement?.end)}
                            {showTimeIcon && renderTimeIconButton("endInput", "endTime", showCalendarInputIcon)}
                            <input
                              ref={endInputRef}
                              id="end"
                              data-enter-nav
                              onKeyDown={handleEnterToNext}
                              type="text"
                              inputMode="numeric"
                              value={formData.endInput ?? ""}
                              onChange={(e) => {
                                handleChange("endInput", e.target.value);
                              }}
                              onBlur={(e) => commitDraft({ ...formData, endInput: e.target.value })}
                              onPaste={(e) => handleDatePaste(e, "endInput")}
                              className="edit-input"
                              maxLength={40}
                            />
                          </div>
                          {renderTimeChip("endInput", "endTime")}
                          {renderApproxToggle("approxEnd", t("fields.approximateEnd", "Approximate End"))}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </>
            )}

            {/* Relations */}
            {(formData.type === "event" || formData.type === "span") && (
              <>
            {/* Parent (events only) */}
            {formData.type === "event" && (
              <div className="form-group">
                <div className="edit-row">
                  <label htmlFor="parents">{t("fields.parent", "Parent")}</label>
                  <div className="edit-separator" />
                  <div className="span-relation-wrap">
                    {formData.parents?.[0] ? (
                      <div className="relation-selected-list">
                        <div className="relation-selected-item">
                          <button type="button" className="relation-selected-link" onClick={() => onSelect(formData.parents[0])}>
                            {timelineData.elements.find((el) => el.id === formData.parents[0])?.title || formData.parents[0]}
                          </button>
                          <button type="button" className="relation-selected-remove" onClick={() => { const next = { ...formData, parents: [] }; setFormData(next); commitDraft(next); setParentQuery(""); }}>×</button>
                        </div>
                      </div>
                    ) : (
                      <div className="branch-picker">
                        <input
                          id="parents" type="text" value={parentQuery}
                          onChange={(e) => { setParentQuery(e.target.value); setIsParentMenuOpen(true); }}
                          onFocus={() => setIsParentMenuOpen(true)}
                          onBlur={handleParentBlur}
                          placeholder={t("rightPanel.searchSpan", "Search span...")} className="edit-input branch-input"
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const choice = parentSuggestions[0]; if (choice) { const next = { ...formData, parents: [choice.id], groupId: choice.groupId ?? formData.groupId }; setFormData(next); commitDraft(next); setParentQuery(""); setIsParentMenuOpen(false); } } }}
                        />
                        {isParentMenuOpen && (
                          <div className="branch-suggestions">
                            {parentSuggestions.length > 0 ? parentSuggestions.map((span) => (
                              <button key={span.id} type="button" className="branch-suggestion-item" onMouseDown={(e) => { e.preventDefault(); const next = { ...formData, parents: [span.id], groupId: span.groupId ?? formData.groupId }; setFormData(next); commitDraft(next); setParentQuery(""); setIsParentMenuOpen(false); }}>
                                <span className="branch-suggestion-title">{span.title || span.id}</span>
                              </button>
                            )) : <div className="branch-suggestion-empty">{t("rightPanel.noMatchingSpans", "No matching spans")}</div>}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Parent span (spans only) */}
            {formData.type === "span" && (
              <div className="form-group">
                <div className={`edit-row${spanParentIds.length > 0 ? " edit-row-stacked" : ""}`}>
                  <label htmlFor="spanParent">{t("fields.parent", "Parent")}</label>
                  <div className="edit-separator" />
                  <div className="span-relation-wrap">
                    <div className="span-relation-dropdown">
                      <button
                        type="button"
                        className="span-relation-dropdown-btn"
                        onClick={() => setIsSpanRelationOpen((v) => !v)}
                      >
                        {spanRelationType === "branch" ? t("relationType.branchFrom", "Branch from") : t("relationType.extendFrom", "Extend from")}
                        <ChevronDown size={10} />
                      </button>
                      {isSpanRelationOpen && (
                        <div className="span-relation-dropdown-menu">
                          <button
                            type="button"
                            className={`span-relation-dropdown-item${spanRelationType === "branch" ? " active" : ""}`}
                            onMouseDown={() => {
                              if (spanRelationType === "extend" && formData.extendFrom) {
                                const { extendFrom: _e, ...base } = formData;
                                const next = { ...base, parent: formData.extendFrom };
                                setFormData(next);
                                commitDraft(next);
                              }
                              setSpanRelationType("branch");
                              setIsSpanRelationOpen(false);
                              setSpanParentQuery("");
                            }}
                          >{t("rightPanel.branchFrom", "Branch from")}</button>
                          <button
                            type="button"
                            className={`span-relation-dropdown-item${spanRelationType === "extend" ? " active" : ""}${!extendEnabled ? " disabled" : ""}`}
                            disabled={!extendEnabled}
                            onMouseDown={() => {
                              if (!extendEnabled) return;
                              if (spanRelationType === "branch" && formData.parent) {
                                const { parent: _p, ...base } = formData;
                                const next = { ...base, extendFrom: formData.parent };
                                setFormData(next);
                                commitDraft(next);
                              }
                              setSpanRelationType("extend");
                              setIsSpanRelationOpen(false);
                              setSpanParentQuery("");
                            }}
                          >{t("rightPanel.extendFrom", "Extend from")}</button>
                        </div>
                      )}
                    </div>
                    <div className="branch-picker">
                      {spanParentIds.length > 0 && (
                        <div className="relation-selected-list">
                          {spanParentIds.map((id) => (
                            <div key={id} className="relation-selected-item">
                              <button type="button" className="relation-selected-link" onClick={() => onSelect(id)}>
                                {timelineData.elements.find((el) => el.id === id)?.title || id}
                              </button>
                              <button type="button" className="relation-selected-remove" onClick={() => removeSpanParent(id)}>×</button>
                            </div>
                          ))}
                        </div>
                      )}
                      {(spanParentIds.length === 0 || spanParentCandidates.length > 0) && (
                        <>
                          <input
                            id="spanParent" type="text" value={spanParentQuery}
                            onChange={(e) => { setSpanParentQuery(e.target.value); setIsSpanParentMenuOpen(true); }}
                            onFocus={() => setIsSpanParentMenuOpen(true)}
                            onBlur={handleSpanParentBlur}
                            placeholder={t("rightPanel.searchSpan", "Search span...")} className="edit-input branch-input" maxLength={ID_MAX_LENGTH}
                            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const suggestions = isPickingExtend ? extendFromSuggestions : spanParentSuggestions; if (suggestions.length > 0) { if (isPickingExtend) setExtendFrom(suggestions[0].id); else addSpanParent(suggestions[0].id); } } }}
                          />
                          {isSpanParentMenuOpen && spanParentQuery.trim().length > 0 && (() => {
                            const suggestions = isPickingExtend ? extendFromSuggestions : spanParentSuggestions;
                            const emptyMsg = isPickingExtend ? t("rightPanel.noContiguousSpans", "No spans end before this one") : t("rightPanel.noMatchingSpans", "No matching spans");
                            return (
                              <div className="branch-suggestions">
                                {suggestions.length > 0 ? suggestions.map((span) => (
                                  <button key={span.id} type="button" className="branch-suggestion-item" onMouseDown={(e) => { e.preventDefault(); if (isPickingExtend) setExtendFrom(span.id); else addSpanParent(span.id); }}>
                                    <span className="branch-suggestion-title">{span.title || span.id}</span>
                                  </button>
                                )) : <div className="branch-suggestion-empty">{emptyMsg}</div>}
                              </div>
                            );
                          })()}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {formData.type === "span" && (
              <div className="form-group">
                <div className="edit-row edit-row-stacked">
                  <label htmlFor="mergeParent">{t("fields.mergeInto", "Merge Into")}</label>
                  <div className="edit-separator" />
                  <div className="span-relation-wrap"><div className="branch-picker">
                    {mergeParentIds.length > 0 && (
                      <div className="relation-selected-list">
                        {mergeParentIds.map((id) => (
                          <div key={id} className="relation-selected-item">
                            <button type="button" className="relation-selected-link" onClick={() => onSelect(id)}>
                              {timelineData.elements.find((el) => el.id === id)?.title || id}
                            </button>
                            <button type="button" className="relation-selected-remove" onClick={() => removeMergeParent(id)}>×</button>
                          </div>
                        ))}
                      </div>
                    )}
                    {(mergeParentIds.length === 0 || mergeParentCandidates.length > 0) && (
                      <>
                        <input
                          id="mergeParent" type="text" value={mergeParentQuery}
                          onChange={(e) => { setMergeParentQuery(e.target.value); setIsMergeParentMenuOpen(true); }}
                          onFocus={() => setIsMergeParentMenuOpen(true)}
                          onBlur={handleMergeParentBlur}
                          placeholder={t("rightPanel.searchSpan", "Search span...")} className="edit-input branch-input" maxLength={ID_MAX_LENGTH}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (mergeParentSuggestions.length > 0) addMergeParent(mergeParentSuggestions[0].id); } }}
                        />
                        {isMergeParentMenuOpen && mergeParentQuery.trim().length > 0 && (
                          <div className="branch-suggestions">
                            {mergeParentSuggestions.length > 0 ? mergeParentSuggestions.map((span) => (
                              <button key={span.id} type="button" className="branch-suggestion-item" onMouseDown={(e) => { e.preventDefault(); addMergeParent(span.id); }}>
                                <span className="branch-suggestion-title">{span.title || span.id}</span>
                              </button>
                            )) : <div className="branch-suggestion-empty">{t("rightPanel.noMatchingSpans", "No matching spans")}</div>}
                          </div>
                        )}
                      </>
                    )}
                  </div></div>
                </div>
              </div>
            )}

            </>)}

            {isEvent && isPropVisible("elementConnections") && (
              <div className="form-group">
                {renderRemoveProp("elementConnections")}
                <div className="edit-row edit-row-stacked">
                  <label htmlFor="connections">{connectionsLabel}</label>
                  <div className="edit-separator" />
                  <div className="span-relation-wrap"><div className="branch-picker">
                    {shownOwnConnectionIds.length + incomingConnectionIds.length > 0 && (
                      <div className="relation-selected-list">
                        {[...shownOwnConnectionIds, ...incomingConnectionIds].map((id) => (
                          <div key={id} className="relation-selected-item">
                            <button
                              type="button" className="relation-selected-direction" onClick={() => flipConnection(id)}
                              title={t("rightPanel.reverseConnection", "Reverse direction")} aria-label={t("rightPanel.reverseConnection", "Reverse direction")}
                            >
                              {incomingConnectionIds.includes(id) ? <ArrowLeft size={12} /> : <ArrowRight size={12} />}
                            </button>
                            <button type="button" className="relation-selected-link" onClick={() => onSelect(id)}>
                              {timelineData.elements.find((el) => el.id === id)?.title || id}
                            </button>
                            <button type="button" className="relation-selected-remove" onClick={() => removeConnection(id)}>×</button>
                          </div>
                        ))}
                      </div>
                    )}
                    <input
                      id="connections" type="text" value={connectionQuery}
                      onChange={(e) => { setConnectionQuery(e.target.value); setIsConnectionMenuOpen(true); }}
                      onFocus={() => setIsConnectionMenuOpen(true)}
                      onBlur={handleConnectionBlur}
                      placeholder={t("rightPanel.searchEvent", "Search event...")} className="edit-input branch-input" maxLength={ID_MAX_LENGTH}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (connectionSuggestions.length > 0) addConnection(connectionSuggestions[0].id); } }}
                    />
                    {isConnectionMenuOpen && connectionQuery.trim().length > 0 && (
                      <div className="branch-suggestions">
                        {connectionSuggestions.length > 0 ? connectionSuggestions.map((el) => (
                          <button key={el.id} type="button" className="branch-suggestion-item" onMouseDown={(e) => { e.preventDefault(); addConnection(el.id); }}>
                            <span className="branch-suggestion-title">{el.title || el.id}</span>
                          </button>
                        )) : <div className="branch-suggestion-empty">{t("rightPanel.noMatchingEvents", "No matching events")}</div>}
                      </div>
                    )}
                  </div></div>
                </div>
              </div>
            )}

            {/* Tags */}
            {[...properties.filter((property) => isPropVisible(customPropKey(property))), undefined].map((property) => (
              <TagField
                key={`${formData.id}-${property?.id ?? "tags"}`}
                id={property?.id ?? "tags"}
                label={property?.name ?? t("fields.tags", "Tags")}
                addLabel={property ? t("common:actions.add", "Add") : t("fields.addTag", "Add tag")}
                placeholder={property ? t("fields.name", "Name") : t("fields.addTag", "add tag...")}
                isProperty={Boolean(property)}
                removeButton={property && renderRemoveProp(customPropKey(property))}
                startAdding={Boolean(property) && tagsIn(property).length === 0}
                tags={tagsIn(property)}
                candidates={candidatesIn(property)}
                onAdd={(raw) => addTags(raw, property)}
                onRemove={(tag) => {
                  // Keeps the row when its last name is removed, so another can be picked
                  if (property) setAddedProps((prev) => [...new Set([...prev, customPropKey(property)])]);
                  removeTag(tag);
                }}
                onInput={() => { if (validationErrors.length) setValidationErrors([]); }}
              />
            ))}

            {/* Group (events and spans only) */}
            {(formData.type === "event" || formData.type === "span") && (() => {
              const groups = timelineData?.file?.groups || [];
              return (
                <div className="form-group">
                  <div className="edit-row">
                    <label htmlFor="groupId">{t("fields.group", "Group")}</label>
                    <div className="edit-separator" />
                    {renderSelectMenu({
                      field: "groupId",
                      id: "groupId",
                      value: formData.groupId ?? "",
                      options: [
                        { value: "", label: t("options.inherit", "Inherit") },
                        ...resolveGroups(groups).map((g) => ({ value: g.id, label: g.path })),
                      ],
                      onPick: (picked) => {
                        const next = { ...formData, groupId: picked || null };
                        setFormData(next);
                        commitDraft(next);
                      },
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Map */}
            {isPropVisible("coordinates") && (
              <div className="form-group">
                {(hasOwnCoords || !place) && renderRemoveProp("coordinates")}
                <div className="edit-row">
                  <label>{t("fields.coordinates", "Coordinates")}</label>
                  <div className="edit-separator" />
                  <div className="coord-inputs">
                    {onRequestCoordPick && selectedElement?.id && (() => {
                      // the picker targets the saved element, so a draft id rename cannot orphan it
                      const isPicking = coordPickTargetId === selectedElement.id;
                      return (
                        <button
                          type="button"
                          className={`coord-pick-button${isPicking ? " is-active" : ""}`}
                          onClick={() => onRequestCoordPick(selectedElement.id, formData.title)}
                          aria-label={t("fields.pickCoordinates", "Pick coordinates on the map")}
                          aria-pressed={isPicking}
                          title={isPicking ? "Cancel picking" : "Pick coordinates on the map"}
                        >
                          <MapPin size={14} />
                        </button>
                      );
                    })()}
                    <input
                      id="lat"
                      type="number"
                      data-enter-nav
                      onKeyDown={handleEnterToNext}
                      className="edit-input"
                      value={formData.lat ?? ""}
                      onChange={(e) => handleChange("lat", e.target.value === "" ? null : Number(e.target.value))}
                      onBlur={(e) => commitCoord("lat", e.target.value)}
                      onPaste={(e) => handleCoordPaste(e, "lat")}
                      placeholder={place ? String(place.lat) : t("fields.lat", "lat")}
                      step="any"
                    />
                    <span className="coord-sep">,</span>
                    <input
                      id="lng"
                      type="number"
                      data-enter-nav
                      onKeyDown={handleEnterToNext}
                      className="edit-input"
                      value={formData.lng ?? ""}
                      onChange={(e) => handleChange("lng", e.target.value === "" ? null : Number(e.target.value))}
                      onBlur={(e) => commitCoord("lng", e.target.value)}
                      onPaste={(e) => handleCoordPaste(e, "lng")}
                      placeholder={place ? String(place.lng) : t("fields.lng", "lng")}
                      step="any"
                    />
                  </div>
                  {place && <p className="coords-from" title={placeLabel}>{placeLabel}</p>}
                </div>
              </div>
            )}

            {/* Color (events) — default / inherited from parent span / custom override */}
            {formData.type === "event" && (() => {
              const inheritedColor = eventParentSpan?.color;
              const isCustom = !!formData.color;
              const effectiveBase = inheritedColor || resolvedDefaultBorderColor;
              const swatchColor = formData.color || effectiveBase;
              return (
                <div className="form-group">
                  <div className="edit-row">
                    <label>{t("fields.colorLower", "color")}</label>
                    <div className="edit-separator" />
                    <div className="color-field-wrap">
                      <ColorPicker
                        className="edit-select color-field"
                        style={{ background: undefined }}
                        value={swatchColor}
                        ariaLabel="Pick event color"
                        onChange={(hex) => {
                          if (hex === effectiveBase) return;
                          const next = { ...formData, color: hex };
                          setFormData(next);
                          commitDraft(next);
                        }}
                      >
                        <span className="color-field-swatch" style={{ background: swatchColor }} />
                        <span className="event-color-text">
                          <span className="event-color-status">
                            {isCustom
                              ? t("colorStatus.custom", "Custom")
                              : inheritedColor
                                ? t("colorStatus.inherited", "Inherited")
                                : t("colorStatus.default", "Default")}
                          </span>
                          {isCustom && <span className="event-color-hex">{formData.color}</span>}
                        </span>
                        {!isCustom && <Link size={11} className="color-field-end event-color-chain" aria-hidden="true" />}
                      </ColorPicker>
                      {isCustom && (
                        <button
                          type="button"
                          className="color-field-end event-color-revert"
                          title={t("rightPanel.revertInherited", "Revert to inherited")}
                          aria-label={t("rightPanel.revertInherited", "Revert to inherited")}
                          onClick={() => {
                            const next = { ...formData };
                            delete next.color;
                            setFormData(next);
                            commitDraft(next);
                          }}
                        ><RotateCcw size={11} /></button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Color (spans and eras only) */}
            {formData.type !== "event" && (
              <div className="form-group">
                <div className="edit-row">
                  <label htmlFor="color">{t("fields.color", "Color")}</label>
                  <div className="edit-separator" />
                  <div className="color-field-wrap">
                    <ColorPicker
                      id="color"
                      className="edit-select color-field"
                      style={{ background: undefined }}
                      value={formData.color}
                      onChange={(hex) => {
                        handleChange("color", hex);
                        commitDraft({ ...formData, color: hex });
                      }}
                      ariaLabel="Pick color"
                    >
                      <span className="color-field-swatch" style={{ background: normalizeColor(formData.color) }} />
                      <span className="event-color-text">
                        <span className="event-color-status">{formData.color || "—"}</span>
                      </span>
                    </ColorPicker>
                  </div>
                </div>
              </div>
            )}

            {/* font size. blank means "whatever the timeline says", the chillest option */}
            {(isEvent || isSpan) && isPropVisible("fontSize") && (() => {
              const defaultSize = isEvent ? (Number(timelineData?.file?.eventFontSize) || 10) : 11;
              const currentFontSize = resolveElementFontSize(formData.fontSize) ?? defaultSize;
              const commitFontSize = (raw) => {
                const next = { ...formData };
                const size = resolveElementFontSize(raw);
                if (size == null || size === defaultSize) delete next.fontSize;
                else next.fontSize = size;
                setFormData(next);
                if (next.fontSize === selectedElement.fontSize) return;
                commitDraft(next);
              };
              return (
                <div className="form-group">
                  {renderRemoveProp("fontSize")}
                  <div className="edit-row">
                    <label htmlFor="fontSize" title={t("rightPanel.fontSizeHint", "In pixels")}>{t("fields.fontSize", "Font Size")}</label>
                    <div className="edit-separator" />
                    {/* our own - / + instead of the os spinner, which ignores the theme */}
                    <div className="edit-font-size-stepper">
                      <button
                        type="button"
                        className="edit-font-size-step"
                        aria-label={t("rightPanel.fontSizeSmaller", "Smaller")}
                        disabled={currentFontSize <= ELEMENT_FONT_SIZE_MIN}
                        onClick={() => commitFontSize(currentFontSize - 1)}
                      >
                        <Minus size={12} strokeWidth={2.25} />
                      </button>
                      <input
                        id="fontSize"
                        type="number"
                        className="edit-input edit-font-size-input"
                        min={ELEMENT_FONT_SIZE_MIN}
                        max={ELEMENT_FONT_SIZE_MAX}
                        step={1}
                        value={formData.fontSize ?? ""}
                        placeholder={String(defaultSize)}
                        onChange={(e) => handleChange("fontSize", e.target.value === "" ? undefined : Number(e.target.value))}
                        onBlur={(e) => commitFontSize(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                      />
                      <button
                        type="button"
                        className="edit-font-size-step"
                        aria-label={t("rightPanel.fontSizeLarger", "Larger")}
                        disabled={currentFontSize >= ELEMENT_FONT_SIZE_MAX}
                        onClick={() => commitFontSize(currentFontSize + 1)}
                      >
                        <Plus size={12} strokeWidth={2.25} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Size (spans only) */}
            {formData.type === "span" && isPropVisible("size") && (
              <div className="form-group">
                {renderRemoveProp("size")}
                <div className="edit-row">
                  <label htmlFor="spanSize">{t("fields.size", "Size")}</label>
                  <div className="edit-separator" />
                  {renderSelectMenu({
                    field: "spanSize",
                    id: "spanSize",
                    value: formData.spanSize || "normal",
                    options: [
                      { value: "thin", label: t("sizes.thin", "Thin") },
                      { value: "normal", label: t("sizes.normal", "Normal") },
                      { value: "thick", label: t("sizes.thick", "Thick") },
                    ],
                    onPick: (picked) => {
                      const next = { ...formData };
                      if (picked === "normal") delete next.spanSize;
                      else next.spanSize = picked;
                      setFormData(next);
                      commitDraft(next);
                    },
                  })}
                </div>
              </div>
            )}

            {formData.type === "span" && (
              <>
                {isPropVisible("hideDetails") && (
                <div className="form-group">
                  {renderRemoveProp("hideDetails")}
                  <div className="edit-row">
                    <label htmlFor="hideSpanDetails">{t("fields.hideDetails", "Hide Details")}</label>
                    <div className="edit-separator" />
                    <label className="settings-toggle" style={{gridColumn: 2, justifySelf: 'end'}}>
                      <input
                        id="hideSpanDetails"
                        type="checkbox"
                        checked={formData.hideDetails === true || (formData.hideName === true && formData.hideYears === true)}
                        onChange={(e) => {
                          const next = { ...formData, hideDetails: e.target.checked };
                          delete next.hideName;
                          delete next.hideYears;
                          setFormData(next);
                          commitDraft(next);
                        }}
                      />
                      <span className="settings-toggle-slider" />
                    </label>
                  </div>
                </div>
                )}
                {isPropVisible("hideDate") && (
                <div className="form-group">
                  {renderRemoveProp("hideDate")}
                  <div className="edit-row">
                    <label htmlFor="hideSpanYears">{t("fields.hideDate", "Hide Date")}</label>
                    <div className="edit-separator" />
                    <label className="settings-toggle" style={{gridColumn: 2, justifySelf: 'end'}}>
                      <input
                        id="hideSpanYears"
                        type="checkbox"
                        checked={formData.hideYears === true}
                        onChange={(e) => {
                          const next = { ...formData };
                          if (e.target.checked) { next.hideYears = true; } else { delete next.hideYears; }
                          setFormData(next);
                          commitDraft(next);
                        }}
                      />
                      <span className="settings-toggle-slider" />
                    </label>
                  </div>
                </div>
                )}
              </>
            )}

            {formData.type === "era" && (
              <>
                {isPropVisible("size") && (
                <div className="form-group">
                  {renderRemoveProp("size")}
                  <div className="edit-row">
                    <label htmlFor="eraSize">{t("fields.size", "Size")}</label>
                    <div className="edit-separator" />
                    {renderSelectMenu({
                      field: "eraSize",
                      id: "eraSize",
                      value: formData.eraSize || "normal",
                      options: [
                        { value: "normal", label: t("sizes.normal", "Normal") },
                        { value: "thick", label: t("sizes.thick", "Thick") },
                        { value: "extra-thick", label: t("sizes.extraThick", "Extra Thick") },
                      ],
                      onPick: (picked) => {
                        const next = { ...formData };
                        if (picked === "normal") delete next.eraSize;
                        else next.eraSize = picked;
                        setFormData(next);
                        commitDraft(next);
                      },
                    })}
                  </div>
                </div>
                )}
                {isPropVisible("hideDetails") && (
                <div className="form-group">
                  {renderRemoveProp("hideDetails")}
                  <div className="edit-row">
                    <label htmlFor="hideEraDetails">{t("fields.hideDetails", "Hide Details")}</label>
                    <div className="edit-separator" />
                    <label className="settings-toggle" style={{gridColumn: 2, justifySelf: 'end'}}>
                      <input
                        id="hideEraDetails"
                        type="checkbox"
                        checked={formData.hideDetails === true}
                        onChange={(e) => {
                          const next = { ...formData };
                          if (e.target.checked) { next.hideDetails = true; } else { delete next.hideDetails; }
                          setFormData(next);
                          commitDraft(next);
                        }}
                      />
                      <span className="settings-toggle-slider" />
                    </label>
                  </div>
                </div>
                )}
                {isPropVisible("fuzzyStart") && (
                <div className="form-group">
                  {renderRemoveProp("fuzzyStart")}
                  <div className="edit-row">
                    <label htmlFor="fuzzyStart">{t("fields.fuzzyStart", "Fuzzy Start")}</label>
                    <div className="edit-separator" />
                    <label className="settings-toggle" style={{gridColumn: 2, justifySelf: 'end'}}>
                      <input
                        id="fuzzyStart"
                        type="checkbox"
                        checked={formData.fuzzyStart === true}
                        onChange={(e) => {
                          const next = { ...formData };
                          if (e.target.checked) { next.fuzzyStart = true; } else { delete next.fuzzyStart; }
                          setFormData(next);
                          commitDraft(next);
                        }}
                      />
                      <span className="settings-toggle-slider" />
                    </label>
                  </div>
                </div>
                )}
                {isPropVisible("fuzzyEnd") && (
                <div className="form-group">
                  {renderRemoveProp("fuzzyEnd")}
                  <div className="edit-row">
                    <label htmlFor="fuzzyEnd">{t("fields.fuzzyEnd", "Fuzzy End")}</label>
                    <div className="edit-separator" />
                    <label className="settings-toggle" style={{gridColumn: 2, justifySelf: 'end'}}>
                      <input
                        id="fuzzyEnd"
                        type="checkbox"
                        checked={formData.fuzzyEnd === true}
                        onChange={(e) => {
                          const next = { ...formData };
                          if (e.target.checked) { next.fuzzyEnd = true; } else { delete next.fuzzyEnd; }
                          setFormData(next);
                          commitDraft(next);
                        }}
                      />
                      <span className="settings-toggle-slider" />
                    </label>
                  </div>
                </div>
                )}
              </>
            )}

            {formData.type === "event" && isPropVisible("thumbnail") && (
              <>
              {formData.thumbnail && (
                <div className="thumbnail-full-header">
                  {renderRemoveProp("thumbnail")}
                  <span className="thumbnail-full-label">thumbnail</span>
                  {formData.thumbnail && <span className="thumbnail-full-meta">
                    {(() => {
                      try {
                        const decoded = decodeURIComponent(formData.thumbnail);
                        const parts = decoded.split(/[/\\]/);
                        return parts[parts.length - 1] || 'image';
                      } catch {
                        return formData.thumbnail.split('/').pop()?.split('?')[0] ?? 'image';
                      }
                    })()}
                    {thumbnailMeta && ` · ${thumbnailMeta.width}×${thumbnailMeta.height}`}
                  </span>}
                </div>
              )}
              {formData.thumbnail && <div className="thumbnail-full-card">
                <img
                  key={formData.thumbnail}
                  className="thumbnail-full-img"
                  src={formData.thumbnail}
                  alt=""
                  onLoad={(e) => {
                    let ext = '';
                    try {
                      const decoded = decodeURIComponent(formData.thumbnail);
                      ext = decoded.split(/[/\\]/).pop()?.split('.').pop()?.toLowerCase() ?? '';
                    } catch {
                      ext = formData.thumbnail.split('.').pop()?.split('?')[0]?.toLowerCase() ?? '';
                    }
                    setThumbnailMeta({ width: e.target.naturalWidth, height: e.target.naturalHeight, ext });
                  }}
                />
                <div className="thumbnail-full-topbar">
                  <div className="thumbnail-full-actions">
                    <button
                      type="button"
                      className="thumbnail-full-action-btn"
                      title={t("common:actions.replace", "Replace")}
                      onClick={async () => {
                        const url = await handlePickThumbnail();
                        if (!url) return;
                        const next = { ...formData, thumbnail: url };
                        setFormData(next);
                        commitDraft(next);
                      }}
                    ><ImagePlus size={13} /></button>
                    <button
                      type="button"
                      className="thumbnail-full-action-btn"
                      title={t("common:actions.remove", "Remove")}
                      onClick={() => {
                        const next = { ...formData };
                        delete next.thumbnail;
                        setFormData(next);
                        commitDraft(next);
                      }}
                    ><Trash2 size={13} /></button>
                  </div>
                </div>
                <div className="thumbnail-full-bottombar">
                  <div className="thumbnail-style-btn">
                    <span className="thumbnail-style-label">
                      {formData.thumbnailStyle === 'banner' ? 'Top banner' :
                       formData.thumbnailStyle === 'square-fill' ? 'Square fill' :
                       formData.thumbnailStyle === 'circle-fill' ? 'Circle fill' : 'Left strip'}
                    </span>
                    <ChevronDown size={9} />
                    <select
                      className="thumbnail-style-select"
                      value={formData.thumbnailStyle ?? "strip"}
                      onChange={(e) => {
                        const next = { ...formData, thumbnailStyle: e.target.value };
                        setFormData(next);
                        commitDraft(next);
                      }}
                    >
                      <option value="strip">{t("thumbnailStyles.strip", "Left strip")}</option>
                      <option value="banner">{t("thumbnailStyles.banner", "Top banner")}</option>
                      <option value="square-fill">{t("thumbnailStyles.squareFill", "Square fill")}</option>
                      <option value="circle-fill">{t("thumbnailStyles.circleFill", "Circle fill")}</option>
                    </select>
                  </div>
                  <div className="thumbnail-fit-seg" role="group" aria-label={t("thumbnailFit.label", "Thumbnail fit")}>
                    {[{ value: "cover", label: t("thumbnailFit.fill", "Fill") }, { value: "contain", label: t("thumbnailFit.fit", "Fit") }].map(({ value, label }) => (
                      <button
                        key={value}
                        type="button"
                        className={`thumbnail-fit-seg-btn${(formData.thumbnailFit ?? "cover") === value ? " is-active" : ""}`}
                        onClick={() => { const next = { ...formData, thumbnailFit: value }; setFormData(next); commitDraft(next); }}
                      >{label}</button>
                    ))}
                  </div>
                </div>
              </div>}
              {!formData.thumbnail && (
                <div className="form-group">
                  {renderRemoveProp("thumbnail")}
                  <div className="edit-row">
                    <label>{t("fields.thumbnail", "Thumbnail")}</label>
                    <div className="edit-separator" />
                    <div className="color-field-wrap">
                      <button
                        type="button"
                        className="edit-select thumbnail-field"
                        title={t("rightPanel.dropImage", "Drop image or click to upload")}
                        onClick={async () => {
                          setIsThumbnailUrlMode(false);
                          setThumbnailUrlInput("");
                          const url = await handlePickThumbnail();
                          if (!url) return;
                          const next = { ...formData, thumbnail: url };
                          setFormData(next);
                          commitDraft(next);
                        }}
                      >
                        <span className="edit-select-slot" aria-hidden="true"><ImagePlus size={14} /></span>
                        {t("rightPanel.uploadImage", "Upload image")}
                      </button>
                      <button
                        type="button"
                        className={`color-field-end thumbnail-url-toggle${isThumbnailUrlMode ? " is-active" : ""}`}
                        title={t("rightPanel.pasteImageUrl", "Paste image URL")}
                        aria-label={t("rightPanel.pasteImageUrl", "Paste image URL")}
                        onClick={() => { setIsThumbnailUrlMode(v => !v); setThumbnailUrlInput(""); }}
                      >
                        <Link size={12} />
                      </button>
                    </div>
                  </div>
                  {isThumbnailUrlMode && (
                    <div className="thumbnail-url-row">
                      <input
                        type="url"
                        className="thumbnail-url-input"
                        placeholder="https://..."
                        value={thumbnailUrlInput}
                        autoFocus
                        onChange={(e) => setThumbnailUrlInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') { setIsThumbnailUrlMode(false); setThumbnailUrlInput(""); return; }
                          if (e.key === 'Enter') {
                            const trimmed = thumbnailUrlInput.trim();
                            if (!trimmed.startsWith('https://')) return;
                            const next = { ...formData, thumbnail: trimmed };
                            setFormData(next);
                            commitDraft(next);
                            setIsThumbnailUrlMode(false);
                            setThumbnailUrlInput("");
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="thumbnail-url-add"
                        onClick={() => {
                          const trimmed = thumbnailUrlInput.trim();
                          if (!trimmed.startsWith('https://')) return;
                          const next = { ...formData, thumbnail: trimmed };
                          setFormData(next);
                          commitDraft(next);
                          setIsThumbnailUrlMode(false);
                          setThumbnailUrlInput("");
                        }}
                      >{t("common:actions.add", "Add")}</button>
                    </div>
                  )}
                </div>
              )}
              </>
            )}

            {/* Icon */}
            {isPropVisible("icon") && (
            <div className="form-group">
              {renderRemoveProp("icon")}
              <div className="edit-row">
                <label>{t("fields.icon", "Icon")}</label>
                <div className="edit-separator" />
                <IconPicker
                  key={`icon-${selectedElement?.id}`}
                  value={formData.icon ?? null}
                  onChange={(name) => {
                    const next = { ...formData };
                    if (name) next.icon = name;
                    else delete next.icon;
                    setFormData(next);
                    commitDraft(next);
                  }}
                />
              </div>
            </div>
            )}

            {/* Event styling (events only) */}
            {formData.type === "event" && (
              <>
                {isPropVisible("lineStyle") && (
                <div className="form-group">
                  {renderRemoveProp("lineStyle")}
                  <div className="edit-row">
                    <label>{t("fields.lineStyle", "Line Style")}</label>
                    <div className="edit-separator" />
                    {renderEventStrokeStyleControl("eventLineStyle", formData.eventLineStyle, "Event line style", "line")}
                  </div>
                </div>
                )}
                {isPropVisible("borderStyle") && (
                <div className="form-group">
                  {renderRemoveProp("borderStyle")}
                  <div className="edit-row">
                    <label>{t("fields.borderStyle", "Border Style")}</label>
                    <div className="edit-separator" />
                    {renderEventStrokeStyleControl("eventBorderStyle", formData.eventBorderStyle, "Event border style", "border")}
                  </div>
                </div>
                )}
                {isPropVisible("hideDate") && (
                <div className="form-group">
                  {renderRemoveProp("hideDate")}
                  <div className="edit-row">
                    <label htmlFor="hideEventYears">{t("fields.hideDate", "Hide Date")}</label>
                    <div className="edit-separator" />
                    <label className="settings-toggle" style={{gridColumn: 2, justifySelf: 'end'}}>
                      <input
                        id="hideEventYears"
                        type="checkbox"
                        checked={formData.hideYears === true}
                        onChange={(e) => {
                          const next = { ...formData };
                          if (e.target.checked) { next.hideYears = true; } else { delete next.hideYears; }
                          setFormData(next);
                          commitDraft(next);
                        }}
                      />
                      <span className="settings-toggle-slider" />
                    </label>
                  </div>
                </div>
                )}
              </>
            )}

            {/* Breaks */}

            {showLegacyBreaks && formData.type === "span" && (
                <div className="breaks-list">
                  {Array.isArray(formData.breaks) && formData.breaks.length > 0 && (
                    formData.breaks
                      .map((brk, idx) => ({ ...brk, _idx: idx }))
                      .sort((a, b) => (a.year ?? 0) - (b.year ?? 0))
                      .map((brk) => {
                        const idx = brk._idx;
                        return (
                          <div key={idx} className="break-item">
                            <div className="break-item-header">
                              <span className="break-item-label">Break {formData.breaks
                                .map((b, i) => ({ ...b, _i: i }))
                                .sort((a, b) => (a.year ?? 0) - (b.year ?? 0))
                                .findIndex((b) => b._i === idx) + 1}</span>
                              <button
                                type="button"
                                className="break-remove"
                                onClick={() => {
                                  const nextBreaks = formData.breaks.filter((_, i) => i !== idx);
                                  handleChange("breaks", nextBreaks);
                                  commitDraft({ ...formData, breaks: nextBreaks });
                                }}
                                aria-label={t("rightPanel.removeBreak", "Remove break")}
                              >
                                ×
                              </button>
                            </div>
                            <div className="break-field">
                              <label>{t("fields.dateLower", "date")}</label>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={brk.yearInput ?? formatYearForInput(brk.year)}
                                onChange={(e) => {
                                  const nextBreaks = [...formData.breaks];
                                  nextBreaks[idx] = { ...nextBreaks[idx], yearInput: e.target.value };
                                  handleChange("breaks", nextBreaks);
                                }}
                                onBlur={(e) => {
                                  const parsed = parseTimelineInput(e.target.value);
                                  if (parsed.value !== null) {
                                    const nextBreaks = [...formData.breaks];
                                    nextBreaks[idx] = { ...nextBreaks[idx], year: parsed.value, yearInput: undefined };
                                    handleChange("breaks", nextBreaks);
                                    commitDraft({ ...formData, breaks: nextBreaks });
                                  }
                                }}
                                maxLength={20}
                              />
                            </div>
                            <div className="break-field">
                              <label>{t("fields.labelLower", "label")}</label>
                              <input
                                type="text"
                                value={brk.label ?? ""}
                                onChange={(e) => {
                                  const nextBreaks = [...formData.breaks];
                                  nextBreaks[idx] = { ...nextBreaks[idx], label: e.target.value };
                                  handleChange("breaks", nextBreaks);
                                }}
                                onBlur={() => commitDraft(formData)}
                                maxLength={200}
                              />
                            </div>
                            <div className="break-field">
                              <label>{t("fields.colorLower", "color")}</label>
                              <div className="break-color-wrap">
                                <ColorPicker
                                  value={brk.color || formData.color || "#808080"}
                                  ariaLabel="Pick break color"
                                  onChange={(hex) => {
                                    const nextBreaks = [...formData.breaks];
                                    nextBreaks[idx] = { ...nextBreaks[idx], color: hex };
                                    handleChange("breaks", nextBreaks);
                                    commitDraft({ ...formData, breaks: nextBreaks.map((b, i) => i === idx ? { ...b, color: hex } : b) });
                                  }}
                                  className="edit-color-picker"
                                />
                                <input
                                  type="text"
                                  value={brk.color || ""}
                                  onChange={(e) => {
                                    const nextBreaks = [...formData.breaks];
                                    nextBreaks[idx] = { ...nextBreaks[idx], color: e.target.value };
                                    handleChange("breaks", nextBreaks);
                                  }}
                                  onBlur={(e) => {
                                    const normalized = normalizeColor(e.target.value);
                                    const nextBreaks = [...formData.breaks];
                                    nextBreaks[idx] = { ...nextBreaks[idx], color: normalized };
                                    handleChange("breaks", nextBreaks);
                                    commitDraft({ ...formData, breaks: nextBreaks.map((b, i) => i === idx ? { ...b, color: normalized } : b) });
                                  }}
                                  className="edit-color-text"
                                  maxLength={7}
                                  placeholder="#000000"
                                />
                              </div>
                            </div>
                            <div className="break-field">
                              <label>{t("fields.sizeLower", "size")}</label>
                              <select
                                className="edit-select"
                                style={{ fontSize: "var(--text-xs)", padding: "3px 20px 3px 6px", minWidth: 0, height: "auto" }}
                                value={brk.size || ""}
                                onChange={(e) => {
                                  const nextBreaks = [...formData.breaks];
                                  const val = e.target.value;
                                  if (val) {
                                    nextBreaks[idx] = { ...nextBreaks[idx], size: val };
                                  } else {
                                    const { size: _, ...rest } = nextBreaks[idx];
                                    nextBreaks[idx] = rest;
                                  }
                                  handleChange("breaks", nextBreaks);
                                  commitDraft({ ...formData, breaks: nextBreaks });
                                }}
                              >
                                <option value="">{t("options.inherit", "Inherit")}</option>
                                <option value="thin">{t("sizes.thin", "Thin")}</option>
                                <option value="normal">{t("sizes.normal", "Normal")}</option>
                                <option value="thick">{t("sizes.thick", "Thick")}</option>
                              </select>
                            </div>
                          </div>
                        );
                      })
                  )}
                  <button
                    type="button"
                    className="btn-add-break"
                    onClick={() => {
                      const existingBreaks = Array.isArray(formData.breaks) ? formData.breaks : [];
                      const allYears = [formData.start, ...existingBreaks.map((b) => b.year).filter((y) => y != null), formData.end];
                      allYears.sort((a, b) => a - b);
                      // Find the largest gap to place the new break
                      let maxGap = 0;
                      let gapStart = formData.start;
                      let gapEnd = formData.end;
                      for (let i = 0; i < allYears.length - 1; i++) {
                        const gap = allYears[i + 1] - allYears[i];
                        if (gap > maxGap) {
                          maxGap = gap;
                          gapStart = allYears[i];
                          gapEnd = allYears[i + 1];
                        }
                      }
                      const newYear = Math.round((gapStart + gapEnd) / 2);
                      const nextBreaks = [...existingBreaks, { year: newYear, label: "", color: formData.color || "#808080" }];
                      handleChange("breaks", nextBreaks);
                      commitDraft({ ...formData, breaks: nextBreaks });
                    }}
                  >
                    + Add Break
                  </button>
                </div>
            )}

            {/* links are an optional property like the rest, only shown once added or set */}
            {isPropVisible("links") && (
              <TimelineLinksSection
                element={formData}
                timelineData={timelineData}
                isEditMode
                readOnly={readOnly}
                onFollowLink={onFollowLink}
                removeButton={renderRemoveProp("links")}
                startAdding={addedProps.includes("links")}
                onCommit={(next) => {
                  setFormData(next);
                  commitDraft(next);
                }}
              />
            )}

            {hiddenProps.length > 0 && (
              <div className="add-property-wrap">
                <button type="button" className="add-property-btn" onClick={() => setIsAddPropOpen((v) => !v)}>
                  + {t("rightPanel.addProperty", "Add property")}
                </button>
                {isAddPropOpen && (
                  <>
                    <div className="note-add-dropdown-backdrop" onClick={() => setIsAddPropOpen(false)} />
                    <div className="add-property-menu">
                      {PROPERTY_GROUPS.map((group) => {
                        const items = hiddenProps.filter((p) => p.group === group);
                        if (items.length === 0) return null;
                        return (
                          <div key={group} className="add-property-group">
                            <div className="add-property-group-label">{propertyGroupLabels[group]}</div>
                            {items.map((p) => (
                              <button
                                key={p.key}
                                type="button"
                                className="span-relation-dropdown-item add-property-item"
                                onClick={() => {
                                  pendingPropFocusRef.current = p.key;
                                  setAddedProps((prev) => [...prev, p.key]);
                                  setIsAddPropOpen(false);
                                }}
                              >
                                <p.icon size={14} className="add-property-item-icon" aria-hidden="true" />
                                {p.label}
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="edit-section-divider" />

            <div className="form-group note-form-group">
              {(!formData.noteFile || showWikiAttach || showSourceAttach) && (
                <div className="attach-row">
                  {!formData.noteFile && (
                    <div className="note-add-dropdown-wrap">
                      <button
                        type="button"
                        className="attach-btn"
                        title={t("rightPanel.attach.noteHint", "Write a markdown note, or link an existing one")}
                        onClick={() => setIsNoteAddOpen(v => !v)}
                      >
                        <FileText size={14} aria-hidden="true" />{t("rightPanel.attach.note", "Note")}
                      </button>
                      {isNoteAddOpen && (
                        <>
                          <div className="note-add-dropdown-backdrop" onClick={() => setIsNoteAddOpen(false)} />
                          <div className="note-add-dropdown">
                            <button type="button" className="note-add-dropdown-item" onClick={() => { setIsNoteAddOpen(false); handleAddNote(); }}>
                              {t("rightPanel.note.create", "Create Note")}
                            </button>
                            <button type="button" className="note-add-dropdown-item" onClick={() => { setIsNoteAddOpen(false); handleAddExistingNote(); }}>
                              {t("rightPanel.note.add", "Add Existing Note")}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                  {showWikiAttach && (
                    <button
                      type="button"
                      className="attach-btn"
                      title={t("wiki.add.subtitle", "Link a MediaWiki article or section")}
                      onClick={() => setIsWikiAdding(true)}
                    >
                      <BookOpen size={14} aria-hidden="true" />{t("rightPanel.attach.wiki", "Wiki")}
                    </button>
                  )}
                  {showSourceAttach && (
                    <button
                      type="button"
                      className="attach-btn"
                      title={t("rightPanel.attach.sourceHint", "Cite a book, article or link")}
                      onClick={() => setIsSourceAdding(true)}
                    >
                      <Link size={14} aria-hidden="true" />{t("rightPanel.attach.sources", "Sources")}
                    </button>
                  )}
                </div>
              )}
              {formData.noteFile && (
                <div className="note-editor-card">
                  <NoteEditor
                    stickyNoteEditorHeader={stickyNoteEditorHeader}
                    ref={noteEditorRef}
                    focusPendingRef={noteFocusPendingRef}
                    key={`${selectedElement?.id}-${formData?.noteFile}`}
                    initialContent={noteInitialContent}
                    isNoteLoading={isNoteLoading}
                    noteExists={noteExists}
                    onSave={handleNoteSave}
                    onUnlink={handleUnlinkNote}
                    onDelete={handleDeleteNote}
                    onPickLocalImage={handlePickLocalImage}
                    resolveImageSrc={resolveNoteImageSrc}
                    label={<span className="rp-note-label rp-note-label-note">{t("noteEditor.label", "Note")}</span>}
                    meta={noteWordCount > 0 ? noteWordCountLabel : null}
                    subheader={noteExists ? <NoteFileName noteFile={formData.noteFile} onRename={handleRenameNote} readOnly={readOnly} /> : null}
                  />
                </div>
              )}
              {useWiki && (formData.wikiUrl || isWikiAdding) && (
                <WikiSection
                  key={`wiki-${selectedElement?.id}`}
                  wikiUrl={formData.wikiUrl}
                  useWiki={useWiki}
                  isEditMode={true}
                  onUrlChange={handleWikiUrlChange}
                  startOpen={!formData.wikiUrl}
                  onCancelAdd={() => setIsWikiAdding(false)}
                />
              )}
              {(hasSources || isSourceAdding) && (
                <SourcesSection
                  key={`sources-${selectedElement?.id}`}
                  sources={formData.sources}
                  sourceLink={formData.sourceLink}
                  isEditMode={true}
                  onSourcesChange={handleSourcesChange}
                  startFormOpen={!hasSources}
                  onCancelAdd={() => setIsSourceAdding(false)}
                />
              )}
            </div>

          </form>
        )}
      </div>

      <div className="rp-action-bar">
          <div className="rp-action-group">
            <button
              className="rp-action-nav"
              type="button"
              disabled={!prevElement}
              onClick={onSelectPrevious}
              title={prevElement ? t("rightPanel.nav.previous", "Previous: {{title}}", { title: prevElement.title }) : t("rightPanel.nav.noPrevious", "No previous element")}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              className="rp-action-nav"
              type="button"
              disabled={!nextElement}
              onClick={onSelectNext}
              title={nextElement ? t("rightPanel.nav.next", "Next: {{title}}", { title: nextElement.title }) : t("rightPanel.nav.noNext", "No next element")}
            >
              <ChevronRight size={15} />
            </button>
          </div>
          {!readOnly && (
            <div className="rp-action-group">
              <button
                className="rp-action-edit"
                type="button"
                onClick={toggleEditMode}
              >
                <span>{isEditMode ? t("common:actions.exit", "Exit") : t("common:actions.edit", "Edit")}</span>
                <span className="rp-action-key">E</span>
              </button>
              <button
                className="rp-action-delete"
                type="button"
                onClick={() => onRequestDelete?.(formData.id)}
                title={t("common:actions.delete", "Delete")}
              >
                <Trash2 size={15} />
              </button>
            </div>
          )}
        </div>
    </div>
  );
}
