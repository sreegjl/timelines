import { ArrowLeft, Plus, X } from "lucide-react";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ROUTE_MODES } from "../utils/mapRoutes";
import { MAP_DATE_FILTERS, getMapDateFilter } from "../utils/mapMarkers";
import { parseTimelineInput, snapToMonthGrid, formatDateForInput, formatYearForInput } from "../utils/dateUtils";
import { DETAIL_MIN, DETAIL_MID, DETAIL_MAX, TICK_DENSITY_MIN, TICK_DENSITY_MID, TICK_DENSITY_MAX, clamp, detailToSlider, sliderToDetail, tickDensityToSlider, sliderToTickDensity } from "../utils/sliderUtils";
import { sanitizeTitle, loadScaleSections, validateScaleSection } from "../utils/validation";
import { migrateYearValue } from "../utils/yearNumbering";
import { validationMessage } from "../i18n/validationMessages";
import { themeOptionLabel } from "../utils/themeLoader";
import { DEFAULT_APPROX_LABEL } from "../utils/timelineUtils";
import useEscapeKey from "../hooks/useEscapeKey";
import { modifierKeyNames } from "../utils/keybinds";
import "../styles/07-modals-menus.css";

const MAP_MARKER_OPTIONS = [
  { value: "pin", label: "Pin" },
  { value: "circle", label: "Circle" },
  { value: "square", label: "Square" },
  { value: "diamond", label: "Diamond" },
  { value: "triangle", label: "Triangle" },
];
const DEFAULT_EVENT_MARKER = "pin";
const DEFAULT_SPAN_MARKER = "circle";
const DEFAULT_ERA_MARKER = "diamond";

