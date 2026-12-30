import { useTranslation } from "react-i18next";
import { ChevronsDownUp, ChevronsUpDown, PaintBucket, Plus, Square, SquareDashed, Trash2 } from "lucide-react";
import { isCollapsedGroup, isFittedGroup } from "../utils/groupUtils";

export function ApplyColorMenuItem({ hasColor, onClick }) {
  const { t } = useTranslation("timeline");
  return (
    <button
      className="context-menu-item"
      disabled={!hasColor}
      title={hasColor ? undefined : t("sidebar.applyColorDisabled", "Set a color first")}
      onClick={onClick}
    >
      <PaintBucket size={16} />
      <span>{t("sidebar.applyColor", "Apply Color to Elements")}</span>
    </button>
  );
}

export default function GroupMenuItems({ group, canDelete, onAction, onApplyColorToElements, onUpdateGroup, onDeleteGroup, onAddGroup, onToggleCollapsed }) {
  const { t } = useTranslation("timeline");
  const isFitted = isFittedGroup(group);
  const showLabel = isFitted ? t("groupPanel.showOutline", "Show Outline") : t("groupPanel.showBand", "Show Band");
  const hideLabel = isFitted ? t("groupPanel.hideOutline", "Hide Outline") : t("groupPanel.hideBand", "Hide Band");
  const isCollapsed = isCollapsedGroup(group);
  return (
    <>
      {onToggleCollapsed && (
        <button className="context-menu-item" onClick={() => onAction(() => onToggleCollapsed(group.id))}>
          {isCollapsed ? <ChevronsUpDown size={16} /> : <ChevronsDownUp size={16} />}
          <span>{isCollapsed ? t("groupPanel.expand", "Expand Group") : t("groupPanel.collapse", "Collapse Group")}</span>
        </button>
      )}
      <button className="context-menu-item" onClick={() => onAction(() => onAddGroup?.(group.id))}>
        <Plus size={16} />
        <span>{t("groupPanel.addInside", "Add Group Inside")}</span>
      </button>
      <ApplyColorMenuItem
        hasColor={Boolean(group.bgColor)}
        onClick={() => onAction(() => onApplyColorToElements?.({ groupId: group.id }))}
      />
      <button
        className="context-menu-item"
        onClick={() => onAction(() => onUpdateGroup?.(group.id, { hideBand: !group.hideBand }))}
      >
        {group.hideBand ? <Square size={16} /> : <SquareDashed size={16} />}
        <span>{group.hideBand ? showLabel : hideLabel}</span>
      </button>
      <button
        className="context-menu-item context-menu-item-danger"
        disabled={!canDelete}
        onClick={() => onAction(() => onDeleteGroup?.(group.id))}
      >
        <Trash2 size={16} />
        <span>{t("contextMenu.delete", "Delete {{type}}", { type: t("fields.group", "Group") })}</span>
      </button>
    </>
  );
}
