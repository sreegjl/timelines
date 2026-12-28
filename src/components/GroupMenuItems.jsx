import { useTranslation } from "react-i18next";
import { PaintBucket, Square, SquareDashed, Trash2 } from "lucide-react";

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

export default function GroupMenuItems({ group, canDelete, onAction, onApplyColorToElements, onUpdateGroup, onDeleteGroup }) {
  const { t } = useTranslation("timeline");
  return (
    <>
      <ApplyColorMenuItem
        hasColor={Boolean(group.bgColor)}
        onClick={() => onAction(() => onApplyColorToElements?.({ groupId: group.id }))}
      />
      <button
        className="context-menu-item"
        onClick={() => onAction(() => onUpdateGroup?.(group.id, { hideBand: !group.hideBand }))}
      >
        {group.hideBand ? <Square size={16} /> : <SquareDashed size={16} />}
        <span>{group.hideBand ? t("groupPanel.showBand", "Show Band") : t("groupPanel.hideBand", "Hide Band")}</span>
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
