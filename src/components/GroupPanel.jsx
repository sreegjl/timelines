import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import DetailsPanel, { ColorEditRow, SelectEditRow, ToggleEditRow } from "./DetailsPanel";
import { FieldEditRow } from "./PropertyFieldRows";
import { GROUP_BAND, GROUP_FIT, GROUP_RANGE, countOutsideRange, getElementsRange, getFittedLayout, getGroupSubtreeIds, isFittedGroup, resolveGroups } from "../utils/groupUtils";
import { formatFieldValue } from "../utils/propertyFields";
import { formatYear } from "../utils/timelineUtils";

export default function GroupPanel({ group, elements, onMoveGroup, ...panelProps }) {
  const { t } = useTranslation("timeline");
  const file = panelProps.timelineData?.file;
  const groups = file?.groups;
  const { subtreeIds, parentId, parentOptions } = useMemo(() => {
    const ids = getGroupSubtreeIds(groups ?? [], group.id);
    const resolved = resolveGroups(groups ?? []);
    return {
      subtreeIds: ids,
      parentId: resolved.find((item) => item.id === group.id)?.parentId ?? "",
      parentOptions: resolved.filter((item) => !ids.has(item.id)).map((item) => ({ value: item.id, label: item.path })),
    };
  }, [groups, group.id]);
  const isFitted = isFittedGroup({ ...group, parentId });
  const hasRange = group.layout === GROUP_RANGE;
  const members = elements.filter((el) => el.type !== "era" && subtreeIds.has(el.groupId));
  const rangeLabel = t("groupPanel.range", "Range");
  const outsideCount = hasRange ? countOutsideRange(members, group.range) : 0;
  const outsideNote = outsideCount > 0 && (
    <div className="group-range-note">
      {t("groupPanel.outsideRange", {
        count: outsideCount,
        defaultValue_one: "{{count}} element outside this range",
        defaultValue_other: "{{count}} elements outside this range",
      })}
    </div>
  );
  const visibleLabel = t("groupPanel.visible", "Visible");
  const showLabel = isFitted ? t("groupPanel.showOutline", "Show Outline") : t("groupPanel.showBand", "Show Band");

  return (
    <DetailsPanel
      {...panelProps}
      item={group}
      typeLabel={t("fields.group", "Group")}
      canDelete={(groups?.length ?? 0) > 1}
      members={members}
      renderViewRows={() => hasRange && group.range && (
        <>
          <div className="view-group">
            <label>{rangeLabel}</label>
            <div className="view-separator" />
            <p>{formatFieldValue("range", group.range, (year) => formatYear(year, file.negID, file.posID, file.useCalendar === true, file.hideDecimals))}</p>
          </div>
          {outsideNote}
        </>
      )}
      renderEditRows={(formData, commit) => (
        <>
          <ColorEditRow
            id="groupColor"
            color={formData.bgColor}
            onChange={(hex) => commit({ ...formData, bgColor: hex })}
            ariaLabel={t("sidebar.groups.color", "Group color")}
          />
          {parentOptions.length > 0 && (
            <SelectEditRow
              id="groupParent"
              label={t("fields.parent", "Parent")}
              value={parentId}
              options={[{ value: "", label: t("options.none", "None") }, ...parentOptions]}
              onChange={(nextParentId) => onMoveGroup?.(group.id, nextParentId || null)}
            />
          )}
          <SelectEditRow
            id="groupLayout"
            label={t("groupPanel.width", "Width")}
            value={isFitted ? getFittedLayout(group) : GROUP_BAND}
            options={[
              { value: GROUP_FIT, label: t("groupPanel.fitToEvents", "Fit to events") },
              { value: GROUP_RANGE, label: t("groupPanel.customRange", "Custom range") },
              { value: GROUP_BAND, label: t("groupPanel.fullTimeline", "Full timeline") },
            ]}
            onChange={(layout) => {
              // A full-width group can't be inside another one
              if (parentId && layout === GROUP_BAND) onMoveGroup?.(group.id, null, layout);
              else if (layout === GROUP_RANGE) commit({ ...formData, layout, range: formData.range ?? getElementsRange(members) });
              else commit({ ...formData, layout });
            }}
          />
          {hasRange && (
            <FieldEditRow
              key={group.id}
              field={{ id: "range", name: rangeLabel, type: "range" }}
              item={{ fields: { range: formData.range } }}
              timelineData={panelProps.timelineData}
              canBeApproximate={false}
              onCommit={({ fields }) => commit({ ...formData, range: fields?.range })}
            />
          )}
          {outsideNote}
          <ToggleEditRow id="groupVisible" label={visibleLabel} checked={formData.visible !== false} onChange={(on) => commit({ ...formData, visible: on })} />
          <ToggleEditRow id="groupShowBand" label={showLabel} checked={!formData.hideBand} onChange={(on) => commit({ ...formData, hideBand: !on })} />
        </>
      )}
    />
  );
}
