import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Maximize2, Minimize2, Link, Trash2, ChevronDown, Pencil, FileText, BookOpen, X } from "lucide-react";
import NoteEditor from "./NoteEditor";
import NoteFileName from "./NoteFileName";
import WikiSection from "./WikiSection";
import SourcesSection from "./SourcesSection";
import ColorPicker from "./ColorPicker";
import ElementGlyph from "./ElementGlyph";
import { useNoteManagement } from "../hooks/useNoteManagement";
import { normalizeColor } from "../utils/colorUtils";

const FALLBACK_COLOR = "#d9d9d9";

export default function GroupPanel({
  group,
  elements = [],
  timelineData,
  onUpdate,
  onDelete,
  onSelect,
  isMaximized,
  onToggleMaximize,
  onClose,
  onNoteFileRenamed,
  readOnly = false,
}) {
  const { t } = useTranslation("timeline");
  const [formData, setFormData] = useState(group);
  const [isEditMode, setIsEditMode] = useState(false);
  const [isNoteCollapsed, setIsNoteCollapsed] = useState(false);
  const [isMembersCollapsed, setIsMembersCollapsed] = useState(false);
  const [isSourceAdding, setIsSourceAdding] = useState(false);
  const [isWikiAdding, setIsWikiAdding] = useState(false);
  const panelRef = useRef(null);

  const {
    noteInitialContent,
    isNoteLoading,
    noteExists,
    isNoteAddOpen,
    setIsNoteAddOpen,
    noteEditorRef,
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
  } = useNoteManagement({ selectedElement: group, timelineData, formData, setFormData, onUpdate, onNoteFileRenamed });

  useEffect(() => { setFormData(group); }, [group]);
  useEffect(() => {
    setIsSourceAdding(false);
    setIsWikiAdding(false);
  }, [group.id]);

  const commit = (next) => {
    setFormData(next);
    onUpdate?.(next);
  };

  const commitTitle = () => {
    const title = (formData.title || "").trim();
    if (!title) setFormData({ ...formData, title: group.title });
    else if (title !== group.title) commit({ ...formData, title });
  };

  // The canvas swallows mousedown, so clicking it never blurs the title field
  const commitTitleRef = useRef(commitTitle);
  commitTitleRef.current = commitTitle;
  useEffect(() => {
    if (!isEditMode) return undefined;
    const handleOutsideMouseDown = (e) => {
      if (panelRef.current?.contains(e.target)) return;
      commitTitleRef.current();
      noteEditorRef.current?.save();
    };
    document.addEventListener("mousedown", handleOutsideMouseDown, true);
    return () => document.removeEventListener("mousedown", handleOutsideMouseDown, true);
  }, [isEditMode, noteEditorRef]);

  const toggleEditMode = useCallback(() => {
    noteEditorRef.current?.save();
    setIsEditMode((prev) => !prev);
  }, [noteEditorRef]);

  useEffect(() => {
    if (readOnly) return undefined;
    const handleKeyDown = (e) => {
      if (e.key !== "e" && e.key !== "E") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
      e.preventDefault();
      toggleEditMode();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [readOnly, toggleEditMode]);

  const handleSourcesChange = (sources) => {
    const next = { ...formData, sources };
    if (!sources.length) {
      delete next.sources;
      setIsSourceAdding(false);
    }
    commit(next);
  };

  const handleWikiUrlChange = (url) => {
    const next = { ...formData };
    if (url) next.wikiUrl = url;
    else {
      delete next.wikiUrl;
      setIsWikiAdding(false);
    }
    commit(next);
  };

  const useWiki = !!timelineData?.file?.useWiki;
  const showWikiAttach = useWiki && !formData.wikiUrl && !isWikiAdding;
  const spanById = useMemo(
    () => new Map((timelineData?.elements ?? []).filter((el) => el.type === "span").map((el) => [el.id, el])),
    [timelineData?.elements]
  );
  const members = elements.filter((el) => el.type !== "era" && el.groupId === group.id);
  const hasSources = Array.isArray(formData.sources) && formData.sources.length > 0;
  const canDelete = (timelineData?.file?.groups?.length ?? 0) > 1;
  const noteWordCountLabel = t("noteEditor.wordCount", {
    count: noteWordCount,
    defaultValue_one: "{{count}} word",
    defaultValue_other: "{{count}} words",
  });
  const caretStyle = (isCollapsed) => ({ transform: isCollapsed ? "rotate(-90deg)" : "none", transition: "transform 0.15s ease", color: "var(--ui-muted)" });

  const renderToggle = (id, label, checked, onChange) => (
    <div className="form-group">
      <div className="edit-row">
        <label htmlFor={id}>{label}</label>
        <div className="edit-separator" />
        <label className="settings-toggle" style={{ gridColumn: 2, justifySelf: "end" }}>
          <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
          <span className="settings-toggle-slider" />
        </label>
      </div>
    </div>
  );

  const renderViewRow = (label, value) => (
    <div className="view-group">
      <label>{label}</label>
      <div className="view-separator" />
      <p>{value}</p>
    </div>
  );

  const yesNo = (value) => (value ? t("groupPanel.yes", "Yes") : t("groupPanel.no", "No"));

  return (
    <div ref={panelRef} className={`right-panel ${isMaximized ? "is-maximized" : ""}`}>
      <div className="right-panel-header">
        <span className="rp-type-label">{t("fields.group", "Group")}</span>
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
            <button className="close-button" type="button" onClick={onClose} title={t("rightPanel.closePanel", "Close panel")}>
              <X size={18} />
            </button>
          ) : (
            <button
              className="close-button"
              type="button"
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
          <div className="view-mode">
            <div className="view-group view-group-title">
              <label>{t("fields.name", "Name")}</label>
              <div className="view-separator" />
              <p>{formData.title || formData.id}</p>
            </div>
            {formData.bgColor && renderViewRow(
              t("fields.color", "Color"),
              <span className="group-panel-swatch" style={{ background: normalizeColor(formData.bgColor) }} title={formData.bgColor} />
            )}
            {renderViewRow(t("groupPanel.visible", "Visible"), yesNo(formData.visible !== false))}
            {renderViewRow(t("groupPanel.showBand", "Show Band"), yesNo(!formData.hideBand))}

            {formData.noteFile && (
              <>
                <div className="note-divider" />
                <button type="button" className="rp-note-header sources-collapse-btn" onClick={() => setIsNoteCollapsed((v) => !v)}>
                  <span className="rp-note-label rp-note-label-note">{t("noteEditor.label", "Note")}</span>
                  <span className="sources-collapse-right">
                    {noteWordCount > 0 && <span className="rp-note-meta">{noteWordCountLabel}</span>}
                    <ChevronDown size={14} style={caretStyle(isNoteCollapsed)} />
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
              key={`wiki-${group.id}`}
              wikiUrl={formData.wikiUrl}
              useWiki={useWiki}
              isEditMode={false}
              onUrlChange={handleWikiUrlChange}
            />

            <SourcesSection
              key={`sources-${group.id}`}
              sources={formData.sources}
              isEditMode={false}
              onSourcesChange={handleSourcesChange}
            />

            {members.length > 0 && (
              <>
                <div className="note-divider" />
                <button type="button" className="rp-note-header sources-collapse-btn" onClick={() => setIsMembersCollapsed((v) => !v)}>
                  <span className="rp-sources-label">{t("groupPanel.elements", "Elements")}</span>
                  <span className="sources-collapse-right">
                    <span className="rp-note-meta">{members.length}</span>
                    <ChevronDown size={14} style={caretStyle(isMembersCollapsed)} />
                  </span>
                </button>
                {!isMembersCollapsed && (
                  <div className="group-panel-members">
                    {members.map((el) => (
                      <button key={el.id} type="button" className="group-panel-member" onClick={() => onSelect?.(el.id)}>
                        <ElementGlyph element={el} spanById={spanById} tagColors={timelineData?.file?.tagColors} />
                        <span className="group-panel-member-title">{el.title || el.id}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <form className="edit-form" onSubmit={(e) => e.preventDefault()}>
            <div className="form-group">
              <div className="edit-row edit-row-title">
                <label htmlFor="groupTitle">{t("fields.name", "Name")}</label>
                <div className="edit-separator" />
                <input
                  id="groupTitle"
                  type="text"
                  className="edit-input"
                  value={formData.title || ""}
                  maxLength={200}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  onBlur={commitTitle}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                />
              </div>
            </div>

            <div className="form-group">
              <div className="edit-row">
                <label htmlFor="groupColor">{t("fields.color", "Color")}</label>
                <div className="edit-separator" />
                <div className="color-field-wrap">
                  <ColorPicker
                    id="groupColor"
                    className="edit-select color-field"
                    style={{ background: undefined }}
                    value={formData.bgColor || FALLBACK_COLOR}
                    onChange={(hex) => commit({ ...formData, bgColor: hex })}
                    ariaLabel={t("sidebar.groups.color", "Group color")}
                  >
                    <span className="color-field-swatch" style={{ background: normalizeColor(formData.bgColor || FALLBACK_COLOR) }} />
                    <span className="event-color-text">
                      <span className="event-color-status">{formData.bgColor || "—"}</span>
                    </span>
                  </ColorPicker>
                </div>
              </div>
            </div>

            {renderToggle("groupVisible", t("groupPanel.visible", "Visible"), formData.visible !== false, (on) => commit({ ...formData, visible: on }))}
            {renderToggle("groupShowBand", t("groupPanel.showBand", "Show Band"), !formData.hideBand, (on) => commit({ ...formData, hideBand: !on }))}

            <div className="edit-section-divider" />

            <div className="form-group note-form-group">
              {(!formData.noteFile || showWikiAttach || !(hasSources || isSourceAdding)) && (
                <div className="attach-row">
                  {!formData.noteFile && (
                    <div className="note-add-dropdown-wrap">
                      <button
                        type="button"
                        className="attach-btn"
                        title={t("rightPanel.attach.noteHint", "Write a markdown note, or link an existing one")}
                        onClick={() => setIsNoteAddOpen((v) => !v)}
                      >
                        <FileText size={14} aria-hidden="true" />{t("rightPanel.attach.note", "Note")}
                      </button>
                      {isNoteAddOpen && (
                        <>
                          <div className="note-add-dropdown-backdrop" onClick={() => setIsNoteAddOpen(false)} />
                          <div className="note-add-dropdown">
                            <button type="button" className="note-add-dropdown-item" onClick={() => { setIsNoteAddOpen(false); handleAddNote(); }}>
                              {t("groupPanel.createNote", "Create Note")}
                            </button>
                            <button type="button" className="note-add-dropdown-item" onClick={() => { setIsNoteAddOpen(false); handleAddExistingNote(); }}>
                              {t("groupPanel.addExistingNote", "Add Existing Note")}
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
                  {!hasSources && !isSourceAdding && (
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
                    ref={noteEditorRef}
                    key={`${group.id}-${formData.noteFile}`}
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
                    subheader={noteExists ? <NoteFileName noteFile={formData.noteFile} onRename={handleRenameNote} /> : null}
                  />
                </div>
              )}
              {useWiki && (formData.wikiUrl || isWikiAdding) && (
                <WikiSection
                  key={`wiki-${group.id}`}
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
                  key={`sources-${group.id}`}
                  sources={formData.sources}
                  isEditMode={true}
                  onSourcesChange={handleSourcesChange}
                  startFormOpen={!hasSources}
                  onCancelAdd={() => setIsSourceAdding(false)}
                  canFeature={false}
                />
              )}
            </div>
          </form>
        )}
      </div>

      {!readOnly && (
        <div className="rp-action-bar">
          <div className="rp-action-group" />
          <div className="rp-action-group">
            <button className="rp-action-edit" type="button" onClick={toggleEditMode}>
              <span>{isEditMode ? t("common:actions.exit", "Exit") : t("common:actions.edit", "Edit")}</span>
              <span className="rp-action-key">E</span>
            </button>
            <button
              className="rp-action-delete"
              type="button"
              disabled={!canDelete}
              onClick={() => onDelete?.(group.id)}
              title={t("common:actions.delete", "Delete")}
            >
              <Trash2 size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
