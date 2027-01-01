import { useState, useEffect, useRef, useMemo } from "react";
import { File, FilePlus, Copy, Trash2, Settings, ArrowLeft, Folder, Plus, Store, X, LayoutGrid, List, MoreVertical, Pencil, RotateCcw, ArrowUpNarrowWide, ArrowDownWideNarrow, Check, ChevronRight, ChevronDown, Search, Import, Cloud, CloudOff, RefreshCw, AlertTriangle, CheckCircle2, History, ExternalLink, Share2 } from "lucide-react";
import { createFolder, listFolders, moveTimeline, renameFolder, updateTimelineTitle, deleteFolder, moveFolder } from "../utils/electronApi.js";
import { generateIdFromTitle, generateStorageUid } from "../utils/idUtils.js";
import { getAppSettings, saveAppSettings } from "../utils/appSettings.js";
import { useTranslation, Trans } from "react-i18next";
import { changeLocale, reloadExternalTranslations } from "../i18n";
import { getAvailableLocales } from "../i18n/config";
import { version as APP_VERSION } from "../../package.json";

function MovePicker({ folders, currentFolder, onConfirm, onCancel }) {
  const { t } = useTranslation(["app", "common"]);
  const [dest, setDest] = useState(null);
  return (
    <div className="folder-modal folder-modal-pick" onClick={(e) => e.stopPropagation()}>
      <FolderTree folders={folders} currentFolder={currentFolder} selected={dest} onSelect={setDest} />
      <div className="folder-modal-actions">
        <button className="folder-modal-btn" onClick={onCancel}>{t("common:actions.cancel", "Cancel")}</button>
        <button className="folder-modal-btn folder-modal-btn-primary" disabled={dest === null} onClick={() => onConfirm(dest)}>{t("common:actions.ok", "OK")}</button>
      </div>
    </div>
  );
}