export default function SettingsModal({
  isOpen,
  onClose,
  onOpenAppSettings,
  isCovered = false,
  timelineData,
  onUpdateTimeline,
  renameErrorMessage = "",
  onClearRenameError,
  themeKey,
  defaultThemeKey,
  themes,
  fonts,
  onThemeChange,
  oldFormatThemeCount = 0,
  onMigrateOldThemes,
  layoutOptions = [],
}) {
  const { t } = useTranslation("settings");
  // Listed statically so i18next-parser sees every marker key.
  const dateFilterLabels = useMemo(() => ({
    all: t("maps.dateFilter.all", "All elements"),
    active: t("maps.dateFilter.active", "Active at the date"),
    upTo: t("maps.dateFilter.upTo", "Up to the date"),
  }), [t]);
  const routeLabels = useMemo(() => ({
    off: t("maps.routes.off", "Off"),
    span: t("maps.routes.span", "By parent span"),
    lineage: t("maps.routes.lineage", "By lineage (extends, branches, merges)"),
    tag: t("maps.routes.tag", "By tag"),
    group: t("maps.routes.group", "By group"),
    all: t("maps.routes.all", "Everything, in order"),
  }), [t]);
  const markerLabels = useMemo(() => ({
    pin: t("maps.markers.pin", "Pin"),
    circle: t("maps.markers.circle", "Circle"),
    square: t("maps.markers.square", "Square"),
    diamond: t("maps.markers.diamond", "Diamond"),
    triangle: t("maps.markers.triangle", "Triangle"),
  }), [t]);
  // Validation stores codes, not text, so the debounced save effect never depends on t.
  const validationMessages = useMemo(() => ({
    nameRequired: t("errors.nameRequired", "Timeline name is required."),
    nameAlphanumeric: t("errors.nameAlphanumeric", "Timeline name must include at least one letter or number."),
    startInvalid: t("errors.startInvalid", "Start point must be a number or MM/DD/YYYY."),
    endInvalid: t("errors.endInvalid", "End point must be a number or MM/DD/YYYY."),
    startAfterEnd: t("errors.startAfterEnd", "Start point must be less than end point."),
  }), [t]);
  const [title, setTitle] = useState("");
  // Title drives the filename on disk, so it only commits on blur/Enter/close, not per keystroke
  const [committedTitle, setCommittedTitle] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [detailLevel, setDetailLevel] = useState(1);
  const [detailSlider, setDetailSlider] = useState(50);
  const [showDetailTooltip, setShowDetailTooltip] = useState(false);
  const [detailTooltipLeft, setDetailTooltipLeft] = useState(0);
  const [tickDensity, setTickDensity] = useState(1);
  const [tickDensitySlider, setTickDensitySlider] = useState(50);
  const [showTickDensityTooltip, setShowTickDensityTooltip] = useState(false);
  const [tickDensityTooltipLeft, setTickDensityTooltipLeft] = useState(0);
  const [layout, setLayout] = useState("Horizontal");
  const [theme, setTheme] = useState(defaultThemeKey || "");
  const [fontFamily, setFontFamily] = useState("default");
  const [useCalendar, setUseCalendar] = useState(false);
  const [dateFormat, setDateFormat] = useState("MDY");
  const [timeFormat, setTimeFormat] = useState("12");
  const [scaleSections, setScaleSections] = useState([]);
  const [scaleType, setScaleType] = useState("default");
  const [logScaleFactor, setLogScaleFactor] = useState(10);
  const [negID, setNegID] = useState("");
  const [posID, setPosID] = useState("");
  const [negIDPrefix, setNegIDPrefix] = useState(false);
  const [posIDPrefix, setPosIDPrefix] = useState(false);
  const [noYearZero, setNoYearZero] = useState(false);
  const [approxID, setApproxID] = useState("");
  const [durationUnit, setDurationUnit] = useState("");
  const [branchOrdering, setBranchOrdering] = useState("later-first");
  const [fixedEventHeight, setFixedEventHeight] = useState(false);
  const [eventWidth, setEventWidth] = useState(150);
  const [eventFontSize, setEventFontSize] = useState(10);
  const [thinConnectors, setThinConnectors] = useState(false);
  const [spanLabelsOutside, setSpanLabelsOutside] = useState(false);
  const [curvedConnections, setCurvedConnections] = useState(false);
  const [hideSpanConnectors, setHideSpanConnectors] = useState(false);
  const [eventLinesToGroupBottom, setEventLinesToGroupBottom] = useState(false);
  const [hideDecimals, setHideDecimals] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [showTodayLine, setShowTodayLine] = useState(false);
  const [showDurations, setShowDurations] = useState(false);
  const [showElapsed, setShowElapsed] = useState(false);
  const [spanColorEvents, setSpanColorEvents] = useState(false);
  const [disableGroups, setDisableGroups] = useState(false);
  const [panelGroupMode, setPanelGroupMode] = useState("default");
  const [nestEraSubGroups, setNestEraSubGroups] = useState(false);
  const [autoHideEmptyGroups, setAutoHideEmptyGroups] = useState(false);
  const [showPopularTags, setShowPopularTags] = useState(true);
  const [keepSelection, setKeepSelection] = useState(false);
  const [useSecondaryBg, setUseSecondaryBg] = useState(false);
  const [useWiki, setUseWikipedia] = useState(false);
  const [useSpreadsheet, setUseSpreadsheet] = useState(false);
  const [useMaps, setUseMaps] = useState(false);
  const [mapTileUrl, setMapTileUrl] = useState("");
  const [mapDateFilter, setMapDateFilter] = useState("all");
  const [mapEventMarker, setMapEventMarker] = useState(DEFAULT_EVENT_MARKER);
  const [mapSpanMarker, setMapSpanMarker] = useState(DEFAULT_SPAN_MARKER);
  const [mapEraMarker, setMapEraMarker] = useState(DEFAULT_ERA_MARKER);
  const [mapRoutes, setMapRoutes] = useState("off");
  const [mapHideRouteArrows, setMapHideRouteArrows] = useState(false);
  const [mapShowProperties, setMapShowProperties] = useState(false);
  const [mapGlobeHideFarSide, setMapGlobeHideFarSide] = useState(false);
  const [mapGlobeHideGlow, setMapGlobeHideGlow] = useState(false);
  const [mapGlobeStars, setMapGlobeStars] = useState(false);
  const [settingsSection, setSettingsSection] = useState("general");
  const [isInitialized, setIsInitialized] = useState(false);
  const [validationErrors, setValidationErrors] = useState([]);
  const [scaleSectionErrors, setScaleSectionErrors] = useState([]);
  const [themeMigrationStatus, setThemeMigrationStatus] = useState(null); // null | 'migrating' | { count }
  const saveTimeoutRef = useRef(null);
  const detailSliderRef = useRef(null);
  const tickDensitySliderRef = useRef(null);
  const titleInputRef = useRef(null);
  const lastFilePathRef = useRef(null);
  const backdropPointerDownRef = useRef(false);
  const onUpdateTimelineRef = useRef(onUpdateTimeline);
  // Baseline snapshot taken when the modal opens; saves diff against it.
  const optionBaselineRef = useRef(null);

  const collectOptionSettings = () => ({
    detailLevel: Number(detailLevel),
    tickDensity: Number(tickDensity) !== 1 ? Number(tickDensity) : undefined,
    negID,
    posID,
    negIDPrefix: negIDPrefix || undefined,
    posIDPrefix: posIDPrefix || undefined,
    noYearZero: noYearZero || undefined,
    approxID,
    durationUnit,
    theme,
    font: fontFamily,
    useCalendar: useCalendar || undefined,
    dateFormat: dateFormat !== "MDY" ? dateFormat : undefined,
    timeFormat: timeFormat !== (dateFormat === "ISO" ? "24" : "12") ? timeFormat : undefined,
    scaleType: scaleType !== "default" ? scaleType : undefined,
    logScaleFactor: scaleType === "logarithmic" ? logScaleFactor : undefined,
    layout,
    branchOrdering,
    fixedEventHeight,
    eventWidth,
    eventFontSize,
    thinConnectors,
    spanLabelsOutside,
    curvedConnections,
    hideSpanConnectors,
    eventLinesToGroupBottom,
    hideDecimals,
    showGrid,
    showTodayLine,
    showDurations,
    showElapsed,
    spanColorEvents,
    disableGroups,
    panelGroupMode,
    nestEraSubGroups,
    autoHideEmptyGroups,
    showPopularTags,
    keepSelection,
    useSecondaryBg,
    useWiki,
    useSpreadsheet,
    useMaps,
    mapTileUrl,
    mapDateFilter: mapDateFilter === "upTo" ? "upTo" : undefined,
    mapLimitToViewportYear: mapDateFilter === "active" || undefined,
    mapEventMarker,
    mapSpanMarker,
    mapEraMarker,
    mapRoutes: mapRoutes !== "off" ? mapRoutes : undefined,
    mapHideRouteArrows: mapHideRouteArrows || undefined,
    mapShowProperties: mapShowProperties || undefined,
    mapGlobeHideFarSide: mapGlobeHideFarSide || undefined,
    mapGlobeHideGlow: mapGlobeHideGlow || undefined,
    mapGlobeStars: mapGlobeStars || undefined,
    __scaleKey: JSON.stringify(scaleSections),
  });

  // Convert editable scale sections (strings) to numeric for saving
  const saveScaleSections = (editable = []) => {
    const out = [];
    const errors = [];
    editable.forEach((item, index) => {
      const error = validateScaleSection(item, noYearZero);
      errors[index] = error;

      if (error) return;
      const startRaw = item?.start?.trim() || "";
      const endRaw = item?.end?.trim() || "";
      if (!startRaw || !endRaw) return;

      const parsedStart = parseTimelineInput(startRaw, undefined, noYearZero);
      const parsedEnd = parseTimelineInput(endRaw, undefined, noYearZero);

      const startVal = parsedStart.value;
      const endVal = parsedEnd.value;
      const scale = Math.max(0, Math.min(2, Number(item?.scale) || 0));

      const ordered = startVal < endVal
        ? { start: startVal, end: endVal, scale }
        : { start: endVal, end: startVal, scale };
      out.push({ ...ordered, showBreak: item?.showBreak !== false });
    });
    setScaleSectionErrors(errors);
    return out;
  };

  const handleMigrateOldThemes = async () => {
    if (!onMigrateOldThemes) return;
    setThemeMigrationStatus("migrating");
    const count = await onMigrateOldThemes();
    setThemeMigrationStatus({ count });
    setTimeout(() => setThemeMigrationStatus(null), 3000);
  };

  const addScaleSection = () => {
    setScaleSections([...scaleSections, { start: "", end: "", scale: "0", showBreak: true }]);
    setScaleSectionErrors((prev) => [...prev, null]);
  };

  const removeScaleSection = (index) => {
    setScaleSections(scaleSections.filter((_, i) => i !== index));
    setScaleSectionErrors((prev) => prev.filter((_, i) => i !== index));
  };

  // Mirrors the stored migration so each field keeps its text; only year 0 becomes 1 BCE
  const handleNoYearZeroChange = (next) => {
    const retype = (text) => {
      const parsed = parseTimelineInput(text, undefined, noYearZero);
      return parsed.label || !Number.isFinite(parsed.value) ? text : formatYearForInput(migrateYearValue(parsed.value, next), next);
    };
    setStart(retype(start));
    setEnd(retype(end));
    setScaleSections(scaleSections.map((s) => ({ ...s, start: retype(s.start), end: retype(s.end) })));
    setNoYearZero(next);
  };

  const updateScaleSection = (index, field, value) => {
    const next = scaleSections.map((s, i) => (i === index ? { ...s, [field]: value } : s));
    setScaleSections(next);
    setScaleSectionErrors((prev) => {
      const nextErrors = [...prev];
      nextErrors[index] = validateScaleSection(next[index], noYearZero);
      return nextErrors;
    });
  };

  const updateDetailTooltipPosition = useCallback(() => {
    const sliderEl = detailSliderRef.current;
    if (!sliderEl) return;
    const sliderWidth = sliderEl.getBoundingClientRect().width;
    const thumbSize = 20;
    const left = (detailSlider / 100) * (sliderWidth - thumbSize) + thumbSize / 2;
    setDetailTooltipLeft(left);
  }, [detailSlider]);

  const updateTickDensityTooltipPosition = useCallback(() => {
    const sliderEl = tickDensitySliderRef.current;
    if (!sliderEl) return;
    const sliderWidth = sliderEl.getBoundingClientRect().width;
    const thumbSize = 20;
    const left = (tickDensitySlider / 100) * (sliderWidth - thumbSize) + thumbSize / 2;
    setTickDensityTooltipLeft(left);
  }, [tickDensitySlider]);

  const commitTitle = useCallback(() => {
    setCommittedTitle((prev) => (title.trim() && sanitizeTitle(title) ? title : prev));
  }, [title]);

  const handleClose = useCallback(() => {
    commitTitle();
    onClose();
  }, [commitTitle, onClose]);

  useEffect(() => {
    onUpdateTimelineRef.current = onUpdateTimeline;
  }, [onUpdateTimeline]);

  useEscapeKey(isOpen && !isCovered, handleClose);

  useEffect(() => {
    updateDetailTooltipPosition();
    window.addEventListener("resize", updateDetailTooltipPosition);
    return () => window.removeEventListener("resize", updateDetailTooltipPosition);
  }, [updateDetailTooltipPosition]);

  useEffect(() => {
    if (timelineData?.file) {
      const currentPath = timelineData.path || timelineData.file.id || timelineData.file.title;
      const isNewFile = lastFilePathRef.current !== currentPath;

      if (!isNewFile) {
        setPanelGroupMode(timelineData.file.panelGroupMode || (timelineData.file.useEraGroupsInPanel ? "eras" : "default"));
        setNestEraSubGroups(Boolean(timelineData.file.nestEraSubGroups));
      } else {
        setTitle(timelineData.file.title || "");
        setCommittedTitle(timelineData.file.title || "");
        const fileNoYearZero = timelineData.file.noYearZero === true;
        setStart(formatDateForInput(timelineData.file.startLabel) || formatYearForInput(timelineData.file.start, fileNoYearZero));
        setEnd(formatDateForInput(timelineData.file.endLabel) || formatYearForInput(timelineData.file.end, fileNoYearZero));
        const rawDetail = Number(timelineData.file.detailLevel);
        const nextDetailLevel = Number.isFinite(rawDetail) ? rawDetail : 1;
        const clampedDetail = clamp(nextDetailLevel, DETAIL_MIN, DETAIL_MAX);
        setDetailLevel(clampedDetail);
        setDetailSlider(detailToSlider(clampedDetail));
        const rawDensity = Number(timelineData.file.tickDensity);
        const nextDensity = Number.isFinite(rawDensity) && rawDensity > 0 ? rawDensity : 1;
        const clampedDensity = clamp(nextDensity, TICK_DENSITY_MIN, TICK_DENSITY_MAX);
        setTickDensity(clampedDensity);
        setTickDensitySlider(tickDensityToSlider(clampedDensity));
        setTheme(timelineData.file.theme || defaultThemeKey || "");
        setFontFamily(timelineData.file.font || "default");
        setLayout(timelineData.file.layout || "Horizontal");
        setUseCalendar(Boolean(timelineData.file.useCalendar ?? timelineData.file.useDays ?? timelineData.file.useMonths));
        setDateFormat(timelineData.file.dateFormat || "MDY");
        setTimeFormat(timelineData.file.timeFormat || (timelineData.file.dateFormat === "ISO" ? "24" : "12"));
        setScaleSections(loadScaleSections(timelineData.file.scaleSections, timelineData.file.breaks, fileNoYearZero));
        setScaleType(timelineData.file.scaleType || "default");
        setLogScaleFactor(Number.isFinite(Number(timelineData.file.logScaleFactor)) && Number(timelineData.file.logScaleFactor) >= 1 ? Number(timelineData.file.logScaleFactor) : 10);
        setNegID(timelineData.file.negID || "");
        setPosID(timelineData.file.posID || "");
        setNegIDPrefix(timelineData.file.negIDPrefix === true);
        setPosIDPrefix(timelineData.file.posIDPrefix === true);
        setNoYearZero(fileNoYearZero);
        setApproxID(timelineData.file.approxID || "");
        setDurationUnit(timelineData.file.durationUnit || "");
        setBranchOrdering(timelineData.file.branchOrdering || "later-first");
        setFixedEventHeight(Boolean(timelineData.file.fixedEventHeight));
        let rawWidth = timelineData.file.eventWidth;
        let rawFontSize = timelineData.file.eventFontSize;
        if (rawWidth == null && timelineData.file.compactEvents) { rawWidth = 130; rawFontSize = 7; }
        setEventWidth(rawWidth ?? 150);
        setEventFontSize(rawFontSize ?? 10);
        setThinConnectors(Boolean(timelineData.file.thinConnectors));
        setSpanLabelsOutside(Boolean(timelineData.file.spanLabelsOutside));
        setCurvedConnections(Boolean(timelineData.file.curvedConnections));
        setHideSpanConnectors(Boolean(timelineData.file.hideSpanConnectors));
        setEventLinesToGroupBottom(Boolean(timelineData.file.eventLinesToGroupBottom));
        setHideDecimals(Boolean(timelineData.file.hideDecimals));
        setShowGrid(Boolean(timelineData.file.showGrid));
        setShowTodayLine(Boolean(timelineData.file.showTodayLine));
        setShowDurations(Boolean(timelineData.file.showDurations));
        setShowElapsed(Boolean(timelineData.file.showElapsed));
        setSpanColorEvents(Boolean(timelineData.file.spanColorEvents));
        setDisableGroups(Boolean(timelineData.file.disableGroups));
        setPanelGroupMode(timelineData.file.panelGroupMode || (timelineData.file.useEraGroupsInPanel ? "eras" : "default"));
        setNestEraSubGroups(Boolean(timelineData.file.nestEraSubGroups));
        setAutoHideEmptyGroups(Boolean(timelineData.file.autoHideEmptyGroups));
        setShowPopularTags(timelineData.file.showPopularTags !== false);
        setKeepSelection(Boolean(timelineData.file.keepSelection));
        setUseSecondaryBg(Boolean(timelineData.file.useSecondaryBg));
        setUseWikipedia(Boolean(timelineData.file.useWiki));
        setUseSpreadsheet(Boolean(timelineData.file.useSpreadsheet));
        setUseMaps(Boolean(timelineData.file.useMaps));
        setMapTileUrl(timelineData.file.mapTileUrl || "");
        setMapDateFilter(getMapDateFilter(timelineData.file));
        setMapEventMarker(timelineData.file.mapEventMarker || DEFAULT_EVENT_MARKER);
        setMapSpanMarker(timelineData.file.mapSpanMarker || DEFAULT_SPAN_MARKER);
        setMapEraMarker(timelineData.file.mapEraMarker || DEFAULT_ERA_MARKER);
        setMapRoutes(timelineData.file.mapRoutes || "off");
        setMapHideRouteArrows(timelineData.file.mapHideRouteArrows === true);
        setMapShowProperties(timelineData.file.mapShowProperties === true);
        setMapGlobeHideFarSide(timelineData.file.mapGlobeHideFarSide === true);
        setMapGlobeHideGlow(timelineData.file.mapGlobeHideGlow === true);
        setMapGlobeStars(timelineData.file.mapGlobeStars === true);
        setValidationErrors([]);
        setScaleSectionErrors([]);
        lastFilePathRef.current = currentPath;
        setIsInitialized(true);
      }
    }
  }, [timelineData, defaultThemeKey]);

  useEffect(() => {
    if (!renameErrorMessage || !timelineData?.file) return;
    const restoredTitle = timelineData.file.title || "";
    setTitle(restoredTitle);
    setCommittedTitle(restoredTitle);
    const timeoutId = window.setTimeout(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [renameErrorMessage, timelineData]);

  useEffect(() => {
    if (!layoutOptions.some((option) => option.value === layout)) {
      setLayout("Horizontal");
    }
  }, [layoutOptions, layout]);

  useEffect(() => {
    if (isOpen && isInitialized) {
      optionBaselineRef.current = collectOptionSettings();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isInitialized]);

  // Debounced auto-save whenever values change (but not on initial load)
  useEffect(() => {
    if (!isOpen || !isInitialized) return;

    // Clear existing timeout
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    // Set new timeout to save after 300ms of no changes
    saveTimeoutRef.current = setTimeout(() => {
      const parsedStart = parseTimelineInput(start, undefined, noYearZero);
      const parsedEnd = parseTimelineInput(end, undefined, noYearZero);
      const errors = [];

      if (!title.trim()) {
        errors.push("nameRequired");
      } else if (!sanitizeTitle(title)) {
        errors.push("nameAlphanumeric");
      }

      if (!Number.isFinite(parsedStart.value)) {
        errors.push("startInvalid");
      }
      if (!Number.isFinite(parsedEnd.value)) {
        errors.push("endInvalid");
      }
      if (
        Number.isFinite(parsedStart.value) &&
        Number.isFinite(parsedEnd.value) &&
        parsedStart.value >= parsedEnd.value
      ) {
        errors.push("startAfterEnd");
      }

      if (errors.length > 0) {
        setValidationErrors(errors);
        return;
      }

      setValidationErrors([]);

      const startValue =
        useCalendar && parsedStart.precision !== "day"
          ? snapToMonthGrid(parsedStart.value)
          : parsedStart.value;
      const endValue =
        useCalendar && parsedEnd.precision !== "day"
          ? snapToMonthGrid(parsedEnd.value)
          : parsedEnd.value;
      const parsedScaleSections = saveScaleSections(scaleSections);
      if (onUpdateTimelineRef.current) {
        // Core fields (rename/parsing) are always sent; the rest only when changed.
        const patch = {
          title: committedTitle,
          start: startValue,
          end: endValue,
          startLabel: parsedStart.label,
          endLabel: parsedEnd.label,
        };
        const current = collectOptionSettings();
        const baseline = optionBaselineRef.current || {};
        for (const key of Object.keys(current)) {
          if (key === "__scaleKey") continue;
          if (!Object.is(current[key], baseline[key])) patch[key] = current[key];
        }
        if (current.__scaleKey !== baseline.__scaleKey) patch.scaleSections = parsedScaleSections;
        onUpdateTimelineRef.current(patch);
        optionBaselineRef.current = current;
      }
    }, 300);

    // Cleanup timeout on unmount
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [
    title,
    committedTitle,
    start,
    end,
    detailLevel,
    tickDensity,
    negID,
    posID,
    negIDPrefix,
    posIDPrefix,
    noYearZero,
    approxID,
    durationUnit,
    theme,
    fontFamily,
    useCalendar,
    dateFormat,
    timeFormat,
    layout,
    scaleSections,
    scaleType,
    logScaleFactor,
    branchOrdering,
    fixedEventHeight,
    eventWidth,
    eventFontSize,
    thinConnectors,
    spanLabelsOutside,
    curvedConnections,
    hideSpanConnectors,
    eventLinesToGroupBottom,
    hideDecimals,
    showGrid,
    showTodayLine,
    showDurations,
    showElapsed,
    spanColorEvents,
    disableGroups,
    panelGroupMode,
    nestEraSubGroups,
    autoHideEmptyGroups,
    showPopularTags,
    keepSelection,
    useSecondaryBg,
    useWiki,
    useSpreadsheet,
    useMaps,
    mapTileUrl,
    mapDateFilter,
    mapEventMarker,
    mapSpanMarker,
    mapEraMarker,
    mapRoutes,
    mapHideRouteArrows,
    mapShowProperties,
    mapGlobeHideFarSide,
    mapGlobeHideGlow,
    mapGlobeStars,
    isInitialized,
    isOpen,
  ]);

  if (!isOpen) return null;

  const eventSizeSuffix = eventWidth === 150 ? "" : t("appearance.defaultValueSuffix", " · default: {{value}}", { value: 150 });
  const eventFontSizeSuffix = eventFontSize === 10 ? "" : t("appearance.defaultValueSuffix", " · default: {{value}}", { value: 10 });

  const fontNames = Array.from(
    new Set(
      (fonts || [])
        .map((font) => font?.name?.trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  const fontOptions = [
    { value: "default", label: t("appearance.font.default", "Default (App Font)") },
    { value: "Inter", label: "Inter" },
    ...fontNames.map((name) => ({ value: name, label: name })),
  ];

  if (fontFamily && !fontOptions.some((option) => option.value === fontFamily)) {
    fontOptions.unshift({
      value: fontFamily,
      label: `${fontFamily} (Missing)`,
    });
  }

  const handleBackdropMouseDown = (e) => {
    backdropPointerDownRef.current = e.target === e.currentTarget;
  };

  const handleBackdropMouseUp = (e) => {
    if (backdropPointerDownRef.current && e.target === e.currentTarget) {
      handleClose();
    }
    backdropPointerDownRef.current = false;
  };

  return (
    <div
      className={`settings-backdrop${isCovered ? " is-covered" : ""}`}
      onMouseDown={handleBackdropMouseDown}
      onMouseUp={handleBackdropMouseUp}
    >
      <div className="settings-modal">
        <div className="settings-header">
          <button
            className="settings-back-button"
            onClick={handleClose}
            aria-label={t("close", "Close settings")}
          >
            <ArrowLeft size={20} strokeWidth={2} />
          </button>
          <h2 className="settings-title">{t("title", "SETTINGS")}</h2>
        </div>

        {(renameErrorMessage || validationErrors.length > 0) && (
          <div className="settings-errors">
            {renameErrorMessage && (
              <div className="settings-error">
                {renameErrorMessage}
              </div>
            )}
            {validationErrors.map((error, index) => (
              <div key={index} className="settings-error">
                {validationMessages[error] || error}
              </div>
            ))}
          </div>
        )}

        <div className="settings-layout">
          <div className="settings-sidebar">
            <button
              type="button"
              className={`settings-sidebar-item${settingsSection === "general" ? " is-active" : ""}`}
              onClick={() => setSettingsSection("general")}
            >
              {t("sections.general", "General")}
            </button>
            <button
              type="button"
              className={`settings-sidebar-item${settingsSection === "appearance" ? " is-active" : ""}`}
              onClick={() => setSettingsSection("appearance")}
            >
              {t("sections.appearance", "Appearance")}
            </button>
            <button
              type="button"
              className={`settings-sidebar-item${settingsSection === "dates" ? " is-active" : ""}`}
              onClick={() => setSettingsSection("dates")}
            >
              {t("sections.dates", "Dates")}
            </button>
            <button
              type="button"
              className={`settings-sidebar-item${settingsSection === "advanced" ? " is-active" : ""}`}
              onClick={() => setSettingsSection("advanced")}
            >
              {t("sections.advanced", "Advanced")}
            </button>
            {useMaps && (
              <button
                type="button"
                className={`settings-sidebar-item${settingsSection === "maps" ? " is-active" : ""}`}
                onClick={() => setSettingsSection("maps")}
              >
                {t("sections.maps", "Maps")}
              </button>
            )}
          </div>

          <div className="settings-content">
          {settingsSection === "general" && (
            <>
            <div className="settings-row">
              <div className="settings-row-left">
                <div className="settings-row-label">{t("appSettings.label", "App Settings")}</div>
                <div className="settings-row-description">
                  {t("appSettings.description", "Open global settings for themes and files.")}
                </div>
              </div>
              <div className="settings-row-right">
                <button
                  type="button"
                  className="settings-folder-button"
                  onClick={onOpenAppSettings}
                >
                  {t("appSettings.open", "Open App Settings")}
                </button>
              </div>
            </div>
            {/* Timeline Name */}
            <div className="settings-row">
            <div className="settings-row-left">
              <div className="settings-row-label">{t("general.name.label", "Timeline Name")}</div>
              <div className="settings-row-description">{t("general.name.description", "Your file will be saved as: {{filename}}.timeline", { filename: sanitizeTitle(title) || "untitled" })}</div>
            </div>
            <div className="settings-row-right">
              <input
                ref={titleInputRef}
                type="text"
                className="settings-input"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (renameErrorMessage) onClearRenameError?.();
                  if (validationErrors.length) setValidationErrors([]);
                }}
                onBlur={commitTitle}
                onKeyDown={(e) => { if (e.key === "Enter") commitTitle(); }}
                placeholder={t("general.name.placeholder", "Enter timeline name")}
                maxLength={100}
              />
            </div>
          </div>

          {/* Start Point */}
          <div className="settings-row no-border-bottom">
            <div className="settings-row-left">
              <div className="settings-row-label">{t("general.start.label", "Start Point")}</div>
              <div className="settings-row-description">{t("general.start.description", "The first year/date shown on the timeline.")}</div>
            </div>
            <div className="settings-row-right">
              <input
                type="text"
                inputMode="numeric"
                className="settings-input settings-input-small"
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  if (validationErrors.length) setValidationErrors([]);
                }}
                maxLength={20}
              />
            </div>
          </div>

          {/* End Point */}
          <div className="settings-row">
            <div className="settings-row-left">
              <div className="settings-row-label">{t("general.end.label", "End Point")}</div>
              <div className="settings-row-description">{t("general.end.description", "The last year/date shown on the timeline.")}</div>
            </div>
            <div className="settings-row-right">
              <input
                type="text"
                inputMode="numeric"
                className="settings-input settings-input-small"
                value={end}
                onChange={(e) => {
                  setEnd(e.target.value);
                  if (validationErrors.length) setValidationErrors([]);
                }}
                maxLength={20}
              />
            </div>
          </div>

          {/* Timeline Length */}
          <div className="settings-row">
            <div className="settings-row-left">
              <div className="settings-row-label">{t("general.length.label", "Timeline Length")}</div>
              <div className="settings-row-description">{t("general.length.description", "Higher values can fit more events with less overlap. {{alt}}+Scroll on the timeline changes it too, and App Settings > Hotkeys can move that to {{mod}}+Scroll.", modifierKeyNames())}</div>
            </div>
            <div className="settings-row-right">
              <div className="settings-slider-wrap">
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  className="settings-slider"
                  value={detailSlider}
                  ref={detailSliderRef}
                  onChange={(e) => {
                    const nextPosition = Number(e.target.value);
                    const rawDetail = sliderToDetail(nextPosition);
                    const snappedDetail = Number((Math.round(rawDetail * 10) / 10).toFixed(1));
                    setDetailLevel(snappedDetail);
                    setDetailSlider(detailToSlider(snappedDetail));
                  }}
                  onMouseEnter={() => {
                    updateDetailTooltipPosition();
                    setShowDetailTooltip(true);
                  }}
                  onMouseLeave={() => setShowDetailTooltip(false)}
                  onMouseDown={() => {
                    updateDetailTooltipPosition();
                    setShowDetailTooltip(true);
                  }}
                  onMouseUp={() => setShowDetailTooltip(false)}
                  onFocus={() => {
                    updateDetailTooltipPosition();
                    setShowDetailTooltip(true);
                  }}
                />
                {showDetailTooltip && (
                  <div
                    className="settings-slider-tooltip"
                    style={{ left: detailTooltipLeft }}
                  >
                    {detailLevel}x
                  </div>
                )}
                <div className="settings-slider-labels">
                  <span className="settings-slider-label settings-slider-label-min">{DETAIL_MIN}</span>
                  <span className="settings-slider-label settings-slider-label-mid">{DETAIL_MID}</span>
                  <span className="settings-slider-label settings-slider-label-max">{DETAIL_MAX}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Tick Density */}
          <div className="settings-row">
            <div className="settings-row-left">
              <div className="settings-row-label">{t("general.tickDensity.label", "Tick Density")}</div>
              <div className="settings-row-description">{t("general.tickDensity.description", "Control how many tick marks appear on the timeline axis.")}</div>
            </div>
            <div className="settings-row-right">
              <div className="settings-slider-wrap">
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  className="settings-slider"
                  value={tickDensitySlider}
                  ref={tickDensitySliderRef}
                  onChange={(e) => {
                    const nextPosition = Number(e.target.value);
                    const rawDensity = sliderToTickDensity(nextPosition);
                    const snappedDensity = Number((Math.round(rawDensity * 10) / 10).toFixed(1));
                    setTickDensity(snappedDensity);
                    setTickDensitySlider(tickDensityToSlider(snappedDensity));
                  }}
                  onMouseEnter={() => {
                    updateTickDensityTooltipPosition();
                    setShowTickDensityTooltip(true);
                  }}
                  onMouseLeave={() => setShowTickDensityTooltip(false)}
                  onMouseDown={() => {
                    updateTickDensityTooltipPosition();
                    setShowTickDensityTooltip(true);
                  }}
                  onMouseUp={() => setShowTickDensityTooltip(false)}
                  onFocus={() => {
                    updateTickDensityTooltipPosition();
                    setShowTickDensityTooltip(true);
                  }}
                />
                {showTickDensityTooltip && (
                  <div
                    className="settings-slider-tooltip"
                    style={{ left: tickDensityTooltipLeft }}
                  >
                    {tickDensity}x
                  </div>
                )}
                <div className="settings-slider-labels">
                  <span className="settings-slider-label settings-slider-label-min">{TICK_DENSITY_MIN}</span>
                  <span className="settings-slider-label settings-slider-label-mid">{TICK_DENSITY_MID}</span>
                  <span className="settings-slider-label settings-slider-label-max">{TICK_DENSITY_MAX}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Scale Type */}
          <div className="settings-row">
            <div className="settings-row-left">
              <div className="settings-row-label">{t("general.scaleType.label", "Scale Type")}</div>
              <div className="settings-row-description">{t("general.scaleType.description", "How time is distributed along the timeline axis.")}</div>
            </div>
            <div className="settings-row-right">
              <select
                className="settings-select"
                value={scaleType}
                onChange={(e) => setScaleType(e.target.value)}
              >
                <option value="default">{t("general.scaleType.default", "Default")}</option>
                <option value="logarithmic">{t("general.scaleType.logarithmic", "Logarithmic Scaling")}</option>
              </select>
            </div>
          </div>

          {/* Log Scale Factor — only in logarithmic mode */}
          {scaleType === "logarithmic" && (
            <div className="settings-row">
              <div className="settings-row-left">
                <div className="settings-row-label">{t("general.logScale.label", "Log Scale Factor")}</div>
                <div className="settings-row-description">{t("general.logScale.description", "Controls the strength of the logarithmic curve. Higher values compress recent time more.")}</div>
              </div>
              <div className="settings-row-right">
                <input
                  type="number"
                  className="settings-input settings-input-small"
                  value={logScaleFactor}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 1) setLogScaleFactor(v);
                  }}
                  min={1}
                  step={1}
                />
              </div>
            </div>
          )}

          {/* Scale Sections — hidden in logarithmic mode */}
          {scaleType !== "logarithmic" && (
          <div className="settings-row settings-row-scale-sections">
            <div className="settings-row-left">
              <div className="settings-row-label">{t("general.scaleSections.label", "Scale Sections")}</div>
              <div className="settings-row-description">{t("general.scaleSections.description", "Squish or stretch spans of time.")}</div>
            </div>
            <div className="settings-row-right settings-scale-sections-container">
              {scaleSections.map((section, index) => (
                <div key={index} className="settings-scale-section-row-wrap">
                  <div className="settings-scale-section-row">
                    <input
                      type="text"
                      className={`settings-input settings-scale-section-input ${scaleSectionErrors[index] ? 'settings-input-error' : ''}`}
                      value={section.start}
                      onChange={(e) => updateScaleSection(index, "start", e.target.value)}
                      placeholder={t("general.scaleSections.start", "Start")}
                      maxLength={20}
                    />
                    <span className="settings-scale-section-separator">–</span>
                    <input
                      type="text"
                      className={`settings-input settings-scale-section-input ${scaleSectionErrors[index] ? 'settings-input-error' : ''}`}
                      value={section.end}
                      onChange={(e) => updateScaleSection(index, "end", e.target.value)}
                      placeholder={t("general.scaleSections.end", "End")}
                      maxLength={20}
                    />
                    <input
                      type="number"
                      className={`settings-input settings-scale-section-scale ${scaleSectionErrors[index] ? 'settings-input-error' : ''}`}
                      value={section.scale}
                      onChange={(e) => updateScaleSection(index, "scale", e.target.value)}
                      placeholder={t("general.scaleSections.scale", "Scale")}
                      min={0}
                      max={2}
                      step={0.1}
                    />
                    <button
                      type="button"
                      className={`settings-scale-section-break-toggle${section.showBreak !== false ? " active" : ""}`}
                      onClick={() => updateScaleSection(index, "showBreak", section.showBreak === false ? true : false)}
                      aria-label={t("general.scaleSections.toggleBreak", "Toggle axis break marker")}
                      title={t("general.scaleSections.showBreak", "Show axis break marker")}
                    >
                      <svg width="12" height="14" viewBox="0 0 12 14" fill="none" aria-hidden="true">
                        <line x1="1" y1="13" x2="6" y2="1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                        <line x1="6" y1="13" x2="11" y2="1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="settings-scale-section-remove"
                      onClick={() => removeScaleSection(index)}
                      aria-label={t("general.scaleSections.remove", "Remove scale section")}
                    >
                      <X size={14} />
                    </button>
                  </div>
                  {scaleSectionErrors[index] && (
                    <div className="settings-scale-section-error">{validationMessage(scaleSectionErrors[index], t)}</div>
                  )}
                </div>
              ))}
              <button
                type="button"
                className="settings-scale-section-add"
                onClick={addScaleSection}
              >
                <Plus size={14} />
                <span>{t("general.scaleSections.add", "Add Section")}</span>
              </button>
            </div>
          </div>
          )}

            </>
          )}

          {settingsSection === "appearance" && (
            <>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.theme.label", "Theme")}</div>
                  <div className="settings-row-description">{t("appearance.theme.description", "Choose a color theme for the timeline.")}</div>
                </div>
                <div className="settings-row-right">
                  <div className="settings-folder settings-folder-column">
                    <select
                      className="settings-select"
                      value={theme || themeKey || ""}
                      onChange={(e) => {
                        setTheme(e.target.value);
                        onThemeChange?.(e.target.value);
                      }}
                    >
                      <option value="default">{t("appearance.theme.default", "Default (App Theme)")}</option>
                      {Object.entries(themes || {}).map(([key, theme]) => (
                        <option key={key} value={key}>
                          {themeOptionLabel(key, theme)}
                        </option>
                      ))}
                    </select>
                    {themeMigrationStatus?.count != null ? (
                      <div className="theme-migration-notice">
                        {t("appearance.themeMigration.updated", {
                          count: themeMigrationStatus.count,
                          defaultValue_one: "{{count}} theme updated.",
                          defaultValue_other: "{{count}} themes updated.",
                        })}
                      </div>
                    ) : oldFormatThemeCount > 0 ? (
                      <div className="theme-migration-notice">
                        <span>
                          {t("appearance.themeMigration.pending", {
                            count: oldFormatThemeCount,
                            defaultValue_one: "{{count}} theme is using an older format. Update all?",
                            defaultValue_other: "{{count}} themes are using an older format. Update all?",
                          })}
                        </span>
                        <button
                          type="button"
                          className="theme-migration-button"
                          onClick={handleMigrateOldThemes}
                          disabled={themeMigrationStatus === "migrating"}
                        >
                          {themeMigrationStatus === "migrating" ? t("appearance.themeMigration.updating", "Updating...") : t("appearance.themeMigration.updateAll", "Update All")}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.font.label", "Font")}</div>
                  <div className="settings-row-description">{t("appearance.font.description", "Choose a font for this timeline.")}</div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={fontFamily || "default"}
                    onChange={(e) => setFontFamily(e.target.value)}
                  >
                    {fontOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Show Grid */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.showGrid.label", "Show Grid")}</div>
                  <div className="settings-row-description">{t("appearance.showGrid.description", "Display subtle vertical grid lines aligned with tick marks.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={showGrid}
                      onChange={(e) => setShowGrid(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Today Marker */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.todayMarker.label", "Today Marker")}</div>
                  <div className="settings-row-description">{t("appearance.todayMarker.description", "Display a vertical line at the current date.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={showTodayLine}
                      onChange={(e) => setShowTodayLine(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Show Durations */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.showDurations.label", "Show Durations")}</div>
                  <div className="settings-row-description">{t("appearance.showDurations.description", "Display how long each span and era lasts beside its date range.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={showDurations}
                      onChange={(e) => setShowDurations(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.showElapsed.label", "Show Time Since")}</div>
                  <div className="settings-row-description">{t("appearance.showElapsed.description", "Display how long ago each event happened, counted from today.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={showElapsed}
                      onChange={(e) => setShowElapsed(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Event Size */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.eventSize.label", "Event Size")}</div>
                  <div className="settings-row-description">{t("appearance.eventSize.description", "Control the size of event boxes ({{size}}px{{suffix}}).", { size: eventWidth, suffix: eventSizeSuffix })}</div>
                </div>
                <div className="settings-row-right" style={{ minWidth: 120 }}>
                  <input
                    type="range"
                    min={100}
                    max={250}
                    step={5}
                    value={eventWidth}
                    onChange={(e) => setEventWidth(Number(e.target.value))}
                    className="settings-slider"
                  />
                </div>
              </div>

              {/* Event Font Size */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.eventFontSize.label", "Event Font Size")}</div>
                  <div className="settings-row-description">{t("appearance.eventFontSize.description", "Control the text size inside event boxes ({{size}}px{{suffix}}).", { size: eventFontSize, suffix: eventFontSizeSuffix })}</div>
                </div>
                <div className="settings-row-right" style={{ minWidth: 120 }}>
                  <input
                    type="range"
                    min={7}
                    max={14}
                    step={1}
                    value={eventFontSize}
                    onChange={(e) => setEventFontSize(Number(e.target.value))}
                    className="settings-slider"
                  />
                </div>
              </div>

              {/* Fixed Event Height */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.fixedEventHeight.label", "Fixed Event Height")}</div>
                  <div className="settings-row-description">{t("appearance.fixedEventHeight.description", "Lock all events to a single-line height, truncating long titles with ellipsis.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={fixedEventHeight}
                      onChange={(e) => setFixedEventHeight(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Thin Connectors */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.thinConnectors.label", "Thin Connectors")}</div>
                  <div className="settings-row-description">{t("appearance.thinConnectors.description", "Use thin-style span connectors with rounded endpoints.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={thinConnectors}
                      onChange={(e) => setThinConnectors(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Span Labels Outside */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.spanLabelsOutside.label", "Labels Beside Short Spans")}</div>
                  <div className="settings-row-description">{t("appearance.spanLabelsOutside.description", "When a span's name doesn't fit inside it, show the name just past the span's end instead of cutting it off.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={spanLabelsOutside}
                      onChange={(e) => setSpanLabelsOutside(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Curved Connections */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.curvedConnections.label", "Curved Connection Lines")}</div>
                  <div className="settings-row-description">{t("appearance.curvedConnections.description", "Draw connection arrows and span gap lines as curves instead of straight lines with a diagonal.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={curvedConnections}
                      onChange={(e) => setCurvedConnections(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Hide Span Connectors */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.hideSpanConnectors.label", "Hide Span Connectors")}</div>
                  <div className="settings-row-description">{t("advanced.hideSpanConnectors.description", "Hide branch and merge connectors between spans. Data is preserved — re-enabling this will restore them.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={hideSpanConnectors}
                      onChange={(e) => setHideSpanConnectors(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Span Color Events */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.spanColorEvents.label", "Color Events by Parent Span")}</div>
                  <div className="settings-row-description">{t("appearance.spanColorEvents.description", "Tint event backgrounds to match their parent span's color.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={spanColorEvents}
                      onChange={(e) => setSpanColorEvents(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Secondary Background */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("appearance.secondaryBg.label", "Secondary Timeline Background")}</div>
                  <div className="settings-row-description">{t("appearance.secondaryBg.description", "Use the same background color as the side panels for the timeline area.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={useSecondaryBg}
                      onChange={(e) => setUseSecondaryBg(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>
            </>
          )}

          {settingsSection === "dates" && (
            <>
              {/* Date Format */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.dateFormat.label", "Date Format")}</div>
                  <div className="settings-row-description">{t("advanced.dateFormat.description", "How month and day dates are shown and typed across all panels, when Calendar View is on.")}</div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={dateFormat}
                    onChange={(e) => setDateFormat(e.target.value)}
                  >
                    <option value="MDY">MM/DD/YYYY</option>
                    <option value="DMY">DD/MM/YYYY</option>
                    <option value="ISO">YYYY-MM-DD</option>
                  </select>
                </div>
              </div>

              {/* Time Format */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.timeFormat.label", "Time Format")}</div>
                  <div className="settings-row-description">{t("advanced.timeFormat.description", "How a time of day is shown and typed, when one is set on an event, span, or era.")}</div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={timeFormat}
                    onChange={(e) => setTimeFormat(e.target.value)}
                  >
                    <option value="12">1:30 PM</option>
                    <option value="24">13:30</option>
                  </select>
                </div>
              </div>

              {/* Hide Decimals */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.hideDecimals.label", "Hide Decimals")}</div>
                  <div className="settings-row-description">{t("advanced.hideDecimals.description", "Round displayed years to whole numbers.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={hideDecimals}
                      onChange={(e) => setHideDecimals(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Negative Era */}
              <div className="settings-row no-border-bottom">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("general.negativeEra.label", "Negative Era")}</div>
                  <div className="settings-row-description">{t("general.negativeEra.description", "Optional label for negative years (e.g., BCE).")}</div>
                </div>
                <div className="settings-row-right">
                  <input
                    type="text"
                    className="settings-input settings-input-small"
                    value={negID}
                    onChange={(e) => setNegID(e.target.value)}
                    placeholder={t("general.negativeEra.placeholder", "e.g., BCE")}
                    maxLength={10}
                  />
                </div>
              </div>

              {/* Negative Era Before Year */}
              <div className="settings-row no-border-bottom">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("general.negativeEraPrefix.label", "Negative Era Before Year")}</div>
                  <div className="settings-row-description">{t("general.negativeEraPrefix.description", "Put the negative era label in front of the year (e.g., BCE 500).")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={negIDPrefix}
                      onChange={(e) => setNegIDPrefix(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Positive Era */}
              <div className="settings-row no-border-bottom">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("general.positiveEra.label", "Positive Era")}</div>
                  <div className="settings-row-description">{t("general.positiveEra.description", "Optional label for positive years (e.g., CE).")}</div>
                </div>
                <div className="settings-row-right">
                  <input
                    type="text"
                    className="settings-input settings-input-small"
                    value={posID}
                    onChange={(e) => setPosID(e.target.value)}
                    placeholder={t("general.positiveEra.placeholder", "e.g., CE")}
                    maxLength={10}
                  />
                </div>
              </div>

              {/* Positive Era Before Year */}
              <div className="settings-row no-border-bottom">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("general.positiveEraPrefix.label", "Positive Era Before Year")}</div>
                  <div className="settings-row-description">{t("general.positiveEraPrefix.description", "Put the positive era label in front of the year (e.g., AD 500).")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={posIDPrefix}
                      onChange={(e) => setPosIDPrefix(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* No Year Zero */}
              <div className="settings-row no-border-bottom">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("general.noYearZero.label", "No Year Zero")}</div>
                  <div className="settings-row-description">{t("general.noYearZero.description", "Count years historically, with 1 BCE followed directly by 1 CE, so durations across the boundary are correct. Existing dates keep their labels; anything at year 0 moves to 1 BCE.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={noYearZero}
                      onChange={(e) => handleNoYearZeroChange(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Approximate Date */}
              <div className="settings-row no-border-bottom">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("general.approxDate.label", "Approximate Date")}</div>
                  <div className="settings-row-description">{t("general.approxDate.description", "Prefix for elements marked approximate (e.g., c., ca., circa).")}</div>
                </div>
                <div className="settings-row-right">
                  <input
                    type="text"
                    className="settings-input settings-input-small"
                    value={approxID}
                    onChange={(e) => setApproxID(e.target.value)}
                    placeholder={DEFAULT_APPROX_LABEL}
                    maxLength={10}
                  />
                </div>
              </div>

              {/* Duration Unit */}
              <div className={`settings-row${useCalendar ? " is-disabled" : ""}`}>
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("general.durationUnit.label", "Duration Unit")}</div>
                  <div className="settings-row-description">
                    {useCalendar
                      ? t("general.durationUnit.calendarNote", "Not used while Calendar View is on, since durations are shown in years, months and days.")
                      : t("general.durationUnit.description", "What one unit on the timeline is called in durations (e.g., Ma on an MYA timeline). Used as typed, so no plural is added.")}
                  </div>
                </div>
                <div className="settings-row-right">
                  <input
                    type="text"
                    className="settings-input settings-input-small"
                    value={durationUnit}
                    onChange={(e) => setDurationUnit(e.target.value)}
                    placeholder={t("general.durationUnit.placeholder", "yrs")}
                    maxLength={12}
                    disabled={useCalendar}
                  />
                </div>
              </div>
            </>
          )}

          {settingsSection === "advanced" && (
            <>
              {/* — Views — */}
              <div className="settings-row settings-row-section">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.views", "Views")}</div>
                </div>
              </div>

              {/* Spreadsheet */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.spreadsheet.label", "Spreadsheet View")}</div>
                  <div className="settings-row-description">{t("advanced.spreadsheet.description", "Enable a spreadsheet view for bulk editing elements.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={useSpreadsheet}
                      onChange={(e) => setUseSpreadsheet(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Maps */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.maps.label", "Map View")}</div>
                  <div className="settings-row-description">{t("advanced.maps.description", "Enable adding coordinates to events, eras, and spans to view them on a map.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={useMaps}
                      onChange={(e) => {
                        setUseMaps(e.target.checked);
                        if (!e.target.checked && settingsSection === "maps") setSettingsSection("advanced");
                      }}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Calendar View */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.useCalendar.label", "Calendar View")}</div>
                  <div className="settings-row-description">{t("advanced.useCalendar.description", "Enable month and day dates on ticks and elements, and view them on a calendar.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={useCalendar}
                      onChange={(e) => setUseCalendar(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Wiki Integration */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.wiki.label", "Wiki Integration")}</div>
                  <div className="settings-row-description">{t("advanced.wiki.description", "Enable attaching MediaWiki articles to timeline elements.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={useWiki}
                      onChange={(e) => setUseWikipedia(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* — Timeline View — */}
              <div className="settings-row settings-row-section">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.timelineView", "Timeline View")}</div>
                </div>
              </div>

              {/* Branch Ordering */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.branchOrdering.label", "Branch Ordering")}</div>
                  <div className="settings-row-description">{t("advanced.branchOrdering.description", "Choose whether later-starting branches stay closer to the parent.")}</div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={branchOrdering}
                    onChange={(e) => setBranchOrdering(e.target.value)}
                  >
                    <option value="later-first">{t("advanced.branchOrdering.laterFirst", "Later starts closer")}</option>
                    <option value="original">{t("advanced.branchOrdering.original", "Follow branch list order")}</option>
                  </select>
                </div>
              </div>

              {/* Event Line Anchoring */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.eventLinesToGroup.label", "Connect Event Lines to Group")}</div>
                  <div className="settings-row-description">{t("advanced.eventLinesToGroup.description", "Anchor unparented event lines to their group band instead of the main timeline.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={eventLinesToGroupBottom}
                      onChange={(e) => setEventLinesToGroupBottom(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Disable Groups */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.disableGroups.label", "Disable Groups")}</div>
                  <div className="settings-row-description">{t("advanced.disableGroups.description", "Flatten all elements into a single group and hide group bands.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={disableGroups}
                      onChange={(e) => setDisableGroups(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Auto Hide Empty Groups */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.autoHideEmptyGroups.label", "Auto Hide Empty Groups")}</div>
                  <div className="settings-row-description">{t("advanced.autoHideEmptyGroups.description", "Hide groups that contain no events or spans from the timeline, so they take up no space instead of showing an empty band.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={autoHideEmptyGroups}
                      onChange={(e) => setAutoHideEmptyGroups(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* Keep Selection */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.keepSelection.label", "Keep Selection")}</div>
                  <div className="settings-row-description">{t("advanced.keepSelection.description", "Keep the last selected element selected when clicking the timeline background.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={keepSelection}
                      onChange={(e) => setKeepSelection(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>

              {/* — Left Panel — */}
              <div className="settings-row settings-row-section">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.leftPanel", "Left Panel")}</div>
                </div>
              </div>

              {/* Show Popular Tags */}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("advanced.showPopularTags.label", "Show Popular Tags")}</div>
                  <div className="settings-row-description">{t("advanced.showPopularTags.description", "Show a row of the most-used tags at the top of the left panel for quick filtering.")}</div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={showPopularTags}
                      onChange={(e) => setShowPopularTags(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>


            </>
          )}

          {settingsSection === "maps" && useMaps && (
            <>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.tileUrl", "Tile URL")}</div>
                  <div className="settings-row-description">
                    {t("maps.tileUrlDescription", "Custom map tile URL. Use {z}, {x}, {y} as placeholders. Leave blank to use OpenStreetMap.")}
                  </div>
                </div>
                <div className="settings-row-right">
                  <input
                    type="text"
                    className="settings-input"
                    value={mapTileUrl}
                    onChange={(e) => setMapTileUrl(e.target.value)}
                    placeholder="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                  />
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.dateFilter.label", "Scrollbar Date")}</div>
                  <div className="settings-row-description">
                    {t("maps.dateFilter.description", "Which map markers to show for the date in the scrollbar.")}
                  </div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={mapDateFilter}
                    onChange={(e) => setMapDateFilter(e.target.value)}
                  >
                    {MAP_DATE_FILTERS.map((value) => (
                      <option key={value} value={value}>{dateFilterLabels[value]}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.routes.label", "Routes")}</div>
                  <div className="settings-row-description">
                    {t("maps.routes.description", "Connect located elements with lines in date order. Great for journeys, campaigns and very long walks.")}
                  </div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={mapRoutes}
                    onChange={(e) => setMapRoutes(e.target.value)}
                  >
                    {ROUTE_MODES.map((value) => (
                      <option key={value} value={value}>{routeLabels[value]}</option>
                    ))}
                  </select>
                </div>
              </div>
              {mapRoutes !== "off" && (
                <div className="settings-row">
                  <div className="settings-row-left">
                    <div className="settings-row-label">{t("maps.routeArrows.label", "Route Arrows")}</div>
                    <div className="settings-row-description">
                      {t("maps.routeArrows.description", "Show arrows along routes pointing the way they go.")}
                    </div>
                  </div>
                  <div className="settings-row-right">
                    <label className="settings-toggle">
                      <input
                        type="checkbox"
                        checked={!mapHideRouteArrows}
                        onChange={(e) => setMapHideRouteArrows(!e.target.checked)}
                      />
                      <span className="settings-toggle-slider"></span>
                    </label>
                  </div>
                </div>
              )}
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.eventMarker.label", "Event Marker")}</div>
                  <div className="settings-row-description">{t("maps.eventMarker.description", "Choose the marker style used for events in map view.")}</div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={mapEventMarker}
                    onChange={(e) => setMapEventMarker(e.target.value)}
                  >
                    {MAP_MARKER_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{markerLabels[option.value] || option.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.spanMarker.label", "Span Marker")}</div>
                  <div className="settings-row-description">{t("maps.spanMarker.description", "Choose the marker style used for spans in map view.")}</div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={mapSpanMarker}
                    onChange={(e) => setMapSpanMarker(e.target.value)}
                  >
                    {MAP_MARKER_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{markerLabels[option.value] || option.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.eraMarker.label", "Era Marker")}</div>
                  <div className="settings-row-description">{t("maps.eraMarker.description", "Choose the marker style used for eras in map view.")}</div>
                </div>
                <div className="settings-row-right">
                  <select
                    className="settings-select"
                    value={mapEraMarker}
                    onChange={(e) => setMapEraMarker(e.target.value)}
                  >
                    {MAP_MARKER_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{markerLabels[option.value] || option.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.properties.label", "Show Custom Properties")}</div>
                  <div className="settings-row-description">
                    {t("maps.properties.description", "Show custom property items that have coordinates, like locations.")}
                  </div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={mapShowProperties}
                      onChange={(e) => setMapShowProperties(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>
              {/* — Globe — */}
              <div className="settings-row settings-row-section">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.globe.label", "Globe")}</div>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.globeFarSide.label", "Show Markers on the Far Side")}</div>
                  <div className="settings-row-description">
                    {t("maps.globeFarSide.description", "Show markers on the other side of the globe faintly through it. Turn off to hide them.")}
                  </div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={!mapGlobeHideFarSide}
                      onChange={(e) => setMapGlobeHideFarSide(!e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.globeGlow.label", "Atmosphere Glow")}</div>
                  <div className="settings-row-description">
                    {t("maps.globeGlow.description", "Show a glow in the theme's link color around the globe.")}
                  </div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={!mapGlobeHideGlow}
                      onChange={(e) => setMapGlobeHideGlow(!e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-left">
                  <div className="settings-row-label">{t("maps.globeStars.label", "Starry Background")}</div>
                  <div className="settings-row-description">
                    {t("maps.globeStars.description", "Show a dark starfield behind the globe instead of the theme background.")}
                  </div>
                </div>
                <div className="settings-row-right">
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={mapGlobeStars}
                      onChange={(e) => setMapGlobeStars(e.target.checked)}
                    />
                    <span className="settings-toggle-slider"></span>
                  </label>
                </div>
              </div>
            </>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
