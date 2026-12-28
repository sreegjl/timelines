import { useTranslation } from "react-i18next";
import { DEFAULT_APPROX_LABEL } from "../utils/timelineUtils";

export default function ApproxToggle({ label, approxID, isOn, onToggle }) {
  const { t } = useTranslation("timeline");
  const marker = (approxID || "").trim() || DEFAULT_APPROX_LABEL;
  return (
    <button
      type="button"
      className={`edit-approx-toggle${isOn ? " is-active" : ""}`}
      aria-pressed={isOn}
      aria-label={label}
      title={`${label}: ${t("rightPanel.approxToggleHint", "prefixes the displayed date with \"{{marker}}\"", { marker })}`}
      onClick={onToggle}
    >≈</button>
  );
}
