import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import DetailsPanel, { ColorEditRow, ToggleEditRow } from "./DetailsPanel";
import { getTagItem, getTagProperties } from "../utils/tagDetails";
import { getFields } from "../utils/propertyFields";
import { FieldEditRows, FieldViewRows } from "./PropertyFieldRows";
import { getPropertyIcon } from "../config/elementIcons";

export default function TagPanel({ tag, elements, isHidden, isLabel, onUpdateColor, onToggleHidden, onToggleLabel, onSelectTag, onSelectGroup, ...panelProps }) {
  const { t } = useTranslation("timeline");
  const { timelineData, onSelect } = panelProps;
  const file = timelineData.file;
  const item = useMemo(() => getTagItem(file.tagDetails, tag), [file.tagDetails, tag]);
  const color = file.tagColors?.[tag];
  const property = getTagProperties(file).get(tag);
  const fields = getFields(property);
  const PropertyIcon = getPropertyIcon(property);
  const openReference = (type, id) => {
    if (type === "group") onSelectGroup?.(id);
    else if (["event", "span", "era"].includes(type)) onSelect?.(id);
    else onSelectTag?.(id);
  };
  const useAsLabel = t("tagPanel.useAsLabel", "Use as Label");

  return (
    <DetailsPanel
      {...panelProps}
      item={item}
      typeLabel={property?.name ?? t("tagPanel.type", "Tag")}
      viewTitle={PropertyIcon ? (
        <><PropertyIcon size={14} className="view-title-icon" />{tag}</>
      ) : (
        <span className="tag-chip">
          <span className="tag-chip-dot" style={{ background: color || "var(--ui-muted)" }} />
          {tag}
        </span>
      )}
      members={elements.filter((el) => el.type !== "era" && el.tags?.includes(tag))}
      renderViewRows={(formData) => <FieldViewRows fields={fields} item={formData} timelineData={timelineData} onOpen={openReference} />}
      renderEditRows={(formData, commit) => (
        <>
          <FieldEditRows fields={fields} item={formData} timelineData={timelineData} onCommit={commit} />
          <ColorEditRow id="tagColor" color={color} onChange={(hex) => onUpdateColor(tag, hex)} ariaLabel={t("sidebar.tags.setColor", "Set tag color")} />
          {!property && <ToggleEditRow id="tagVisible" label={t("groupPanel.visible", "Visible")} checked={!isHidden} onChange={() => onToggleHidden(tag)} />}
          <ToggleEditRow id="tagLabel" label={useAsLabel} checked={isLabel} onChange={() => onToggleLabel(tag)} />
        </>
      )}
    />
  );
}