function FolderTree({ folders, currentFolder, selected, onSelect }) {
  const { t } = useTranslation("app");
  const [collapsed, setCollapsed] = useState({});

  const toggle = (path) => setCollapsed(prev => ({ ...prev, [path]: !prev[path] }));

  const hasChildren = (path) => folders.some(f => f.startsWith(path + '/') && f.split('/').length === path.split('/').length + 1);

  const renderLevel = (parentPath, depth) => {
    const prefix = parentPath ? parentPath + '/' : '';
    const items = folders.filter(f => {
      const parts = f.split('/');
      const parentParts = parentPath ? parentPath.split('/') : [];
      return parts.length === parentParts.length + 1 && f.startsWith(prefix);
    });

    return items.map((f) => {
      const label = f.split('/').pop();
      const isOpen = !collapsed[f];
      const children = hasChildren(f);
      return (
        <div key={f}>
          <div className={`timeline-folder-option${selected === f ? ' is-selected' : ''}${currentFolder === f ? ' is-current' : ''}`} style={{ paddingLeft: 8 + depth * 16 }}>
            <button
              type="button"
              className="folder-tree-toggle"
              onClick={() => children && toggle(f)}
              style={{ visibility: children ? 'visible' : 'hidden' }}
              aria-label={isOpen ? t("folderTree.collapse", "Collapse") : t("folderTree.expand", "Expand")}
            >
              <ChevronRight size={11} style={{ transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }} />
            </button>
            <button type="button" className="folder-tree-label" onClick={() => onSelect(f)}>
              <Folder size={13} />
              <span>{label}</span>
            </button>
          </div>
          {children && isOpen && renderLevel(f, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div className="timeline-folder-list">
      <div className={`timeline-folder-option${selected === '' ? ' is-selected' : ''}${currentFolder === '' ? ' is-current' : ''}`} style={{ paddingLeft: 8 }}>
        <span className="folder-tree-toggle" style={{ visibility: 'hidden' }} />
        <button type="button" className="folder-tree-label" onClick={() => onSelect('')}>
          <Folder size={13} />
          <span>{t("folderTree.home", "Home")}</span>
        </button>
      </div>
      {renderLevel('', 0)}
    </div>
  );
}

function relativeTime(ms, t) {
  if (!ms) return null;
  const days = Math.floor((Date.now() - ms) / 86400000);
  if (days === 0) return t("app:time.today", "today");
  if (days === 1) return t("app:time.yesterday", "yesterday");
  if (days < 7) {
    return t("app:time.daysAgo", {
      count: days,
      defaultValue_one: "{{count}} day ago",
      defaultValue_other: "{{count}} days ago",
    });
  }
  return t("app:time.weeksAgo", {
    count: Math.floor(days / 7),
    defaultValue_one: "{{count}} week ago",
    defaultValue_other: "{{count}} weeks ago",
  });
}

const isConflictCopyId = (value) => /-conflict-\d{8}-[\w.-]+(?:-\d+)?$/i.test(String(value || ""));

const SORT_FIELDS = new Set(["modified", "name", "folder", "events", "spans", "eras"]);
const DEFAULT_SORT_DIR = { name: "asc", folder: "asc", modified: "desc", events: "desc", spans: "desc", eras: "desc" };
const LEGACY_SORT_MODES = { date: ["modified", "desc"], name: ["name", "asc"], "name-desc": ["name", "desc"] };
const sortHeaderLabels = (t) => ({
  name: t("app:sortHeaders.name", "Name"),
  folder: t("app:sortHeaders.folder", "Location"),
  events: t("app:sortHeaders.events", "Events"),
  spans: t("app:sortHeaders.spans", "Spans"),
  eras: t("app:sortHeaders.eras", "Eras"),
  modified: t("app:sortHeaders.modified", "Modified"),
});

function parseSortMode(value) {
  if (LEGACY_SORT_MODES[value]) return LEGACY_SORT_MODES[value];
  const [field, dir] = String(value || "").split(":");
  if (SORT_FIELDS.has(field) && (dir === "asc" || dir === "desc")) return [field, dir];
  return ["modified", "desc"];
}

// Each kind spelled out so i18next-parser sees the keys and plural forms follow the locale.
const countLabel = (n, kind, t) => {
  if (kind === "events") return t("app:counts.events", { count: n, defaultValue_one: "{{count}} event", defaultValue_other: "{{count}} events" });
  if (kind === "spans") return t("app:counts.spans", { count: n, defaultValue_one: "{{count}} span", defaultValue_other: "{{count}} spans" });
  return t("app:counts.eras", { count: n, defaultValue_one: "{{count}} era", defaultValue_other: "{{count}} eras" });
};

// null when the payload predates the count fields
function elementCounts(file) {
  const fields = [
    [file?.eventCount, "events"],
    [file?.spanCount, "spans"],
    [file?.eraCount, "eras"],
  ];
  return fields.every(([n]) => Number.isFinite(n)) ? fields : null;
}

function formatElementCounts(file, t) {
  const fields = elementCounts(file);
  if (!fields) return null;
  if (fields.every(([n]) => n === 0)) return t("app:counts.empty", "Empty");
  return fields.map(([n, label]) => countLabel(n, label, t)).join(" · ");
}

function formatSyncTime(value, t) {
  if (!value) return t("app:sync.notSyncedYet", "Not synced yet");
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return t("app:sync.notSyncedYet", "Not synced yet");
  return t("app:sync.syncedAgo", "Synced {{when}}", { when: relativeTime(ms, t) });
}

function formatDateTime(value) {
  if (!value) return "";
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString();
}

// Version history stamps: minutes/hours today, "Yesterday", then a short date
function formatHistoryTime(value) {
  if (!value) return "";
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return "";
  const mins = Math.floor((Date.now() - ms) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  const date = new Date(ms);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, sameYear
    ? { month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" });
}

function formatMirrorBytes(n) {
  if (n == null) return "";
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (n >= gb) return `${(n / gb).toFixed(1)} GB`;
  if (n >= mb) return `${(n / mb).toFixed(1)} MB`;
  if (n >= kb) return `${(n / kb).toFixed(1)} KB`;
  return `${n} B`;
}

function buildSyncTree(files, t) {
  const root = { type: "folder", id: "", label: t("app:library", "Library"), children: [], sortKey: "" };
  const folderMap = new Map([["", root]]);
  const sorted = [...files]
    .filter((file) => !file.isPackage)
    .sort((a, b) => a.id.localeCompare(b.id));

  for (const file of sorted) {
    const parts = String(file.id || "").split("/");
    let parentId = "";
    for (let i = 0; i < parts.length - 1; i += 1) {
      const folderId = parts.slice(0, i + 1).join("/");
      if (!folderMap.has(folderId)) {
        const folderNode = {
          type: "folder",
          id: folderId,
          label: parts[i],
          children: [],
          sortKey: folderId,
        };
        folderMap.set(folderId, folderNode);
        folderMap.get(parentId).children.push(folderNode);
      }
      parentId = folderId;
    }
    folderMap.get(parentId).children.push({
      type: "timeline",
      id: file.id,
      label: file.name,
      sortKey: file.id,
      conflict: isConflictCopyId(file.id),
      neverSync: Boolean(file.neverSync),
    });
  }

  const sortNode = (node) => {
    node.children.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      return a.sortKey.localeCompare(b.sortKey);
    });
    node.children.forEach((child) => {
      if (child.type === "folder") sortNode(child);
    });
  };
  sortNode(root);
  return root;
}

import NewTimelineModal from "./NewTimelineModal";
import ImportCsvModal from "./ImportCsvModal";
import "../styles/02-homepage.css";
import "../styles/07-modals-menus.css";
import themeConfig from "../config/theme.json";
import { loadThemeConfig, themeOptionLabel } from "../utils/themeLoader";
import { DEFAULT_KEYBINDS, cloneDefaultKeybinds, modifierKeyNames, saveKeybinds } from "../utils/keybinds";
import MarketplaceModal from "./MarketplaceModal";
import useEscapeKey from "../hooks/useEscapeKey";

const RECENT_TIMELINES_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// Sidebar resize bounds mirror the timeline-view left panel (App.jsx)
const HOME_SIDEBAR_MIN = 220;
const HOME_SIDEBAR_HARD_MIN = 160;
const HOME_SIDEBAR_MAX = 600;
const HOME_SIDEBAR_DEFAULT = 350;
const HOME_MAIN_MIN = 320;
const getHomeShellWidth = (node) => node?.getBoundingClientRect?.().width ?? NaN;
const getHomeSidebarBounds = (shellWidth) => {
  if (!Number.isFinite(shellWidth) || shellWidth <= 0) {
    return { min: HOME_SIDEBAR_MIN, max: HOME_SIDEBAR_MAX };
  }
  const max = Math.min(
    HOME_SIDEBAR_MAX,
    Math.max(HOME_SIDEBAR_HARD_MIN, shellWidth - HOME_MAIN_MIN)
  );
  return { min: Math.min(HOME_SIDEBAR_MIN, max), max };
};
const clampHomeSidebar = (w, shellWidth = NaN) => {
  const { min, max } = getHomeSidebarBounds(shellWidth);
  return Math.min(Math.max(w, min), max);
};

export default function HomePage({
  settingsOnly = false,
  reuseExistingBackdrop = false,
  onSelectTimeline,
  onRenameTimeline,
  onTimelineRenamed,
  onCreateTimeline,
  onImportTimeline,
  appThemeKey,
  appFontFamily,
  appFontSize,
  fonts,
  themes,
  onAppThemeChange,
  oldFormatThemeCount = 0,
  onMigrateOldThemes,
  onAppFontChange,
  onAppFontSizeChange,
  timelineStorageDir,
  notesStorageDir,
  assetsStorageDir,
  onAssetsStorageDirChange,
  onTimelineStorageDirChange,
  onNotesStorageDirChange,
  onPickTimelinesDir,
  onPickNotesDir,
  onPickAssetsDir,
  onOpenFontsFolder,
  onOpenTimelinesFolder,
  onOpenNotesFolder,
  onOpenAssetsFolder,
  hardwareAcceleration = true,
  onHardwareAccelerationChange,
  startMaximized = false,
  onStartMaximizedChange,
  disableThumbnails = false,
  onDisableThumbnailsChange,
  zoomStretchesTime = false,
  onZoomStretchesTimeChange,
  largeViewSwitcher = false,
  onLargeViewSwitcherChange,
  stickyNoteEditorHeader = true,
  onStickyNoteEditorHeaderChange,
  onRefreshThemes,
  openSettingsSignal = 0,
  onAppSettingsClosed,
  keybinds = cloneDefaultKeybinds(),
  onKeybindsChange,
  thumbnailRefreshSignal = 0,
}) {
  const { t } = useTranslation(["settings", "app", "common"]);
  const [timelineFiles, setTimelineFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isNewTimelineModalOpen, setIsNewTimelineModalOpen] = useState(false);
  const [csvImport, setCsvImport] = useState(null); // { text, fileName } awaiting column mapping
  const [contextMenu, setContextMenu] = useState(null);
  const [view, setView] = useState(settingsOnly ? "settings" : "home");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState("grid");
  const [sortField, setSortField] = useState("modified");
  const [sortDir, setSortDir] = useState("desc");
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const sortMenuRef = useRef(null);
  const [librarySection, setLibrarySection] = useState("home");
  const [currentFolder, setCurrentFolder] = useState("");
  const [allFolders, setAllFolders] = useState([]);
  const [newFolderDialogOpen, setNewFolderDialogOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [moveDialogFile, setMoveDialogFile] = useState(null);
  const [availableFolders, setAvailableFolders] = useState([]);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameName, setRenameName] = useState("");
  const [renameError, setRenameError] = useState("");
  const [folderContextMenu, setFolderContextMenu] = useState(null);
  const [deleteFolderTarget, setDeleteFolderTarget] = useState(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState(null);
  const [isMarketplaceOpen, setIsMarketplaceOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [deleteDialogFile, setDeleteDialogFile] = useState(null);
  const [deleteDialogWithNotes, setDeleteDialogWithNotes] = useState(false);
  const [deleteDialogWithAssets, setDeleteDialogWithAssets] = useState(false);
  const [settingsSection, setSettingsSection] = useState("general");
  // Keybind labels are never persisted (only keys are), so translating at render is safe.
  const keybindLabels = useMemo(() => ({
    search: t("hotkeys.search", "Search"),
    play: t("hotkeys.play", "Play / Pause"),
    undo: t("hotkeys.undo", "Undo"),
    redo: t("hotkeys.redo", "Redo"),
    delete: t("hotkeys.delete", "Delete"),
    selectPrevious: t("hotkeys.selectPrevious", "Select Previous"),
    selectNext: t("hotkeys.selectNext", "Select Next"),
    selectTypeDown: t("hotkeys.selectTypeDown", "Select Type Down"),
    selectTypeUp: t("hotkeys.selectTypeUp", "Select Type Up"),
    newEvent: t("hotkeys.newEvent", "New Event"),
    newSpan: t("hotkeys.newSpan", "New Span"),
    newEra: t("hotkeys.newEra", "New Era"),
    playReverse: t("hotkeys.playReverse", "Reverse Playback"),
    playSlower: t("hotkeys.playSlower", "Playback Slower"),
    playFaster: t("hotkeys.playFaster", "Playback Faster"),
    playLoop: t("hotkeys.playLoop", "Loop Playback"),
    viewTimeline: t("hotkeys.viewTimeline", "Timeline View"),
    viewMap: t("hotkeys.viewMap", "Map View"),
    viewSpreadsheet: t("hotkeys.viewSpreadsheet", "Spreadsheet View"),
    viewCalendar: t("hotkeys.viewCalendar", "Calendar View"),
  }), [t]);
  // Empty string means "follow the system", which is the stored absence of a language key.
  const [language, setLanguage] = useState("");
  const [translationStatus, setTranslationStatus] = useState(null);
  const [updateStatus, setUpdateStatus] = useState(null); // null | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error' | 'dev'
  const [themeMigrationStatus, setThemeMigrationStatus] = useState(null); // null | 'migrating' | { count }
  const [gitSyncStatus, setGitSyncStatus] = useState(null);
  const [gitSyncRemoteUrl, setGitSyncRemoteUrl] = useState("");
  const [gitSyncPat, setGitSyncPat] = useState("");
  const [gitSyncBranch, setGitSyncBranch] = useState("main");
  const [gitSyncAuto, setGitSyncAuto] = useState(true);
  const [gitSyncIntervalMinutes, setGitSyncIntervalMinutes] = useState(5);
  const [gitSyncMachineLabel, setGitSyncMachineLabel] = useState("");
  const [gitSyncBusy, setGitSyncBusy] = useState("");
  const [gitSyncError, setGitSyncError] = useState("");
  const [gitSyncShareDialog, setGitSyncShareDialog] = useState(null);
  const [gitSyncHistoryDialog, setGitSyncHistoryDialog] = useState(null);
  const [gitSyncMirrorBytes, setGitSyncMirrorBytes] = useState(null);
  const [showSyncedConfirm, setShowSyncedConfirm] = useState(false);
  const [homeSidebarWidth, setHomeSidebarWidth] = useState(HOME_SIDEBAR_DEFAULT);
  const isDraggingSidebar = useRef(false);
  const homeShellRef = useRef(null);
  const [recordingKey, setRecordingKey] = useState(null);
  const recordingKeyRef = useRef(null);
  const renameInputRef = useRef(null);
  const previousViewRef = useRef("home");
  const menuRef = useRef(null);
  const defaultThemeKey = (themeConfig?.activeTheme || "").toLowerCase();
  const bundledThemes = useMemo(() => loadThemeConfig().themes, []);
  const bundledKeys = useMemo(
    () => new Set(Object.keys(bundledThemes || {}).map((key) => key.toLowerCase())),
    [bundledThemes]
  );

  useEffect(() => {
    getAppSettings().then((settings) => {
      if (settings?.homeSortMode) {
        const [field, dir] = parseSortMode(settings.homeSortMode);
        setSortField(field);
        setSortDir(dir);
      }
      if (settings?.homeViewMode === "list" || settings?.homeViewMode === "grid") {
        setViewMode(settings.homeViewMode);
      }
      if (typeof settings?.language === "string") setLanguage(settings.language);
      const w = Number(settings?.homeSidebarWidth);
      const shellWidth = getHomeShellWidth(homeShellRef.current);
      if (Number.isFinite(w)) {
        setHomeSidebarWidth(clampHomeSidebar(w, shellWidth));
      } else {
        setHomeSidebarWidth((current) => clampHomeSidebar(current, shellWidth));
      }
    });
  }, []);

  const handleViewModeChange = (nextMode) => {
    setViewMode(nextMode);
    saveAppSettings({ homeViewMode: nextMode });
  };

  const handleLanguageChange = async (nextLanguage) => {
    setLanguage(nextLanguage);
    await saveAppSettings({ language: nextLanguage });
    await changeLocale(nextLanguage || navigator.language);
  };

  const handleCheckTranslations = async () => {
    setTranslationStatus({ state: "checking" });
    const result = await window.electron?.updateTranslations?.({ force: true });
    // Also picks up edits in the translations folder, even when offline.
    await reloadExternalTranslations(language);
    if (!result?.success) {
      setTranslationStatus({ state: "error", message: result?.error || "" });
      return;
    }
    setTranslationStatus({ state: result.updated?.length ? "updated" : "upToDate", locales: result.updated || [] });
  };

  const translationStatusText = () => {
    const locales = (translationStatus?.locales || []).join(", ");
    switch (translationStatus?.state) {
      case "checking":
        return t("general.translations.checking", "Checking for translation updates…");
      case "updated":
        return t("general.translations.updated", "Updated translations: {{locales}}.", { locales });
      case "upToDate":
        return t("general.translations.upToDate", "Translations are up to date.");
      case "error":
        return t("general.translations.failed", "Could not update translations. {{message}}", { message: translationStatus.message });
      default:
        return null;
    }
  };

  const applySort = (field, dir) => {
    setSortField(field);
    setSortDir(dir);
    saveAppSettings({ homeSortMode: `${field}:${dir}` });
  };

  const handleSortHeader = (field) => {
    if (field === sortField) applySort(field, sortDir === "asc" ? "desc" : "asc");
    else applySort(field, DEFAULT_SORT_DIR[field] || "asc");
  };

  const SortDirIcon = sortDir === "asc" ? ArrowUpNarrowWide : ArrowDownWideNarrow;

  useEffect(() => {
    if (settingsOnly) return undefined;
    const syncSidebarWidth = () => {
      const shellWidth = getHomeShellWidth(homeShellRef.current);
      if (!Number.isFinite(shellWidth)) return;
      setHomeSidebarWidth((current) => clampHomeSidebar(current, shellWidth));
    };
    syncSidebarWidth();
    window.addEventListener("resize", syncSidebarWidth);
    return () => window.removeEventListener("resize", syncSidebarWidth);
  }, [settingsOnly]);

  // Manual sidebar resize, mirroring the timeline-view left panel drag
  useEffect(() => {
    if (settingsOnly) return undefined;
    const onMove = (e) => {
      if (!isDraggingSidebar.current) return;
      const shell = homeShellRef.current;
      const shellRect = shell?.getBoundingClientRect?.();
      if (!shellRect) return;
      e.preventDefault();
      setHomeSidebarWidth(clampHomeSidebar(e.clientX - shellRect.left, shellRect.width));
    };
    const onUp = () => {
      if (!isDraggingSidebar.current) return;
      isDraggingSidebar.current = false;
      document.body.classList.remove("dragging");
      document.querySelectorAll(".home-sidebar-resizer.is-dragging").forEach((el) => el.classList.remove("is-dragging"));
      setHomeSidebarWidth((w) => { saveAppSettings({ homeSidebarWidth: w }); return w; });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [settingsOnly]);

  const appThemes = useMemo(() => {
    const entries = Object.entries(themes || {}).filter(([key]) =>
      bundledKeys.has(key.toLowerCase())
    );
    return entries.sort(([aKey], [bKey]) => {
      const aLower = aKey.toLowerCase();
      const bLower = bKey.toLowerCase();
      if (aLower === "parchment_v2" && bLower !== "parchment_v2") return -1;
      if (aLower !== "parchment_v2" && bLower === "parchment_v2") return 1;
      const aIsDefault = aLower === defaultThemeKey;
      const bIsDefault = bLower === defaultThemeKey;
      if (aIsDefault && !bIsDefault) return -1;
      if (!aIsDefault && bIsDefault) return 1;
      return aKey.localeCompare(bKey);
    });
  }, [themes, bundledKeys, defaultThemeKey]);

  const userThemes = useMemo(() => {
    const entries = Object.entries(themes || {}).filter(
      ([key]) => !bundledKeys.has(key.toLowerCase())
    );
    return entries.sort(([aKey], [bKey]) => aKey.localeCompare(bKey));
  }, [themes, bundledKeys]);

  const userThemeIds = useMemo(
    () => new Set(userThemes.map(([key]) => key.toLowerCase())),
    [userThemes]
  );

  const availableFonts = useMemo(() => {
    const seen = new Set();
    const list = [];
    (fonts || []).forEach((font) => {
      const name = font?.name?.trim();
      if (!name || seen.has(name)) return;
      seen.add(name);
      list.push(name);
    });
    return list.sort((a, b) => a.localeCompare(b));
  }, [fonts]);

  const fontOptions = useMemo(() => {
    const options = [
      { value: "default", label: t("general.appFont.default", "Default (Theme)") },
      { value: "Inter", label: "Inter" },
    ];
    availableFonts.forEach((name) => {
      options.push({ value: name, label: name });
    });
    const values = new Set(options.map((option) => option.value));
    if (appFontFamily && !values.has(appFontFamily)) {
      options.unshift({
        value: appFontFamily,
        label: t("general.appFont.missing", "{{font}} (Missing)", { font: appFontFamily }),
      });
    }
    return options;
  }, [availableFonts, appFontFamily, t]);

  const getPathIssue = (value) => {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const isAbsolute =
      /^[a-zA-Z]:[\\/]/.test(trimmed) ||
      trimmed.startsWith("\\\\") ||
      trimmed.startsWith("/");
    if (!isAbsolute) return "Path should be absolute.";
    const isDrivePath = /^[a-zA-Z]:[\\/]/.test(trimmed);
    const pathToCheck = isDrivePath ? trimmed.slice(2) : trimmed;
    const hasInvalidChar = [...pathToCheck].some((char) => {
      const code = char.charCodeAt(0);
      return '<>:"|?*'.includes(char) || code <= 31;
    });
    if (hasInvalidChar) {
      return "Path contains invalid characters.";
    }
    if (/[. ]$/.test(trimmed)) {
      return "Path cannot end with a dot or space.";
    }
    return null;
  };

  const timelinePathIssue = getPathIssue(timelineStorageDir);
  const notesPathIssue = getPathIssue(notesStorageDir);

  const applyGitSyncStatus = (status) => {
    setGitSyncStatus(status);
    if (status?.machineLabel) setGitSyncMachineLabel(status.machineLabel);
    if (typeof status?.autoSync === "boolean") setGitSyncAuto(status.autoSync);
    if (Number.isFinite(status?.debounceMs)) {
      setGitSyncIntervalMinutes(Math.max(1, Math.round(status.debounceMs / 60000)));
    }
    if (status?.repo) {
      setGitSyncRemoteUrl(status.repo.url || "");
      setGitSyncBranch(status.repo.branch || "main");
    }
  };

  const loadGitSyncStatus = async () => {
    if (!window.electron?.gitSyncStatus) return;
    const result = await window.electron.gitSyncStatus();
    if (result?.success) {
      applyGitSyncStatus(result.status);
      setGitSyncError("");
    } else if (result?.error) {
      setGitSyncError(result.error);
    }
  };

  const saveGitSyncSettings = async (partial = {}) => {
    if (!window.electron?.gitSyncUpdateSettings) return;
    const payload = {
      autoSync: partial.autoSync ?? gitSyncAuto,
      intervalMinutes: partial.intervalMinutes ?? gitSyncIntervalMinutes,
      machineLabel: partial.machineLabel ?? gitSyncMachineLabel,
      excludedPaths: partial.excludedPaths,
      writeReadme: partial.writeReadme,
    };
    const result = await window.electron.gitSyncUpdateSettings(payload);
    if (result?.success) {
      applyGitSyncStatus(result.status);
      setGitSyncError("");
    } else if (result?.error) {
      setGitSyncError(result.error);
    }
  };

  useEffect(() => {
    if (openSettingsSignal > 0) {
      setView("settings");
      setSettingsSection("general");
    }
  }, [openSettingsSignal]);

  useEffect(() => {
    if (settingsSection === "sync" && gitSyncStatus?.repo) loadGitSyncMirrorSize();
  }, [settingsSection, gitSyncStatus?.repo]);

  useEffect(() => {
    if (!window.electron?.onUpdaterStatus) return;
    window.electron.onUpdaterStatus((data) => {
      setUpdateStatus(data.status);
    });
    return () => window.electron.offUpdaterStatus?.();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadSyncPrefs = async () => {
      const settings = await getAppSettings();
      if (cancelled) return;
      setGitSyncAuto(settings?.gitSyncAutoSync !== false);
      setGitSyncIntervalMinutes(Math.max(1, Number(settings?.gitSyncIntervalMinutes) || 5));
      setGitSyncMachineLabel(settings?.gitSyncMachineLabel || "");
      if (window.electron?.gitSyncStatus) {
        const result = await window.electron.gitSyncStatus();
        if (!cancelled && result?.success) {
          applyGitSyncStatus(result.status);
          setGitSyncError("");
        } else if (!cancelled && result?.error) {
          setGitSyncError(result.error);
        }
      }
    };
    loadSyncPrefs();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!window.electron?.onGitSyncState) return;
    const offState = window.electron.onGitSyncState((status) => {
      applyGitSyncStatus(status);
    });
    const offApplied = window.electron.onGitSyncApplied(() => {
      refreshLocal().catch(() => {});
    });
    return () => {
      offState?.();
      offApplied?.();
    };
  }, []);

  useEffect(() => {
    if (settingsOnly) {
      setView("settings");
      setSettingsSection("general");
    }
  }, [settingsOnly]);

  // Show "Synced" for a few seconds after a sync settles, then revert the button to "Sync"
  useEffect(() => {
    if (gitSyncStatus?.state !== "idle") {
      setShowSyncedConfirm(false);
      return undefined;
    }
    setShowSyncedConfirm(true);
    const timer = setTimeout(() => setShowSyncedConfirm(false), 3000);
    return () => clearTimeout(timer);
  }, [gitSyncStatus?.state, gitSyncStatus?.lastSyncedAt]);

  const restoreRenameFocus = () => {
    window.setTimeout(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }, 0);
  };

  const closeRenameDialog = () => {
    setRenameTarget(null);
    setRenameName("");
    setRenameError("");
  };

  useEffect(() => { recordingKeyRef.current = recordingKey; }, [recordingKey]);

  useEffect(() => {
    if (!renameTarget) return;
    setRenameError("");
    restoreRenameFocus();
  }, [renameTarget]);

  useEffect(() => {
    const handler = (e) => {
      const id = recordingKeyRef.current;
      if (!id) return;
      if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const parts = [];
      if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
      if (e.altKey) parts.push("Alt");
      if (e.shiftKey) parts.push("Shift");
      parts.push(e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key);
      const updated = { ...keybinds, [id]: { ...keybinds[id], keys: parts } };
      setRecordingKey(null);
      recordingKeyRef.current = null;
      onKeybindsChange?.(updated);
      saveKeybinds(updated);
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [keybinds, onKeybindsChange]);

  useEffect(() => {
    if (previousViewRef.current === "settings" && view !== "settings") {
      onAppSettingsClosed?.();
    }
    previousViewRef.current = view;
  }, [view, onAppSettingsClosed]);

  useEffect(() => {
    const loadTimelineList = async () => {
      if (window.electron?.listTimelines) {
        try {
          const files = await window.electron.listTimelines();
          setTimelineFiles(files.map(f => ({ ...f, storageType: 'local' })));
        } catch (error) {
          console.error('Failed to list timelines:', error);
          setTimelineFiles([]);
        }
      } else {
        console.warn("Timeline listing is only available in the desktop app.");
        setTimelineFiles([]);
      }
      if (window.electron?.listFolders) {
        try {
          const folders = await window.electron.listFolders();
          setAllFolders(folders);
        } catch { setAllFolders([]); }
      }
      setLoading(false);
    };

    loadTimelineList();
    setCurrentFolder("");
  }, [timelineStorageDir, thumbnailRefreshSignal]);

  // Close context menus when clicking outside
  useEffect(() => {
    if (!contextMenu && !folderContextMenu) return;
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setContextMenu(null);
        setFolderContextMenu(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [contextMenu, folderContextMenu]);

  useEffect(() => {
    if (!sortMenuOpen) return undefined;
    const handleClickOutside = (e) => {
      if (!sortMenuRef.current?.contains(e.target)) setSortMenuOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [sortMenuOpen]);

  const handleNewTimeline = () => {
    setIsNewTimelineModalOpen(true);
  };

  const handleCreateTimeline = async (timelineConfig) => {
    const result = await onCreateTimeline({ ...timelineConfig, folder: currentFolder || '' });
    if (result?.success) setIsNewTimelineModalOpen(false);
    return result;
  };

  // CSV files come back unimported so the user can map columns first
  const handleImport = async (sourcePath) => {
    const result = await onImportTimeline?.(sourcePath);
    if (result?.kind === "csv") setCsvImport({ text: result.text, fileName: result.fileName });
  };

  const handleCreateFromCsv = async (timelineConfig) => {
    const result = await onCreateTimeline({ ...timelineConfig, folder: currentFolder || '' });
    if (result?.success) setCsvImport(null);
    return result;
  };

  const openTimelineFile = (file) => {
    if (file.isPackage) onImportTimeline?.(file.packagePath);
    else onSelectTimeline(file.id, Boolean(file.thumbnailUrl));
  };

  const anyModalOpen = isNewTimelineModalOpen || !!csvImport || newFolderDialogOpen || !!moveDialogFile
    || isMarketplaceOpen || !!deleteDialogFile || !!gitSyncShareDialog || !!gitSyncHistoryDialog;

  useEscapeKey(sortMenuOpen, () => setSortMenuOpen(false));
  useEscapeKey(!!contextMenu, () => setContextMenu(null));
  useEscapeKey(!!folderContextMenu, () => setFolderContextMenu(null));
  useEscapeKey(!!renameTarget, closeRenameDialog);
  useEscapeKey(!!deleteFolderTarget, () => setDeleteFolderTarget(null));
  useEscapeKey(!!moveFolderTarget, () => setMoveFolderTarget(null));
  useEscapeKey(newFolderDialogOpen, () => setNewFolderDialogOpen(false));
  useEscapeKey(!!moveDialogFile, () => setMoveDialogFile(null));
  useEscapeKey(!!deleteDialogFile, () => setDeleteDialogFile(null));
  useEscapeKey(!!gitSyncShareDialog, () => setGitSyncShareDialog(null));
  useEscapeKey(!!gitSyncHistoryDialog, () => setGitSyncHistoryDialog(null));
  useEscapeKey(view === "settings" && !isMarketplaceOpen, () => {
    if (settingsOnly) onAppSettingsClosed?.();
    else setView("home");
  });

  // preventDefault on window keeps Electron from navigating to dropped files
  useEffect(() => {
    if (settingsOnly) return undefined;
    const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
    const onDragOver = (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      if (anyModalOpen) return;
      setIsDragOver(true);
    };
    const onDragLeave = (e) => {
      if (!e.relatedTarget) setIsDragOver(false);
    };
    const onDrop = (e) => {
      e.preventDefault();
      setIsDragOver(false);
      if (anyModalOpen) return;
      const file = e.dataTransfer?.files?.[0];
      if (!file || !/\.(timeline|json|csv|tsv)$/i.test(file.name)) return;
      const sourcePath = window.electron?.getPathForFile?.(file);
      if (sourcePath) handleImport(sourcePath);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- handleImport only wraps onImportTimeline
  }, [settingsOnly, onImportTimeline, anyModalOpen]);

  const handleContextMenu = (e, file) => {
    e.preventDefault();
    const nearRight = e.clientX > window.innerWidth / 2;
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      nearRight,
      file: file,
    });
  };

  const handleMenuAction = (action) => {
    setContextMenu(null);
    if (action) action();
  };

  const handleOpenMarketplace = () => {
    setIsMarketplaceOpen(true);
  };

  const handleSelectLibrarySection = (section) => {
    setLibrarySection(section);
    setCurrentFolder("");
  };

  const handleSelectFolder = (folderPath) => {
    setLibrarySection("folder");
    setCurrentFolder(folderPath);
  };

  const handleOpenSyncSettings = () => {
    setSettingsSection("sync");
    setView("settings");
  };

  const handleOpenGeneralSettings = () => {
    setSettingsSection("general");
    setView("settings");
  };

  const handleMigrateOldThemes = async () => {
    if (!onMigrateOldThemes) return;
    setThemeMigrationStatus("migrating");
    const count = await onMigrateOldThemes();
    setThemeMigrationStatus({ count });
    setTimeout(() => setThemeMigrationStatus(null), 3000);
  };

  const handleDuplicate = async (file) => {
    try {
      if (!window.electron?.loadTimeline || !window.electron?.saveTimeline) {
        throw new Error("Duplicate is only available in the desktop app.");
      }
      // Load the original timeline
      const originalData = await window.electron.loadTimeline(file.id);

      const folderPrefix = file.id.includes('/') ? file.id.slice(0, file.id.lastIndexOf('/') + 1) : '';
      let duplicateData = null;
      for (let counter = 1; counter <= 50 && !duplicateData; counter++) {
        const duplicateName = `${file.name} Copy${counter > 1 ? ` ${counter}` : ''}`;
        const duplicateId = generateIdFromTitle(duplicateName, "timeline").replace(/^timeline-/, "");
        const candidateData = {
          ...originalData,
          file: {
            ...originalData.file,
            id: `${duplicateId}-timeline`,
            uid: generateStorageUid(duplicateId),
            title: duplicateName,
          },
        };
        const result = await window.electron.saveTimeline(candidateData, `${folderPrefix}${duplicateId}`, { create: true });
        if (result?.success) {
          duplicateData = candidateData;
        } else if (result?.error !== 'EXISTS') {
          throw new Error(result?.error || 'Save failed');
        }
      }
      if (!duplicateData) throw new Error('Could not find a free name for the copy');

      const sourceId = originalData.file?.uid || originalData.file?.id?.replace(/-timeline$/, '') || file.id.split('/').pop();
      if (window.electron?.copyTimelineStorage) {
        await window.electron.copyTimelineStorage({ sourceId, targetId: duplicateData.file.uid });
      }

      // Reload timeline list
      if (window.electron?.listTimelines) {
        const files = await window.electron.listTimelines();
        setTimelineFiles(files);
      }
    } catch (error) {
      console.error('Failed to duplicate timeline:', error);
      alert(`Failed to duplicate timeline: ${error.message}`);
    }
  };

  const refreshLocal = async () => {
    if (window.electron?.listTimelines) {
      const files = await window.electron.listTimelines();
      setTimelineFiles(files.map(f => ({ ...f, storageType: 'local' })));
    }
    if (window.electron?.listFolders) {
      const folders = await window.electron.listFolders();
      setAllFolders(folders);
    }
  };

  const handleConnectGitSyncRepo = async () => {
    if (!window.electron?.gitSyncConnect || !gitSyncRemoteUrl.trim() || !gitSyncPat.trim()) return;
    setGitSyncBusy("connect");
    setGitSyncError("");
    await saveGitSyncSettings({
      autoSync: gitSyncAuto,
      intervalMinutes: gitSyncIntervalMinutes,
      machineLabel: gitSyncMachineLabel,
    });
    const result = await window.electron.gitSyncConnect({
      remoteUrl: gitSyncRemoteUrl.trim(),
      branch: gitSyncBranch.trim() || "main",
      token: gitSyncPat.trim(),
    });
    setGitSyncBusy("");
    if (!result?.success) {
      setGitSyncError(result?.error || "Could not connect the repository.");
      return;
    }
    applyGitSyncStatus(result.status);
    setGitSyncPat("");
    await refreshLocal();
  };

  const handleGitSyncUpdateCredentials = async () => {
    if (!window.electron?.gitSyncUpdateCredentials || !gitSyncPat.trim()) return;
    setGitSyncBusy("update-token");
    setGitSyncError("");
    const result = await window.electron.gitSyncUpdateCredentials({
      token: gitSyncPat.trim(),
    });
    setGitSyncBusy("");
    if (!result?.success) {
      setGitSyncError(result?.error || "Could not update the personal access token.");
      return;
    }
    applyGitSyncStatus(result.status);
    setGitSyncPat("");
  };

  const handleGitSyncNow = async () => {
    if (!window.electron?.gitSyncNow) return;
    setGitSyncBusy("sync-now");
    const result = await window.electron.gitSyncNow();
    setGitSyncBusy("");
    if (result?.success) {
      applyGitSyncStatus(result.status);
      setGitSyncError("");
      await refreshLocal();
    } else {
      setGitSyncError(result?.error || "Sync failed.");
    }
  };

  const loadGitSyncMirrorSize = async () => {
    if (!window.electron?.gitSyncMirrorSize) return;
    const result = await window.electron.gitSyncMirrorSize();
    if (result?.success) setGitSyncMirrorBytes(result.bytes);
  };

  const handleGitSyncRebuild = async () => {
    if (!window.electron?.gitSyncRebuild) return;
    if (!window.confirm(t("sync.confirmRebuildMirror", "Rebuild the local mirror? This deletes the mirror clone and re-exports your library. Your timelines are not affected."))) return;
    setGitSyncBusy("rebuild");
    setGitSyncError("");
    const result = await window.electron.gitSyncRebuild();
    setGitSyncBusy("");
    if (result?.success) {
      applyGitSyncStatus(result.status);
      await loadGitSyncMirrorSize();
      await refreshLocal();
    } else if (result?.error) {
      setGitSyncError(result.error);
    }
  };

  const handleGitSyncDisconnect = async () => {
    if (!window.confirm(t("sync.confirmDisconnect", "Disconnect git sync from this device?"))) return;
    const deleteMirror = window.confirm(t("sync.confirmDeleteMirror", "Delete the local mirror clone too? Press OK to delete it, or Cancel to keep it."));
    setGitSyncBusy("disconnect");
    const result = await window.electron?.gitSyncDisconnect?.({ deleteMirror });
    setGitSyncBusy("");
    if (result?.success) {
      setGitSyncPat("");
      await loadGitSyncStatus();
    } else if (result?.error) {
      setGitSyncError(result.error);
    }
  };

  const loadGitSyncShareInfo = async (file) => {
    if (!window.electron?.gitSyncShareInfo || !file?.uid) {
      throw new Error("Share links are only available for synced local timelines.");
    }
    const result = await window.electron.gitSyncShareInfo({ uid: file.uid });
    if (!result?.success) {
      throw new Error(result?.error || "Could not load share info.");
    }
    return result.info;
  };

  const loadGitSyncHistory = async (file) => {
    if (!window.electron?.gitSyncFileHistory || !file?.uid) {
      throw new Error("Timeline history is only available for synced local timelines.");
    }
    const result = await window.electron.gitSyncFileHistory({ uid: file.uid });
    if (!result?.success) {
      throw new Error(result?.error || "Could not load timeline history.");
    }
    return result.history;
  };

  const copyText = async (text) => {
    if (!text) throw new Error("Nothing to copy.");
    if (!navigator.clipboard?.writeText) {
      throw new Error("Clipboard access is unavailable in this build.");
    }
    await navigator.clipboard.writeText(text);
  };

  const handleOpenGitSyncShare = async (file) => {
    setGitSyncShareDialog({ file, info: null, loading: true, error: "", copied: "" });
    try {
      const info = await loadGitSyncShareInfo(file);
      setGitSyncShareDialog({ file, info, loading: false, error: "", copied: "" });
    } catch (error) {
      setGitSyncShareDialog({ file, info: null, loading: false, error: error.message, copied: "" });
    }
  };

  const handleCopyGitSyncLink = async (kind) => {
    const url = gitSyncShareDialog?.info?.[kind];
    try {
      await copyText(url);
      setGitSyncShareDialog((current) => current ? { ...current, copied: kind } : current);
    } catch (error) {
      setGitSyncShareDialog((current) => current ? { ...current, error: error.message } : current);
    }
  };

  const handleSyncAndCopyGitSyncLink = async (kind) => {
    const file = gitSyncShareDialog?.file;
    if (!file) return;
    setGitSyncShareDialog((current) => current ? { ...current, loading: true, error: "", copied: "" } : current);
    const syncResult = await window.electron?.gitSyncNow?.();
    if (!syncResult?.success) {
      setGitSyncShareDialog((current) => current ? {
        ...current,
        loading: false,
        error: syncResult?.error || "Sync failed before copying the link.",
      } : current);
      return;
    }
    applyGitSyncStatus(syncResult.status);
    await refreshLocal();
    try {
      const info = await loadGitSyncShareInfo(file);
      await copyText(info?.[kind]);
      setGitSyncShareDialog({ file, info, loading: false, error: "", copied: kind });
    } catch (error) {
      setGitSyncShareDialog((current) => current ? {
        ...current,
        loading: false,
        error: error.message,
      } : current);
    }
  };

  const handleOpenGitSyncHistory = async (file) => {
    setGitSyncHistoryDialog({ file, history: null, loading: true, error: "", restoringOid: "" });
    try {
      const history = await loadGitSyncHistory(file);
      setGitSyncHistoryDialog({ file, history, loading: false, error: "", restoringOid: "" });
    } catch (error) {
      setGitSyncHistoryDialog({ file, history: null, loading: false, error: error.message, restoringOid: "" });
    }
  };

  const handleRestoreGitSyncVersion = async (oid) => {
    const file = gitSyncHistoryDialog?.file;
    if (!file || !oid) return;
    if (!window.confirm(t("sync.confirmRestoreVersion", "Restore this version as a copy in your library?"))) return;
    setGitSyncHistoryDialog((current) => current ? { ...current, restoringOid: oid, error: "" } : current);
    const result = await window.electron?.gitSyncRestoreVersion?.({ uid: file.uid, commitOid: oid });
    if (!result?.success) {
      setGitSyncHistoryDialog((current) => current ? {
        ...current,
        restoringOid: "",
        error: result?.error || "Could not restore this version.",
      } : current);
      return;
    }
    await refreshLocal();
    setGitSyncHistoryDialog(null);
  };

  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    await createFolder(name, currentFolder || undefined);
    setNewFolderName("");
    setNewFolderDialogOpen(false);
    await refreshLocal();
  };

  const handleOpenMoveDialog = async (file) => {
    setMoveDialogFile(file);
    const folders = await listFolders();
    setAvailableFolders(folders.filter(f => !f.split('/').some(part => part.startsWith('.') || part.endsWith('.assets'))));
  };

  const handleRename = async () => {
    if (!renameTarget || !renameName.trim()) return;
    const name = renameName.trim();
    if (renameTarget.type === 'folder') {
      await renameFolder(renameTarget.id, name);
      if (currentFolder === renameTarget.id) {
        const parts = renameTarget.id.split('/');
        parts[parts.length - 1] = name;
        setCurrentFolder(parts.join('/'));
      }
    } else {
      const result = onRenameTimeline
        ? await onRenameTimeline(renameTarget.id, name)
        : await updateTimelineTitle(renameTarget.id, name);
      if (!result?.success) {
        if (result?.error === 'EXISTS') {
          setRenameError(`A timeline named "${name}" already exists in that folder.`);
          restoreRenameFocus();
          return;
        }
        if (result?.error === 'INVALID_TITLE') {
          setRenameError("Timeline name must include at least one letter or number.");
          restoreRenameFocus();
          return;
        }
        setRenameError(result?.error || 'Rename failed');
        restoreRenameFocus();
        return;
      }
      onTimelineRenamed?.(result);
    }
    closeRenameDialog();
    await refreshLocal();
  };

  const handleDeleteFolder = async () => {
    if (!deleteFolderTarget) return;
    await deleteFolder(deleteFolderTarget.folderPath);
    if (currentFolder.startsWith(deleteFolderTarget.folderPath)) setCurrentFolder("");
    setDeleteFolderTarget(null);
    await refreshLocal();
  };

  const handleMoveFolder = async (targetFolder) => {
    if (!moveFolderTarget) return;
    await moveFolder(moveFolderTarget.folderPath, targetFolder || '');
    setMoveFolderTarget(null);
    await refreshLocal();
  };

  const handleMoveTimeline = async (targetFolder) => {
    if (!moveDialogFile) return;
    const result = await moveTimeline(moveDialogFile.id, targetFolder);
    setMoveDialogFile(null);
    if (result.success) await refreshLocal();
  };

  const handleDelete = async (file) => {
    setDeleteDialogFile(file);
    setDeleteDialogWithNotes(false);
    setDeleteDialogWithAssets(false);
  };

  const handleConfirmDelete = async () => {
    const file = deleteDialogFile;
    if (!file) return;

    try {
      if (window.electron?.deleteTimeline) {
        const result = await window.electron.deleteTimeline({
          id: file.id,
          deleteNotes: deleteDialogWithNotes,
          deleteAssets: deleteDialogWithAssets,
        });
        if (result && result.success === false) {
          alert(`Failed to delete timeline: ${result.error || 'unknown error'}`);
        }

        // Reload timeline list
        const files = await window.electron.listTimelines();
        setTimelineFiles(files.map(f => ({ ...f, storageType: 'local' })));
      } else {
        alert('Delete is only available in the desktop app');
      }
    } catch (error) {
      console.error('Failed to delete timeline:', error);
      alert(`Failed to delete timeline: ${error.message}`);
    } finally {
      setDeleteDialogFile(null);
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const allTimelines = timelineFiles;
  const rootTimelines = useMemo(
    () => allTimelines.filter((file) => !(file.folder ?? "")),
    [allTimelines]
  );
  const recentTimelines = useMemo(() => {
    const cutoff = Date.now() - RECENT_TIMELINES_WINDOW_MS;
    return allTimelines.filter((file) => Number.isFinite(file.modifiedAt) && file.modifiedAt >= cutoff);
  }, [allTimelines]);

  const visibleFolders = useMemo(() => (
    allFolders
      .filter((folderPath) => folderPath && !folderPath.split("/").some((part) => part.startsWith(".") || part.endsWith(".assets")))
      .sort((a, b) => a.localeCompare(b))
  ), [allFolders]);

  const folderStats = useMemo(() => {
    const counts = new Map();
    visibleFolders.forEach((folderPath) => counts.set(folderPath, 0));
    allTimelines.forEach((file) => {
      const fileFolder = file.folder ?? "";
      visibleFolders.forEach((folderPath) => {
        if (fileFolder === folderPath || fileFolder.startsWith(`${folderPath}/`)) {
          counts.set(folderPath, (counts.get(folderPath) || 0) + 1);
        }
      });
    });
    return counts;
  }, [allTimelines, visibleFolders]);

  const activeBaseTimelines = useMemo(() => {
    if (currentFolder) {
      return allTimelines.filter((file) => {
        const fileFolder = file.folder ?? "";
        return fileFolder === currentFolder || fileFolder.startsWith(`${currentFolder}/`);
      });
    }
    if (librarySection === "recent") return recentTimelines;
    return rootTimelines;
  }, [allTimelines, currentFolder, librarySection, recentTimelines, rootTimelines]);

  const filteredTimelines = useMemo(() => (
    activeBaseTimelines
      .filter((file) => {
        if (!normalizedQuery) return true;
        const folderLabel = file.folder ?? "";
        return (
          file.name.toLowerCase().includes(normalizedQuery) ||
          folderLabel.toLowerCase().includes(normalizedQuery)
        );
      })
      .sort((a, b) => {
        const compare = (
          sortField === "name" ? a.name.localeCompare(b.name)
            : sortField === "folder" ? (a.folder || "").localeCompare(b.folder || "")
              : sortField === "events" ? (a.eventCount ?? 0) - (b.eventCount ?? 0)
                : sortField === "spans" ? (a.spanCount ?? 0) - (b.spanCount ?? 0)
                  : sortField === "eras" ? (a.eraCount ?? 0) - (b.eraCount ?? 0)
                    : (a.modifiedAt ?? 0) - (b.modifiedAt ?? 0)
        );
        // Ties fall back to name for a stable order
        return (sortDir === "asc" ? compare : -compare) || a.name.localeCompare(b.name);
      })
  ), [activeBaseTimelines, normalizedQuery, sortField, sortDir]);

  const activeScopeLabel = currentFolder
    ? currentFolder.split("/").pop()
    : librarySection === "recent"
        ? t("app:nav.recent", "Recent")
        : t("app:nav.home", "Home");
  const lastSyncedMs = gitSyncStatus?.repo && gitSyncStatus?.lastSyncedAt
    ? Date.parse(gitSyncStatus.lastSyncedAt)
    : NaN;
  const emptyTimelineMessage = normalizedQuery
    ? t("app:home.empty.noSearchMatches", "No timelines match this search.")
    : currentFolder
      ? t("app:home.empty.folder", "This folder does not contain any timelines yet.")
      : librarySection === "recent"
          ? t("app:home.empty.recent", "Nothing has been edited in the last 7 days.")
          : t("app:home.empty.root", "No root-level timelines found yet.");
  const showFolderMeta = Boolean(normalizedQuery) || Boolean(currentFolder) || librarySection === "recent";

  const gitSyncExcluded = gitSyncStatus?.excludedPaths || [];
  const gitSyncExcludedSet = new Set(gitSyncExcluded);
  const isGitSyncExcluded = (id) => {
    const rel = String(id || "");
    return gitSyncExcluded.some((e) => (e.endsWith("/") ? rel.startsWith(e) : rel === e));
  };
  const isExcludedByAncestorFolder = (id) => {
    const rel = String(id || "");
    return gitSyncExcluded.some((e) => e.endsWith("/") && rel.startsWith(e));
  };
  const gitSyncTree = useMemo(() => buildSyncTree(timelineFiles, t), [timelineFiles, t]);
  const gitSyncChip = useMemo(() => {
    const state = gitSyncStatus?.state || "disconnected";
    if (state === "syncing" || gitSyncBusy === "sync-now") {
      return { label: "Syncing", icon: RefreshCw, className: "is-syncing" };
    }
    if (state === "idle") {
      return { label: "Synced", icon: CheckCircle2, className: "is-ok" };
    }
    if (state === "dirty") {
      return { label: "Pending", icon: Cloud, className: "is-dirty" };
    }
    if (state === "offline") {
      return { label: "Offline", icon: CloudOff, className: "is-warn" };
    }
    if (state === "auth-expired") {
      return { label: "Token Needed", icon: AlertTriangle, className: "is-error" };
    }
    if (state === "error") {
      return { label: "Sync Error", icon: AlertTriangle, className: "is-error" };
    }
    return { label: "Git Sync", icon: Cloud, className: "" };
  }, [gitSyncStatus?.state, gitSyncBusy]);

  const gitSyncRemoteOpenUrl = useMemo(() => {
    const remoteUrl = String(gitSyncStatus?.repo?.url || gitSyncRemoteUrl || "").trim();
    if (!remoteUrl) return "";
    if (/^https?:\/\//i.test(remoteUrl)) return remoteUrl.replace(/\.git$/i, "");
    if (/^git@github\.com:/i.test(remoteUrl)) {
      return `https://github.com/${remoteUrl.slice("git@github.com:".length).replace(/\.git$/i, "")}`;
    }
    return remoteUrl;
  }, [gitSyncStatus?.repo?.url, gitSyncRemoteUrl]);
  const gitSyncConnected = Boolean(gitSyncStatus?.repo);
  const gitSyncStatusDetail = useMemo(() => {
    if (gitSyncStatus?.error) return gitSyncStatus.error;
    const state = gitSyncStatus?.state || "disconnected";
    if (state === "syncing" || gitSyncBusy === "sync-now") {
      return t("sync.detail.syncing", "A sync is currently running. Local and remote changes will reconcile automatically.");
    }
    if (state === "idle") return formatSyncTime(gitSyncStatus?.lastSyncedAt, t);
    if (state === "dirty") {
      return t("sync.detail.dirty", "Local changes are queued for the next sync pass.");
    }
    if (state === "offline") {
      return t("sync.detail.offline", "The remote is unreachable right now. Changes stay local until the connection returns.");
    }
    if (state === "auth-expired") {
      return t("sync.detail.authExpired", "The saved token no longer works. Paste a replacement token below to resume syncing.");
    }
    if (state === "error") {
      return t("sync.detail.error", "The last sync attempt failed. Review the error below and try again.");
    }
    if (!gitSyncConnected) {
      return t("sync.detail.disconnected", "Connect a Git repository to keep this library synced across devices.");
    }
    return formatSyncTime(gitSyncStatus?.lastSyncedAt, t);
  }, [gitSyncBusy, gitSyncConnected, gitSyncStatus?.error, gitSyncStatus?.lastSyncedAt, gitSyncStatus?.state, t]);

  const handleGitSyncExcludeChange = async (targetKey, nextChecked) => {
    const targetId = targetKey.endsWith("/") ? targetKey.slice(0, -1) : targetKey;
    const next = new Set(gitSyncExcludedSet);
    if (nextChecked) {
      next.delete(targetKey);
      next.delete(targetId);
    } else {
      for (const e of [...next]) {
        const eId = e.endsWith("/") ? e.slice(0, -1) : e;
        if (eId === targetId || eId.startsWith(`${targetId}/`)) next.delete(e);
      }
      next.add(targetKey);
    }
    await saveGitSyncSettings({ excludedPaths: [...next].sort() });
  };

  if (loading && !settingsOnly) {
    return (
      <div className="homepage">
        <div className="homepage-container">
          <p>{t("app:loadingTimelines", "Loading timelines...")}</p>
        </div>
      </div>
    );
  }

  const closeSettings = () => {
    if (settingsOnly) {
      onAppSettingsClosed?.();
      return;
    }
    setView("home");
  };

  const renderSortHeader = (field, cellClass) => {
    const label = sortHeaderLabels(t)[field];
    const active = sortField === field;
    const caretDir = active ? sortDir : (DEFAULT_SORT_DIR[field] || "asc");
	const sortDirText = sortDir === "asc" ? t("app:sortAscending", "ascending") : t("app:sortDescending", "descending");
    const sortLabel = active
      ? t("app:sortedByField", "Sorted by \"{{field}}\", {{direction}}. Click to reverse.", {
          field: label,
          direction: sortDirText
        })
      : t("app:sortByField", "Sort by \"{{field}}\"", { field: label });
    return (
      <button
        type="button"
        className={`home-list-header-btn ${cellClass}${active ? " is-active" : ""}`}
        onClick={() => handleSortHeader(field)}
        title={sortLabel}
        aria-label={sortLabel}
      >
        <span className="home-list-header-text">{label}</span>
        {/* Always rendered so the label never shifts */}
        <ChevronDown
          size={11}
          className={`home-list-header-caret${caretDir === "asc" ? " is-asc" : ""}`}
          aria-hidden="true"
        />
      </button>
    );
  };

  const renderGitSyncTreeNode = (node, depth = 0) => {
    if (!node) return null;
    if (node.type === "timeline") {
      const coveredByFolder = isExcludedByAncestorFolder(node.id);
      const checked = !isGitSyncExcluded(node.id) && !node.neverSync;
      return (
        <label
          key={`t:${node.id}`}
          className="git-sync-tree-item"
          style={{ paddingLeft: `${depth * 18}px` }}
          title={coveredByFolder ? "Excluded by its folder; re-check the folder to edit this timeline." : undefined}
        >
          <input
            type="checkbox"
            checked={checked}
            disabled={node.neverSync || coveredByFolder}
            onChange={(e) => handleGitSyncExcludeChange(node.id, e.target.checked)}
          />
          <span className="git-sync-tree-label">
            {node.label}
            {node.conflict && <span className="git-sync-tree-badge">{t("sync.badges.conflict", "Conflict")}</span>}
            {node.neverSync && <span className="git-sync-tree-badge">{t("sync.badges.neverSync", "Never sync")}</span>}
          </span>
        </label>
      );
    }

    const flattenLeaves = (current) => current.children.flatMap((child) => (
      child.type === "folder" ? flattenLeaves(child) : [child]
    ));
    const leaves = flattenLeaves(node);
    const selectableLeaves = leaves.filter((leaf) => !leaf.neverSync);
    const checkedCount = selectableLeaves.filter((leaf) => !isGitSyncExcluded(leaf.id)).length;
    const allChecked = selectableLeaves.length > 0 && checkedCount === selectableLeaves.length;
    const partiallyChecked = checkedCount > 0 && checkedCount < selectableLeaves.length;

    return (
      <div key={`f:${node.id || "root"}`} className="git-sync-tree-group">
        {node.id ? (
          <label
            className="git-sync-tree-item"
            style={{ paddingLeft: `${depth * 18}px` }}
            title={isExcludedByAncestorFolder(node.id) ? "Excluded by a parent folder; re-check the parent to edit this folder." : undefined}
          >
            <input
              type="checkbox"
              checked={allChecked}
              disabled={isExcludedByAncestorFolder(node.id)}
              ref={(input) => {
                if (input) input.indeterminate = partiallyChecked;
              }}
              onChange={(e) => handleGitSyncExcludeChange(`${node.id}/`, e.target.checked)}
            />
            <span className="git-sync-tree-label">{node.label}</span>
          </label>
        ) : null}
        {node.children.map((child) => renderGitSyncTreeNode(child, node.id ? depth + 1 : depth))}
      </div>
    );
  };

  return (
    <div className={`homepage${settingsOnly ? " homepage-settings-only" : ""}`}>
      {!settingsOnly && isDragOver && (
        <div className="homepage-drop-overlay">
          <div className="homepage-drop-card">{t("app:dropToImport", "Drop a .timeline or .csv file to import it")}</div>
        </div>
      )}
      {!settingsOnly && (
        <>
          <div
            className="homepage-container home-shell"
            ref={homeShellRef}
            style={{ gridTemplateColumns: `${homeSidebarWidth}px minmax(0, 1fr)` }}
          >
            <div
              className="home-sidebar-resizer"
              style={{ left: `${homeSidebarWidth - 3}px` }}
              onMouseDown={(e) => {
                e.preventDefault();
                isDraggingSidebar.current = true;
                e.currentTarget.classList.add("is-dragging");
                document.body.classList.add("dragging");
              }}
            />
            <aside className="home-sidebar">
              <div className="home-sidebar-top">
                <div className="home-brand" aria-label={t("app:brand", "Timelines")}>
                  <span className="home-brand-wordmark">timelines</span>
                  <svg
                    className="home-brand-logo"
                    width="67"
                    height="25"
                    viewBox="0 0 67 25"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-hidden="true"
                  >
                    <rect y="8.89844" width="29.2656" height="6.80469" fill="currentColor" />
                    <rect x="34.0703" width="32.9297" height="7.32812" fill="currentColor" />
                    <rect x="34.0703" y="16.75" width="32.9297" height="7.32812" fill="currentColor" />
                    <path d="M28.2656 5C28.2656 2.23858 30.5042 0 33.2656 0H35.0703V24.0781H33.2656C30.5042 24.0781 28.2656 21.8395 28.2656 19.0781V5Z" fill="currentColor" />
                  </svg>
                </div>

                <button className="home-primary-btn" type="button" onClick={handleNewTimeline}>
                  <FilePlus size={14} strokeWidth={2.5} />
                  <span>{t("app:newTimelineButton", "New timeline")}</span>
                </button>

                <button
                  className="home-secondary-btn"
                  type="button"
                  onClick={() => handleImport()}
                  title={t("app:importHint", "Import a .timeline, .json or .csv file into your library")}
                >
                  <Import size={14} strokeWidth={2.5} />
                  <span>{t("app:import", "Import")}</span>
                </button>

                <div className="home-sidebar-section">
                  <button
                    className={`home-nav-item${!currentFolder && librarySection === "home" ? " is-active" : ""}`}
                    type="button"
                    onClick={() => handleSelectLibrarySection("home")}
                  >
                    <span className="home-nav-item-main">
                      <List size={14} />
                      <span>{t("app:nav.home", "Home")}</span>
                    </span>
                    <span className="home-nav-count">{rootTimelines.length}</span>
                  </button>
                  <button
                    className={`home-nav-item${!currentFolder && librarySection === "recent" ? " is-active" : ""}`}
                    type="button"
                    onClick={() => handleSelectLibrarySection("recent")}
                  >
                    <span className="home-nav-item-main">
                      <History size={14} />
                      <span>{t("app:nav.recent", "Recent")}</span>
                    </span>
                    <span className="home-nav-count">{recentTimelines.length}</span>
                  </button>
                </div>

                <div className="home-sidebar-section home-sidebar-section-folders">
                  <div className="home-sidebar-heading">
                    <span>{t("app:nav.folders", "Folders")}</span>
                    <button
                      className="home-sidebar-icon-btn"
                      type="button"
                      onClick={() => {
                        setNewFolderName("");
                        setNewFolderDialogOpen(true);
                      }}
                      aria-label={t("app:nav.createFolder", "Create folder")}
                    >
                      <Plus size={14} />
                    </button>
                  </div>

                  <div className="home-sidebar-folder-list">
                    {visibleFolders.length === 0 ? (
                      <div className="home-sidebar-empty">{t("app:nav.noFolders", "No folders yet")}</div>
                    ) : (
                      visibleFolders.map((folderPath) => {
                        const folderName = folderPath.split("/").pop();
                        const depth = folderPath.split("/").length - 1;
                        const count = folderStats.get(folderPath) || 0;
                        return (
                          <button
                            key={folderPath}
                            className={`home-folder-item${currentFolder === folderPath ? " is-active" : ""}`}
                            type="button"
                            style={{ paddingLeft: `${14 + depth * 14}px` }}
                            onClick={() => handleSelectFolder(folderPath)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setFolderContextMenu({
                                x: e.clientX,
                                y: e.clientY,
                                nearRight: e.clientX > window.innerWidth / 2,
                                folderPath,
                                folderName,
                              });
                            }}
                          >
                            <span className="home-folder-item-main">
                              <Folder size={13} />
                              <span>{folderName}</span>
                            </span>
                            <span className="home-nav-count">{count}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              <div className="home-sidebar-footer">
                {gitSyncStatus?.repo ? (
                  <button
                    className={`home-footer-link home-footer-sync ${gitSyncChip.className}`}
                    type="button"
                    onClick={handleGitSyncNow}
                    onContextMenu={(e) => { e.preventDefault(); handleOpenSyncSettings(); }}
                    title={gitSyncStatus?.error || formatSyncTime(gitSyncStatus?.lastSyncedAt, t)}
                  >
                    <gitSyncChip.icon size={14} className={gitSyncChip.className === "is-syncing" ? "git-sync-chip-spin" : ""} />
                    <span>{gitSyncChip.className === "is-ok" ? (showSyncedConfirm ? "Synced" : "Sync") : gitSyncChip.label}</span>
                  </button>
                ) : (
                  <button className="home-footer-link" type="button" onClick={handleOpenSyncSettings}>
                    <Cloud size={14} />
                    <span>{t("app:nav.backup", "Backup")}</span>
                  </button>
                )}
                <button className="home-footer-link" type="button" onClick={handleOpenMarketplace}>
                  <Store size={14} />
                  <span>{t("app:nav.marketplace", "Marketplace")}</span>
                </button>
                <button className="home-footer-link" type="button" onClick={handleOpenGeneralSettings}>
                  <Settings size={14} />
                  <span>{t("app:nav.settings", "Settings")}</span>
                </button>
              </div>
            </aside>

            <main className="home-main">
              <div className="home-toolbar">
                <div className="home-search-field">
                  <Search size={15} className="home-search-icon" />
                  <input
                    className="home-search-input"
                    type="text"
                    placeholder={t("app:searchPlaceholder", "Search timelines...")}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label={t("app:searchAria", "Search timelines")}
                  />
                  {searchQuery && (
                    <button
                      className="home-search-clear"
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label={t("app:clearSearch", "Clear search")}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                <div className="home-toolbar-actions">
                  <div className="home-sort-wrap" ref={sortMenuRef}>
                    <button
                      className={`home-sort-btn${sortMenuOpen ? " is-active" : ""}`}
                      type="button"
                      onClick={() => setSortMenuOpen((open) => !open)}
                      aria-haspopup="menu"
                      aria-expanded={sortMenuOpen}
                      aria-label={t("app:sortSummary", "Sort: {{field}}, {{direction}}", { field: sortHeaderLabels(t)[sortField], direction: sortDir === "asc" ? t("app:sortAscending", "ascending") : t("app:sortDescending", "descending") })}
                      title={t("app:sortSummary", "Sort: {{field}}, {{direction}}", { field: sortHeaderLabels(t)[sortField], direction: sortDir === "asc" ? t("app:sortAscending", "ascending") : t("app:sortDescending", "descending") })}
                    >
                      <SortDirIcon size={15} />
                    </button>
                    {sortMenuOpen && (
                      <div className="home-sort-menu timeline-context-menu" role="menu">
                        <div className="home-sort-menu-header">{t("app:sortBy", "Sort by")}</div>
                        {[
                          ["name", t("app:sortHeaders.name", "Name")],
                          ...(showFolderMeta ? [["folder", t("app:sortHeaders.folder", "Location")]] : []),
                          ["events", t("app:sortHeaders.events", "Events")],
                          ["spans", t("app:sortHeaders.spans", "Spans")],
                          ["eras", t("app:sortHeaders.eras", "Eras")],
                          ["modified", t("app:sortHeaders.modified", "Modified")],
                        ].map(([field, label]) => (
                          <button
                            key={field}
                            className="context-menu-item"
                            role="menuitemradio"
                            aria-checked={sortField === field}
                            onClick={() => {
                              applySort(field, sortDir);
                              setSortMenuOpen(false);
                            }}
                          >
                            <span>{label}</span>
                            {sortField === field && <Check size={12} className="home-sort-check" />}
                          </button>
                        ))}
                        <div className="home-sort-divider" />
                        {[["asc", t("app:sortAscending", "ascending")], ["desc", t("app:sortDescending", "descending")]].map(([dir, label]) => (
                          <button
                            key={dir}
                            className="context-menu-item"
                            role="menuitemradio"
                            aria-checked={sortDir === dir}
                            onClick={() => {
                              applySort(sortField, dir);
                              setSortMenuOpen(false);
                            }}
                          >
                            <span>{label}</span>
                            {sortDir === dir && <Check size={12} className="home-sort-check" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="view-mode-pill">
                    <button
                      className={`view-mode-pill-btn${viewMode === "list" ? " is-active" : ""}`}
                      onClick={() => handleViewModeChange("list")}
                      aria-label={t("app:view.listAria", "List view")}
                      title={t("app:view.list", "List")}
                    >
                      <List size={15} />
                    </button>
                    <button
                      className={`view-mode-pill-btn${viewMode === "grid" ? " is-active" : ""}`}
                      onClick={() => handleViewModeChange("grid")}
                      aria-label={t("app:view.gridAria", "Grid view")}
                      title={t("app:view.grid", "Grid")}
                    >
                      <LayoutGrid size={15} />
                    </button>
                  </div>
                </div>
              </div>

              <div className="home-content-panel">
                <div className="home-content-header">
                  <div>
                    <h1 className="home-content-title">{normalizedQuery ? t("app:home.searchResults", "Search results") : activeScopeLabel}</h1>
                  </div>
                  <div className="home-content-meta">
                    {t("app:home.total", "{{total}} total", { total: filteredTimelines.length })}
                    {Number.isFinite(lastSyncedMs) && ` · ${t("app:sync.lastSynced", "last synced {{when}}", { when: relativeTime(lastSyncedMs, t) })}`}
                  </div>
                </div>

                {viewMode === "list" ? (
                  <div className="home-list">
                    {filteredTimelines.length > 0 && (
                      <div className="home-list-header">
                        {renderSortHeader("name", "home-list-header-name")}
                        <div className={`home-row-meta${showFolderMeta ? " has-folder" : ""}`}>
                          {showFolderMeta && renderSortHeader("folder", "home-row-folder")}
                          {renderSortHeader("events", "home-row-count home-row-count-events")}
                          {renderSortHeader("spans", "home-row-count home-row-count-spans")}
                          {renderSortHeader("eras", "home-row-count home-row-count-eras")}
                          {renderSortHeader("modified", "home-row-time")}
                          <span aria-hidden="true" />
                        </div>
                      </div>
                    )}
                    {filteredTimelines.map((file) => {
                      const badges = [
                        file.isPackage ? "Package" : null,
                        isConflictCopyId(file.id) ? "Conflict" : null,
                      ].filter(Boolean);
                      const counts = elementCounts(file);
                      return (
                        <div
                          key={file.id}
                          className="home-row"
                          onClick={() => openTimelineFile(file)}
                          onContextMenu={(e) => handleContextMenu(e, file)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openTimelineFile(file);
                            }
                          }}
                          role="button"
                          tabIndex={0}
                        >
                          <div className="home-row-main home-row-main-full">
                            <div className="home-row-title-line">
                              <span className="home-row-title">{file.name}</span>
                              {badges.length > 0 && (
                                <span className="home-row-badges">
                                  {badges.map((badge) => (
                                    <span key={badge} className="home-row-badge">{badge}</span>
                                  ))}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className={`home-row-meta${showFolderMeta ? " has-folder" : ""}`}>
                            {showFolderMeta && (
                              <span className="home-row-folder">{file.folder || "Home"}</span>
                            )}
                            {/* Rendered even when unknown so the columns stay aligned */}
                            {(counts || [[null, "events"], [null, "spans"], [null, "eras"]]).map(([n, label]) => (
                              <span key={label} className={`home-row-count home-row-count-${label}`}>
                                {n === null ? "" : countLabel(n, label, t)}
                              </span>
                            ))}
                            <span className="home-row-time">{file.modifiedAt ? relativeTime(file.modifiedAt, t) : t("app:noEditsYetLower", "no edits yet")}</span>
                            <button
                              className="timeline-item-dots"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleContextMenu(e, file);
                              }}
                              aria-label={t("common:actions.moreOptions", "More options")}
                            >
                              <MoreVertical size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    className="home-grid"
                    style={{
                      maxWidth: `${Math.max(
                        0,
                        filteredTimelines.length * 450
                          + Math.max(0, filteredTimelines.length - 1) * 14,
                      )}px`,
                    }}
                  >
                    {filteredTimelines.map((file) => {
                      const countsLabel = formatElementCounts(file, t);
                      return (
                        <div
                          key={file.id}
                          className="home-grid-card"
                          onClick={() => openTimelineFile(file)}
                          onContextMenu={(e) => handleContextMenu(e, file)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openTimelineFile(file);
                            }
                          }}
                          role="button"
                          tabIndex={0}
                        >
                          <div className="home-grid-card-top">
                            <div className="home-grid-card-thumbnail-placeholder" aria-hidden="true">
                              <span />
                              <span />
                              <span />
                            </div>
                            {!disableThumbnails && file.thumbnailUrl ? (
                              <img
                                className="home-grid-card-thumbnail"
                                src={file.thumbnailUrl}
                                alt=""
                                loading="lazy"
                              />
                            ) : null}
                          </div>
                          <div className="timeline-card-body">
                            <div className="home-grid-card-title-row">
                              <span className="timeline-item-title">{file.name}</span>
                              <button
                                type="button"
                                className="home-grid-card-menu"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleContextMenu(e, file);
                                }}
                                aria-label={t("common:actions.moreOptions", "More options")}
                              >
                                <MoreVertical size={14} />
                              </button>
                            </div>
                            {showFolderMeta && <span className="home-row-folder">{file.folder || "Home"}</span>}
                            <span className="timeline-item-meta">{file.modifiedAt ? t("app:editedAgo", "Edited {{when}}", { when: relativeTime(file.modifiedAt, t) }) : t("app:noEditsYet", "No edits yet")}</span>
                            {countsLabel && <span className="timeline-item-stats">{countsLabel}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {allTimelines.length === 0 && !normalizedQuery && !currentFolder && librarySection !== "recent" ? (
                  <div className="home-empty">
                    <svg className="home-empty-logo" width="54" height="20" viewBox="0 0 67 25" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                      <rect y="8.89844" width="29.2656" height="6.80469" fill="currentColor" />
                      <rect x="34.0703" width="32.9297" height="7.32812" fill="currentColor" />
                      <rect x="34.0703" y="16.75" width="32.9297" height="7.32812" fill="currentColor" />
                      <path d="M28.2656 5C28.2656 2.23858 30.5042 0 33.2656 0H35.0703V24.0781H33.2656C30.5042 24.0781 28.2656 21.8395 28.2656 19.0781V5Z" fill="currentColor" />
                    </svg>
                    <h2 className="home-empty-title">{t("app:home.empty.title", "No timelines yet")}</h2>
                    <p className="home-empty-text">
                      {t("app:home.empty.description", "Create a new timeline, or import a .timeline or .csv file from the sidebar.")}
                    </p>
                    <button
                      type="button"
                      className="home-empty-link"
                      onClick={() => window.electron?.openExternal?.({ url: "https://www.timelines.studio/wiki/" })}
                    >
                      {t("app:home.empty.guide", "New here? Read the guide")}
                    </button>
                  </div>
                ) : filteredTimelines.length === 0 && (
                  <div className="no-timelines">
                    <p>{emptyTimelineMessage}</p>
                  </div>
                )}
              </div>
            </main>
          </div>

          <NewTimelineModal
            isOpen={isNewTimelineModalOpen}
            onClose={() => setIsNewTimelineModalOpen(false)}
            onCreate={handleCreateTimeline}
          />

          {csvImport && (
            <ImportCsvModal
              text={csvImport.text}
              fileName={csvImport.fileName}
              onClose={() => setCsvImport(null)}
              onCreate={handleCreateFromCsv}
            />
          )}
        </>
      )}

      {view === "settings" && (
        <div
          className={`settings-backdrop${reuseExistingBackdrop ? " settings-backdrop-pass-through" : ""}`}
          onClick={closeSettings}
        >
          <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
            <div className="settings-header">
              <button
                className="settings-back-button"
                onClick={closeSettings}
                aria-label={t("close", "Close settings")}
              >
                <ArrowLeft size={18} strokeWidth={2} />
              </button>
              <h2 className="settings-title settings-title-right">{t("appSettingsTitle", "APP SETTINGS")}</h2>
            </div>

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
                  className={`settings-sidebar-item${settingsSection === "files" ? " is-active" : ""}`}
                  onClick={() => setSettingsSection("files")}
                >
                  {t("sections.files", "Files")}
                </button>
                <button
                  type="button"
                  className={`settings-sidebar-item${settingsSection === "hotkeys" ? " is-active" : ""}`}
                  onClick={() => setSettingsSection("hotkeys")}
                >
                  {t("sections.hotkeys", "Hotkeys")}
                </button>
                <button
                  type="button"
                  className={`settings-sidebar-item${settingsSection === "sync" ? " is-active" : ""}`}
                  onClick={() => setSettingsSection("sync")}
                >
                  {t("sections.sync", "Sync (Experimental)")}
                </button>
              </div>
              <div className="settings-content">
                {settingsSection === "general" && (
                  <>
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.version.label", "Version {{version}}", { version: APP_VERSION })}</div>
                        <div className="settings-row-description">
                          {updateStatus === 'available'
                            ? t("general.version.available", "A new update is available. Would you like to download it?")
                            : updateStatus === 'downloaded'
                            ? t("general.version.readyToInstall", "Ready to install")
                            : updateStatus === 'error'
                            ? t("general.version.checkFailed", "Update check failed")
                            : updateStatus === 'not-available'
                            ? t("general.version.upToDate", "You have the latest version installed.")
                            : <Trans i18nKey="general.version.whatsNew" ns="settings" values={{ version: APP_VERSION }}>See what&apos;s new in <a href={`https://github.com/sreegjl/timelines/releases/tag/v${APP_VERSION}`} target="_blank" rel="noopener noreferrer">v{"{{version}}"}</a>.</Trans>}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-folder settings-folder-column">
                          <div className="settings-folder-actions">
                            {window.electron?.platform === 'darwin' ? (
                              updateStatus === 'available' ? (
                                <>
                                  <button
                                    className="settings-folder-button"
                                    type="button"
                                    onClick={() => window.electron?.openExternal?.({ url: 'https://github.com/sreegjl/timelines/releases/latest' })}
                                  >
                                    {t("general.version.downloadLatest", "Download Latest Release")}
                                  </button>
                                  <button
                                    className="settings-folder-button"
                                    type="button"
                                    onClick={() => setUpdateStatus(null)}
                                  >
                                    {t("general.version.notNow", "Not Now")}
                                  </button>
                                </>
                              ) : (
                                <button
                                  className="settings-folder-button"
                                  type="button"
                                  disabled={updateStatus === 'checking'}
                                  onClick={() => window.electron?.checkForUpdates?.()}
                                >
                                  {updateStatus === 'checking'
                                    ? t("general.version.checking", "Checking…")
                                    : t("general.version.checkForUpdates", "Check for Updates")}
                                </button>
                              )
                            ) : updateStatus === 'downloaded' ? (
                              <button
                                className="settings-folder-button"
                                type="button"
                                onClick={() => window.electron?.installUpdate?.()}
                              >
                                {t("general.version.restartAndInstall", "Restart & Install")}
                              </button>
                            ) : updateStatus === 'available' ? (
                              <>
                                <button
                                  className="settings-folder-button"
                                  type="button"
                                  onClick={() => window.electron?.downloadUpdate?.()}
                                >
                                  {t("general.version.downloadUpdate", "Download Update")}
                                </button>
                                <button
                                  className="settings-folder-button"
                                  type="button"
                                  onClick={() => setUpdateStatus(null)}
                                >
                                  {t("general.version.notNow", "Not Now")}
                                </button>
                              </>
                            ) : (
                              <button
                                className="settings-folder-button"
                                type="button"
                                disabled={updateStatus === 'checking' || updateStatus === 'downloading'}
                                onClick={() => window.electron?.checkForUpdates?.()}
                              >
                                {updateStatus === 'checking'
                                  ? t("general.version.checking", "Checking…")
                                  : updateStatus === 'downloading'
                                    ? t("general.version.downloading", "Downloading…")
                                    : t("general.version.checkForUpdates", "Check for Updates")}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="settings-row settings-row-docs">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.documentation.label", "Documentation")}</div>
                        <div className="settings-row-description">
                          {t("general.documentation.description", "Guides, tips, and feature references.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-folder settings-folder-column">
                          <div className="settings-folder-actions">
                            <button
                              className="settings-folder-button"
                              type="button"
                              onClick={() =>
                                window.electron?.openExternal?.({
                                  url: "https://www.timelines.studio/wiki",
                                })
                              }
                            >
                              {t("general.documentation.open", "Open Docs")}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.appTheme.label", "App Theme")}</div>
                        <div className="settings-row-description">
                          {t("general.appTheme.description", "Used as the default theme for timelines.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-folder settings-folder-column">
                          <div className="settings-select-row">
                            <button
                              className="settings-select-icon-button"
                              type="button"
                              onClick={() => window.electron?.openThemesFolder?.()}
                              aria-label={t("general.appTheme.openFolder", "Open theme folder")}
                            >
                              <Folder className="settings-select-icon" size={18} />
                            </button>
                            <select
                              className="settings-select"
                              value={appThemeKey || ""}
                              onChange={(e) => onAppThemeChange?.(e.target.value)}
                            >
                              {appThemes.map(([key, theme]) => {
                                const isDefault = key.toLowerCase() === "parchment_v2";
                                const label = `${themeOptionLabel(key, theme)}${isDefault ? " (Default)" : ""}`;
                                return (
                                  <option key={key} value={key}>
                                    {label}
                                  </option>
                                );
                              })}
                              {userThemes.map(([key, theme]) => (
                                <option key={key} value={key}>
                                  {themeOptionLabel(key, theme)}
                                </option>
                              ))}
                            </select>
                          </div>
                          {themeMigrationStatus?.count != null ? (
                            <div className="theme-migration-notice">
                              {themeMigrationStatus.count} theme{themeMigrationStatus.count === 1 ? "" : "s"} updated.
                            </div>
                          ) : oldFormatThemeCount > 0 ? (
                            <div className="theme-migration-notice">
                              <span>
                                {oldFormatThemeCount} theme{oldFormatThemeCount === 1 ? "" : "s"} are using an older format. Update all?
                              </span>
                              <button
                                type="button"
                                className="theme-migration-button"
                                onClick={handleMigrateOldThemes}
                                disabled={themeMigrationStatus === "migrating"}
                              >
                                {themeMigrationStatus === "migrating" ? "Updating..." : "Update All"}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.appFont.label", "App Font")}</div>
                        <div className="settings-row-description">
                          {t("general.appFont.description", "Sets the UI font. Add custom fonts in the font folder.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-folder settings-folder-column">
                          <div className="settings-select-row">
                            <button
                              className="settings-select-icon-button"
                              type="button"
                              onClick={() => onOpenFontsFolder?.()}
                              aria-label={t("general.appFont.openFolder", "Open font folder")}
                            >
                              <Folder className="settings-select-icon" size={18} />
                            </button>
                            <select
                              className="settings-select"
                              value={appFontFamily || "Inter"}
                              onChange={(e) => onAppFontChange?.(e.target.value)}
                            >
                              {fontOptions.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.appFontSize.label", "App Font Size")}</div>
                        <div className="settings-row-description">
                          {t("general.appFontSize.description", "Controls the base UI font size.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-font-size">
                          <input
                            className="settings-slider"
                            type="range"
                            min={12}
                            max={18}
                            step={1}
                            value={appFontSize || 14}
                            onChange={(e) => onAppFontSizeChange?.(e.target.value)}
                            aria-label={t("general.appFontSize.aria", "App font size")}
                          />
                          <div
                            className="settings-slider-tooltip"
                            style={{
                              left: `${(((appFontSize || 14) - 12) / 6) * 100}%`,
                            }}
                          >
                            {appFontSize || 14}px
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Hidden until a second language ships. */}
                    {getAvailableLocales().length > 1 && (
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.language.label", "Language")}</div>
                        <div className="settings-row-description">
                          {t("general.language.description", "Language of the app interface.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <select
                          className="settings-select"
                          value={language}
                          onChange={(e) => handleLanguageChange(e.target.value)}
                        >
                          <option value="">{t("general.language.systemDefault", "System default")}</option>
                          {getAvailableLocales().map((locale) => (
                            <option key={locale.code} value={locale.code}>
                              {locale.nativeName}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    )}

                    {window.electron?.updateTranslations && (
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.translations.label", "Translations")}</div>
                        <div className="settings-row-description">
                          {t("general.translations.description", "Gets translation fixes between app releases.")}
                          {translationStatusText() && <div>{translationStatusText()}</div>}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-folder settings-folder-column">
                          <div className="settings-select-row">
                            <button
                              className="settings-select-icon-button"
                              type="button"
                              onClick={() => window.electron?.openTranslationsFolder?.()}
                              aria-label={t("general.translations.openFolder", "Open translations folder")}
                              title={t("general.translations.openFolder", "Open translations folder")}
                            >
                              <Folder className="settings-select-icon" size={18} />
                            </button>
                            <button
                              className="settings-folder-button"
                              type="button"
                              disabled={translationStatus?.state === "checking"}
                              onClick={handleCheckTranslations}
                            >
                              {t("general.translations.checkNow", "Check for Updates")}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                    )}

                    {window.electron && (
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.largeViewSwitcher.label", "Large View Switcher")}</div>
                        <div className="settings-row-description">
                          {t("general.largeViewSwitcher.description", "Make the view switcher in the title bar bigger.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <label className="settings-toggle">
                          <input
                            type="checkbox"
                            checked={largeViewSwitcher}
                            onChange={(e) => onLargeViewSwitcherChange?.(e.target.checked)}
                          />
                          <span className="settings-toggle-slider"></span>
                        </label>
                      </div>
                    </div>
                    )}

                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.stickyNoteEditorHeader.label", "Pin Note Editor Header")}</div>
                        <div className="settings-row-description">
                          {t("general.stickyNoteEditorHeader.description", "Keep the note editor header visible while scrolling.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <label className="settings-toggle">
                          <input type="checkbox" checked={stickyNoteEditorHeader} onChange={(e) => onStickyNoteEditorHeaderChange?.(e.target.checked)} aria-label={t("general.stickyNoteEditorHeader.label", "Pin Note Editor Header")} />
                          <span className="settings-toggle-slider"></span>
                        </label>
                      </div>
                    </div>

                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.startMaximized.label", "Start App Maximized")}</div>
                        <div className="settings-row-description">
                          {t("general.startMaximized.description", "Launch the app in a maximized window.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <label className="settings-toggle">
                          <input
                            type="checkbox"
                            checked={startMaximized}
                            onChange={(e) => onStartMaximizedChange?.(e.target.checked)}
                          />
                          <span className="settings-toggle-slider"></span>
                        </label>
                      </div>
                    </div>

                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.disableThumbnails.label", "Disable Thumbnails")}</div>
                        <div className="settings-row-description">
                          {t("general.disableThumbnails.description", "Hide timeline previews on cards and skip capturing them when leaving a timeline.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <label className="settings-toggle">
                          <input
                            type="checkbox"
                            checked={disableThumbnails}
                            onChange={(e) => onDisableThumbnailsChange?.(e.target.checked)}
                          />
                          <span className="settings-toggle-slider"></span>
                        </label>
                      </div>
                    </div>

                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("general.hardwareAcceleration.label", "Hardware Acceleration")}</div>
                        <div className="settings-row-description">
                          {t("general.hardwareAcceleration.description", "Disable if you experience visual glitches. Requires restart.")}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <label className="settings-toggle">
                          <input
                            type="checkbox"
                            checked={hardwareAcceleration}
                            onChange={(e) => onHardwareAccelerationChange?.(e.target.checked)}
                          />
                          <span className="settings-toggle-slider"></span>
                        </label>
                      </div>
                    </div>
                  </>
                )}

                {settingsSection === "hotkeys" && (
                  <>
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("hotkeys.zoomStretchesTime.label", "Zoom Stretches Time")}</div>
                        <div className="settings-row-description">
                          {t("hotkeys.zoomStretchesTime.description", "In the timeline view, {{mod}}+Scroll and pinch stretch time instead of magnifying, so text stays readable. {{alt}}+Scroll magnifies instead.", modifierKeyNames())}
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <label className="settings-toggle">
                          <input
                            type="checkbox"
                            checked={zoomStretchesTime}
                            onChange={(e) => onZoomStretchesTimeChange?.(e.target.checked)}
                          />
                          <span className="settings-toggle-slider"></span>
                        </label>
                      </div>
                    </div>

                    {Object.entries(keybinds).map(([id, { label, keys }]) => (
                      <div className="settings-row" key={id}>
                        <div className="settings-row-left">
                          <div className="settings-row-label">{keybindLabels[id] || label}</div>
                        </div>
                        <div className="settings-row-right">
                          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                            {recordingKey === id ? (
                              <span
                                className="hotkey-badge hotkey-badge-recording"
                              >
                                {t("hotkeys.pressKey", "Press a key…")}
                              </span>
                            ) : (
                              <span className="hotkey-badge">
                                {keys.join(" + ")}
                              </span>
                            )}
                            <button
                              className="hotkey-icon-button"
                              type="button"
                              title={recordingKey === id ? "Cancel" : "Edit"}
                              onClick={() => setRecordingKey(recordingKey === id ? null : id)}
                            >
                              {recordingKey === id ? <X size={13} /> : <Pencil size={13} />}
                            </button>
                            <button
                              className="hotkey-icon-button"
                              type="button"
                              title={t("common:actions.resetToDefault", "Reset to default")}
                              onClick={() => {
                                const updated = {
                                  ...keybinds,
                                  [id]: { ...keybinds[id], keys: [...DEFAULT_KEYBINDS[id].keys] },
                                };
                                onKeybindsChange?.(updated);
                                saveKeybinds(updated);
                              }}
                            >
                              <RotateCcw size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}

                {settingsSection === "sync" && (
                  <>
                    {!window.electron?.gitSyncStatus ? (
                      <div className="settings-row">
                        <div className="settings-row-left">
                          <div className="settings-row-label">{t("sync.label", "Git Sync")}</div>
                          <div className="settings-row-description">
                            {t("sync.desktopOnly", "Git sync is only available in the desktop app.")}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        {!gitSyncConnected ? (
                          <>
                            <div className="git-sync-intro">
                              <div className="git-sync-intro-text">
                                <div className="git-sync-intro-title">{t("sync.label", "Git Sync")}</div>
                                <div className="git-sync-intro-desc">
                                  {t("sync.setupDescription", "Sync this library across devices using your own Git repository. Follow the steps below to connect one.")}
                                </div>
                              </div>
                            </div>

                            <div className="git-sync-step-row">
                              <div className="git-sync-step-badge">1</div>
                              <div className="git-sync-step-main">
                                <div className="git-sync-step-title">{t("sync.steps.create.title", "Create a repository")}</div>
                                <div className="git-sync-step-text">
                                  {t("sync.steps.create.text", "Create an empty repository on GitHub. This is where your synced library will live.")}
                                </div>
                              </div>
                            </div>

                            <div className="git-sync-step-row">
                              <div className="git-sync-step-badge">2</div>
                              <div className="git-sync-step-main">
                                <div className="git-sync-step-title">{t("sync.steps.token.title", "Generate an access token")}</div>
                                <div className="git-sync-step-text">
                                  {t("sync.steps.token.text", "Create a personal access token that can read and write that repo. Fine-grained tokens scoped to the single repo are recommended; it is stored locally with OS encryption when available.")}
                                </div>
                              </div>
                            </div>

                            <div className="git-sync-step-row">
                              <div className="git-sync-step-badge">3</div>
                              <div className="git-sync-step-main">
                                <div className="git-sync-step-title">{t("sync.steps.connect.title", "Connect the remote")}</div>
                                <div className="git-sync-step-text">
                                  {t("sync.steps.connect.text", "Enter the repository's HTTPS clone URL, branch, and token. Connect every device to the same remote to keep libraries aligned.")}
                                </div>
                                <div className="git-sync-step-form">
                                  <label className="git-sync-step-field">
                                    <span className="git-sync-step-field-label">{t("sync.repositoryUrl", "Repository URL")}</span>
                                    <input
                                      className="homepage-search git-sync-input git-sync-input-wide"
                                      value={gitSyncRemoteUrl}
                                      onChange={(e) => setGitSyncRemoteUrl(e.target.value)}
                                      placeholder="https://github.com/you/timelines-sync.git"
                                    />
                                  </label>
                                  <label className="git-sync-step-field">
                                    <span className="git-sync-step-field-label">{t("sync.branch", "Branch")}</span>
                                    <input
                                      className="homepage-search git-sync-input"
                                      value={gitSyncBranch}
                                      onChange={(e) => setGitSyncBranch(e.target.value)}
                                      placeholder={t("sync.branchPlaceholder", "main")}
                                    />
                                  </label>
                                  <label className="git-sync-step-field">
                                    <span className="git-sync-step-field-label">{t("sync.token", "Personal Access Token")}</span>
                                    <input
                                      className="homepage-search git-sync-input git-sync-input-wide"
                                      type="password"
                                      value={gitSyncPat}
                                      onChange={(e) => setGitSyncPat(e.target.value)}
                                      placeholder="github_pat_..."
                                    />
                                  </label>
                                  <div className="git-sync-step-actions">
                                    <div className="settings-folder-actions">
                                      <button
                                        className="settings-folder-button"
                                        type="button"
                                        disabled={!gitSyncRemoteUrl.trim() || !gitSyncPat.trim() || gitSyncBusy === "connect"}
                                        onClick={handleConnectGitSyncRepo}
                                      >
                                        {gitSyncBusy === "connect" ? t("sync.connecting", "Connecting…") : t("sync.connectRepo", "Connect Repo")}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="git-sync-intro">
                              <div className="git-sync-intro-text">
                                <div className="git-sync-intro-title">{t("sync.label", "Git Sync")}</div>
                                <div className="git-sync-intro-desc">
                                  {gitSyncStatus.repo.owner && gitSyncStatus.repo.repo
                                    ? t("sync.connectedOwnerRepo", "Connected to {{repoOwner}}/{{repo}}.", { repoOwner: gitSyncStatus.repo.owner, repo: gitSyncStatus.repo.repo})
                                    : t("sync.connectedRemote", "Connected to your remote repository.")}
                                </div>
                              </div>
                            </div>

                            <div className="settings-row">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.status", "Status")}</div>
                                <div className="settings-row-description">{gitSyncStatusDetail}</div>
                              </div>
                              <div className="settings-row-right">
                                <div className="settings-folder settings-folder-column">
                                  <div className="settings-folder-actions">
                                    <button
                                      className="settings-folder-button"
                                      type="button"
                                      disabled={!gitSyncStatus?.repo || gitSyncStatus?.state === "auth-expired" || gitSyncBusy === "sync-now"}
                                      onClick={handleGitSyncNow}
                                    >
                                      {gitSyncBusy === "sync-now" ? t("sync.syncing", "Syncing") : t("sync.syncNow", "Sync Now")}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="settings-row">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.repository", "Repository")}</div>
                                <div className="settings-row-description">{gitSyncStatus.repo.url} · {gitSyncStatus.repo.branch}</div>
                              </div>
                              <div className="settings-row-right">
                                <div className="settings-folder settings-folder-column">
                                  <div className="settings-folder-actions">
                                    <button
                                      className="settings-folder-button"
                                      type="button"
                                      disabled={!gitSyncRemoteOpenUrl}
                                      onClick={() => window.electron?.openExternal?.({ url: gitSyncRemoteOpenUrl })}
                                    >
                                      {t("sync.openRemote", "Open Remote")}
                                    </button>
                                    <button
                                      className="settings-folder-button"
                                      type="button"
                                      onClick={handleGitSyncDisconnect}
                                    >
                                      {t("sync.disconnect", "Disconnect")}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="settings-row">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.token", "Personal Access Token")}</div>
                                <div className="settings-row-description">
                                  {gitSyncStatus?.state === "auth-expired"
                                    ? t("sync.authExpired", "The saved token no longer works. Paste a replacement to resume sync.")
                                    : t("sync.rotateToken", "Rotate the saved token without reconnecting the repo.")}
                                </div>
                              </div>
                              <div className="settings-row-right">
                                <div className="settings-folder settings-folder-column">
                                  <input
                                    className="homepage-search git-sync-input git-sync-input-token"
                                    type="password"
                                    value={gitSyncPat}
                                    onChange={(e) => setGitSyncPat(e.target.value)}
                                    placeholder="github_pat_..."
                                  />
                                  <div className="settings-folder-actions">
                                    <button
                                      className="settings-folder-button"
                                      type="button"
                                      disabled={!gitSyncPat.trim() || gitSyncBusy === "update-token"}
                                      onClick={handleGitSyncUpdateCredentials}
                                    >
                                      {gitSyncBusy === "update-token" ? "Updating..." : "Update Token"}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="settings-row settings-row-section">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.behavior", "Sync Behavior")}</div>
                              </div>
                            </div>

                            <div className="settings-row">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.machineLabel.label", "Machine Label")}</div>
                                <div className="settings-row-description">{t("sync.machineLabel.description", "Identifies this device in commit messages and conflict copies.")}</div>
                              </div>
                              <div className="settings-row-right">
                                <input
                                  className="homepage-search git-sync-input"
                                  value={gitSyncMachineLabel}
                                  onChange={(e) => setGitSyncMachineLabel(e.target.value)}
                                  onBlur={() => saveGitSyncSettings({ machineLabel: gitSyncMachineLabel })}
                                  placeholder={t("sync.machineLabel.placeholder", "machine label")}
                                />
                              </div>
                            </div>

                            <div className="settings-row">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.autoSync.label", "Auto Sync")}</div>
                                <div className="settings-row-description">{t("sync.autoSync.description", "Sync changes automatically after the selected idle interval.")}</div>
                              </div>
                              <div className="settings-row-right">
                                <div className="git-sync-row-controls">
                                  <label className="settings-toggle">
                                    <input
                                      type="checkbox"
                                      checked={gitSyncAuto}
                                      onChange={async (e) => {
                                        const next = e.target.checked;
                                        setGitSyncAuto(next);
                                        await saveGitSyncSettings({ autoSync: next });
                                      }}
                                    />
                                    <span className="settings-toggle-slider"></span>
                                  </label>
                                  <input
                                    className="homepage-search git-sync-input git-sync-input-branch"
                                    type="number"
                                    min={1}
                                    value={gitSyncIntervalMinutes}
                                    onChange={(e) => setGitSyncIntervalMinutes(Math.max(1, Number(e.target.value) || 1))}
                                    onBlur={() => saveGitSyncSettings({ intervalMinutes: gitSyncIntervalMinutes })}
                                  />
                                  <span className="git-sync-inline-label">min</span>
                                </div>
                              </div>
                            </div>

                            <div className="settings-row git-sync-row-stacked">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.syncedTimelines", "Synced Timelines")}</div>
                                <div className="settings-row-description">
                                  {t("sync.excludeSyncDescription", "Unchecking a timeline or folder adds it to the shared exclusion list stored in this repo. Other devices stop syncing it after they pull the change.")}
                                </div>
                              </div>
                              <div className="settings-row-right">
                                <div className="settings-folder settings-folder-column git-sync-tree-wrap git-sync-tree-panel">
                                  {gitSyncTree.children.length > 0 ? gitSyncTree.children.map((node) => renderGitSyncTreeNode(node)) : (
                                    <div className="settings-row-description">{t("sync.noLocalTimelines", "No local timelines found.")}</div>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="settings-row settings-row-section">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.repositoryOptions", "Repository Options")}</div>
                              </div>
                            </div>

                            <div className="settings-row">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.generateReadme.label", "Generate README")}</div>
                                <div className="settings-row-description">{t("sync.generateReadme.description", "Write a README listing your timelines and viewer links into the repo. Turn off to keep the repo file-only. A README you wrote yourself is never touched.")}</div>
                              </div>
                              <div className="settings-row-right">
                                <label className="settings-toggle">
                                  <input
                                    type="checkbox"
                                    checked={gitSyncStatus?.writeReadme !== false}
                                    onChange={(e) => saveGitSyncSettings({ writeReadme: e.target.checked })}
                                  />
                                  <span className="settings-toggle-slider"></span>
                                </label>
                              </div>
                            </div>

                            <div className="settings-row">
                              <div className="settings-row-left">
                                <div className="settings-row-label">{t("sync.mirror", "Mirror")}</div>
                                <div className="settings-row-description">
                                  {t("sync.mirrorDescription", "Timelines keeps a local clone of the repo{{MirrorBytes}}. Rebuild it if history grows large or the mirror looks out of sync; your library is never touched.", { mirrorBytes: gitSyncMirrorBytes == null ? "" : ` (${formatMirrorBytes(gitSyncMirrorBytes)})`})}
                                </div>
                              </div>
                              <div className="settings-row-right">
                                <div className="settings-folder settings-folder-column">
                                  <div className="settings-folder-actions">
                                    <button
                                      className="settings-folder-button"
                                      type="button"
                                      disabled={gitSyncBusy === "rebuild" || gitSyncStatus?.state === "syncing"}
                                      onClick={handleGitSyncRebuild}
                                    >
                                      {gitSyncBusy === "rebuild" ? t("sync.rebuilding", "Rebuilding…") : t("sync.rebuildMirror", "Rebuild Mirror")}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </>
                        )}

                        {(gitSyncStatus?.exportErrors?.length > 0 || gitSyncStatus?.importErrors?.length > 0 || gitSyncError) && (
                          <div className="settings-row">
                            <div className="settings-row-left">
                              {gitSyncStatus?.exportErrors?.map((e, i) => (
                                <div key={`ex:${i}`} className="settings-path-error">{e.error || `${e.path} could not be synced.`}</div>
                              ))}
                              {gitSyncStatus?.importErrors?.map((e, i) => (
                                <div key={`im:${i}`} className="settings-path-error">{`${e.path}: ${e.error || "could not be imported."}`}</div>
                              ))}
                              {gitSyncError && <div className="settings-path-error">{gitSyncError}</div>}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}

                {settingsSection === "files" && (
                  <>
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("files.timelineFolder", "Timeline Folder")}</div>
                        <div
                          className="settings-path-pill settings-path-pill-clickable"
                          title={timelineStorageDir || t("files.defaultStorage", "Default app storage")}
                          onClick={() => onOpenTimelinesFolder?.()}
                        >
                          <Folder className="settings-path-icon" size={14} />
                          <span className="settings-path-text">
                            {timelineStorageDir || t("files.defaultStorage", "Default app storage")}
                          </span>
                        </div>
                        {timelinePathIssue && (
                          <div className="settings-path-error">{timelinePathIssue}</div>
                        )}
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-folder settings-folder-column">
                          <div className="settings-folder-actions">
                            <button
                              className="settings-folder-button"
                              type="button"
                              onClick={() => onPickTimelinesDir?.()}
                            >
                              {t("files.choose", "Choose...")}
                            </button>
                            <button
                              className="settings-folder-button"
                              type="button"
                              onClick={() => onTimelineStorageDirChange?.("")}
                            >
                              {t("files.useDefault", "Use Default")}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("files.notesFolder", "Notes Folder")}</div>
                        <div
                          className="settings-path-pill settings-path-pill-clickable"
                          title={notesStorageDir || t("files.defaultStorage", "Default app storage")}
                          onClick={() => onOpenNotesFolder?.()}
                        >
                          <Folder className="settings-path-icon" size={14} />
                          <span className="settings-path-text">
                            {notesStorageDir || t("files.defaultStorage", "Default app storage")}
                          </span>
                        </div>
                        {notesPathIssue && (
                          <div className="settings-path-error">{notesPathIssue}</div>
                        )}
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-folder settings-folder-column">
                          <div className="settings-folder-actions">
                            <button
                              className="settings-folder-button"
                              type="button"
                              onClick={() => onPickNotesDir?.()}
                            >
                              {t("files.choose", "Choose...")}
                            </button>
                            <button
                              className="settings-folder-button"
                              type="button"
                              onClick={() => onNotesStorageDirChange?.("")}
                            >
                              {t("files.useDefault", "Use Default")}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="settings-row">
                      <div className="settings-row-left">
                        <div className="settings-row-label">{t("files.assetsFolder", "Assets Folder")}</div>
                        <div
                          className="settings-path-pill settings-path-pill-clickable"
                          title={assetsStorageDir || t("files.defaultStorage", "Default app storage")}
                          onClick={() => onOpenAssetsFolder?.()}
                        >
                          <Folder className="settings-path-icon" size={14} />
                          <span className="settings-path-text">
                            {assetsStorageDir || t("files.defaultStorage", "Default app storage")}
                          </span>
                        </div>
                      </div>
                      <div className="settings-row-right">
                        <div className="settings-folder settings-folder-column">
                          <div className="settings-folder-actions">
                            <button
                              className="settings-folder-button"
                              type="button"
                              onClick={() => onPickAssetsDir?.()}
                            >
                              {t("files.choose", "Choose...")}
                            </button>
                            <button
                              className="settings-folder-button"
                              type="button"
                              onClick={() => onAssetsStorageDirChange?.("")}
                            >
                              {t("files.useDefault", "Use Default")}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}

              </div>
            </div>
          </div>
        </div>
      )}

      {deleteDialogFile && (
        <div
          className="settings-backdrop"
          onClick={() => setDeleteDialogFile(null)}
        >
          <div
            className="settings-modal confirm-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="settings-header">
              <h2 className="settings-title">{t("app:deleteDialog.title", "DELETE TIMELINE")}</h2>
              <button
                className="settings-back-button"
                onClick={() => setDeleteDialogFile(null)}
                aria-label={t("app:deleteDialog.closeAria", "Close delete dialog")}
              >
                <X size={18} strokeWidth={2} />
              </button>
            </div>

            <div className="confirm-content">
              <p className="confirm-text">
                {t("app:deleteDialog.confirmText" , "Are you sure you want to delete \"{{fileName}}\"? This cannot be undone.", { fileName: deleteDialogFile.name })}
              </p>
              <label className="confirm-checkbox">
                <input
                  type="checkbox"
                  checked={deleteDialogWithNotes}
                  onChange={(e) => setDeleteDialogWithNotes(e.target.checked)}
                />
                {t("app:deleteDialog.alsoDeleteNotes", "Also delete notes for this timeline")}
              </label>
              <label className="confirm-checkbox">
                <input
                  type="checkbox"
                  checked={deleteDialogWithAssets}
                  onChange={(e) => setDeleteDialogWithAssets(e.target.checked)}
                />
                {t("app:deleteDialog.alsoDeleteImages", "Also delete images for this timeline")}
              </label>
            </div>

            <div className="confirm-actions">
              <button
                className="settings-folder-button"
                onClick={() => setDeleteDialogFile(null)}
              >
                {t("common:actions.cancel", "Cancel")}
              </button>
              <button
                className="settings-folder-button confirm-delete-button"
                onClick={handleConfirmDelete}
              >
                {t("common:actions.delete", "Delete")}
              </button>
            </div>
          </div>
        </div>
      )}

      {contextMenu && (
        <div
          ref={menuRef}
          className="timeline-context-menu"
          style={{
            position: 'fixed',
            ...(contextMenu.nearRight
              ? { right: `${window.innerWidth - contextMenu.x}px` }
              : { left: `${contextMenu.x}px` }),
            top: `${contextMenu.y}px`,
          }}
        >
          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => openTimelineFile(contextMenu.file))}
          >
            <File size={16} />
            <span>{contextMenu.file.isPackage ? t("common:actions.import", "Import") : t("common:actions.open", "Open")}</span>
          </button>

          {!contextMenu.file.isPackage && gitSyncConnected && (
            <button
              className="context-menu-item"
              onClick={() => handleMenuAction(() => handleOpenGitSyncShare(contextMenu.file))}
            >
              <Share2 size={16} />
              <span>{t("app:menu.shareViewerLink", "Share Viewer Link")}</span>
            </button>
          )}

          {!contextMenu.file.isPackage && gitSyncConnected && (
            <button
              className="context-menu-item"
              onClick={() => handleMenuAction(() => handleOpenGitSyncHistory(contextMenu.file))}
            >
              <History size={16} />
              <span>{t("app:menu.versionHistory", "Version History")}</span>
            </button>
          )}

          {!contextMenu.file.isPackage && (
            <div className="context-menu-separator" />
          )}

          {!contextMenu.file.isPackage && (
            <button
              className="context-menu-item"
              onClick={() => handleMenuAction(() => handleDuplicate(contextMenu.file))}
            >
              <Copy size={16} />
              <span>{t("common:actions.duplicate", "Duplicate")}</span>
            </button>
          )}

          {!contextMenu.file.isPackage && (
            <button
              className="context-menu-item"
              onClick={() => handleMenuAction(() => { setRenameTarget({ type: 'timeline', id: contextMenu.file.id, currentName: contextMenu.file.name }); setRenameName(contextMenu.file.name); })}
            >
              <Pencil size={16} />
              <span>{t("common:actions.rename", "Rename")}</span>
            </button>
          )}
          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => handleOpenMoveDialog(contextMenu.file))}
          >
            <Folder size={16} />
            <span>{t("app:menu.moveToFolder", "Move to Folder")}</span>
          </button>

          <div className="context-menu-separator" />

          <button
            className="context-menu-item"
            onClick={() => handleMenuAction(() => handleDelete(contextMenu.file))}
          >
            <Trash2 size={16} />
            <span>{t("common:actions.delete", "Delete")}</span>
          </button>
        </div>
      )}

      {gitSyncShareDialog && (
        <div className="settings-backdrop" onClick={() => setGitSyncShareDialog(null)}>
          <div className="folder-modal git-sync-modal" onClick={(e) => e.stopPropagation()}>
            <div className="git-sync-modal-title">Share {gitSyncShareDialog.file?.name}</div>
            {gitSyncShareDialog.loading && (
              <p className="folder-modal-text">{t("sync.share.loading", "Loading share info…")}</p>
            )}
            {gitSyncShareDialog.error && (
              <p className="folder-modal-text folder-modal-error">{gitSyncShareDialog.error}</p>
            )}
            {!gitSyncShareDialog.loading && gitSyncShareDialog.info && (
              <>
                {!gitSyncShareDialog.info.canShareViewer ? (
                  <>
                    <p className="folder-modal-text">
                      {t("sync.share.githubOnly", "Viewer links currently work for GitHub remotes and require the repo to be public.")}
                    </p>
                    <p className="folder-modal-text">
                      {t("sync.share.noViewerLink", "This remote does not map to a GitHub viewer link yet.")}
                    </p>
                  </>
                ) : gitSyncShareDialog.info.isPublic === false ? (
                  <>
                    <p className="folder-modal-text">
                      {t("sync.share.privateRepository", "This GitHub repository is private, so viewer links will not work for other people. Make the repo public to share it.")}
                    </p>
                    <div className="folder-modal-actions">
                      <button className="folder-modal-btn" onClick={() => window.electron?.openExternal?.({ url: `${gitSyncShareDialog.info.github.htmlUrl}/settings` })}>
                        <ExternalLink size={14} />
                        <span>{t("app:menu.openRepoSettings", "Open Repo Settings")}</span>
                      </button>
                    </div>
                    {gitSyncShareDialog.info.githubBlobUrl && (
                      <div className="git-sync-link-block">
                        <div className="git-sync-link-label">{t("sync.share.githubLink", "GitHub Link (works for you while signed in)")}</div>
                        <code className="git-sync-link-code">{gitSyncShareDialog.info.githubBlobUrl}</code>
                        <div className="folder-modal-actions">
                          <button className="folder-modal-btn folder-modal-btn-primary" onClick={() => handleCopyGitSyncLink("githubBlobUrl")}>
                            {gitSyncShareDialog.copied === "githubBlobUrl" ? t("sync.share.copied", "Copied") : t("sync.share.copyLink", "Copy Link")}
                          </button>
                          <button className="folder-modal-btn" onClick={() => window.electron?.openExternal?.({ url: gitSyncShareDialog.info.githubBlobUrl })}>
                            <ExternalLink size={14} />
                            <span>{t("common:actions.open", "Open")}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <p className="folder-modal-text">
                      {gitSyncShareDialog.info.isPublic === true
                        ? t("sync.share.publicRepository", "Anyone with these links can view this timeline while the repo stays public.")
                        : t("sync.share.publicRepositoryUnableCheck", "Viewer links require the repo to be public. Could not check this repo's visibility right now.")}
                    </p>
                    {gitSyncShareDialog.info.pending && (
                      <p className="folder-modal-text">
                        {t("sync.share.pending", "This timeline has local changes or unpushed commits. Sync before sharing if you want the latest version online.")}
                      </p>
                    )}

                    <div className="git-sync-link-block">
                      <div className="git-sync-link-label">{t("sync.share.latestLink", "Latest Branch Link")}</div>
                      <code className="git-sync-link-code">{gitSyncShareDialog.info.viewerUrl}</code>
                      <div className="folder-modal-actions">
                        {gitSyncShareDialog.info.pending ? (
                          <button className="folder-modal-btn folder-modal-btn-primary" onClick={() => handleSyncAndCopyGitSyncLink("viewerUrl")}>
                            {t("sync.share.syncAndCopy", "Sync & Copy")}
                          </button>
                        ) : (
                          <button className="folder-modal-btn folder-modal-btn-primary" onClick={() => handleCopyGitSyncLink("viewerUrl")}>
                            {gitSyncShareDialog.copied === "viewerUrl" ? t("sync.share.copied", "Copied") : t("sync.share.copyLink", "Copy Link")}
                          </button>
                        )}
                        <button className="folder-modal-btn" onClick={() => window.electron?.openExternal?.({ url: gitSyncShareDialog.info.viewerUrl })}>
                          <ExternalLink size={14} />
                          <span>{t("common:actions.open", "Open")}</span>
                        </button>
                      </div>
                    </div>

                    {gitSyncShareDialog.info.exactViewerUrl && (
                      <div className="git-sync-link-block">
                        <div className="git-sync-link-label">{t("sync.share.exactLink", "Last Synced Exact-Version Link")}</div>
                        <code className="git-sync-link-code">{gitSyncShareDialog.info.exactViewerUrl}</code>
                        <div className="folder-modal-actions">
                          <button className="folder-modal-btn folder-modal-btn-primary" onClick={() => handleCopyGitSyncLink("exactViewerUrl")}>
                            {gitSyncShareDialog.copied === "exactViewerUrl" ? t("sync.share.copied", "Copied") : t("sync.share.copyExactLink", "Copy Exact Link")}
                          </button>
                          <button className="folder-modal-btn" onClick={() => window.electron?.openExternal?.({ url: gitSyncShareDialog.info.exactViewerUrl })}>
                            <ExternalLink size={14} />
                            <span>{t("common:actions.open", "Open")}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
            <div className="folder-modal-actions">
              <button className="folder-modal-btn" onClick={() => setGitSyncShareDialog(null)}>{t("common:actions.close", "Close")}</button>
            </div>
          </div>
        </div>
      )}

      {gitSyncHistoryDialog && (
        <div className="settings-backdrop" onClick={() => setGitSyncHistoryDialog(null)}>
          <div className="folder-modal git-sync-modal git-sync-history-modal" onClick={(e) => e.stopPropagation()}>
            <div className="git-sync-modal-title git-sync-history-title">
              <History size={16} />
              <span>{t("app:menu.versionHistory", "Version History")}</span>
            </div>
            <div className="git-sync-history-subtitle">{gitSyncHistoryDialog.file?.name}</div>
            {gitSyncHistoryDialog.loading && (
              <p className="folder-modal-text">{t("sync.loadingHistory", "Loading history…")}</p>
            )}
            {gitSyncHistoryDialog.error && (
              <p className="folder-modal-text folder-modal-error">{gitSyncHistoryDialog.error}</p>
            )}
            {!gitSyncHistoryDialog.loading && gitSyncHistoryDialog.history && (
              <>
                {gitSyncHistoryDialog.history.entries.length === 0 ? (
                  <p className="folder-modal-text">{t("sync.noHistory", "No synced history found for this timeline yet.")}</p>
                ) : (
                  <div className="git-sync-history-list">
                    {gitSyncHistoryDialog.history.entries.map((entry) => (
                      <div key={entry.oid} className="git-sync-history-item">
                        <span className="git-sync-history-dot" aria-hidden="true" />
                        <div className="git-sync-history-main">
                          <div className="git-sync-history-subject">{entry.subject || entry.oid.slice(0, 7)}</div>
                          <div
                            className="git-sync-history-meta"
                            title={`${entry.oid.slice(0, 7)} · ${formatDateTime(entry.committedAt)}`}
                          >
                            {entry.authorName || t("sync.unknownAuthor", "Unknown author")} · {formatHistoryTime(entry.committedAt)}
                          </div>
                          {entry.summary && (
                            <div className="git-sync-history-summary">{entry.summary}</div>
                          )}
                        </div>
                        <div className="git-sync-history-actions">
                          {entry.viewerUrl && (
                            <button className="folder-modal-btn" onClick={() => window.electron?.openExternal?.({ url: entry.viewerUrl })}>
                              <ExternalLink size={14} />
                              <span>{t("common:actions.open", "Open")}</span>
                            </button>
                          )}
                          <button
                            className="folder-modal-btn folder-modal-btn-primary"
                            disabled={gitSyncHistoryDialog.restoringOid === entry.oid}
                            onClick={() => handleRestoreGitSyncVersion(entry.oid)}
                          >
                            {gitSyncHistoryDialog.restoringOid === entry.oid ? t("sync.restoring", "Restoring…") : t("sync.restoreCopy", "Restore as Copy")}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            <div className="folder-modal-actions">
              <button className="folder-modal-btn" onClick={() => setGitSyncHistoryDialog(null)}>{t("common:actions.close", "Close")}</button>
            </div>
          </div>
        </div>
      )}

      <MarketplaceModal
        isOpen={isMarketplaceOpen}
        onClose={() => setIsMarketplaceOpen(false)}
        appThemes={appThemes}
        userThemes={userThemes}
        userThemeIds={userThemeIds}
        bundledThemes={bundledThemes}
        defaultThemeKey={defaultThemeKey}
        appThemeKey={appThemeKey}
        onAppThemeChange={onAppThemeChange}
        onRefreshThemes={onRefreshThemes}
      />
      {folderContextMenu && (
        <div
          ref={menuRef}
          className="timeline-context-menu"
          style={{
            position: 'fixed',
            ...(folderContextMenu.nearRight
              ? { right: `${window.innerWidth - folderContextMenu.x}px` }
              : { left: `${folderContextMenu.x}px` }),
            top: `${folderContextMenu.y}px`,
          }}
        >
          <button
            className="context-menu-item"
            onClick={() => { setRenameTarget({ type: 'folder', id: folderContextMenu.folderPath, currentName: folderContextMenu.folderName }); setRenameName(folderContextMenu.folderName); setFolderContextMenu(null); }}
          >
            <Pencil size={16} />
            <span>{t("common:actions.rename", "Rename")}</span>
          </button>
          <button
            className="context-menu-item"
            onClick={async () => { const fc = folderContextMenu; setFolderContextMenu(null); const folders = await listFolders(); setAvailableFolders(folders.filter(f => f !== fc.folderPath && !f.startsWith(fc.folderPath + '/') && !f.split('/').some(part => part.startsWith('.') || part.endsWith('.assets')))); setMoveFolderTarget(fc); }}
          >
            <Folder size={16} />
            <span>{t("app:menu.moveToFolder", "Move to Folder")}</span>
          </button>
          <div className="context-menu-separator" />
          <button
            className="context-menu-item context-menu-item-danger"
            onClick={() => { const fc = folderContextMenu; setFolderContextMenu(null); const fileCount = timelineFiles.filter(f => (f.folder ?? '').startsWith(fc.folderPath)).length; setDeleteFolderTarget({ ...fc, fileCount }); }}
          >
            <Trash2 size={16} />
            <span>{t("common:actions.delete", "Delete")}</span>
          </button>
        </div>
      )}

      {renameTarget && (
        <div className="settings-backdrop" onClick={closeRenameDialog}>
          <div className="folder-modal" onClick={(e) => e.stopPropagation()}>
            <input
              ref={renameInputRef}
              className="folder-modal-input"
              type="text"
              value={renameName}
              onChange={(e) => {
                setRenameName(e.target.value);
                if (renameError) setRenameError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleRename();
                }
              }}
              autoFocus
            />
            {renameError && <p className="folder-modal-text folder-modal-error">{renameError}</p>}
            <div className="folder-modal-actions">
              <button className="folder-modal-btn" onClick={closeRenameDialog}>{t("common:actions.cancel", "Cancel")}</button>
              <button className="folder-modal-btn folder-modal-btn-primary" onClick={handleRename} disabled={!renameName.trim()}>{t("common:actions.rename", "Rename")}</button>
            </div>
          </div>
        </div>
      )}

      {deleteFolderTarget && (
        <div className="settings-backdrop" onClick={() => setDeleteFolderTarget(null)}>
          <div className="folder-modal" onClick={(e) => e.stopPropagation()}>
            <p className="folder-modal-text">
              <strong>{deleteFolderTarget.folderName}</strong>
              {deleteFolderTarget.fileCount > 0
                ? t("app:deleteFolder.withTimelines", {
                    count: deleteFolderTarget.fileCount,
                    defaultValue_one: " contains {{count}} timeline. This cannot be undone.",
                    defaultValue_other: " contains {{count}} timelines. This cannot be undone.",
                  })
                : t("app:deleteFolder.empty", " will be permanently deleted.")}
            </p>
            <div className="folder-modal-actions">
              <button className="folder-modal-btn" onClick={() => setDeleteFolderTarget(null)}>{t("common:actions.cancel", "Cancel")}</button>
              <button className="folder-modal-btn folder-modal-btn-danger" onClick={handleDeleteFolder}>{t("common:actions.delete", "Delete")}</button>
            </div>
          </div>
        </div>
      )}

      {moveFolderTarget && (
        <div className="settings-backdrop" onClick={() => setMoveFolderTarget(null)}>
          <MovePicker folders={availableFolders} currentFolder={null} onConfirm={handleMoveFolder} onCancel={() => setMoveFolderTarget(null)} />
        </div>
      )}

      {newFolderDialogOpen && (
        <div className="settings-backdrop" onClick={() => setNewFolderDialogOpen(false)}>
          <div className="folder-modal" onClick={(e) => e.stopPropagation()}>
            <input
              className="folder-modal-input"
              type="text"
              placeholder={t("app:folderNamePlaceholder", "Folder name")}
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleCreateFolder()}
              autoFocus
            />
            <div className="folder-modal-actions">
              <button className="folder-modal-btn" onClick={() => setNewFolderDialogOpen(false)}>{t("common:actions.cancel", "Cancel")}</button>
              <button className="folder-modal-btn folder-modal-btn-primary" onClick={handleCreateFolder} disabled={!newFolderName.trim()}>{t("common:actions.create", "Create")}</button>
            </div>
          </div>
        </div>
      )}

      {moveDialogFile && (
        <div className="settings-backdrop" onClick={() => setMoveDialogFile(null)}>
          <MovePicker folders={availableFolders} currentFolder={moveDialogFile.folder ?? ''} onConfirm={handleMoveTimeline} onCancel={() => setMoveDialogFile(null)} />
        </div>
      )}
    </div>
  );
}
