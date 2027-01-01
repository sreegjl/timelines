import { useMemo, useState, useRef, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import TimelineView from "./components/TimelineView";
import SpreadsheetView from "./components/SpreadsheetView";
import Sidebar from "./components/Sidebar";
import RightPanel from "./components/RightPanel";
import GroupPanel from "./components/GroupPanel";
import TagPanel from "./components/TagPanel";
import { collectTags, deleteTag, getTagItem, getTagProperties, renameTag, replaceTag, withTagItem } from "./utils/tagDetails";
import { TAG_MAX_LENGTH, isValidTagValue, normalizeTagValue } from "./utils/validation";
import ErrorBoundary from "./components/ErrorBoundary";
import SettingsModal from "./components/SettingsModal";
import NewTimelineModal from "./components/NewTimelineModal";
import ExportPngModal from "./components/ExportPngModal";
import ExportVideoModal from "./components/ExportVideoModal";
import Toast from "./components/Toast";
import TopBar from "./components/TopBar";
import HomePage from "./components/HomePage";
import SearchOverlay from "./components/SearchOverlay";
import CalendarView from "./components/CalendarView";
import ViewSwitcher from "./components/ViewSwitcher";
import { getAvailableViews } from "./utils/views";
import {
  saveTimelineToFile,
  chooseTimelinesDir,
  listTimelines,
  chooseNotesDir,
  chooseAssetsDir,
  openAssetsFolder,
  listFonts,
  openFontsFolder,
  openTimelinesFolder,
  openNotesFolder,
  deleteNote,
  deleteAsset,
  renameTimeline,
  copyTimelineStorage,
  exportTimelinePackage,
  importTimeline,
  updateTimelineTitle,
} from "./utils/electronApi";
import { getMergeParents, getSpanParents, withMergeParents, withoutMergeParents, withoutSpanParents } from "./utils/spanLinks";
import { withConnections, withoutConnections } from "./utils/connections";
import { updateElementWithNewId, generateUniqueRandomElementId, generateIdFromTitle, generateStorageUid, getStorageId, ensureUniqueElementIds } from "./utils/idUtils";
import { applyTheme, getInitialThemeKey } from "./utils/theme";
import { loadThemeConfig } from "./utils/themeLoader";
import { countOldFormatThemes, isOldFormatTheme, migrateThemeColors } from "./utils/themeMigration";
import { getAppSettings, saveAppSettings } from "./utils/appSettings";
import { cloneDefaultKeybinds, loadKeybinds, matchesKeybind } from "./utils/keybinds";
import { parseTimelineInput, snapToMonthGrid, snapToDayGrid, daysInMonth, fractionalYearToDate, setActiveDateFormat, getActiveDateFormat, setActiveTimeFormat, getActiveTimeFormat, setActiveNoYearZero, getActiveNoYearZero, setActiveEraPrefix, normalizeLegacyDateLabel } from "./utils/dateUtils";
import { migrateElementYears, migrateFileYears } from "./utils/yearNumbering";
import { parseFilterQuery, filterUsesNotes } from "./utils/filterUtils";
import useEscapeKey from "./hooks/useEscapeKey";
import { TimelineColorsContext, collectTimelineColors } from "./hooks/useColorPalette";
import { findLinkTarget, normalizeListing } from "./utils/timelineLinks";
import { useNoteContents } from "./hooks/useNoteContents";
import { pruneLegPaths } from "./utils/mapRoutes";
import { version as APP_VERSION } from "../package.json";
import { GROUP_FIT, findGroupByName, getFittedLayout, getGroupAncestors, getGroupParents, moveGroup, removeGroup, setGroupsCollapsed } from "./utils/groupUtils";
import "./styles/index.css";

const DEFAULT_GROUP_ID = "g-main";
const DEFAULT_GROUP = {
  id: DEFAULT_GROUP_ID,
  title: "Main",
  order: 0,
  stack: 0,
  hideBand: true,
  visible: true,
  locked: false,
};
const EMPTY_SELECTION_NAVIGATION = Object.freeze({
  selectedElement: null,
  prevElement: null,
  nextElement: null,
});
const SELECTION_NAV_REPEAT_INTERVAL_MS = 140;
const CARD_THUMBNAIL_WIDTH = 640;
const CARD_THUMBNAIL_HEIGHT = 240;

const MIN_CARD_BOX_PX = 0.75;
const MIN_CARD_STROKE_PX = 0.4;

const renderCardThumbnail = (snapshot) => {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_THUMBNAIL_WIDTH;
  canvas.height = CARD_THUMBNAIL_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create thumbnail canvas");

  context.fillStyle = snapshot.background || "#fffaf4";
  context.fillRect(0, 0, canvas.width, canvas.height);

  if (!(snapshot.width > 0) || !(snapshot.height > 0)) return canvas.toDataURL("image/jpeg", 0.82);

  const scale = Math.min(canvas.width / snapshot.width, canvas.height / snapshot.height);
  const offsetX = (canvas.width - snapshot.width * scale) / 2;
  const offsetY = (canvas.height - snapshot.height * scale) / 2;

  for (const box of snapshot.boxes) {
    const rawW = box.w * scale;
    const rawH = box.h * scale;
    const w = Math.max(rawW, MIN_CARD_BOX_PX);
    const h = Math.max(rawH, MIN_CARD_BOX_PX);
    const x = offsetX + box.x * scale;
    const y = offsetY + box.y * scale;
    if (x > canvas.width || y > canvas.height || x + w < 0 || y + h < 0) continue;

    // Fade widened sub-pixel boxes the way downsampling would
    const coverage = Math.min(1, (rawW / w) * (rawH / h));
    const radius = Math.min(box.radius * scale, w / 2, h / 2);
    context.beginPath();
    if (radius > 0.5 && context.roundRect) context.roundRect(x, y, w, h, radius);
    else context.rect(x, y, w, h);
    if (box.fill) {
      context.globalAlpha = box.opacity * coverage;
      context.fillStyle = box.fill;
      context.fill();
    }
    if (box.stroke) {
      context.globalAlpha = box.opacity * coverage;
      context.lineWidth = Math.max(box.strokeWidth * scale, MIN_CARD_STROKE_PX);
      context.strokeStyle = box.stroke;
      context.stroke();
    }
  }
  context.globalAlpha = 1;

  return canvas.toDataURL("image/jpeg", 0.82);
};

// Bare filename of a local thumbnail; null for external URLs
const getLocalThumbnailFilename = (thumbnail) => {
  if (!thumbnail || typeof thumbnail !== "string") return null;
  if (thumbnail.startsWith("timelines-asset://")) {
    try {
      const url = new URL(thumbnail);
      const p = url.searchParams.get("p");
      const decoded = p !== null ? p : decodeURIComponent(url.pathname.slice(1));
      return decoded.split(/[\\/]/).pop() || null;
    } catch {
      return null;
    }
  }
  if (!thumbnail.includes("://")) return thumbnail.split(/[\\/]/).pop() || null;
  return null;
};

function App() {
  const { t } = useTranslation(["app", "common", "timeline"]);
  const normalizeTimelineData = useCallback((data) => {
    if (!data || typeof data !== "object") return data;

    const elements = ensureUniqueElementIds(Array.isArray(data.elements) ? data.elements : []);
    const groupsRaw = Array.isArray(data.file?.groups) ? data.file.groups : [];
    const sourceGroups = groupsRaw.length > 0 ? groupsRaw : [DEFAULT_GROUP];
    const groups = sourceGroups.map((group, index) => {
      const fallbackId = index === 0 ? DEFAULT_GROUP_ID : `g-${index + 1}`;
      return {
        ...DEFAULT_GROUP,
        ...group,
        id: group?.id || fallbackId,
        title: group?.title || (index === 0 ? "Main" : `Group ${index + 1}`),
        order: Number.isFinite(group?.order) ? group.order : index,
        stack: Number.isFinite(group?.stack) ? group.stack : index,
        visible: group?.visible !== false,
        locked: group?.locked === true,
        belowLine: group?.belowLine === true,
      };
    });
    const groupIdSet = new Set(groups.map((group) => group?.id).filter(Boolean));
    const defaultGroupId = groups[0]?.id || DEFAULT_GROUP_ID;

    // Migrate old parent-defined branches/forks/merges to child-defined parent/mergeParents.
    const branchParentMap = {};
    const mergeParentMap = {};
    for (const el of elements) {
      if (el.type !== "span") continue;
      const branches = Array.isArray(el.branches) ? el.branches : [];
      const forks = Array.isArray(el.forks) ? el.forks : [];
      const allBranches = Array.from(new Set([...branches, ...forks]));
      for (const childId of allBranches) {
        branchParentMap[childId] = el.id;
      }
      const merges = Array.isArray(el.merges) ? el.merges : [];
      for (const childId of merges) {
        (mergeParentMap[childId] ??= []).push(el.id);
      }
    }

    const spanGroupById = Object.fromEntries(
      elements.filter((el) => el.type === "span" && groupIdSet.has(el.groupId)).map((el) => [el.id, el.groupId])
    );

    const nextElements = elements.map((element) => {
      const next = { ...element };
      if (typeof next.dateLabel === "string") next.dateLabel = normalizeLegacyDateLabel(next.dateLabel);
      if (typeof next.startLabel === "string") next.startLabel = normalizeLegacyDateLabel(next.startLabel);
      if (typeof next.endLabel === "string") next.endLabel = normalizeLegacyDateLabel(next.endLabel);
      const needsGroupId = next.type === "event" || next.type === "span";
      if (needsGroupId && !groupIdSet.has(next.groupId)) {
        const parentGroupId = next.type === "event" && Array.isArray(next.parents)
          ? next.parents.map((pid) => spanGroupById[pid]).find(Boolean)
          : undefined;
        next.groupId = parentGroupId ?? defaultGroupId;
      }

      // Strip stale default color auto-set on every new event by an older version.
      if (next.type === "event" && next.color === "#EDE6DA") {
        delete next.color;
      }

      if (next.type !== "span") return next;

      const { branches: _b, forks: _f, merges: _m, ...rest } = next;
      if (!rest.parent && branchParentMap[element.id]) {
        rest.parent = branchParentMap[element.id];
      }
      return withMergeParents(rest, [...getMergeParents(rest), ...(mergeParentMap[element.id] ?? [])]);
    });

    const file = { ...(data.file || {}), groups };
    if (typeof file.startLabel === "string") file.startLabel = normalizeLegacyDateLabel(file.startLabel);
    if (typeof file.endLabel === "string") file.endLabel = normalizeLegacyDateLabel(file.endLabel);
    if (file.useWikipedia && !file.useWiki) {
      file.useWiki = file.useWikipedia;
    }
    delete file.useWikipedia;

    return { ...data, file, elements: nextElements };
  }, []);

  const [themeConfig, setThemeConfig] = useState(loadThemeConfig());
  const [oldFormatThemeCount, setOldFormatThemeCount] = useState(0);
  const MIN_WIDTH = 220;
  const MAX_WIDTH = 600;
  const COLLAPSED_WIDTH = 44;
  const DEFAULT_LEFT_WIDTH = 350;
  const DEFAULT_RIGHT_WIDTH = 385;

  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_LEFT_WIDTH);
  const [rightWidth, setRightWidth] = useState(DEFAULT_RIGHT_WIDTH);
  const [isLeftCollapsed, setIsLeftCollapsed] = useState(false);
  const [isRightCollapsed, setIsRightCollapsed] = useState(false);
  const [rightLockState, setRightLockState] = useState(null); // null | "open" | "closed"
  const [viewMode, setViewMode] = useState("timeline"); // "timeline" | "map" | "spreadsheet" | "calendar"
  const [isRightMaximized, setIsRightMaximized] = useState(false);
  const [lastSelection, setLastSelection] = useState(null);

  const [selection, setSelection] = useState(null); // { kind: "element" | "group" | "tag", id }
  const selectedId = selection?.kind === "element" ? selection.id : null;
  const selectedGroupId = selection?.kind === "group" ? selection.id : null;
  const selectedTag = selection?.kind === "tag" ? selection.id : null;
  const setSelectedId = useCallback((id) => setSelection(id ? { kind: "element", id } : null), []);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsRenameError, setSettingsRenameError] = useState("");
  const [toast, setToast] = useState(null); // { message, tone }
  const toastTimerRef = useRef(null);
  // duration 0 stays until hidden
  const showToast = useCallback((message, tone = "success", duration = 2000) => {
    clearTimeout(toastTimerRef.current);
    setToast({ message, tone });
    if (duration > 0) toastTimerRef.current = setTimeout(() => setToast(null), duration);
  }, []);
  const hideToast = useCallback(() => {
    clearTimeout(toastTimerRef.current);
    setToast(null);
  }, []);
  useEffect(() => () => clearTimeout(toastTimerRef.current), []);
  const [deleteElementDialog, setDeleteElementDialog] = useState(null);
  const [deleteElementWithNotes, setDeleteElementWithNotes] = useState(false);
  const [deleteElementWithImage, setDeleteElementWithImage] = useState(false);
  const [downloadPngTrigger, setDownloadPngTrigger] = useState(0);
  const [timelineData, setTimelineData] = useState(null);
  // Sync the date-format lens with the open timeline before children render.
  const fileDateFormat = timelineData?.file?.dateFormat || "MDY";
  if (getActiveDateFormat() !== fileDateFormat) setActiveDateFormat(fileDateFormat);
  const fileTimeFormat = timelineData?.file?.timeFormat || (fileDateFormat === "ISO" ? "24" : "12");
  if (getActiveTimeFormat() !== fileTimeFormat) setActiveTimeFormat(fileTimeFormat);
  const fileNoYearZero = timelineData?.file?.noYearZero === true;
  if (getActiveNoYearZero() !== fileNoYearZero) setActiveNoYearZero(fileNoYearZero);
  setActiveEraPrefix(timelineData?.file?.negIDPrefix, timelineData?.file?.posIDPrefix);
  const [currentTimelineId, setCurrentTimelineId] = useState(null);
  const currentTimelineIdRef = useRef(null);
  const [isNewTimelineModalOpen, setIsNewTimelineModalOpen] = useState(false);
  const [importConflict, setImportConflict] = useState(null); // { title, sourcePath }
  const [skippedFilesNotice, setSkippedFilesNotice] = useState(null); // { title, message, files }
  const [timelinesMoveDialog, setTimelinesMoveDialog] = useState(null); // { from, to, count, nested, nextDir, isMoving }
  const [storagePrompt, setStoragePrompt] = useState(null);
  const [isExportPngModalOpen, setIsExportPngModalOpen] = useState(false);
  const [exportPngOptions, setExportPngOptions] = useState(null);
  const [exportPngProgress, setExportPngProgress] = useState(null); // { percent, stage }
  const [isExportVideoModalOpen, setIsExportVideoModalOpen] = useState(false);
  const [editRequestId, setEditRequestId] = useState(null);
  const [editRequestFocus, setEditRequestFocus] = useState(null);
  const defaultThemeKey = useMemo(() => getInitialThemeKey(themeConfig), [themeConfig]);
  const [themeKey, setThemeKey] = useState(defaultThemeKey);
  const [appThemeKey, setAppThemeKey] = useState(defaultThemeKey);
  const [appThemePreference, setAppThemePreference] = useState(defaultThemeKey);
  const [timelineStorageDir, setTimelineStorageDir] = useState("");
  const [notesStorageDir, setNotesStorageDir] = useState("");
  const [assetsStorageDir, setAssetsStorageDir] = useState("");
  const [appFontFamily, setAppFontFamily] = useState("Inter");
  const [appFontSize, setAppFontSize] = useState(14);
  const [hardwareAcceleration, setHardwareAcceleration] = useState(true);
  const [startMaximized, setStartMaximized] = useState(false);
  const [disableThumbnails, setDisableThumbnails] = useState(false);
  const [zoomStretchesTime, setZoomStretchesTime] = useState(false);
  const [largeViewSwitcher, setLargeViewSwitcher] = useState(false);
  const [stickyNoteEditorHeader, setStickyNoteEditorHeader] = useState(true);
  const [keybinds, setKeybinds] = useState(() => cloneDefaultKeybinds());
  const [availableFonts, setAvailableFonts] = useState([]);
  const [activeTags, setActiveTags] = useState([]);
  const [hiddenTags, setHiddenTags] = useState([]);
  const [pinnedTags, setPinnedTags] = useState([]);
  const [chipQuery, setChipQuery] = useState("");
  const parsedChipQuery = useMemo(() => parseFilterQuery(chipQuery), [chipQuery]);
  const [tagFilterRequest, setTagFilterRequest] = useState(null);
  const handleToggleTagQuery = useCallback((tag) => {
    setTagFilterRequest((prev) => ({ tag, n: (prev?.n ?? 0) + 1 }));
  }, []);
  const [focusSpanRequest, setFocusSpanRequest] = useState(null);
  const handleFocusSpan = useCallback((span) => {
    setFocusSpanRequest((prev) => ({ id: span.id, title: span.title, n: (prev?.n ?? 0) + 1 }));
  }, []);
  const [coordPickRequest, setCoordPickRequest] = useState(null);
  const handleRequestCoordPick = useCallback((id, title) => {
    setCoordPickRequest((prev) => (prev?.id === id ? null : { id, title, n: (prev?.n ?? 0) + 1 }));
    // picking coordinates only makes sense on a map, so go there
    setViewMode((mode) => (mode === "calendar" ? "map" : mode));
  }, []);
  // Not state: it changes on every pan
  const viewportYearRef = useRef(null);
  const handleViewportYearChange = useCallback((year) => {
    viewportYearRef.current = year;
  }, []);
  const [homeSettingsSignal, setHomeSettingsSignal] = useState(0);
  const [isAppSettingsOverlayOpen, setIsAppSettingsOverlayOpen] = useState(false);
  const [returnToProjectSettings, setReturnToProjectSettings] = useState(false);
  const [isProjectSettingsCovered, setIsProjectSettingsCovered] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [diskReloadNotice, setDiskReloadNotice] = useState(false);
  const [thumbnailRefreshSignal, setThumbnailRefreshSignal] = useState(0);
  // breadcrumbs for link hopping so u can always find ur way back home
  const [linkBackStack, setLinkBackStack] = useState([]);
  const [pendingLinkSelect, setPendingLinkSelect] = useState(null);
  const [isPanelSearchingNotes, setIsPanelSearchingNotes] = useState(false);
  const noteOwners = useMemo(
    () => [...(timelineData?.elements ?? []), ...(timelineData?.file?.groups ?? []), ...(timelineData?.file?.tagDetails ?? [])],
    [timelineData?.elements, timelineData?.file?.groups, timelineData?.file?.tagDetails]
  );
  const noteContents = useNoteContents({
    timelineFile: timelineData?.file,
    elements: noteOwners,
    enabled: Boolean(timelineData) && (isSearchOpen || isPanelSearchingNotes || filterUsesNotes(parsedChipQuery)),
    // notes get re-read every time search opens so fresh edits show up. no stale gossip here
    refreshKey: isSearchOpen,
  });

  useEscapeKey(!!importConflict, () => setImportConflict(null));
  useEscapeKey(!!skippedFilesNotice, () => setSkippedFilesNotice(null));
  useEscapeKey(!!deleteElementDialog, () => setDeleteElementDialog(null));

  const HISTORY_LIMIT = 100;
  const thumbnailExistsRef = useRef(false);
  const disableThumbnailsRef = useRef(false);
  const historyRef = useRef({ past: [], future: [] });
  const historyLockRef = useRef(false);
  const prevTimelineRef = useRef(null);
  const lastTimelineIdRef = useRef(null);
  const timelineDataRef = useRef(null);
  const selectionRef = useRef(null);
  const selectionNavRepeatRef = useRef({ previous: 0, next: 0 });
  const leftWidthRef = useRef(DEFAULT_LEFT_WIDTH);
  const rightWidthRef = useRef(DEFAULT_RIGHT_WIDTH);
  const leftCollapsedRef = useRef(false);
  const rightCollapsedRef = useRef(false);
  const isDraggingLeft = useRef(false);
  const isDraggingRight = useRef(false);
  const rightMaxReachedRef = useRef(false);
  const rightReversedAfterMaxRef = useRef(false);
  const rightLastDistanceRef = useRef(null);
  const timelineViewRef = useRef(null);
  const currentLeftWidth = isLeftCollapsed ? COLLAPSED_WIDTH : sidebarWidth;

  // A file dropped outside a drop target would make Electron navigate to it, which main.cjs
  // turns into opening it in another app; swallow those drops while a timeline is open
  const hasTimeline = !!timelineData;
  useEffect(() => {
    if (!hasTimeline) return undefined;
    const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
    const swallow = (e) => { if (isFileDrag(e)) e.preventDefault(); };
    window.addEventListener("dragover", swallow);
    window.addEventListener("drop", swallow);
    return () => {
      window.removeEventListener("dragover", swallow);
      window.removeEventListener("drop", swallow);
    };
  }, [hasTimeline]);

  useEffect(() => {
    function handleMouseMove(e) {
      if (isDraggingLeft.current) {
        e.preventDefault();
        const dragX = e.clientX;
        if (isLeftCollapsed && dragX > 30) {
          setIsLeftCollapsed(false);
          setSidebarWidth(Math.min(Math.max(dragX, MIN_WIDTH), MAX_WIDTH));
        } else if (!isLeftCollapsed && dragX < 50) {
          setIsLeftCollapsed(true);
        } else if (!isLeftCollapsed) {
          setSidebarWidth(Math.min(Math.max(dragX, MIN_WIDTH), MAX_WIDTH));
        }
      } else if (isDraggingRight.current) {
        e.preventDefault();
        if (!selectionRef.current) return;
        const windowWidth = window.innerWidth;
        const distanceFromRight = windowWidth - e.clientX;
        const maximizeThreshold = MAX_WIDTH + 24;
        if (!Number.isFinite(rightLastDistanceRef.current)) {
          rightLastDistanceRef.current = distanceFromRight;
        }
        if (isRightCollapsed && distanceFromRight > 30) {
          const next = Math.min(Math.max(distanceFromRight, MIN_WIDTH), MAX_WIDTH);
          setIsRightCollapsed(false);
          setRightWidth(next);
          setIsRightMaximized(false);
          rightLastDistanceRef.current = distanceFromRight;
        } else if (!isRightCollapsed && distanceFromRight < 50) {
          setIsRightCollapsed(true);
          setIsRightMaximized(false);
        } else if (!isRightCollapsed && distanceFromRight > maximizeThreshold) {
          if (rightMaxReachedRef.current && rightReversedAfterMaxRef.current) {
            setIsRightMaximized(true);
          }
        } else if (!isRightCollapsed) {
          const lastDistance = rightLastDistanceRef.current;
          if (
            rightMaxReachedRef.current &&
            Number.isFinite(lastDistance) &&
            distanceFromRight < lastDistance - 4
          ) {
            rightReversedAfterMaxRef.current = true;
          }
          const next = Math.min(Math.max(distanceFromRight, MIN_WIDTH), MAX_WIDTH);
          if (isRightMaximized) setIsRightMaximized(false);
          setRightWidth(next);
          if (next >= MAX_WIDTH) {
            rightMaxReachedRef.current = true;
          }
          rightLastDistanceRef.current = distanceFromRight;
        }
      }
    }

    function handleMouseUp() {
      if (isDraggingLeft.current || isDraggingRight.current) {
        isDraggingLeft.current = false;
        isDraggingRight.current = false;
        rightMaxReachedRef.current = false;
        rightReversedAfterMaxRef.current = false;
        rightLastDistanceRef.current = null;
        document.body.classList.remove("dragging");
        document.querySelectorAll(".overlay-resizer.is-dragging").forEach((el) => el.classList.remove("is-dragging"));
      }
    }

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isLeftCollapsed, isRightCollapsed, isRightMaximized]);

  useEffect(() => {
    timelineDataRef.current = timelineData;
  }, [timelineData]);

  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  useEffect(() => {
    leftWidthRef.current = currentLeftWidth;
  }, [currentLeftWidth]);

  useEffect(() => {
    rightWidthRef.current = rightWidth;
  }, [rightWidth]);

  useEffect(() => {
    leftCollapsedRef.current = isLeftCollapsed;
  }, [isLeftCollapsed]);

  useEffect(() => {
    rightCollapsedRef.current = isRightCollapsed;
  }, [isRightCollapsed]);

  useEffect(() => {
    function handleKeyDown(e) {
      if (!selectedId) return;
      const target = e.target;
      // The note editor is contenteditable, not an input; Backspace there edits the note
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      const deleteBind = keybinds.delete;
      const altDeleteBind = { keys: ["Backspace"] };
      if (!matchesKeybind(e, deleteBind) && !matchesKeybind(e, altDeleteBind)) return;
      e.preventDefault();
      if (!timelineData?.elements) return;
      const element = timelineData.elements.find(el => el.id === selectedId);
      if (!element) return;
      handleRequestDelete(element.id);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedId, timelineData, keybinds]);


  const refreshUserThemes = async () => {
    if (!window.electron?.listThemes) return;
    try {
      const bundledThemes = loadThemeConfig().themes || {};
      const userThemes = await window.electron.listThemes();
      setThemeConfig((prev) => ({
        ...prev,
        themes: {
          ...bundledThemes,
          ...(userThemes || {}),
        },
      }));
      setOldFormatThemeCount(countOldFormatThemes(userThemes));
    } catch (error) {
      console.error('Failed to load user themes:', error);
    }
  };

  const handleMigrateOldThemes = async () => {
    if (!window.electron?.listThemes || !window.electron?.saveUserTheme) return 0;
    try {
      const userThemes = await window.electron.listThemes();
      const oldEntries = Object.entries(userThemes || {}).filter(([, theme]) => isOldFormatTheme(theme));

      for (const [key, theme] of oldEntries) {
        const migrated = migrateThemeColors(theme);
        await window.electron.saveUserTheme({ id: key, content: JSON.stringify(migrated, null, 2) });
      }

      await refreshUserThemes();
      return oldEntries.length;
    } catch (error) {
      console.error('Failed to migrate themes:', error);
      return 0;
    }
  };

  useEffect(() => {
    refreshUserThemes();
  }, []);

  useEffect(() => {
    const loadFonts = async () => {
      const result = await listFonts();
      if (!result?.success) return;
      setAvailableFonts(result.fonts || []);
    };

    loadFonts();
  }, []);

  useEffect(() => {
    const resolvedDefault = getInitialThemeKey(themeConfig);
    setThemeKey((current) =>
      themeConfig.themes?.[current] ? current : resolvedDefault
    );
  }, [themeConfig]);

  useEffect(() => {
    const fileId = timelineData?.file?.id || null;
    if (fileId !== lastTimelineIdRef.current) {
      historyRef.current = { past: [], future: [] };
      prevTimelineRef.current = timelineData;
      lastTimelineIdRef.current = fileId;
    }
  }, [timelineData?.file?.id]);

  useEffect(() => {
    if (!timelineData) {
      historyRef.current = { past: [], future: [] };
      prevTimelineRef.current = null;
      return;
    }

    if (historyLockRef.current) {
      historyLockRef.current = false;
      prevTimelineRef.current = timelineData;
      return;
    }

    if (prevTimelineRef.current && timelineData !== prevTimelineRef.current) {
      const nextPast = [...historyRef.current.past, prevTimelineRef.current];
      if (nextPast.length > HISTORY_LIMIT) {
        nextPast.shift();
      }
      historyRef.current = { past: nextPast, future: [] };
    }

    prevTimelineRef.current = timelineData;
  }, [timelineData]);

  // Keep ref in sync so saveCurrentTimeline can read it inside stale closures
  useEffect(() => { currentTimelineIdRef.current = currentTimelineId; }, [currentTimelineId]);

  useEffect(() => {
    if (!window.electron?.onGitSyncApplied) return undefined;
    const handleApplied = (ids) => {
      if (Array.isArray(ids) && currentTimelineIdRef.current && ids.includes(currentTimelineIdRef.current)) {
        setDiskReloadNotice(true);
      }
    };
    return window.electron.onGitSyncApplied(handleApplied);
  }, []);

  // Serialize renames/saves so an in-flight save can't land after a rename and recreate the old file
  const persistQueueRef = useRef(Promise.resolve());
  const enqueuePersist = useCallback((task) => {
    const next = persistQueueRef.current.catch(() => {}).then(task);
    persistQueueRef.current = next.catch(console.error);
    return next;
  }, []);

  // Saves the open timeline where it currently lives; explicit-path writes use saveTimelineToFile via enqueuePersist
  const saveCurrentTimeline = useCallback(async (data) => {
    const id = currentTimelineIdRef.current || data?.file?.id?.replace(/-timeline$/, '') || 'timeline';
    return enqueuePersist(() => saveTimelineToFile(data, id));
  }, [enqueuePersist]);

  const handleCloseSettings = useCallback(() => {
    setSettingsRenameError("");
    setIsSettingsOpen(false);
  }, []);

  const handleLibraryTimelineRenamed = useCallback(({ oldId, newId, title, fileId }) => {
    if (!oldId || !newId || currentTimelineIdRef.current !== oldId) return;
    currentTimelineIdRef.current = newId;
    setCurrentTimelineId(newId);
    setTimelineData((prevData) => {
      if (!prevData) return prevData;
      return {
        ...prevData,
        file: {
          ...prevData.file,
          id: fileId || `${newId.split('/').pop() || 'timeline'}-timeline`,
          title: title ?? prevData.file?.title,
        },
      };
    });
  }, []);

  const handleRenameTimelineFromLibrary = useCallback(async (id, title) => {
    if (!id) return { success: false, error: 'Missing timeline id' };
    if (!title || !String(title).trim()) return { success: false, error: 'INVALID_TITLE' };

    if (currentTimelineIdRef.current !== id || !timelineData) {
      const result = await updateTimelineTitle(id, title);
      if (result?.success) handleLibraryTimelineRenamed(result);
      return result;
    }

    const oldPathId = currentTimelineIdRef.current;
    const nextTimelineId = generateIdFromTitle(title, "timeline").replace(/^timeline-/, "");
    if (!nextTimelineId) return { success: false, error: 'INVALID_TITLE' };

    const folderPrefix = oldPathId.includes('/')
      ? oldPathId.slice(0, oldPathId.lastIndexOf('/') + 1)
      : '';
    const nextPathId = `${folderPrefix}${nextTimelineId}`;
    const updatedData = {
      ...timelineData,
      file: {
        ...timelineData.file,
        id: `${nextTimelineId}-timeline`,
        title,
      },
    };

    if (nextPathId === oldPathId) {
      setTimelineData(updatedData);
      const result = await enqueuePersist(() => saveTimelineToFile(updatedData, oldPathId));
      if (!result?.success) return result;
      return { success: true, oldId: oldPathId, newId: nextPathId, title, fileId: updatedData.file.id };
    }

    currentTimelineIdRef.current = nextPathId;
    setCurrentTimelineId(nextPathId);
    setTimelineData(updatedData);

    const result = await enqueuePersist(async () => {
      const renameResult = await renameTimeline({ oldId: oldPathId, newId: nextPathId });
      if (!renameResult?.success) return renameResult;
      return saveTimelineToFile(updatedData, nextPathId);
    });

    if (!result?.success) {
      currentTimelineIdRef.current = oldPathId;
      setCurrentTimelineId(oldPathId);
      setTimelineData(timelineData);
      return result;
    }

    return { success: true, oldId: oldPathId, newId: nextPathId, title, fileId: updatedData.file.id };
  }, [enqueuePersist, handleLibraryTimelineRenamed, timelineData]);

  const undoTimeline = () => {
    if (!timelineData) return;
    const { past, future } = historyRef.current;
    if (past.length === 0) return;

    const previous = past[past.length - 1];
    historyRef.current = {
      past: past.slice(0, -1),
      future: [timelineData, ...future],
    };

    historyLockRef.current = true;
    setTimelineData(previous);
    setPinnedTags(previous.file?.pinnedTags ?? []);

    saveCurrentTimeline(previous).catch(console.error);
  };

  const redoTimeline = () => {
    if (!timelineData) return;
    const { past, future } = historyRef.current;
    if (future.length === 0) return;

    const next = future[0];
    historyRef.current = {
      past: [...past, timelineData].slice(-HISTORY_LIMIT),
      future: future.slice(1),
    };

    historyLockRef.current = true;
    setTimelineData(next);
    setPinnedTags(next.file?.pinnedTags ?? []);

    saveCurrentTimeline(next).catch(console.error);
  };

  useEffect(() => {
    const handleUndoRedo = (e) => {
      if (!timelineData) return;
      const target = e.target;
      const isEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (isEditable) return;
      if (matchesKeybind(e, keybinds.undo)) {
        e.preventDefault();
        undoTimeline();
      } else if (matchesKeybind(e, keybinds.redo)) {
        e.preventDefault();
        redoTimeline();
      } else if (e.shiftKey && e.key === "S") {
        e.preventDefault();
        window.electron?.captureScreenshot()
          .then(() => showToast(t("app:toasts.screenshotSaved", "Screenshot saved")))
          .catch((err) => console.error("[screenshot] error:", err));
      }
    };

    window.addEventListener("keydown", handleUndoRedo);
    return () => window.removeEventListener("keydown", handleUndoRedo);
  }, [timelineData, currentTimelineId, keybinds]);

  useEffect(() => {
    if (!timelineData) return;
    const handleSearchKey = (e) => {
      if (!matchesKeybind(e, keybinds.search)) return;
      const target = e.target;
      const isEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (isEditable) return;
      e.preventDefault();
      setIsSearchOpen(true);
    };
    window.addEventListener("keydown", handleSearchKey);
    return () => window.removeEventListener("keydown", handleSearchKey);
  }, [timelineData, keybinds]);

  useEffect(() => {
    if (!timelineData) return;
    const handleAddShortcuts = (e) => {
      const target = e.target;
      const isEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (isEditable) return;

      if (matchesKeybind(e, keybinds.newEvent)) {
        e.preventDefault();
        handleAddEvent();
      } else if (matchesKeybind(e, keybinds.newSpan)) {
        e.preventDefault();
        handleAddSpan();
      } else if (matchesKeybind(e, keybinds.newEra)) {
        e.preventDefault();
        handleAddEra();
      }
    };

    window.addEventListener("keydown", handleAddShortcuts);
    return () => window.removeEventListener("keydown", handleAddShortcuts);
  }, [timelineData, keybinds]);

  const handleSelect = (id) => {
    setSelectedId(id);
    if (id) setLastSelection({ kind: "element", id });
    if (id && rightLockState !== "closed") setIsRightCollapsed(false);
  };

  const selectKind = (kind, id) => {
    setSelection({ kind, id });
    setLastSelection({ kind, id });
    if (rightLockState !== "closed") setIsRightCollapsed(false);
  };
  const handleSelectGroup = (id) => selectKind("group", id);
  const handleSelectTag = (tag) => selectKind("tag", tag);

  const handleSearchSelect = (id) => {
    handleSelect(id);
    requestAnimationFrame(() => {
      timelineViewRef.current?.scrollToElement(id);
    });
  };

  const handleCenterGroup = (groupId) => {
    timelineViewRef.current?.scrollToGroup(groupId);
  };

  useEffect(() => {
    if (!selection && isRightMaximized && rightLockState !== "open") {
      setIsRightMaximized(false);
    }
  }, [selection, isRightMaximized, rightLockState]);

  const handleToggleTag = (tag) => {
    setActiveTags((prev) => {
      if (prev.includes(tag)) {
        return prev.filter((value) => value !== tag);
      }
      return [...prev, tag];
    });
    setHiddenTags((prev) => prev.filter((value) => value !== tag));
  };

  const handleToggleHiddenTag = (tag) => {
    setHiddenTags((prev) => {
      if (prev.includes(tag)) {
        return prev.filter((value) => value !== tag);
      }
      return [...prev, tag];
    });
    setActiveTags((prev) => prev.filter((value) => value !== tag));
  };

  const handleClearTags = () => {
    setActiveTags([]);
    setHiddenTags([]);
  };

  // Random ids: note files are named after them, so a reused id would adopt a deleted group's note
  const handleAddGroup = (parentId = null) => {
    const nextId = generateUniqueRandomElementId(timelineData?.file?.groups, "group");
    setTimelineData((prevData) => {
      const existing = Array.isArray(prevData.file?.groups) ? prevData.file.groups : [];
      const existingTitles = new Set(existing.map((group) => group?.title));
      let nextIndex = existing.length + 1;
      while (existingTitles.has(`Group ${nextIndex}`)) nextIndex += 1;

      const nextGroup = {
        id: nextId,
        title: `Group ${nextIndex}`,
        order: existing.length,
        stack: existing.length,
        visible: true,
        locked: false,
        hideBand: false,
        layout: GROUP_FIT,
      };
      const groups = [...existing, nextGroup];

      const updatedData = {
        ...prevData,
        file: {
          ...prevData.file,
          groups: parentId ? moveGroup(groups, nextId, parentId, "inside") : groups,
        },
      };

      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
    handleSelectGroup(nextId);
    setEditRequestFocus("title");
    setEditRequestId(nextId);
  };

  // Replaces instead of merging, so properties removed in the panel stay removed
  const handleReplaceGroup = (nextGroup) => {
    setTimelineData((prevData) => {
      const updatedData = {
        ...prevData,
        file: {
          ...prevData.file,
          groups: (prevData.file?.groups ?? []).map((group) => (group.id === nextGroup.id ? nextGroup : group)),
        },
      };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleSetGroupParent = (groupId, parentId, layout) => {
    setTimelineData((prevData) => {
      const groups = prevData.file?.groups ?? [];
      const rootId = getGroupAncestors(groupId, getGroupParents(groups)).at(-1);
      const nextGroups = parentId
        ? moveGroup(groups, groupId, parentId, "inside")
        : rootId ? moveGroup(groups, groupId, rootId, "after") : groups;
      if (nextGroups === groups) return prevData;
      const updatedData = {
        ...prevData,
        file: { ...prevData.file, groups: nextGroups.map((group) => (group.id === groupId ? { ...group, layout: layout ?? getFittedLayout(group) } : group)) },
      };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleUpdateGroup = (groupId, updates) => {
    if (!groupId || !updates || typeof updates !== "object") return;
    setTimelineData((prevData) => {
      const existing = Array.isArray(prevData.file?.groups) ? prevData.file.groups : [];
      const baseGroups = existing.length > 0 ? existing : [DEFAULT_GROUP];
      const nextGroups = baseGroups.map((group) => (
        group.id === groupId ? { ...group, ...updates } : group
      ));
      const hasMatch = baseGroups.some((group) => group.id === groupId);
      const finalGroups = hasMatch
        ? nextGroups
        : [...nextGroups, { ...DEFAULT_GROUP, id: groupId, ...updates }];
      const updatedData = {
        ...prevData,
        file: {
          ...prevData.file,
          groups: finalGroups,
        },
      };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleSetGroupsCollapsed = useCallback((groupIds, isCollapsed) => {
    setTimelineData((prevData) => {
      if (!prevData?.file?.groups) return prevData;
      const updatedData = {
        ...prevData,
        file: { ...prevData.file, groups: setGroupsCollapsed(prevData.file.groups, groupIds, isCollapsed) },
      };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  }, [saveCurrentTimeline]);

  const handleReplaceTagItem = (item) => {
    setTimelineData((prevData) => {
      const updatedData = { ...prevData, file: withTagItem(prevData.file, item) };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleMoveTag = (tag, propertyId) => {
    handleReplaceTagItem({ ...getTagItem(timelineData.file.tagDetails, tag), property: propertyId });
  };

  const isTagAllowed = (tag) => {
    if ([...tag].length > TAG_MAX_LENGTH) {
      showToast(t("app:toasts.tagTooLong", "Tags must be {{max}} characters or fewer", { max: TAG_MAX_LENGTH }), "error", 4000);
      return false;
    }
    if (!isValidTagValue(tag)) {
      showToast(t("app:toasts.tagInvalid", "Tags cannot contain {{characters}}", { characters: ', # | ( ) ~ " < >' }), "error", 4000);
      return false;
    }
    return true;
  };

  const showTagInProperty = (tag, property) =>
    showToast(t("app:toasts.tagInProperty", "“{{tag}}” is already in {{property}}", { tag, property: property.name }), "error", 4000);

  const canAddToProperty = (tag, propertyId) => {
    if (!isTagAllowed(tag)) return false;
    const current = getTagProperties(timelineData.file).get(tag);
    if (!current || current.id === propertyId) return true;
    showTagInProperty(tag, current);
    return false;
  };

  const handleAddTag = (propertyId = null) => {
    const base = propertyId ? "Untitled" : "New Tag";
    let tag = base;
    for (let n = 2; allTags.includes(tag); n += 1) tag = `${base} ${n}`;
    handleMoveTag(tag, propertyId);
    handleEditTagName(tag);
  };

  const handleEditTagName = (tag) => {
    handleSelectTag(tag);
    setEditRequestFocus("title");
    setEditRequestId(getTagItem(timelineData.file.tagDetails, tag).id);
  };

  const handleDeleteTag = (tag) => {
    setTimelineData((prevData) => {
      const updatedData = deleteTag(prevData, tag);
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleRenameTag = (tag, title) => {
    const nextTag = normalizeTagValue(title);
    if (nextTag === tag || !isTagAllowed(nextTag)) return false;
    const tagProperties = getTagProperties(timelineData.file);
    const current = tagProperties.get(nextTag);
    if (current && tagProperties.has(tag) && current !== tagProperties.get(tag)) {
      showTagInProperty(nextTag, current);
      return false;
    }

    const swap = (tags) => replaceTag(tags, tag, nextTag);
    const follow = (prev) => (prev?.kind === "tag" && prev.id === tag ? { ...prev, id: nextTag } : prev);
    setActiveTags(swap);
    setHiddenTags(swap);
    setPinnedTags(swap);
    setSelection(follow);
    setLastSelection(follow);
    timelineViewRef.current?.renameTagInFilter(tag, nextTag);
    setTimelineData((prevData) => {
      const updatedData = renameTag(prevData, tag, nextTag);
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
    if (allTags.includes(nextTag)) showToast(t("app:toasts.tagsMerged", "Merged into the existing tag “{{tag}}”", { tag: nextTag }), "success", 4000);
    return true;
  };

  const handleSetElementGroup = (elementId, groupTitle) => {
    if (!elementId || !groupTitle?.trim()) return;
    const title = groupTitle.trim();
    setTimelineData((prevData) => {
      const existing = Array.isArray(prevData.file?.groups) ? prevData.file.groups : [];
      let group = findGroupByName(existing, title);
      let updatedGroups = existing;
      if (!group) {
        const nextId = generateUniqueRandomElementId(existing, "group");
        group = { id: nextId, title, order: existing.length, stack: existing.length, visible: true, locked: false, hideBand: true, layout: GROUP_FIT };
        updatedGroups = [...existing, group];
      }
      const updatedElements = (prevData.elements ?? []).map((el) =>
        el.id === elementId ? { ...el, groupId: group.id } : el
      );
      const updatedData = { ...prevData, file: { ...prevData.file, groups: updatedGroups }, elements: updatedElements };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  // Copies a tag or group color onto its elements as their own color
  const handleApplyColorToElements = ({ tag, groupId }) => {
    if (!timelineData?.file) return;
    const color = tag
      ? timelineData.file.tagColors?.[tag]
      : timelineData.file.groups?.find((g) => g.id === groupId)?.bgColor;
    if (!color) return;
    const matches = (el) => (tag ? Array.isArray(el.tags) && el.tags.includes(tag) : el.groupId === groupId);
    const count = timelineData.elements.filter(matches).length;
    if (count === 0) return;

    setTimelineData((prevData) => {
      const updatedData = {
        ...prevData,
        elements: prevData.elements.map((el) => (matches(el) ? { ...el, color } : el)),
      };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
    showToast(t("app:toasts.colorApplied", { count, defaultValue_one: "Color applied to {{count}} element", defaultValue_other: "Color applied to {{count}} elements" }));
  };

  const handleUpdateTagColor = (tag, color) => {
    if (!tag) return;
    setTimelineData((prevData) => {
      const prevTagColors = prevData.file?.tagColors || {};
      const nextTagColors = color
        ? { ...prevTagColors, [tag]: color }
        : Object.fromEntries(Object.entries(prevTagColors).filter(([k]) => k !== tag));
      const updatedData = {
        ...prevData,
        file: { ...prevData.file, tagColors: nextTagColors },
      };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleDeleteGroup = (groupId) => {
    if (!groupId) return;
    setTimelineData((prevData) => {
      const existing = Array.isArray(prevData.file?.groups) ? prevData.file.groups : [];
      const baseGroups = existing.length > 0 ? existing : [DEFAULT_GROUP];
      if (baseGroups.length <= 1) return prevData;

      const { groups: remainingGroups, elementsGroupId } = removeGroup(baseGroups, groupId);
      if (!elementsGroupId) return prevData;

      const nextElements = (prevData.elements || []).map((element) => {
        if ((element.type === "event" || element.type === "span") && element.groupId === groupId) {
          return { ...element, groupId: elementsGroupId };
        }
        return element;
      });

      const updatedData = {
        ...prevData,
        file: {
          ...prevData.file,
          groups: remainingGroups,
        },
        elements: nextElements,
      };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleFilterByTag = (tag) => {
    setActiveTags([tag]);
    setHiddenTags((prev) => prev.filter((value) => value !== tag));
  };

  const handleTogglePinnedTag = (tag) => {
    if (!tag) return;
    const nextPinnedTags = pinnedTags.includes(tag)
      ? pinnedTags.filter((value) => value !== tag)
      : [...pinnedTags, tag];
    setPinnedTags(nextPinnedTags);
    setTimelineData((prevData) => {
      if (!prevData?.file) return prevData;
      const nextFile = { ...prevData.file };
      if (nextPinnedTags.length > 0) {
        nextFile.pinnedTags = nextPinnedTags;
      } else {
        delete nextFile.pinnedTags;
      }
      const updatedData = { ...prevData, file: nextFile };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleEditRequestHandled = () => {
    setEditRequestId(null);
    setEditRequestFocus(null);
  };

  const handleEditElement = (id) => {
    setSelectedId(id);
    setEditRequestFocus(null);
    setEditRequestId(id);
  };

  const handleRequestDelete = (elementId) => {
    if (!timelineData?.elements) return;
    const ids = new Set(Array.isArray(elementId) ? elementId : [elementId]);
    const targets = timelineData.elements.filter((el) => ids.has(el.id));
    if (!targets.length) return;
    setDeleteElementDialog(targets);
    setDeleteElementWithNotes(false);
    setDeleteElementWithImage(false);
  };

  const handleConfirmDeleteElement = async () => {
    const targets = deleteElementDialog;
    if (!targets?.length) return;
    const timelineId = getStorageId(timelineData?.file) || 'timeline';
    const deletedIds = new Set(targets.map((el) => el.id));
    const removedImages = new Set();
    for (const element of targets) {
      if (deleteElementWithNotes && element.noteFile) {
        await deleteNote({ timelineId, filename: element.noteFile }).catch(console.error);
      }
      if (deleteElementWithImage) {
        const filename = getLocalThumbnailFilename(element.thumbnail);
        // Don't delete the file if a surviving element still references the same image
        const sharedWithSurvivor = filename && timelineData?.elements?.some(
          (el) => !deletedIds.has(el.id) && getLocalThumbnailFilename(el.thumbnail) === filename
        );
        if (filename && !sharedWithSurvivor && !removedImages.has(filename)) {
          removedImages.add(filename);
          await deleteAsset({ timelineId, filename }).catch(console.error);
        }
      }
    }
    handleDelete([...deletedIds]);
    setDeleteElementDialog(null);
  };

  const handleUpdate = async (updatedElement) => {
    const originalId = updatedElement.id;

    setTimelineData((prevData) => {
      const nextElement = { ...updatedElement };
      if (!nextElement.dateLabel) delete nextElement.dateLabel;
      if (!nextElement.startLabel) delete nextElement.startLabel;
      if (!nextElement.endLabel) delete nextElement.endLabel;
      delete nextElement.dateInput;
      delete nextElement.startInput;
      delete nextElement.endInput;

      const updatedData = updateElementWithNewId(prevData, nextElement, originalId);

      
      saveCurrentTimeline(updatedData)
        .then(() => {
          console.log('Timeline saved to file successfully');
        })
        .catch((error) => {
          console.error('Failed to save timeline to file:', error);
        });

      return updatedData;
    });
  };

  // every element, group and tag pointing at the old note follows it to its new name. loyal little things
  const handleNoteFileRenamed = useCallback((oldRef, newRef) => {
    if (!oldRef || !newRef || oldRef === newRef) return;
    setTimelineData((prevData) => {
      const usesNote = (item) => item?.noteFile === oldRef;
      const fileKeys = ["groups", "tagDetails"].filter((key) => prevData?.file?.[key]?.some(usesNote));
      if (!prevData?.elements?.some(usesNote) && fileKeys.length === 0) return prevData;
      const relink = (item) => (usesNote(item) ? { ...item, noteFile: newRef } : item);
      const updatedData = {
        ...prevData,
        elements: prevData.elements.map(relink),
      };
      for (const key of fileKeys) updatedData.file = { ...updatedData.file, [key]: prevData.file[key].map(relink) };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  }, [saveCurrentTimeline]);

  // Coordinates picked by clicking the map while the right panel picker is armed
  const handleCoordinatePicked = useCallback(({ lat, lng }) => {
    const targetId = coordPickRequest?.id;
    if (!targetId || !Number.isFinite(lat) || !Number.isFinite(lng)) return;

    setTimelineData((prevData) => {
      if (!prevData?.elements?.some((el) => el.id === targetId)) return prevData;
      const updatedData = {
        ...prevData,
        elements: prevData.elements.map((el) => (el.id === targetId ? { ...el, lat, lng } : el)),
      };

      saveCurrentTimeline(updatedData).catch(console.error);

      return updatedData;
    });

    setCoordPickRequest(null);
  }, [coordPickRequest?.id, saveCurrentTimeline]);

  useEffect(() => {
    if (!coordPickRequest?.id) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") setCoordPickRequest(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [coordPickRequest?.id]);

  // Drop the armed picker when its element is deselected, deleted, or maps get turned off
  useEffect(() => {
    if (!coordPickRequest?.id) return;
    const stillValid = selectedId === coordPickRequest.id &&
      timelineData?.file?.useMaps &&
      timelineData?.elements?.some((el) => el.id === coordPickRequest.id);
    if (!stillValid) setCoordPickRequest(null);
  }, [coordPickRequest?.id, selectedId, timelineData?.file?.useMaps, timelineData?.elements]);

  const handleAddEvent = (groupId, clickYear, clickCoords) => {
    if (!timelineData?.file) return;
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    const fallbackMid = (timelineData.file.start + timelineData.file.end) / 2;
    const baseYear = Number.isFinite(clickYear) ? clickYear : Number.isFinite(viewportYearRef.current) ? viewportYearRef.current : fallbackMid;
    const clampedYear = clamp(baseYear, timelineData.file.start, timelineData.file.end);
    const snappedYear = timelineData.file.useCalendar === true ? snapToDayGrid(clampedYear) : Math.round(clampedYear);
    const eventId = generateUniqueRandomElementId(timelineData.elements, "event");
    const newEvent = {
      id: eventId,
      type: "event",
      title: t("timeline:defaultElementTitle.event", "New Event"),
      date: snappedYear,
      groupId: groupId || null,
      parents: [],
      eventLineStyle: "solid",
      eventBorderStyle: "solid",
    };
    if (Number.isFinite(clickCoords?.lat) && Number.isFinite(clickCoords?.lng)) {
      newEvent.lat = clickCoords.lat;
      newEvent.lng = clickCoords.lng;
    }

    setTimelineData((prevData) => {
      const updatedData = {
        ...prevData,
        elements: [...prevData.elements, newEvent],
      };

      saveCurrentTimeline(updatedData).catch(console.error);

      return updatedData;
    });

    setSelectedId(newEvent.id);
    setEditRequestFocus("title");
    setEditRequestId(newEvent.id);
  };

  const handleAddSpan = (groupId, clickYear, clickCoords, endYear) => {
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    const range = timelineData.file.end - timelineData.file.start;
    const duration = Math.max(1, Math.floor(range / 4));
    const fallbackStart = timelineData.file.start + Math.floor(range / 2);
    const baseStart = Number.isFinite(clickYear) ? clickYear : Number.isFinite(viewportYearRef.current) ? viewportYearRef.current : fallbackStart;
    const start = clamp(baseStart, timelineData.file.start, timelineData.file.end);
    const snappedStart = timelineData.file.useCalendar === true ? snapToDayGrid(start) : Math.round(start);
    const end = Number.isFinite(endYear)
      ? clamp(timelineData.file.useCalendar === true ? snapToDayGrid(endYear) : Math.round(endYear), snappedStart, timelineData.file.end)
      : clamp(snappedStart + duration, timelineData.file.start, timelineData.file.end);

    const spanId = generateUniqueRandomElementId(timelineData.elements, "span");
    const defaultGroupId = groupId || timelineData.file?.groups?.[0]?.id || DEFAULT_GROUP_ID;
    const newSpan = {
      id: spanId,
      type: "span",
      title: t("timeline:defaultElementTitle.span", "New Span"),
      start: snappedStart,
      end,
      groupId: defaultGroupId,
      color: "#A6977E",
    };
    if (Number.isFinite(clickCoords?.lat) && Number.isFinite(clickCoords?.lng)) {
      newSpan.lat = clickCoords.lat;
      newSpan.lng = clickCoords.lng;
    }

    setTimelineData((prevData) => {
      const updatedData = {
        ...prevData,
        elements: [...prevData.elements, newSpan],
      };

      saveCurrentTimeline(updatedData).catch(console.error);

      return updatedData;
    });

    setSelectedId(newSpan.id);
    setEditRequestFocus("title");
    setEditRequestId(newSpan.id);
  };

  const handleAddEra = (_clickYear, clickCoords) => {
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    const tlStart = timelineData.file.start;
    const tlEnd = timelineData.file.end;
    const range = tlEnd - tlStart;
    const duration = Math.max(1, Math.floor(range / 3));

    const topLevelEras = timelineData.elements
      .filter((el) => el.type === "era")
      .sort((a, b) => a.start - b.start);

    const isFree = (s, e) => !topLevelEras.some((era) => s < era.end && e > era.start);

    const useCalendar = timelineData.file.useCalendar === true;
    const snapStart = useCalendar ? snapToDayGrid : Math.ceil;
    const snapEnd = useCalendar ? snapToDayGrid : (v) => v;

    // Try placing after each existing top-level era, then at timeline start
    const candidates = [tlStart, ...topLevelEras.map((era) => era.end)];
    let start = tlStart;
    let end = clamp(tlStart + duration, tlStart, tlEnd);
    for (const candidate of candidates) {
      const s = clamp(snapStart(candidate), tlStart, tlEnd);
      const e = clamp(snapEnd(s + duration), tlStart, tlEnd);
      if (e > s && isFree(s, e)) {
        start = s;
        end = e;
        break;
      }
    }

    const eraId = generateUniqueRandomElementId(timelineData.elements, "era");
    const newEra = {
      id: eraId,
      type: "era",
      title: t("timeline:defaultElementTitle.era", "New Era"),
      start,
      end,
      color: "#F4D05A",
    };
    if (Number.isFinite(clickCoords?.lat) && Number.isFinite(clickCoords?.lng)) {
      newEra.lat = clickCoords.lat;
      newEra.lng = clickCoords.lng;
    }

    setTimelineData((prevData) => {
      const updatedData = {
        ...prevData,
        elements: [...prevData.elements, newEra],
      };

      saveCurrentTimeline(updatedData).catch(console.error);

      return updatedData;
    });

    setSelectedId(newEra.id);
    setEditRequestFocus("title");
    setEditRequestId(newEra.id);
  };

  const handleDuplicateElement = (elementId) => {
    setTimelineData((prevData) => {
      const original = prevData.elements.find((el) => el.id === elementId);
      if (!original) return prevData;

      const nextTitle = `${original.title} Copy`;
      const nextId = generateUniqueRandomElementId(prevData.elements, original.type);

      const baseCopy = {
        ...original,
        id: nextId,
        title: nextTitle,
      };

      if (original.type === "span") {
        delete baseCopy.parent;
        delete baseCopy.extendFrom;
        delete baseCopy.extraParents;
        delete baseCopy.mergeParent;
        delete baseCopy.mergeParents;
      }

      const updatedData = {
        ...prevData,
        elements: [...prevData.elements, baseCopy],
      };

      saveCurrentTimeline(updatedData).catch(console.error);

      return updatedData;
    });
  };

  // Keeps the id so selection, notes and undo carry over
  const handleConvertElement = (elementId, toType) => {
    const file = timelineData?.file;
    const original = timelineData?.elements.find((el) => el.id === elementId);
    if (!file || !original || original.type === toType) return;

    let converted;
    if (toType === "span") {
      // eslint-disable-next-line no-unused-vars
      const { date, dateLabel, time, approximate, parents, eventLineStyle, eventBorderStyle, ...rest } = original;
      const precision = file.useCalendar === true ? parseTimelineInput(dateLabel ?? date).precision : null;
      let end;
      if (precision === "day") {
        const { year, month } = fractionalYearToDate(date);
        end = snapToDayGrid(date + 1 / (daysInMonth(year, month) * 12));
      } else if (precision === "month") {
        end = snapToMonthGrid(date + 1 / 12);
      } else {
        end = date + 1;
      }
      end = Math.max(date, Math.min(end, file.end));
      converted = {
        ...rest,
        type: "span",
        start: date,
        end,
        groupId: rest.groupId || file.groups?.[0]?.id || DEFAULT_GROUP_ID,
        color: rest.color || "#A6977E",
      };
      if (dateLabel) converted.startLabel = dateLabel;
      if (time) converted.startTime = time;
      if (approximate) converted.approxStart = true;
    } else if (toType === "event") {
      // eslint-disable-next-line no-unused-vars
      const { start, end, startLabel, endLabel, startTime, endTime, approxStart, approxEnd, parent, extendFrom, extraParents, mergeParent, mergeParents, spanSize, fuzzyStart, fuzzyEnd, breaks, ...rest } = original;
      converted = {
        ...rest,
        type: "event",
        date: start,
        parents: [],
        eventLineStyle: "solid",
        eventBorderStyle: "solid",
      };
      if (startLabel) converted.dateLabel = startLabel;
      if (startTime) converted.time = startTime;
      if (approxStart) converted.approximate = true;
    } else {
      return;
    }

    setTimelineData((prevData) => {
      const elements = prevData.elements.map((original) => {
        // Only events connect, so a converted element loses its connections on both sides
        if (original.id === elementId) return withConnections(converted, []);
        const el = withoutConnections(original, new Set([elementId]));
        if (toType !== "event") return el;
        // A span that becomes an event can no longer be a parent
        if (el.type === "event" && el.parents?.includes(elementId)) {
          return { ...el, parents: el.parents.filter((id) => id !== elementId) };
        }
        if (el.type === "span" && [...getSpanParents(el), ...getMergeParents(el)].includes(elementId)) {
          const removed = new Set([elementId]);
          return withoutSpanParents(withoutMergeParents(el, removed), removed);
        }
        return el;
      });
      const updatedData = { ...prevData, elements };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });

    setSelectedId(elementId);
    if (toType === "span") {
      setEditRequestFocus("end");
      setEditRequestId(elementId);
    }
  };

  const handleDelete = (elementId) => {
    const toDelete = new Set(Array.isArray(elementId) ? elementId : [elementId]);
    setTimelineData((prevData) => {
      const filteredElements = prevData.elements.filter((el) => !toDelete.has(el.id));

      const cleanedElements = filteredElements.map((original) => {
        const el = withoutConnections(original, toDelete);
        if (el.type === "event" && el.parents?.some((id) => toDelete.has(id))) {
          return {
            ...el,
            parents: el.parents.filter((id) => !toDelete.has(id)),
          };
        }

        return el.type === "span" ? withoutSpanParents(withoutMergeParents(el, toDelete), toDelete) : el;
      });

      const updatedData = {
        ...prevData,
        elements: cleanedElements,
      };
      if (prevData.file?.mapLegPaths) {
        const mapLegPaths = pruneLegPaths(prevData.file.mapLegPaths, toDelete);
        updatedData.file = { ...prevData.file, mapLegPaths };
        if (!mapLegPaths) delete updatedData.file.mapLegPaths;
      }

      saveCurrentTimeline(updatedData).catch(console.error);

      return updatedData;
    });

    setSelectedId(null);
  };

  const handleUpdateTimeline = useCallback((patch) => {
    // Patch: only the settings the user changed are present, so untouched fields aren't clobbered.
    const { title, start, end } = patch;
    if ("dateFormat" in patch) setActiveDateFormat(patch.dateFormat || "MDY");
    if ("timeFormat" in patch) setActiveTimeFormat(patch.timeFormat || "12");
    if ("noYearZero" in patch) setActiveNoYearZero(patch.noYearZero === true);
    const parsedStart = parseTimelineInput(start);
    const parsedEnd = parseTimelineInput(end);
    setTimelineData((prevData) => {
      const oldTimelineId = prevData.file?.id?.replace(/-timeline$/, '') || 'timeline';
      const nextTimelineId = title
        ? generateIdFromTitle(title, "timeline").replace(/^timeline-/, "")
        : oldTimelineId;
      const effUseCalendar = ("useCalendar" in patch ? patch.useCalendar : prevData.file?.useCalendar) === true;
      // Patched years are already in the new numbering; everything else stored moves to keep its label
      const flipsNumbering = "noYearZero" in patch && (patch.noYearZero === true) !== (prevData.file?.noYearZero === true);
      const baseFile = flipsNumbering ? migrateFileYears(prevData.file, patch.noYearZero === true) : prevData.file;
      const startValue = parsedStart.value ?? baseFile.start;
      const endValue = parsedEnd.value ?? baseFile.end;
      const nextFile = {
        ...baseFile,
        ...patch,
        id: `${nextTimelineId}-timeline`,
        start:
          effUseCalendar && parsedStart.precision !== "day"
            ? snapToMonthGrid(startValue)
            : startValue,
        end:
          effUseCalendar && parsedEnd.precision !== "day"
            ? snapToMonthGrid(endValue)
            : endValue,
      };

      // Normalize the merged file; operate on nextFile so untouched fields are preserved.
      delete nextFile.breaks;
      if (!nextFile.startLabel) delete nextFile.startLabel;
      if (!nextFile.endLabel) delete nextFile.endLabel;
      delete nextFile.useMonths;
      delete nextFile.useDays;
      delete nextFile.datePrecision;
      if (!nextFile.useCalendar) delete nextFile.useCalendar;
      if (!nextFile.tickDensity || nextFile.tickDensity === 1) delete nextFile.tickDensity;
      if (!nextFile.scaleSections || nextFile.scaleSections.length === 0) delete nextFile.scaleSections;
      if (!nextFile.scaleType || nextFile.scaleType === "default") delete nextFile.scaleType;
      if (!nextFile.logScaleFactor || nextFile.scaleType !== "logarithmic") delete nextFile.logScaleFactor;
      if (!nextFile.dateFormat || nextFile.dateFormat === "MDY") delete nextFile.dateFormat;
      const defaultTimeFormat = nextFile.dateFormat === "ISO" ? "24" : "12";
      if (!nextFile.timeFormat || nextFile.timeFormat === defaultTimeFormat) delete nextFile.timeFormat;
      if (!nextFile.layout) delete nextFile.layout;
      if (!nextFile.branchOrdering) delete nextFile.branchOrdering;
      if (!nextFile.fixedEventHeight) delete nextFile.fixedEventHeight;
      delete nextFile.compactEvents;
      delete nextFile.eventHeight;
      if (!nextFile.eventWidth || nextFile.eventWidth === 150) delete nextFile.eventWidth;
      if (!nextFile.eventFontSize || nextFile.eventFontSize === 10) delete nextFile.eventFontSize;
      if (!nextFile.thinConnectors) delete nextFile.thinConnectors;
      if (!nextFile.spanLabelsOutside) delete nextFile.spanLabelsOutside;
      if (!nextFile.curvedConnections) delete nextFile.curvedConnections;
      if (!nextFile.eventLinesToGroupBottom) delete nextFile.eventLinesToGroupBottom;
      if (!nextFile.hideDecimals) delete nextFile.hideDecimals;
      if (!nextFile.showGrid) delete nextFile.showGrid;
      if (!nextFile.showTodayLine) delete nextFile.showTodayLine;
      if (!nextFile.showDurations) delete nextFile.showDurations;
      if (!nextFile.showElapsed) delete nextFile.showElapsed;
      if (!nextFile.spanColorEvents) delete nextFile.spanColorEvents;
      if (!nextFile.disableGroups) delete nextFile.disableGroups;
      if (!nextFile.panelGroupMode || nextFile.panelGroupMode === "default") delete nextFile.panelGroupMode;
      if (!nextFile.nestEraSubGroups) delete nextFile.nestEraSubGroups;
      if (!nextFile.autoHideEmptyGroups) delete nextFile.autoHideEmptyGroups;
      delete nextFile.useEraGroupsInPanel;
      delete nextFile.useSpanGroupsInPanel;
      if (!nextFile.keepSelection) delete nextFile.keepSelection;
      if (!nextFile.useWiki) delete nextFile.useWiki;
      if (!nextFile.useSpreadsheet) delete nextFile.useSpreadsheet;
      if (!nextFile.useMaps) delete nextFile.useMaps;
      if (!nextFile.mapTileUrl) delete nextFile.mapTileUrl;
      if (!nextFile.mapLimitToViewportYear) delete nextFile.mapLimitToViewportYear;
      if (!nextFile.mapDateFilter || nextFile.mapDateFilter === "all") delete nextFile.mapDateFilter;
      if (!nextFile.mapEventMarker || nextFile.mapEventMarker === "pin") delete nextFile.mapEventMarker;
      if (!nextFile.mapSpanMarker || nextFile.mapSpanMarker === "circle") delete nextFile.mapSpanMarker;
      if (!nextFile.mapEraMarker || nextFile.mapEraMarker === "diamond") delete nextFile.mapEraMarker;
      if (!nextFile.mapRoutes || nextFile.mapRoutes === "off") delete nextFile.mapRoutes;
      if (!nextFile.mapGlobe) delete nextFile.mapGlobe;
      if (!nextFile.mapGlobeHideFarSide) delete nextFile.mapGlobeHideFarSide;
      if (!nextFile.mapGlobeHideGlow) delete nextFile.mapGlobeHideGlow;
      if (!nextFile.mapGlobeStars) delete nextFile.mapGlobeStars;
      if (!nextFile.mapHideRouteArrows) delete nextFile.mapHideRouteArrows;
      if (!nextFile.mapShowProperties) delete nextFile.mapShowProperties;
      if (!nextFile.approxID) delete nextFile.approxID;
      if (!nextFile.durationUnit) delete nextFile.durationUnit;
      if (!nextFile.noYearZero) delete nextFile.noYearZero;
      if (!nextFile.negIDPrefix) delete nextFile.negIDPrefix;
      if (!nextFile.posIDPrefix) delete nextFile.posIDPrefix;
      if (!nextFile.font || String(nextFile.font).toLowerCase() === "default") delete nextFile.font;

      const updatedData = {
        ...prevData,
        file: nextFile,
      };
      if (flipsNumbering && Array.isArray(prevData.elements)) {
        updatedData.elements = prevData.elements.map((el) => migrateElementYears(el, patch.noYearZero === true));
      }

      // The physical file lives at currentTimelineId, which carries the folder; file.id never does
      const oldPathId = currentTimelineIdRef.current || oldTimelineId;
      const folderPrefix = oldPathId.includes('/') ? oldPathId.slice(0, oldPathId.lastIndexOf('/') + 1) : '';
      const nextPathId = `${folderPrefix}${nextTimelineId}`;

      // Rename only on an actual title edit; a HomePage rename legitimately leaves title and filename out of sync
      const titleChanged = title !== prevData.file?.title;
      if (titleChanged && nextPathId !== oldPathId) {
        // The effect syncing this ref runs post-render, too late for the save below
        currentTimelineIdRef.current = nextPathId;
        setCurrentTimelineId(nextPathId);
        const oldTitle = prevData.file?.title;
        enqueuePersist(async () => {
          const result = await renameTimeline({ oldId: oldPathId, newId: nextPathId });
          if (result?.error === 'EXISTS') {
            setSettingsRenameError(`A timeline named "${title}" already exists. Keeping the name "${oldTitle}".`);
            const revertedData = { ...updatedData, file: { ...updatedData.file, id: `${oldTimelineId}-timeline`, title: oldTitle } };
            currentTimelineIdRef.current = oldPathId;
            setCurrentTimelineId(oldPathId);
            setTimelineData(revertedData);
            return saveTimelineToFile(revertedData, oldPathId);
          }
          setSettingsRenameError("");
          return saveTimelineToFile(updatedData, nextPathId);
        }).catch(console.error);
      } else {
        saveCurrentTimeline(updatedData).catch(console.error);
      }

      return updatedData;
    });
  }, [enqueuePersist, saveCurrentTimeline]);

  // Alt+Scroll stretch commit; bypasses handleUpdateTimeline's rename path
  const handleDetailLevelChange = useCallback((detailLevel) => {
    setTimelineData((prevData) => {
      if (!prevData?.file) return prevData;
      const updatedData = { ...prevData, file: { ...prevData.file, detailLevel } };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  }, [saveCurrentTimeline]);

  const handlePatchFile = (patch) => {
    setTimelineData((prevData) => {
      const nextFile = { ...prevData.file, ...patch };
      if (!nextFile.panelGroupMode || nextFile.panelGroupMode === "default") delete nextFile.panelGroupMode;
      if (!nextFile.nestEraSubGroups) delete nextFile.nestEraSubGroups;
      if (nextFile.panelSortField !== "name") delete nextFile.panelSortField;
      if (nextFile.panelSortOrder !== "desc") delete nextFile.panelSortOrder;
      if (nextFile.panelTagSortField !== "name") delete nextFile.panelTagSortField;
      if (nextFile.panelTagSortOrder !== "asc") delete nextFile.panelTagSortOrder;
      if (!nextFile.properties?.length) delete nextFile.properties;
      if (!nextFile.mapGlobe) delete nextFile.mapGlobe;
      if (!nextFile.mapLegPaths) delete nextFile.mapLegPaths;
      const updatedData = { ...prevData, file: nextFile };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleUpdateGroups = (nextGroups) => {
    setTimelineData((prevData) => {
      const updatedData = {
        ...prevData,
        file: {
          ...prevData.file,
          groups: nextGroups,
        },
      };
      saveCurrentTimeline(updatedData).catch(console.error);
      return updatedData;
    });
  };

  const handleDownloadJSON = () => {
    const dataStr = JSON.stringify(timelineData, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${timelineData.file?.id || 'timeline'}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(t("app:toasts.jsonSaved", "JSON export saved"));
  };

  const handleDownloadPackage = async () => {
    const baseName = timelineData.file?.uid || timelineData.file?.id?.replace(/-timeline$/, "") || "timeline";
    showToast(t("app:toasts.exportingPackage", "Exporting package..."), "pending", 0);
    let result;
    try {
      result = await exportTimelinePackage(timelineData, `${baseName}.timeline`);
    } finally {
      hideToast();
    }
    if (result?.success && result.skipped?.length > 0) {
      setSkippedFilesNotice({
        title: t("app:skipped.exportTitle", "EXPORT FINISHED"),
        message: t("app:skipped.exportMessage", {
          count: result.skipped.length,
          defaultValue_one: "Package exported, but {{count}} referenced file could not be found and was skipped:",
          defaultValue_other: "Package exported, but {{count}} referenced files could not be found and were skipped:",
        }),
        files: result.skipped,
      });
    } else if (result?.success) {
      showToast(t("app:toasts.packageSaved", "Package export saved"));
    } else if (result && !result.success && !result.canceled) {
      showToast(t("app:toasts.packageFailed", "Package export failed: {{error}}", { error: result.error || t("app:toasts.unknownError", "unknown error") }), "error", 4000);
    }
  };

  const finishImport = async (result) => {
    if (result?.success && result.id) {
      if (result.skipped?.length > 0) {
        setSkippedFilesNotice({
          title: t("app:skipped.importTitle", "IMPORT FINISHED"),
          message: t("app:skipped.importMessage", {
            count: result.skipped.length,
            defaultValue_one: "Imported, but {{count}} bundled file could not be written:",
            defaultValue_other: "Imported, but {{count}} bundled files could not be written:",
          }),
          files: result.skipped,
        });
      }
      await handleLoadTimeline(result.id);
    } else if (result && !result.success && !result.canceled) {
      alert(`Failed to import timeline: ${result.error || "unknown error"}`);
    }
  };

  // sourcePath skips the file picker
  const handleImportTimeline = async (sourcePath) => {
    const result = await importTimeline(
      typeof sourcePath === "string" && sourcePath ? { sourcePath } : undefined
    );
    // CSV needs column mapping first; the caller opens the import modal with it
    if (result?.kind === "csv") return result;
    if (result?.conflict) {
      setImportConflict({ title: result.title, sourcePath: result.sourcePath });
      return;
    }
    await finishImport(result);
  };

  const handleResolveImportConflict = async (resolution) => {
    const conflict = importConflict;
    setImportConflict(null);
    if (!conflict) return;
    await finishImport(await importTimeline({ sourcePath: conflict.sourcePath, resolution }));
  };

  const importConflictModal = importConflict && (
    <div className="settings-backdrop" onClick={() => setImportConflict(null)}>
      <div className="settings-modal confirm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="settings-header">
          <h2 className="settings-title">{t("app:alreadyInLibrary.title", "ALREADY IN LIBRARY")}</h2>
        </div>
        <div className="confirm-content">
          <p className="confirm-text">
            {t("app:alreadyInLibrary.message", "This file looks like \u0022{{title}}\u0022, a timeline that is already in your library. You can open your existing timeline, or import this file as a separate copy alongside it.", { title: importConflict.title })}
          </p>
        </div>
        <div className="confirm-actions">
          <button className="settings-folder-button" onClick={() => setImportConflict(null)}>
            {t("common:actions.cancel", "Cancel")}
          </button>
          <button className="settings-folder-button" onClick={() => handleResolveImportConflict("copy")}>
            {t("app:alreadyInLibrary.importCopy", "Import as Copy")}
          </button>
          <button className="settings-folder-button" onClick={() => handleResolveImportConflict("open-existing")}>
            {t("app:alreadyInLibrary.openExisting", "Open Existing")}
          </button>
        </div>
      </div>
    </div>
  );

  const skippedFilesModal = skippedFilesNotice && (
    <div className="settings-backdrop" onClick={() => setSkippedFilesNotice(null)}>
      <div className="settings-modal confirm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="settings-header">
          <h2 className="settings-title">{skippedFilesNotice.title}</h2>
        </div>
        <div className="confirm-content">
          <p className="confirm-text">{skippedFilesNotice.message}</p>
          <ul className="confirm-file-list">
            {skippedFilesNotice.files.map((file, i) => (
              <li key={i}>{file}</li>
            ))}
          </ul>
        </div>
        <div className="confirm-actions">
          <button className="settings-folder-button" onClick={() => setSkippedFilesNotice(null)}>
            {t("common:actions.ok", "OK")}
          </button>
        </div>
      </div>
    </div>
  );

  const timelinesMoveModal = timelinesMoveDialog && (() => {
    const { count, from, to, nested, gitSyncConnected, cloudSynced, isMoving } = timelinesMoveDialog;
    const hasTimelines = count > 0;
    return (
      <div className="settings-backdrop" onClick={() => { if (!isMoving) setTimelinesMoveDialog(null); }}>
        <div className="settings-modal confirm-modal" onClick={(e) => e.stopPropagation()}>
          <div className="settings-header">
            <h2 className="settings-title">
              {hasTimelines ? t("app:moveTimelines.title", "MOVE TIMELINES?") : t("app:moveTimelines.changeTitle", "CHANGE TIMELINES FOLDER?")}
            </h2>
          </div>
          <div className="confirm-content">
            {hasTimelines && (
              <>
                <p className="confirm-text">
                  {t("app:moveTimelines.message", {
                    count,
                    defaultValue_one: "Your current folder has {{count}} timeline. Move it, with its notes and images, to the new folder?",
                    defaultValue_other: "Your current folder has {{count}} timelines. Move them, with their notes and images, to the new folder?",
                  })}
                </p>
                <ul className="confirm-file-list">
                  <li>{t("app:moveTimelines.from", "From: {{path}}", { path: from })}</li>
                  <li>{t("app:moveTimelines.to", "To: {{path}}", { path: to })}</li>
                </ul>
                <p className="confirm-text">
                  {nested
                    ? t("app:moveTimelines.nested", "The new folder is inside the current one (or contains it), so timelines can't be moved there. You can still switch without moving.")
                    : t("app:moveTimelines.stayHint", "If you don't move them, they stay in the old folder and won't appear in your library until you switch back. Nothing is overwritten in the new folder.")}
                </p>
                {gitSyncConnected && (
                  <p className="confirm-text">
                    {t("app:moveTimelines.gitSyncHint", "Git Sync: timelines left in the old folder stop syncing from this computer. They stay in your repository and on your other devices.")}
                  </p>
                )}
              </>
            )}
            {gitSyncConnected && cloudSynced && (
              <p className="confirm-warning">
                {t("app:moveTimelines.cloudWarning", "This folder looks like it's synced by another service, such as Dropbox or iCloud. Using it with Git Sync can create conflicting or duplicate timelines across devices, so it's best to use one or the other.")}
              </p>
            )}
          </div>
          <div className="confirm-actions">
            <button className="settings-folder-button" disabled={isMoving} onClick={() => setTimelinesMoveDialog(null)}>
              {t("common:actions.cancel", "Cancel")}
            </button>
            {hasTimelines ? (
              <>
                <button className="settings-folder-button" disabled={isMoving} onClick={handleSwitchTimelinesDirOnly}>
                  {t("app:moveTimelines.switchOnly", "Switch Without Moving")}
                </button>
                <button
                  className="settings-folder-button confirm-primary-button"
                  disabled={isMoving || nested}
                  onClick={handleMoveTimelinesAndSwitch}
                >
                  {isMoving ? t("app:moveTimelines.moving", "Moving...") : t("app:moveTimelines.move", "Move Timelines")}
                </button>
              </>
            ) : (
              <button className="settings-folder-button confirm-primary-button" onClick={handleSwitchTimelinesDirOnly}>
                {t("app:moveTimelines.useFolder", "Use This Folder")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  })();

  const handleDownloadPNG = () => {
    // exports photograph the timeline canvas, so make sure it's actually on stage
    if (viewMode !== "timeline") setViewMode("timeline");
    setIsExportPngModalOpen(true);
  };

  const handleExportPng = (options) => {
    setExportPngOptions(options);
    setExportPngProgress({ percent: 0, stage: t("app:exportPng.preparing", "Preparing export...") });
    setDownloadPngTrigger(prev => prev + 1);
  };

  const handleExportProgress = useCallback((progress) => {
    setExportPngProgress(progress);
  }, []);

  const handleExportComplete = useCallback((result) => {
    setExportPngProgress(null);
    // Cancelling the save dialog keeps the export settings open
    if (result?.canceled) return;
    setIsExportPngModalOpen(false);
    if (result?.success) {
      showToast(t("app:toasts.pngSaved", "PNG export saved"));
    } else {
      showToast(t("app:toasts.pngFailed", "PNG export failed: {{error}}", { error: result?.error || t("app:toasts.unknownError", "unknown error") }), "error", 4000);
    }
  }, [showToast, t]);

  const handleDownloadVideo = () => {
    if (viewMode !== "timeline") setViewMode("timeline");
    setIsExportVideoModalOpen(true);
  };

  const handleVideoExportComplete = useCallback((result) => {
    if (result?.canceled) return;
    setIsExportVideoModalOpen(false);
    if (result?.success) {
      showToast(t("app:toasts.videoSaved", "Video export saved"));
    } else {
      showToast(t("app:toasts.videoFailed", "Video export failed: {{error}}", { error: result?.error || t("app:toasts.unknownError", "unknown error") }), "error", 4000);
    }
  }, [showToast, t]);

  const handleLoadTimeline = async (timelineId, hasThumbnail = false) => {
    try {
      if (!window.electron?.loadTimeline) {
        throw new Error("Timeline loading is only available in the desktop app.");
      }
      const loadedTimeline = await window.electron.loadTimeline(timelineId);

      thumbnailExistsRef.current = hasThumbnail;
      setTimelineData(normalizeTimelineData(loadedTimeline));
      setPinnedTags(Array.isArray(loadedTimeline.file?.pinnedTags) ? loadedTimeline.file.pinnedTags : []);
      setCurrentTimelineId(timelineId);
      setDiskReloadNotice(false);
      setSelectedId(null);
    } catch (error) {
      console.error('Failed to load timeline:', error);
      alert(`Failed to load timeline: ${error.message}`);
    }
  };

  // Must run before the timeline unmounts
  const captureTimelineSnapshot = useCallback(() => {
    if (disableThumbnailsRef.current) return null;
    const timelineId = getStorageId(timelineDataRef.current?.file);
    if (!timelineId || !timelineViewRef.current?.captureCardSnapshot || !window.electron?.saveTimelineThumbnail) return null;
    // Nothing edited since load, so the stored card still matches
    if (thumbnailExistsRef.current && historyRef.current.past.length === 0) return null;

    try {
      const rootStyles = getComputedStyle(document.documentElement);
      const background = rootStyles.getPropertyValue("--surface").trim() || "#fffaf4";
      const snapshot = timelineViewRef.current.captureCardSnapshot({ background });
      return snapshot ? { timelineId, snapshot } : null;
    } catch (error) {
      console.warn("Could not read timeline card snapshot:", error);
      return null;
    }
  }, []);

  const saveTimelineCard = useCallback(async ({ timelineId, snapshot }) => {
    try {
      const dataUrl = renderCardThumbnail(snapshot);
      const result = await window.electron.saveTimelineThumbnail({ timelineId, dataUrl });
      if (result?.success === false) throw new Error(result.error || "Thumbnail save failed");
      thumbnailExistsRef.current = true;
      setThumbnailRefreshSignal((value) => value + 1);
    } catch (error) {
      console.warn("Could not update timeline card thumbnail:", error);
    }
  }, []);

  const scheduleCardSave = (pending) => {
    if (!pending) return;
    const run = () => saveTimelineCard(pending);
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 1000 });
    else setTimeout(run, 0);
  };

  const handleFollowLink = async (link) => {
    if (!link?.timeline || !timelineData) return;
    const currentUid = getStorageId(timelineData.file);
    if (link.timeline === currentUid) {
      if (!link.element) return;
      if (!timelineData.elements.some((el) => el.id === link.element)) {
        showToast(t("app:links.elementMissing", "That element isn't here anymore"), "error", 2500);
        return;
      }
      setLinkBackStack((prev) => [...prev, { timelineId: currentTimelineId, title: timelineData.file?.title, selectedId }].slice(-20));
      setPendingLinkSelect({ id: link.element, n: Date.now() });
      return;
    }
    const target = findLinkTarget(normalizeListing(await listTimelines()), link);
    if (!target) {
      showToast(t("app:links.timelineMissing", "Linked timeline not found in your library"), "error", 3000);
      return;
    }
    scheduleCardSave(captureTimelineSnapshot());
    setLinkBackStack((prev) => [...prev, { timelineId: currentTimelineId, title: timelineData.file?.title, selectedId }].slice(-20));
    setPendingLinkSelect(link.element ? { id: link.element, n: Date.now() } : null);
    await handleLoadTimeline(target.id, Boolean(target.thumbnailUrl));
  };

  const handleLinkBack = async () => {
    const entry = linkBackStack[linkBackStack.length - 1];
    if (!entry) return;
    setLinkBackStack((prev) => prev.slice(0, -1));
    if (entry.timelineId !== currentTimelineId) {
      scheduleCardSave(captureTimelineSnapshot());
      await handleLoadTimeline(entry.timelineId);
    }
    setPendingLinkSelect(entry.selectedId ? { id: entry.selectedId, n: Date.now() } : null);
  };

  // land on the linked element once its timeline has actually shown up
  useEffect(() => {
    if (!pendingLinkSelect?.id || !timelineData?.elements) return;
    if (!timelineData.elements.some((el) => el.id === pendingLinkSelect.id)) return;
    const id = pendingLinkSelect.id;
    setPendingLinkSelect(null);
    handleSelect(id);
    requestAnimationFrame(() => requestAnimationFrame(() => timelineViewRef.current?.scrollToElement(id)));
  }, [pendingLinkSelect, timelineData]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleBackToHome = () => {
    // Snapshot needs the live DOM; drawing waits until home has painted
    scheduleCardSave(captureTimelineSnapshot());
    setLinkBackStack([]);
    setPendingLinkSelect(null);
    setTimelineData(null);
    setCurrentTimelineId(null);
    setSelectedId(null);
    setPinnedTags([]);
    setDiskReloadNotice(false);
    setIsSettingsOpen(false);
    setIsAppSettingsOverlayOpen(false);
    setReturnToProjectSettings(false);
    setIsProjectSettingsCovered(false);
    setHomeSettingsSignal(0);
  };

  const handleNewTimeline = () => {
    setIsNewTimelineModalOpen(true);
  };

  // Failures return { error } for inline display; native alerts break input focus in Electron
  const handleCreateTimeline = async (timelineConfig) => {
    // Create new timeline data structure
    const timelineId = generateIdFromTitle(timelineConfig.title, "timeline").replace(/^timeline-/, "");
      const newTimeline = {
        file: {
          id: `${timelineId}-timeline`,
          uid: generateStorageUid(timelineId),
          type: "timeline",
        title: timelineConfig.title,
        appVersion: APP_VERSION,
        start: timelineConfig.start,
        end: timelineConfig.end,
          detailLevel: timelineConfig.detailLevel,
          theme: timelineConfig.theme || defaultThemeKey,
          startLabel: timelineConfig.startLabel,
          endLabel: timelineConfig.endLabel,
          layout: timelineConfig.layout || "Horizontal",
          branchOrdering: timelineConfig.branchOrdering || "later-first",
          useSpreadsheet: timelineConfig.useSpreadsheet || undefined,
          useMaps: timelineConfig.useMaps || undefined,
          useWiki: timelineConfig.useWiki || undefined,
          useCalendar: timelineConfig.useCalendar || undefined,
          groups: [{ ...DEFAULT_GROUP, layout: GROUP_FIT }, ...(timelineConfig.groups || [])],
          ...(timelineConfig.properties?.length && { properties: timelineConfig.properties }),
          ...(timelineConfig.tagDetails?.length && { tagDetails: timelineConfig.tagDetails }),
        },
        elements: timelineConfig.elements || []
      };

    if (!timelineConfig.startLabel) delete newTimeline.file.startLabel;
    if (!timelineConfig.endLabel) delete newTimeline.file.endLabel;

    // Save to file system
    const saveId = timelineConfig.folder ? `${timelineConfig.folder}/${timelineId}` : timelineId;
    try {
      const result = await enqueuePersist(() => saveTimelineToFile(newTimeline, saveId, { create: true }));
      if (!result?.success) {
        if (result?.error === 'EXISTS') {
          return { error: `A timeline named "${timelineConfig.title}" already exists${timelineConfig.folder ? ' in that folder' : ''}. Choose a different name.` };
        }
        throw new Error(result?.error || 'Save failed');
      }

      // Load the newly created timeline
      setIsNewTimelineModalOpen(false);
      currentTimelineIdRef.current = saveId;
      thumbnailExistsRef.current = false;
      setTimelineData(newTimeline);
      setCurrentTimelineId(saveId);
      setSelectedId(null);
      return { success: true };
    } catch (error) {
      console.error('Failed to create timeline:', error);
      return { error: `Failed to create timeline: ${error.message}` };
    }
  };

  const handleDuplicateTimeline = async () => {
    if (!timelineData || !currentTimelineId) return;

    try {
      const folderPrefix = currentTimelineId.includes('/')
        ? currentTimelineId.slice(0, currentTimelineId.lastIndexOf('/') + 1)
        : '';

      let duplicateData = null;
      let saveId = null;
      for (let counter = 1; counter <= 50; counter++) {
        const duplicateName = `${timelineData.file.title} Copy${counter > 1 ? ` ${counter}` : ''}`;
        const duplicateId = generateIdFromTitle(duplicateName, "timeline").replace(/^timeline-/, "");
        const candidateData = {
          ...timelineData,
          file: {
            ...timelineData.file,
            id: `${duplicateId}-timeline`,
            uid: generateStorageUid(duplicateId),
            title: duplicateName,
          },
        };
        const candidateId = `${folderPrefix}${duplicateId}`;
        const result = await enqueuePersist(() => saveTimelineToFile(candidateData, candidateId, { create: true }));
        if (result?.success) {
          duplicateData = candidateData;
          saveId = candidateId;
          break;
        }
        if (result?.error !== 'EXISTS') throw new Error(result?.error || 'Save failed');
      }
      if (!duplicateData) throw new Error('Could not find a free name for the copy');

      const sourceId = getStorageId(timelineData.file) || 'timeline';
      await copyTimelineStorage({ sourceId, targetId: getStorageId(duplicateData.file) });

      // Load the newly created duplicate
      currentTimelineIdRef.current = saveId;
      thumbnailExistsRef.current = false;
      setTimelineData(duplicateData);
      setCurrentTimelineId(saveId);
      setSelectedId(null);
    } catch (error) {
      console.error('Failed to duplicate timeline:', error);
      alert(`Failed to duplicate timeline: ${error.message}`);
    }
  };

  const isElectron = window.electron !== undefined;

  const resolveThemeKey = useCallback((value, fallback = defaultThemeKey) => {
    if (!value) return fallback;
    const lower = String(value).toLowerCase();
    if (lower === "default") return fallback;
    const match = Object.keys(themeConfig.themes || {}).find(
      (key) => key.toLowerCase() === lower
    );
    return match || fallback;
  }, [defaultThemeKey, themeConfig]);

  const resolveFontStack = (family) => {
    const fallback =
      '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    if (!family) return fallback;
    const normalized = String(family);
    const lower = normalized.toLowerCase();
    if (lower === "default") return fallback;
    if (lower === "system") {
      return 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    }
    const safeName = normalized.replace(/([\\"])/g, "\\$1");
    return `"${safeName}", ${fallback}`;
  };

  const getThemeFont = useCallback((themeKeyValue) => {
    const theme = themeConfig.themes?.[themeKeyValue];
    if (!theme?.font?.family) return null;
    return {
      family: theme.font.family,
      cssUrl: theme.font.cssUrl,
    };
  }, [themeConfig]);

  const resolveFontChoice = (setting, themeFont) => {
    const normalized = String(setting || "").trim();
    const lower = normalized.toLowerCase();
    if (!normalized || lower === "default") {
      if (themeFont?.family) {
        return {
          family: themeFont.family,
          source: "theme",
          cssUrl: themeFont.cssUrl,
        };
      }
      return { family: "Inter", source: "inter" };
    }
    if (lower === "system") {
      return { family: "system", source: "system" };
    }
    return { family: normalized, source: "user" };
  };

  useEffect(() => {
    let isMounted = true;

    const loadAppSettings = async () => {
      const [settings, savedKeybinds] = await Promise.all([getAppSettings(), loadKeybinds()]);
      if (!isMounted) return;
      setAppThemePreference(settings?.theme || defaultThemeKey);
      const storedTimelineDir = settings?.timelineStorageDir ?? settings?.storageDir ?? "";
      const storedNotesDir = settings?.notesStorageDir ?? "";
      const storedAssetsDir = settings?.assetsStorageDir ?? "";
      const storedFontFamily = settings?.appFontFamily ?? "Inter";
      const storedFontSize = settings?.appFontSize ?? 14;
      setTimelineStorageDir(storedTimelineDir);
      setNotesStorageDir(storedNotesDir);
      setAssetsStorageDir(storedAssetsDir);
      setAppFontFamily(storedFontFamily);
      setAppFontSize(storedFontSize);
      setHardwareAcceleration(settings?.hardwareAcceleration !== false);
      setStartMaximized(settings?.startMaximized === true);
      setDisableThumbnails(settings?.disableThumbnails === true);
      disableThumbnailsRef.current = settings?.disableThumbnails === true;
      setZoomStretchesTime(settings?.zoomStretchesTime === true);
      setLargeViewSwitcher(settings?.largeViewSwitcher === true);
      setStickyNoteEditorHeader(settings?.stickyNoteEditorHeader !== false);
      setKeybinds(savedKeybinds);
    };

    loadAppSettings();
    return () => {
      isMounted = false;
    };
  }, [defaultThemeKey]);

  useEffect(() => {
    const resolved = resolveThemeKey(appThemePreference);
    setAppThemeKey(resolved);
  }, [appThemePreference, resolveThemeKey]);

  useEffect(() => {
    if (!timelineData) {
      setThemeKey(appThemeKey);
    }
  }, [appThemeKey, timelineData]);

  useEffect(() => {
    applyTheme(themeConfig, themeKey);
  }, [themeKey, themeConfig]);

  useEffect(() => {
    const styleId = "user-fonts";
    const style =
      document.getElementById(styleId) || document.createElement("style");
    style.id = styleId;
    const css = (availableFonts || [])
      .map((font) => {
        const name = String(font.name || "").replace(/([\\"])/g, "\\$1");
        if (!name || !font.fileUrl) return "";
        const isItalic = /italic/i.test(name);
        return `@font-face{font-family:"${name}";src:url("${font.fileUrl}") format("${font.format}");font-weight:normal;font-style:${isItalic ? "italic" : "normal"};font-display:swap;}`;
      })
      .filter(Boolean)
      .join("\n");
    style.textContent = css;
    if (!style.parentNode) {
      document.head.appendChild(style);
    }
  }, [availableFonts]);

  useEffect(() => {
    const themeFont = getThemeFont(themeKey);
    const appChoice = resolveFontChoice(appFontFamily, themeFont);
    const timelineSetting = timelineData?.file?.font;
    const useAppFont =
      !timelineSetting || String(timelineSetting).toLowerCase() === "default";
    const timelineChoice = useAppFont
      ? appChoice
      : resolveFontChoice(timelineSetting, null);
    const finalChoice = timelineData ? timelineChoice : appChoice;

    document.documentElement.style.setProperty(
      "--app-font-family",
      resolveFontStack(finalChoice.family)
    );
    document.documentElement.style.setProperty(
      "--app-font-size",
      `${Number(appFontSize) || 14}px`
    );
    document.documentElement.style.setProperty(
      "--app-font-scale",
      String((Number(appFontSize) || 14) / 14)
    );

    const linkId = "theme-font-css";
    const existing = document.getElementById(linkId);
    if (finalChoice.source === "theme" && finalChoice.cssUrl) {
      if (existing) {
        if (existing.getAttribute("href") !== finalChoice.cssUrl) {
          existing.setAttribute("href", finalChoice.cssUrl);
        }
      } else {
        const link = document.createElement("link");
        link.id = linkId;
        link.rel = "stylesheet";
        link.href = finalChoice.cssUrl;
        document.head.appendChild(link);
      }
    } else if (existing) {
      existing.remove();
    }
  }, [
    appFontFamily,
    appFontSize,
    timelineData,
    timelineData?.file?.font,
    themeKey,
    themeConfig,
    getThemeFont,
  ]);

  useEffect(() => {
    if (timelineData?.file) {
      setThemeKey(resolveThemeKey(timelineData.file.theme, appThemeKey));
      return;
    }
    setThemeKey(appThemeKey);
  }, [timelineData?.file, appThemeKey, resolveThemeKey]);

  const handleAppThemeChange = async (nextThemeKey) => {
    setAppThemePreference(nextThemeKey);
    const resolved = resolveThemeKey(nextThemeKey);
    setAppThemeKey(resolved);
    await saveAppSettings({
      theme: nextThemeKey,
      timelineStorageDir,
      notesStorageDir,
      appFontFamily,
      appFontSize,
      hardwareAcceleration,
      startMaximized,
    });
  };

  const handleOpenAppSettingsFromProject = () => {
    setReturnToProjectSettings(true);
    setIsProjectSettingsCovered(true);
    setIsAppSettingsOverlayOpen(true);
    setIsSettingsOpen(true);
    setHomeSettingsSignal((value) => value + 1);
  };

  const handleAppSettingsClosedFromHome = () => {
    setIsProjectSettingsCovered(false);
    setIsAppSettingsOverlayOpen(false);
    setIsSettingsOpen(returnToProjectSettings);
    setReturnToProjectSettings(false);
  };

  const handleTimelineStorageDirChange = async (nextDir) => {
    setTimelineStorageDir(nextDir || "");
    await saveAppSettings({
      theme: appThemePreference,
      timelineStorageDir: nextDir || "",
      notesStorageDir,
      appFontFamily,
      appFontSize,
      hardwareAcceleration,
      startMaximized,
    });
  };

  const handleNotesStorageDirChange = async (nextDir) => {
    setNotesStorageDir(nextDir || "");
    await saveAppSettings({
      theme: appThemePreference,
      timelineStorageDir,
      notesStorageDir: nextDir || "",
      assetsStorageDir,
      appFontFamily,
      appFontSize,
      hardwareAcceleration,
      startMaximized,
    });
  };

  const handleAssetsStorageDirChange = async (nextDir) => {
    setAssetsStorageDir(nextDir || "");
    await saveAppSettings({
      theme: appThemePreference,
      timelineStorageDir,
      notesStorageDir,
      assetsStorageDir: nextDir || "",
      appFontFamily,
      appFontSize,
      hardwareAcceleration,
      startMaximized,
    });
  };


  const handleAppFontSizeChange = async (nextSize) => {
    const next = Number(nextSize) || 14;
    setAppFontSize(next);
    await saveAppSettings({
      theme: appThemePreference,
      timelineStorageDir,
      notesStorageDir,
      appFontFamily,
      appFontSize: next,
      hardwareAcceleration,
    });
  };

  const handleAppFontChange = async (nextFont) => {
    setAppFontFamily(nextFont);
    await saveAppSettings({
      theme: appThemePreference,
      timelineStorageDir,
      notesStorageDir,
      appFontFamily: nextFont,
      appFontSize,
      hardwareAcceleration,
      startMaximized,
    });
  };

  const handleHardwareAccelerationChange = async (next) => {
    setHardwareAcceleration(next);
    await saveAppSettings({
      theme: appThemePreference,
      timelineStorageDir,
      notesStorageDir,
      appFontFamily,
      appFontSize,
      hardwareAcceleration: next,
      startMaximized,
    });
    if (window.electron?.relaunchApp) {
      const confirmed = window.confirm(t("app:confirmRestart", "Restart required to apply hardware acceleration change. Restart now?"));
      if (confirmed) window.electron.relaunchApp();
    }
  };

  const handleStartMaximizedChange = async (next) => {
    setStartMaximized(next);
    await saveAppSettings({
      theme: appThemePreference,
      timelineStorageDir,
      notesStorageDir,
      appFontFamily,
      appFontSize,
      hardwareAcceleration,
      startMaximized: next,
    });
  };

  const handleDisableThumbnailsChange = async (next) => {
    setDisableThumbnails(next);
    disableThumbnailsRef.current = next;
    await saveAppSettings({ disableThumbnails: next });
  };

  const handleZoomStretchesTimeChange = async (next) => {
    setZoomStretchesTime(next);
    await saveAppSettings({ zoomStretchesTime: next });
  };

  const handleLargeViewSwitcherChange = async (next) => {
    setLargeViewSwitcher(next);
    await saveAppSettings({ largeViewSwitcher: next });
  };

  const handleStickyNoteEditorHeaderChange = async (next) => {
    setStickyNoteEditorHeader(next);
    await saveAppSettings({ stickyNoteEditorHeader: next });
  };

  // Timelines left in the old folder would seem to vanish, so offer to move them
  const requestTimelinesDirChange = async (nextDir) => {
    const preview = await window.electron?.previewTimelinesFolderChange?.({ nextDir: nextDir || "" });
    const warnCloud = preview?.gitSyncConnected && preview?.cloudSynced;
    if (!preview?.success || (preview.count === 0 && !warnCloud)) {
      await switchTimelinesDir(nextDir, false);
      return;
    }
    setTimelinesMoveDialog({ ...preview, nextDir: nextDir || "", isMoving: false });
  };

  const switchTimelinesDir = async (nextDir, move) => {
    const result = window.electron?.switchTimelinesFolder
      ? await window.electron.switchTimelinesFolder({ nextDir: nextDir || "", move })
      : { success: true, moved: 0, skipped: [] };
    if (result?.success) await handleTimelineStorageDirChange(nextDir);
    return result;
  };

  const handleSwitchTimelinesDirOnly = async () => {
    const dialog = timelinesMoveDialog;
    setTimelinesMoveDialog(null);
    if (!dialog) return;
    const result = await switchTimelinesDir(dialog.nextDir, false);
    if (!result?.success) {
      showToast(t("app:moveTimelines.switchFailed", "Couldn't switch folders: {{error}}", { error: result?.error || t("app:toasts.unknownError", "unknown error") }), "error", 5000);
    }
  };

  const handleMoveTimelinesAndSwitch = async () => {
    const dialog = timelinesMoveDialog;
    if (!dialog || dialog.isMoving) return;
    setTimelinesMoveDialog({ ...dialog, isMoving: true });
    const result = await switchTimelinesDir(dialog.nextDir, true);
    setTimelinesMoveDialog(null);
    if (!result?.success) {
      showToast(t("app:moveTimelines.failed", "Couldn't move timelines: {{error}}", { error: result?.error || t("app:toasts.unknownError", "unknown error") }), "error", 5000);
      return;
    }
    if (result.skipped?.length) {
      setSkippedFilesNotice({
        title: t("app:moveTimelines.skippedTitle", "MOVE FINISHED"),
        message: t("app:moveTimelines.skippedMessage", {
          count: result.skipped.length,
          defaultValue_one: "{{count}} file already existed in the new folder, so it was left in the old folder:",
          defaultValue_other: "{{count}} files already existed in the new folder, so they were left in the old folder:",
        }),
        files: result.skipped,
      });
    } else {
      showToast(t("app:moveTimelines.moved", { count: result.moved, defaultValue_one: "Moved {{count}} timeline", defaultValue_other: "Moved {{count}} timelines" }));
    }
  };

  useEffect(() => {
    if (!window.electron) return undefined;
    let cancelled = false;
    (async () => {
      const settings = await getAppSettings();
      if (settings?.storageLocationChosen || (settings?.timelineStorageDir ?? settings?.storageDir)) return;
      const existing = await listTimelines();
      if (Array.isArray(existing) && existing.length > 0) {
        saveAppSettings({ storageLocationChosen: true });
        return;
      }
      const preview = await window.electron.previewTimelinesFolderChange?.({ nextDir: "" });
      if (!cancelled) setStoragePrompt({ defaultPath: preview?.to || "" });
    })();
    return () => { cancelled = true; };
  }, []);

  const handleStorageUseDefault = () => {
    setStoragePrompt(null);
    saveAppSettings({ storageLocationChosen: true });
  };

  const handleStorageChooseFolder = async () => {
    const result = await chooseTimelinesDir();
    if (!result?.success || !result.path) return;
    const switched = await switchTimelinesDir(result.path, false);
    if (!switched?.success) return;
    setStoragePrompt(null);
    saveAppSettings({ storageLocationChosen: true });
  };

  const storagePromptModal = storagePrompt && (
    <div className={`welcome-screen${isElectron ? " with-title-bar" : ""}`}>
      <div className="welcome-card">
        <div className="welcome-brand">
          <svg className="welcome-logo" viewBox="0 0 67 25" fill="currentColor" aria-hidden="true">
            <rect y="8.89844" width="28.2656" height="6.80469" />
            <rect x="35.0703" width="31.9297" height="7.32812" />
            <rect x="35.0703" y="16.75" width="31.9297" height="7.32812" />
            <path d="M28.2656 5C28.2656 2.23858 30.5042 0 33.2656 0H35.0703V24.0781H33.2656C30.5042 24.0781 28.2656 21.8395 28.2656 19.0781V5Z" />
          </svg>
          <h1 className="welcome-title">{t("app:storagePrompt.welcome", "Welcome to Timelines Studio")}</h1>
          <p className="welcome-subtitle">{t("app:storagePrompt.subtitle", "Your timelines are saved automatically as files on your computer. Choose where they go.")}</p>
        </div>

        <div className="welcome-options">
          <div className="welcome-option" title={storagePrompt.defaultPath || undefined}>
            <div className="welcome-option-text">
              <div className="welcome-option-title">{t("app:storagePrompt.defaultTitle", "Use the default folder")}</div>
              <div className="welcome-option-description">{t("app:storagePrompt.defaultDescription", "Kept in the app's data folder. A good choice if you're just trying things out.")}</div>
            </div>
            <button className="settings-folder-button confirm-primary-button welcome-option-button" onClick={handleStorageUseDefault}>
              {t("app:storagePrompt.useDefault", "Use Default")}
            </button>
          </div>
          <div className="welcome-option">
            <div className="welcome-option-text">
              <div className="welcome-option-title">{t("app:storagePrompt.chooseTitle", "Choose a folder")}</div>
              <div className="welcome-option-description">{t("app:storagePrompt.chooseDescription", "Pick a folder in Documents, or one you already back up.")}</div>
            </div>
            <button className="settings-folder-button welcome-option-button" onClick={handleStorageChooseFolder}>
              {t("app:storagePrompt.choose", "Choose...")}
            </button>
          </div>
        </div>

        <p className="welcome-footnote">
          {t("app:storagePrompt.changeLater", "You can change this anytime in Settings → Files.")}{" "}
          <a
            className="welcome-link"
            href="https://www.timelines.studio/wiki/Files/"
            onClick={(e) => {
              if (!window.electron?.openExternal) return;
              e.preventDefault();
              window.electron.openExternal({ url: "https://www.timelines.studio/wiki/Files/" });
            }}
          >
            {t("app:storagePrompt.learnMore", "Learn more")}
          </a>
        </p>
      </div>
    </div>
  );

  const handlePickTimelinesDir = async () => {
    const result = await chooseTimelinesDir();
    if (result?.success && result.path) {
      await requestTimelinesDirChange(result.path);
    }
  };

  const handlePickNotesDir = async () => {
    const result = await chooseNotesDir();
    if (result?.success && result.path) {
      await handleNotesStorageDirChange(result.path);
    }
  };

  const handlePickAssetsDir = async () => {
    const result = await chooseAssetsDir();
    if (result?.success && result.path) {
      await handleAssetsStorageDirChange(result.path);
    }
  };

  const handleOpenAssetsFolder = async () => {
    await openAssetsFolder();
  };


  const handleOpenFontsFolder = async () => {
    await openFontsFolder();
  };

  const handleOpenTimelinesFolder = async () => {
    await openTimelinesFolder();
  };

  const handleOpenNotesFolder = async () => {
    await openNotesFolder();
  };

  const filteredElements = useMemo(() => {
    if (!timelineData) return [];
    if (activeTags.length === 0 && hiddenTags.length === 0) return timelineData.elements;
    const showSet = new Set(activeTags);
    const hideSet = new Set(hiddenTags);
    return timelineData.elements.filter((element) => {
      if (element.type !== "event" && element.type !== "span") {
        return true;
      }
      const tags = Array.isArray(element.tags) ? element.tags : [];

      if (tags.some((tag) => hideSet.has(tag))) {
        return false;
      }

      if (showSet.size === 0) {
        return true;
      }

      return tags.some((tag) => showSet.has(tag));
    });
  }, [timelineData, activeTags, hiddenTags]);

  const timelineColors = useMemo(() => collectTimelineColors(timelineData), [timelineData]);

  const filteredTimelineData = useMemo(() => {
    if (!timelineData) return null;
    const groups = timelineData.file?.groups ?? [];
    const groupIdSet = new Set(groups.map((g) => g.id).filter(Boolean));
    const defaultGroupId = groups[0]?.id || DEFAULT_GROUP_ID;
    const spanGroupById = Object.fromEntries(
      filteredElements
        .filter((el) => el.type === "span" && groupIdSet.has(el.groupId))
        .map((el) => [el.id, el.groupId])
    );
    const resolvedElements = filteredElements.map((el) => {
      if ((el.type !== "event" && el.type !== "span") || groupIdSet.has(el.groupId)) return el;
      const parentGroupId = el.type === "event" && Array.isArray(el.parents)
        ? el.parents.map((pid) => spanGroupById[pid]).find(Boolean)
        : undefined;
      return { ...el, groupId: parentGroupId ?? defaultGroupId };
    });
    return { ...timelineData, elements: resolvedElements };
  }, [timelineData, filteredElements]);

  const allTags = useMemo(() => collectTags(timelineData), [timelineData]);

  useEffect(() => {
    setPinnedTags((prev) => prev.filter((tag) => allTags.includes(tag)));
  }, [allTags]);

  useEffect(() => {
    setActiveTags((prev) => prev.filter((tag) => allTags.includes(tag)));
    setHiddenTags((prev) => prev.filter((tag) => allTags.includes(tag)));
  }, [allTags]);

  useEffect(() => {
    if (!selectedId) return;
    const isVisible = filteredElements.some((el) => el.id === selectedId);
    if (!isVisible) {
      setSelectedId(null);
    }
  }, [filteredElements, selectedId, setSelectedId]);

  const availableViews = useMemo(() => getAvailableViews(timelineData?.file), [timelineData?.file]);
  // the title bar owns the switcher, but it only exists in electron
  const inViewSwitcher = isElectron
    ? null
    : <ViewSwitcher viewMode={viewMode} views={availableViews} onChange={setViewMode} keybinds={keybinds} />;

  // a view whose setting got switched off quietly hands the stage back to the timeline
  useEffect(() => {
    if (!availableViews.some((view) => view.id === viewMode)) setViewMode("timeline");
  }, [viewMode, availableViews]);

  useEffect(() => {
    if (!timelineData) return undefined;
    const handleViewKeys = (e) => {
      const target = e.target;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT" || target?.isContentEditable) return;
      for (const view of availableViews) {
        const bind = keybinds[`view${view.id.charAt(0).toUpperCase()}${view.id.slice(1)}`];
        // option+digit on a mac types a fancy symbol instead of the digit, so peek at the physical key too
        const digit = bind?.keys?.find((k) => /^\d$/.test(k));
        const macFallback = digit && e.altKey && e.code === `Digit${digit}` && matchesKeybind({ ...e, key: digit, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey }, bind);
        if (matchesKeybind(e, bind) || macFallback) {
          e.preventDefault();
          setViewMode(view.id);
          return;
        }
      }
    };
    window.addEventListener("keydown", handleViewKeys);
    return () => window.removeEventListener("keydown", handleViewKeys);
  }, [timelineData, availableViews, keybinds]);

  const compareElementsByTimelineOrder = useCallback((a, b) => {
    if (a.type === "event" && b.type === "event") {
      if ((a.date ?? 0) !== (b.date ?? 0)) return (a.date ?? 0) - (b.date ?? 0);
      return String(a.id).localeCompare(String(b.id));
    }
    if (a.type === "span" && b.type === "span") {
      if ((a.start ?? 0) !== (b.start ?? 0)) return (a.start ?? 0) - (b.start ?? 0);
      if ((a.end ?? 0) !== (b.end ?? 0)) return (a.end ?? 0) - (b.end ?? 0);
      return String(a.id).localeCompare(String(b.id));
    }
    if (a.type === "era" && b.type === "era") {
      if ((a.start ?? 0) !== (b.start ?? 0)) return (a.start ?? 0) - (b.start ?? 0);
      if ((a.end ?? 0) !== (b.end ?? 0)) return (b.end ?? 0) - (a.end ?? 0);
      return String(a.id).localeCompare(String(b.id));
    }
    return 0;
  }, []);

  const selectionNavigation = useMemo(() => {
    if (!selectedId) return EMPTY_SELECTION_NAVIGATION;

    const selectedElement = filteredElements.find((el) => el.id === selectedId);
    if (!selectedElement) return EMPTY_SELECTION_NAVIGATION;

    const sameTypeElements = filteredElements
      .filter((el) => el.type === selectedElement.type)
      .sort(compareElementsByTimelineOrder);
    const currentIndex = sameTypeElements.findIndex((el) => el.id === selectedId);

    return {
      selectedElement,
      prevElement: currentIndex > 0 ? sameTypeElements[currentIndex - 1] : null,
      nextElement: currentIndex >= 0 && currentIndex < sameTypeElements.length - 1
        ? sameTypeElements[currentIndex + 1]
        : null,
    };
  }, [selectedId, filteredElements, compareElementsByTimelineOrder]);

  const handleSelectPrevious = useCallback(() => {
    if (!selectionNavigation.prevElement) return;
    handleSelect(selectionNavigation.prevElement.id);
  }, [selectionNavigation.prevElement, handleSelect]);

  const handleSelectNext = useCallback(() => {
    if (!selectionNavigation.nextElement) return;
    handleSelect(selectionNavigation.nextElement.id);
  }, [selectionNavigation.nextElement, handleSelect]);

  const TYPE_ORDER = ["event", "span", "era"];

  const elementRepDate = (el) => {
    if (el.type === "event") return el.date ?? 0;
    return el.start ?? 0;
  };

  const selectByTypeDelta = useCallback((delta) => {
    const selectedElement = selectionNavigation.selectedElement;
    if (!selectedElement) return;
    const currentTypeIdx = TYPE_ORDER.indexOf(selectedElement.type);
    const targetTypeIdx = currentTypeIdx + delta;
    if (currentTypeIdx === -1 || targetTypeIdx < 0 || targetTypeIdx >= TYPE_ORDER.length) return;
    const targetType = TYPE_ORDER[targetTypeIdx];
    const candidates = filteredElements.filter((el) => el.type === targetType);
    if (!candidates.length) return;
    const refDate = elementRepDate(selectedElement);
    const closest = candidates.reduce((best, el) =>
      Math.abs(elementRepDate(el) - refDate) < Math.abs(elementRepDate(best) - refDate) ? el : best
    );
    handleSelect(closest.id);
  }, [selectionNavigation.selectedElement, filteredElements, handleSelect]);

  const handleSelectTypeDown = useCallback(() => {
    selectByTypeDelta(1);
  }, [selectByTypeDelta]);

  const handleSelectTypeUp = useCallback(() => {
    selectByTypeDelta(-1);
  }, [selectByTypeDelta]);

  useEffect(() => {
    if (!selectedId || !timelineData) return;

    const handleSelectionNavigation = (e) => {
      const target = e.target;
      const isEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (isEditable) return;

      if (matchesKeybind(e, keybinds.selectPrevious)) {
        if (!selectionNavigation.prevElement) return;
        const now = performance.now();
        if (e.repeat && now - selectionNavRepeatRef.current.previous < SELECTION_NAV_REPEAT_INTERVAL_MS) return;
        selectionNavRepeatRef.current.previous = now;
        e.preventDefault();
        handleSelectPrevious();
      } else if (matchesKeybind(e, keybinds.selectNext)) {
        if (!selectionNavigation.nextElement) return;
        const now = performance.now();
        if (e.repeat && now - selectionNavRepeatRef.current.next < SELECTION_NAV_REPEAT_INTERVAL_MS) return;
        selectionNavRepeatRef.current.next = now;
        e.preventDefault();
        handleSelectNext();
      } else if (matchesKeybind(e, keybinds.selectTypeDown)) {
        e.preventDefault();
        handleSelectTypeDown();
      } else if (matchesKeybind(e, keybinds.selectTypeUp)) {
        e.preventDefault();
        handleSelectTypeUp();
      }
    };

    window.addEventListener("keydown", handleSelectionNavigation);
    return () => window.removeEventListener("keydown", handleSelectionNavigation);
  }, [selectedId, timelineData, keybinds, selectionNavigation.prevElement, selectionNavigation.nextElement, handleSelectPrevious, handleSelectNext, handleSelectTypeDown, handleSelectTypeUp]);

  // Show HomePage if no timeline is loaded
  if (!timelineData) {
    return (
      <>
        <TopBar title="Timelines" version={`v${APP_VERSION}`} />
        <div className={`app-shell ${isElectron ? 'with-title-bar' : ''}`}>
          <HomePage
            onSelectTimeline={handleLoadTimeline}
            onRenameTimeline={handleRenameTimelineFromLibrary}
            onTimelineRenamed={handleLibraryTimelineRenamed}
            onCreateTimeline={handleCreateTimeline}
            onImportTimeline={handleImportTimeline}
            appThemeKey={appThemeKey}
            themes={themeConfig.themes}
            onAppThemeChange={handleAppThemeChange}
            oldFormatThemeCount={oldFormatThemeCount}
            onMigrateOldThemes={handleMigrateOldThemes}
            appFontFamily={appFontFamily}
            appFontSize={appFontSize}
            fonts={availableFonts}
            timelineStorageDir={timelineStorageDir}
            notesStorageDir={notesStorageDir}
            onTimelineStorageDirChange={requestTimelinesDirChange}
            onNotesStorageDirChange={handleNotesStorageDirChange}
            onPickTimelinesDir={handlePickTimelinesDir}
            onPickNotesDir={handlePickNotesDir}
            assetsStorageDir={assetsStorageDir}
            onAssetsStorageDirChange={handleAssetsStorageDirChange}
            onPickAssetsDir={handlePickAssetsDir}
            onOpenAssetsFolder={handleOpenAssetsFolder}
            onOpenFontsFolder={handleOpenFontsFolder}
            onOpenTimelinesFolder={handleOpenTimelinesFolder}
            onOpenNotesFolder={handleOpenNotesFolder}
            onAppFontChange={handleAppFontChange}
            onAppFontSizeChange={handleAppFontSizeChange}
            hardwareAcceleration={hardwareAcceleration}
            onHardwareAccelerationChange={handleHardwareAccelerationChange}
            startMaximized={startMaximized}
            onStartMaximizedChange={handleStartMaximizedChange}
            disableThumbnails={disableThumbnails}
            onDisableThumbnailsChange={handleDisableThumbnailsChange}
            zoomStretchesTime={zoomStretchesTime}
            onZoomStretchesTimeChange={handleZoomStretchesTimeChange}
            largeViewSwitcher={largeViewSwitcher}
            onLargeViewSwitcherChange={handleLargeViewSwitcherChange}
            stickyNoteEditorHeader={stickyNoteEditorHeader}
            onStickyNoteEditorHeaderChange={handleStickyNoteEditorHeaderChange}
            onRefreshThemes={refreshUserThemes}
            openSettingsSignal={homeSettingsSignal}
            onAppSettingsClosed={handleAppSettingsClosedFromHome}
            keybinds={keybinds}
            onKeybindsChange={setKeybinds}
            thumbnailRefreshSignal={thumbnailRefreshSignal}
          />
        </div>
        {importConflictModal}
        {skippedFilesModal}
        {timelinesMoveModal}
        {storagePromptModal}
      </>
    );
  }

  const selectedElement = timelineData.elements.find((el) => el.id === selectedId);
  const fileGroups = timelineData.file?.groups ?? [];
  const selectedGroup = fileGroups.find((g) => g.id === selectedGroupId);
  const hasSelection = Boolean(selectedElement || selectedGroup || allTags.includes(selectedTag));
  const pinnedSelection = !hasSelection && rightLockState === "open" ? lastSelection : null;
  const displayedElement = selectedElement
    || (pinnedSelection?.kind === "element" ? timelineData.elements.find((el) => el.id === pinnedSelection.id) : null);
  const displayedGroup = selectedGroup
    || (pinnedSelection?.kind === "group" ? fileGroups.find((g) => g.id === pinnedSelection.id) : null);
  const displayedTag = [selectedTag, pinnedSelection?.kind === "tag" ? pinnedSelection.id : null].find((tag) => allTags.includes(tag));
  const isRightPanelVisible = rightLockState === "closed"
    ? false
    : rightLockState === "open"
      ? Boolean(displayedElement || displayedGroup || displayedTag) && !isRightCollapsed
      : hasSelection && !isRightCollapsed;

  return (
    <TimelineColorsContext.Provider value={timelineColors}>
      <TopBar
        title={timelineData.file?.title || "Timelines"}
        backTitle={linkBackStack.length > 0 ? (linkBackStack[linkBackStack.length - 1].title || "") : null}
        onBack={linkBackStack.length > 0 ? handleLinkBack : undefined}
        isLeftCollapsed={isLeftCollapsed}
        onToggleLeft={viewMode !== "spreadsheet" ? () => setIsLeftCollapsed((v) => !v) : undefined}
        isRightCollapsed={!isRightPanelVisible}
        onToggleRight={viewMode !== "spreadsheet" ? () => {
          if (rightLockState === "closed") setRightLockState(null);
          setIsRightCollapsed((v) => !v);
        } : undefined}
        rightLockState={rightLockState}
        onCycleRightLock={viewMode !== "spreadsheet" ? () => {
          setRightLockState((prev) => {
            if (prev) return null;
            return isRightPanelVisible ? "open" : "closed";
          });
        } : undefined}
        views={availableViews}
        viewMode={viewMode}
        onChangeView={setViewMode}
        largeViewSwitcher={largeViewSwitcher}
        keybinds={keybinds}
      />
      <div className={`app-shell ${isElectron ? 'with-title-bar' : ''}`}>
      {viewMode !== "spreadsheet" && (
        <>
          <div
            className="sidebar-resizer overlay-resizer"
            style={{ left: `${currentLeftWidth - 3}px` }}
            onMouseDown={(e) => {
              e.preventDefault();
              isDraggingLeft.current = true;
              e.currentTarget.classList.add("is-dragging");
              document.body.classList.add("dragging");
            }}
          />
          <aside
            className="app-sidebar overlay-sidebar"
            style={{ width: isLeftCollapsed ? COLLAPSED_WIDTH : sidebarWidth }}
          >
            <ErrorBoundary name={t("common:panels.sidebar", "Sidebar")}>
            <Sidebar
              isCollapsed={isLeftCollapsed}
              onToggle={() => setIsLeftCollapsed((v) => !v)}
              selectedId={selectedId}
              onSelect={handleSelect}
              timelineData={filteredTimelineData}
              allElements={timelineData.elements}
              chipFilter={parsedChipQuery}
              chipQuery={chipQuery}
              noteContents={noteContents}
              onNoteSearchChange={setIsPanelSearchingNotes}
              activeTags={activeTags}
              hiddenTags={hiddenTags}
              onToggleTag={handleToggleTag}
              onToggleTagQuery={handleToggleTagQuery}
              onToggleHiddenTag={handleToggleHiddenTag}
              onClearTags={handleClearTags}
              pinnedTags={pinnedTags}
              onTogglePinnedTag={handleTogglePinnedTag}
              onAddGroup={handleAddGroup}
              onUpdateGroup={handleUpdateGroup}
              onUpdateGroups={handleUpdateGroups}
              onDeleteGroup={handleDeleteGroup}
              onCenterGroup={handleCenterGroup}
              selectedGroupId={selectedGroupId}
              onSelectGroup={handleSelectGroup}
              selectedTag={selectedTag}
              onSelectTag={handleSelectTag}
              tagColors={timelineData.file?.tagColors || {}}
              onUpdateTagColor={handleUpdateTagColor}
              onApplyColorToElements={handleApplyColorToElements}
              onEditTagName={handleEditTagName}
              onDeleteTag={handleDeleteTag}
              onAddTag={handleAddTag}
              onMoveTag={handleMoveTag}
              onAddEvent={handleAddEvent}
              onAddSpan={handleAddSpan}
              onAddEra={handleAddEra}
              onOpenSettings={() => setIsSettingsOpen(true)}
              onDownloadJson={handleDownloadJSON}
              onDownloadPackage={handleDownloadPackage}
              onDownloadPng={handleDownloadPNG}
              onDownloadVideo={handleDownloadVideo}
              onLoadTimeline={handleLoadTimeline}
              onNewTimeline={handleNewTimeline}
              onDuplicateTimeline={handleDuplicateTimeline}
              onBackToHome={handleBackToHome}
              onDelete={handleRequestDelete}
              onDuplicateElement={handleDuplicateElement}
              onConvertElement={handleConvertElement}
              onEditElement={handleEditElement}
              onPatchFile={handlePatchFile}
              onFocusSpan={handleFocusSpan}
              keybinds={keybinds}
            />
            </ErrorBoundary>
          </aside>
        </>
      )}

      {diskReloadNotice && currentTimelineId && (
        <div
          style={{
            position: "fixed",
            top: 52,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1200,
            display: "flex",
            gap: 8,
            alignItems: "center",
            padding: "10px 12px",
            borderRadius: 12,
            border: "1px solid var(--border-color)",
            background: "var(--surface)",
            boxShadow: "0 12px 30px rgba(0,0,0,0.12)",
          }}
        >
          <span>{t("app:diskReload.message", "Timeline changed on disk.")}</span>
          <button className="folder-modal-btn folder-modal-btn-primary" onClick={() => handleLoadTimeline(currentTimelineId)}>
            {t("common:actions.reload", "Reload")}
          </button>
          <button className="folder-modal-btn" onClick={() => setDiskReloadNotice(false)}>
            {t("common:actions.dismiss", "Dismiss")}
          </button>
        </div>
      )}

      <main
        className="app-content"
        style={{ display: isRightMaximized ? "none" : "block" }}
      >
          {viewMode === "spreadsheet" ? (
            <ErrorBoundary name={t("common:panels.spreadsheet", "Spreadsheet")}>
              <SpreadsheetView
                timelineData={filteredTimelineData}
                noteContents={noteContents}
                onNoteSearchChange={setIsPanelSearchingNotes}
                selectedId={selectedId}
                onSelect={handleSelect}
                onUpdate={handleUpdate}
                leftPanelWidth={0}
                rightPanelWidth={0}
                isRightPanelOpen={false}
                viewSwitcher={inViewSwitcher}
                onOpenSettings={() => setIsSettingsOpen(true)}
                onBackToHome={handleBackToHome}
                onAddEvent={handleAddEvent}
                onAddSpan={handleAddSpan}
                onAddEra={handleAddEra}
                onDelete={handleRequestDelete}
                onDuplicate={handleDuplicateElement}
                onSetElementGroup={handleSetElementGroup}
                onMoveTag={handleMoveTag}
                canAddToProperty={canAddToProperty}
                activeTags={activeTags}
                hiddenTags={hiddenTags}
                allTags={allTags}
                onToggleTag={handleToggleTag}
                onToggleHiddenTag={handleToggleHiddenTag}
                onClearTags={handleClearTags}
                pinnedTags={pinnedTags}
                onTogglePinnedTag={handleTogglePinnedTag}
              />
            </ErrorBoundary>
          ) : viewMode === "calendar" ? (
            <ErrorBoundary name={t("common:panels.calendar", "Calendar")}>
              <CalendarView
                timelineData={filteredTimelineData}
                selectedId={selectedId}
                onSelect={handleSelect}
                onAddEvent={handleAddEvent}
                onAddSpan={handleAddSpan}
                onEditElement={handleEditElement}
                onDuplicateElement={handleDuplicateElement}
                onConvertElement={handleConvertElement}
                onDelete={handleRequestDelete}
                focusYear={viewportYearRef.current}
                leftInset={isLeftCollapsed ? COLLAPSED_WIDTH : sidebarWidth}
                rightInset={isRightPanelVisible ? rightWidth : 0}
                viewSwitcher={inViewSwitcher}
              />
            </ErrorBoundary>
          ) : (
            <ErrorBoundary name={t("common:panels.timeline", "Timeline")}>
            <TimelineView
              ref={timelineViewRef}
              selectedId={selectedId}
              onSelect={handleSelect}
              selectedGroupId={selectedGroupId}
              onSelectGroup={handleSelectGroup}
              selectedTag={selectedTag}
              onSelectTag={handleSelectTag}
              onApplyColorToElements={handleApplyColorToElements}
              onUpdateGroup={handleUpdateGroup}
              onSetGroupsCollapsed={handleSetGroupsCollapsed}
              onAddGroup={handleAddGroup}
              onDeleteGroup={handleDeleteGroup}
              timelineData={filteredTimelineData}
              onAddEvent={handleAddEvent}
              onAddSpan={handleAddSpan}
              onAddEra={handleAddEra}
              onOpenSettings={() => setIsSettingsOpen(true)}
              onDelete={handleRequestDelete}
              onDuplicateElement={handleDuplicateElement}
              onConvertElement={handleConvertElement}
              onEditElement={handleEditElement}
              downloadPngTrigger={downloadPngTrigger}
              exportPngOptions={exportPngOptions}
              onDownloadJson={handleDownloadJSON}
              onExportPng={handleDownloadPNG}
              onExportVideo={handleDownloadVideo}
              onExportProgress={handleExportProgress}
              onExportComplete={handleExportComplete}
              rightPanelWidth={rightWidth}
              isRightPanelOpen={isRightPanelVisible}
              leftPanelWidth={currentLeftWidth}
              isLeftPanelOpen={!isLeftCollapsed}
              activeTags={activeTags}
              hiddenTags={hiddenTags}
              allTags={allTags}
              onToggleTag={handleToggleTag}
              onToggleHiddenTag={handleToggleHiddenTag}
              onClearTags={handleClearTags}
              pinnedTags={pinnedTags}
              onTogglePinnedTag={handleTogglePinnedTag}
              onViewportYearChange={handleViewportYearChange}
              onChipQueryChange={setChipQuery}
              noteContents={noteContents}
              tagFilterRequest={tagFilterRequest}
              focusSpanRequest={focusSpanRequest}
              coordPickRequest={coordPickRequest}
              onCoordinatePicked={handleCoordinatePicked}
              tagColors={timelineData.file?.tagColors || {}}
              keybinds={keybinds}
              zoomStretchesTime={zoomStretchesTime}
              viewMode={viewMode}
              onSetViewMode={setViewMode}
              viewSwitcher={inViewSwitcher}
              onDetailLevelChange={handleDetailLevelChange}
              onPatchFile={handlePatchFile}
              onNotify={showToast}
            />
            </ErrorBoundary>
          )}
      </main>

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={handleCloseSettings}
        onOpenAppSettings={handleOpenAppSettingsFromProject}
        isCovered={isProjectSettingsCovered}
        timelineData={timelineData}
        onUpdateTimeline={handleUpdateTimeline}
        renameErrorMessage={settingsRenameError}
        onClearRenameError={() => setSettingsRenameError("")}
        themeKey={themeKey}
        defaultThemeKey={defaultThemeKey}
        themes={themeConfig.themes}
        fonts={availableFonts}
        onThemeChange={setThemeKey}
        oldFormatThemeCount={oldFormatThemeCount}
        onMigrateOldThemes={handleMigrateOldThemes}
      />

      {isAppSettingsOverlayOpen && (
        <HomePage
          settingsOnly
          reuseExistingBackdrop={returnToProjectSettings}
          onSelectTimeline={handleLoadTimeline}
          onRenameTimeline={handleRenameTimelineFromLibrary}
          onTimelineRenamed={handleLibraryTimelineRenamed}
          onCreateTimeline={handleCreateTimeline}
          appThemeKey={appThemeKey}
          themes={themeConfig.themes}
          onAppThemeChange={handleAppThemeChange}
          oldFormatThemeCount={oldFormatThemeCount}
          onMigrateOldThemes={handleMigrateOldThemes}
          appFontFamily={appFontFamily}
          appFontSize={appFontSize}
          fonts={availableFonts}
          timelineStorageDir={timelineStorageDir}
          notesStorageDir={notesStorageDir}
          onTimelineStorageDirChange={requestTimelinesDirChange}
          onNotesStorageDirChange={handleNotesStorageDirChange}
          onPickTimelinesDir={handlePickTimelinesDir}
          onPickNotesDir={handlePickNotesDir}
          assetsStorageDir={assetsStorageDir}
          onAssetsStorageDirChange={handleAssetsStorageDirChange}
          onPickAssetsDir={handlePickAssetsDir}
          onOpenAssetsFolder={handleOpenAssetsFolder}
          onOpenFontsFolder={handleOpenFontsFolder}
          onOpenTimelinesFolder={handleOpenTimelinesFolder}
          onOpenNotesFolder={handleOpenNotesFolder}
          onAppFontChange={handleAppFontChange}
          onAppFontSizeChange={handleAppFontSizeChange}
          hardwareAcceleration={hardwareAcceleration}
          onHardwareAccelerationChange={handleHardwareAccelerationChange}
          startMaximized={startMaximized}
          onStartMaximizedChange={handleStartMaximizedChange}
          disableThumbnails={disableThumbnails}
          onDisableThumbnailsChange={handleDisableThumbnailsChange}
          zoomStretchesTime={zoomStretchesTime}
          onZoomStretchesTimeChange={handleZoomStretchesTimeChange}
          largeViewSwitcher={largeViewSwitcher}
          onLargeViewSwitcherChange={handleLargeViewSwitcherChange}
          stickyNoteEditorHeader={stickyNoteEditorHeader}
          onStickyNoteEditorHeaderChange={handleStickyNoteEditorHeaderChange}
          onRefreshThemes={refreshUserThemes}
          openSettingsSignal={homeSettingsSignal}
          onAppSettingsClosed={handleAppSettingsClosedFromHome}
          keybinds={keybinds}
          onKeybindsChange={setKeybinds}
          thumbnailRefreshSignal={thumbnailRefreshSignal}
        />
      )}

      {viewMode !== "spreadsheet" && (
        <>
          {!isRightMaximized && isRightPanelVisible && (
            <div
              className="right-resizer overlay-resizer"
              style={{ right: `${Math.max(rightWidth, MIN_WIDTH) - 3}px` }}
              onMouseDown={(e) => {
                e.preventDefault();
                isDraggingRight.current = true;
                rightMaxReachedRef.current = false;
                rightReversedAfterMaxRef.current = false;
                rightLastDistanceRef.current = null;
                e.currentTarget.classList.add("is-dragging");
                document.body.classList.add("dragging");
              }}
            />
          )}

          {!isRightPanelVisible && rightLockState !== "closed" && (
            <div
              className="right-resizer overlay-resizer"
              style={{ right: "-3px" }}
              onMouseDown={(e) => {
                e.preventDefault();
                isDraggingRight.current = true;
                rightMaxReachedRef.current = false;
                rightReversedAfterMaxRef.current = false;
                rightLastDistanceRef.current = null;
                e.currentTarget.classList.add("is-dragging");
                document.body.classList.add("dragging");
              }}
            />
          )}

          {isRightPanelVisible && (
            <aside
              className="app-right overlay-right"
              style={{
                width: isRightMaximized
                  ? `calc(100% - ${currentLeftWidth}px)`
                  : rightWidth
              }}
            >
              <ErrorBoundary name={t("common:panels.rightPanel", "Right panel")}>
              {displayedGroup ? (
              <GroupPanel
                stickyNoteEditorHeader={stickyNoteEditorHeader}
                group={displayedGroup}
                elements={filteredTimelineData.elements}
                timelineData={timelineData}
                onUpdate={handleReplaceGroup}
                onMoveGroup={handleSetGroupParent}
                onDelete={handleDeleteGroup}
                editRequestId={editRequestId}
                onEditRequestHandled={handleEditRequestHandled}
                onSelect={handleSelect}
                isMaximized={isRightMaximized}
                onToggleMaximize={() => setIsRightMaximized((prev) => !prev)}
                onNoteFileRenamed={handleNoteFileRenamed}
              />
              ) : displayedTag ? (
              <TagPanel
                stickyNoteEditorHeader={stickyNoteEditorHeader}
                tag={displayedTag}
                elements={filteredTimelineData.elements}
                timelineData={timelineData}
                isHidden={hiddenTags.includes(displayedTag)}
                isLabel={pinnedTags.includes(displayedTag)}
                onUpdateColor={handleUpdateTagColor}
                onToggleHidden={handleToggleHiddenTag}
                onToggleLabel={handleTogglePinnedTag}
                onUpdate={handleReplaceTagItem}
                onRename={handleRenameTag}
                onSelectTag={handleSelectTag}
                onSelectGroup={handleSelectGroup}
                editRequestId={editRequestId}
                onEditRequestHandled={handleEditRequestHandled}
                onSelect={handleSelect}
                isMaximized={isRightMaximized}
                onToggleMaximize={() => setIsRightMaximized((prev) => !prev)}
                onNoteFileRenamed={handleNoteFileRenamed}
              />
              ) : (
              <RightPanel
                stickyNoteEditorHeader={stickyNoteEditorHeader}
                onSelect={handleSelect}
                selectedElement={displayedElement}
                onUpdate={handleUpdate}
                timelineData={timelineData}
                editRequestId={editRequestId}
                editRequestFocus={editRequestFocus}
                onEditRequestHandled={handleEditRequestHandled}
                isMaximized={isRightMaximized}
                onToggleMaximize={() => setIsRightMaximized((prev) => !prev)}
                onFilterByTag={handleFilterByTag}
                activeTags={activeTags}
                onToggleTag={handleToggleTag}
                onSelectTag={handleSelectTag}
                onMoveTag={handleMoveTag}
                onUpdateGroups={handleUpdateGroups}
                tagColors={timelineData.file?.tagColors || {}}
                onRequestDelete={handleRequestDelete}
                onSelectPrevious={handleSelectPrevious}
                onSelectNext={handleSelectNext}
                prevElement={selectionNavigation.prevElement}
                nextElement={selectionNavigation.nextElement}
                coordPickTargetId={coordPickRequest?.id ?? null}
                onRequestCoordPick={handleRequestCoordPick}
                onFollowLink={handleFollowLink}
                onNoteFileRenamed={handleNoteFileRenamed}
              />
              )}
              </ErrorBoundary>
            </aside>
          )}
        </>
      )}

      {deleteElementDialog && (
        <div
          className="settings-backdrop"
          onClick={() => setDeleteElementDialog(null)}
        >
          <div
            className="settings-modal confirm-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="settings-header">
              <h2 className="settings-title">
                {deleteElementDialog.length > 1
                  ? t("app:deleteElement.titlePlural", "DELETE {{count}} ELEMENTS", { count: deleteElementDialog.length })
                  : t("app:deleteElement.titleSingular", "DELETE {{type}}", { type: t(`timeline:elementTypes.${deleteElementDialog[0].type}`, deleteElementDialog[0].type || "").toUpperCase() })}
              </h2>
              <button
                className="settings-back-button"
                onClick={() => setDeleteElementDialog(null)}
                aria-label={t("app:deleteElement.closeAria", "Close delete dialog")}
              >
                {t("common:actions.close", "Close")}
              </button>
            </div>

            <div className="confirm-content">
              <p className="confirm-text">
                {deleteElementDialog.length > 1
                  ? t("app:deleteElement.confirmPlural", "Are you sure you want to delete these {{count}} elements? This cannot be undone.", { count: deleteElementDialog.length })
                  : t("app:deleteElement.confirmSingular", "Are you sure you want to delete \u0022{{title}}\u0022? This cannot be undone.", { title: deleteElementDialog[0].title })}
              </p>
              <label className="confirm-checkbox">
                <input
                  type="checkbox"
                  checked={deleteElementWithNotes && deleteElementDialog.some((el) => el.noteFile)}
                  disabled={!deleteElementDialog.some((el) => el.noteFile)}
                  onChange={(e) => setDeleteElementWithNotes(e.target.checked)}
                />
                {t("app:deleteElement.alsoDeleteNotes", {
                  count: deleteElementDialog.filter((el) => el.noteFile).length,
                  defaultValue_one: "Also delete linked note file",
                  defaultValue_other: "Also delete linked note files",
                })}
              </label>
              <label className="confirm-checkbox">
                <input
                  type="checkbox"
                  checked={deleteElementWithImage && deleteElementDialog.some((el) => getLocalThumbnailFilename(el.thumbnail))}
                  disabled={!deleteElementDialog.some((el) => getLocalThumbnailFilename(el.thumbnail))}
                  onChange={(e) => setDeleteElementWithImage(e.target.checked)}
                />
                {t("app:deleteElement.alsoDeleteImages", {
                  count: deleteElementDialog.filter((el) => getLocalThumbnailFilename(el.thumbnail)).length,
                  defaultValue_one: "Also delete image file",
                  defaultValue_other: "Also delete image files",
                })}
              </label>
            </div>

            <div className="confirm-actions">
              <button
                className="settings-folder-button"
                onClick={() => setDeleteElementDialog(null)}
              >
                {t("common:actions.cancel", "Cancel")}
              </button>
              <button
                className="settings-folder-button confirm-delete-button"
                onClick={handleConfirmDeleteElement}
              >
                {t("common:actions.delete", "Delete")}
              </button>
            </div>
          </div>
        </div>
      )}

      <NewTimelineModal
        isOpen={isNewTimelineModalOpen}
        onClose={() => setIsNewTimelineModalOpen(false)}
        onCreate={handleCreateTimeline}
      />

      <ExportPngModal
        isOpen={isExportPngModalOpen}
        onClose={() => setIsExportPngModalOpen(false)}
        onExport={handleExportPng}
        timelineData={timelineData}
        timelineViewRef={timelineViewRef}
        exportState={exportPngProgress}
      />

      <ExportVideoModal
        isOpen={isExportVideoModalOpen}
        onClose={() => setIsExportVideoModalOpen(false)}
        timelineData={timelineData}
        timelineViewRef={timelineViewRef}
        onExportComplete={handleVideoExportComplete}
      />

      <SearchOverlay
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        elements={timelineData?.elements ?? []}
        onSelect={handleSearchSelect}
        fileSettings={timelineData?.file}
        noteContents={noteContents}
      />
      {importConflictModal}
      {skippedFilesModal}
      {timelinesMoveModal}
      </div>
      <Toast toast={toast} />
    </TimelineColorsContext.Provider>
  );
}

export default App;
