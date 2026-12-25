import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import DetailsPanel, { ColorEditRow, ColorViewRow, ToggleEditRow, YesNoViewRow } from "./DetailsPanel";
import { getTagItem } from "../utils/tagDetails";

export default function TagPanel({ tag, elements, isHidden, isLabel, onUpdateColor, onToggleHidden, onToggleLabel, ...panelProps }) {
  const { t } = useTranslation("timeline");
  const file = panelProps.timelineData.file;
  const item = useMemo(() => getTagItem(file.tagDetails, tag), [file.tagDetails, tag]);
  const color = file.tagColors?.[tag];
  const visibleLabel = t("groupPanel.visible", "Visible");
  const useAsLabel = t("tagPanel.useAsLabel", "Use as Label");

  return (
    <DetailsPanel
      {...panelProps}
      item={item}
      typeLabel={t("tagPanel.type", "Tag")}
      fixedTitle={(
        <span className="tag-chip">
          <span className="tag-chip-dot" style={{ background: color || "var(--ui-muted)" }} />
          {tag}
        </span>
      )}
      members={elements.filter((el) => el.type !== "era" && el.tags?.includes(tag))}
      renderViewRows={() => (
        <>
          <ColorViewRow color={color} />
          <YesNoViewRow label={visibleLabel} value={!isHidden} />
          <YesNoViewRow label={useAsLabel} value={isLabel} />
        </>
      )}
      renderEditRows={() => (
        <>
          <ColorEditRow id="tagColor" color={color} onChange={(hex) => onUpdateColor(tag, hex)} ariaLabel={t("sidebar.tags.setColor", "Set tag color")} />
          <ToggleEditRow id="tagVisible" label={visibleLabel} checked={!isHidden} onChange={() => onToggleHidden(tag)} />
          <ToggleEditRow id="tagLabel" label={useAsLabel} checked={isLabel} onChange={() => onToggleLabel(tag)} />
        </>
      )}
    />
  );
}
