import { useTranslation } from "react-i18next";
import DetailsPanel, { ColorEditRow, ColorViewRow, ToggleEditRow, YesNoViewRow } from "./DetailsPanel";

export default function GroupPanel({ group, elements, ...panelProps }) {
  const { t } = useTranslation("timeline");
  const visibleLabel = t("groupPanel.visible", "Visible");
  const showBandLabel = t("groupPanel.showBand", "Show Band");

  return (
    <DetailsPanel
      {...panelProps}
      item={group}
      typeLabel={t("fields.group", "Group")}
      canDelete={(panelProps.timelineData?.file?.groups?.length ?? 0) > 1}
      members={elements.filter((el) => el.type !== "era" && el.groupId === group.id)}
      renderViewRows={(formData) => (
        <>
          <ColorViewRow color={formData.bgColor} />
          <YesNoViewRow label={visibleLabel} value={formData.visible !== false} />
          <YesNoViewRow label={showBandLabel} value={!formData.hideBand} />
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
          <ToggleEditRow id="groupVisible" label={visibleLabel} checked={formData.visible !== false} onChange={(on) => commit({ ...formData, visible: on })} />
          <ToggleEditRow id="groupShowBand" label={showBandLabel} checked={!formData.hideBand} onChange={(on) => commit({ ...formData, hideBand: !on })} />
        </>
      )}
    />
  );
}
