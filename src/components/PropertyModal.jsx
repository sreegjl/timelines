import { Fragment, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Plus, X } from "lucide-react";
import IconPicker from "./IconPicker";
import { ICON_MAP } from "../config/elementIcons";
import { DEFAULT_PROPERTY_ICON, PROPERTY_PRESET_ICONS } from "../config/propertyPresets";
import useEscapeKey from "../hooks/useEscapeKey";
import { generateUniqueRandomElementId } from "../utils/idUtils";
import { FIELD_TYPES, REFERENCE_TYPES, getFields, getPropertyFieldType, losesValue } from "../utils/propertyFields";

const addField = (fields, field) => [...fields, { ...field, id: generateUniqueRandomElementId(fields, "field") }];

export default function PropertyModal({ property, properties, tagDetails = [], onSave, onClose }) {
  const { t } = useTranslation(["timeline", "common"]);
  const [id] = useState(() => property.id ?? generateUniqueRandomElementId(properties, "property"));
  const [name, setName] = useState(property.name ?? "");
  const [icon, setIcon] = useState(property.icon ?? DEFAULT_PROPERTY_ICON);
  const [fields, setFields] = useState(() => getFields(property));
  const [placesEvents, setPlacesEvents] = useState(property.placesEvents === true);
  const [removingId, setRemovingId] = useState(null);
  const isNew = !property.id;
  const [isPicking, setIsPicking] = useState(isNew);
  const trimmedName = name.trim();

  useEscapeKey(true, onClose);

  const isTaken = (value) => properties.some((item) => item.id !== property.id && item.name.toLowerCase() === value.toLowerCase());
  const presets = [
    {
      name: t("properties.characters", "Characters"),
      icon: PROPERTY_PRESET_ICONS.characters,
      fields: [
        { name: t("properties.presetFields.born", "Born"), type: "date" },
        { name: t("properties.presetFields.died", "Died"), type: "date" },
        { name: t("properties.presetFields.role", "Role"), type: "text" },
      ],
    },
    {
      name: t("properties.locations", "Locations"),
      icon: PROPERTY_PRESET_ICONS.locations,
      placesEvents: true,
      fields: [
        { name: t("properties.presetFields.coordinates", "Coordinates"), type: "coordinates" },
        { name: t("properties.presetFields.region", "Region"), type: "text" },
      ],
    },
    {
      name: t("properties.arcs", "Arcs"),
      icon: PROPERTY_PRESET_ICONS.arcs,
      fields: [
        { name: t("properties.presetFields.dates", "Dates"), type: "range" },
        { name: t("properties.presetFields.theme", "Theme"), type: "text" },
      ],
    },
    {
      name: t("properties.factions", "Factions"),
      icon: PROPERTY_PRESET_ICONS.factions,
      fields: [
        { name: t("properties.presetFields.founded", "Founded"), type: "date" },
        { name: t("properties.presetFields.leader", "Leader"), type: "text" },
      ],
    },
    {
      name: t("properties.artifacts", "Artifacts"),
      icon: PROPERTY_PRESET_ICONS.artifacts,
      fields: [
        { name: t("properties.presetFields.created", "Created"), type: "date" },
        { name: t("properties.presetFields.owner", "Owner"), type: "text" },
      ],
    },
    {
      name: t("properties.books", "Books"),
      icon: PROPERTY_PRESET_ICONS.books,
      fields: [
        { name: t("properties.presetFields.author", "Author"), type: "text" },
        { name: t("properties.presetFields.published", "Published"), type: "date" },
      ],
    },
  ];
  const typeLabels = {
    text: t("propertyFields.types.text", "Text"),
    number: t("propertyFields.types.number", "Number"),
    date: t("propertyFields.types.date", "Date"),
    range: t("propertyFields.types.range", "Start & end"),
    coordinates: t("propertyFields.types.coordinates", "Coordinates"),
    link: t("propertyFields.types.link", "Link"),
    event: t("sidebar.sections.events", "Events"),
    span: t("sidebar.sections.spans", "Spans"),
    era: t("sidebar.sections.eras", "Eras"),
    group: t("sidebar.tabs.groups", "Groups"),
    tag: t("sidebar.tabs.tags", "Tags"),
  };
  const propertyOptions = [
    ...properties.filter((item) => item.id !== id),
    { id, name: trimmedName || t("properties.thisProperty", "This property") },
  ];

  const startForm = (preset) => {
    setName(preset?.name ?? "");
    setIcon(preset?.icon ?? DEFAULT_PROPERTY_ICON);
    setFields((preset?.fields ?? []).reduce(addField, []));
    setPlacesEvents(preset?.placesEvents === true);
    setIsPicking(false);
  };
  const canGoBack = isNew && !isPicking;
  const patchField = (fieldId, patch) => setFields((prev) => prev.map((field) => (field.id === fieldId ? { ...field, ...patch } : field)));

  const countFilled = (field) => tagDetails.filter((entry) => entry.property === property.id && entry.fields?.[field.id] !== undefined).length;
  const countLost = (field) => {
    const original = getFields(property).find((item) => item.id === field.id);
    return original ? tagDetails.filter((entry) => entry.property === property.id && losesValue(entry, original, field.type)).length : 0;
  };
  const removeField = (fieldId) => {
    setFields((prev) => prev.filter((field) => field.id !== fieldId));
    setRemovingId(null);
  };

  const hasCoordinates = fields.some((field) => field.type === "coordinates");

  const canSave = trimmedName && !isTaken(trimmedName);
  const save = () => {
    if (!canSave) return;
    const named = fields.map(({ id: fieldId, name: fieldName, type }) => ({ id: fieldId, name: fieldName.trim(), type })).filter((field) => field.name);
    const { fields: _fields, placesEvents: _placesEvents, ...rest } = property;
    onSave({ ...rest, id, name: trimmedName, icon, ...(named.length > 0 && { fields: named }), ...(hasCoordinates && placesEvents && { placesEvents }) });
  };

  return createPortal(
    <div className="settings-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="settings-modal confirm-modal property-modal">
        <div className="settings-header">
          <button className="settings-back-button" onClick={canGoBack ? () => setIsPicking(true) : onClose} aria-label={canGoBack ? t("common:actions.back", "Back") : t("common:actions.close", "Close")}>
            <ArrowLeft size={20} strokeWidth={2} />
          </button>
          <h2 className="settings-title">{isNew ? t("properties.newTitle", "NEW PROPERTY") : t("properties.editTitle", "EDIT PROPERTY")}</h2>
        </div>

        {isPicking ? (
          <div className="settings-content">
            <div className="property-section-label">{t("properties.presets", "Presets")}</div>
            <div className="property-presets">
              {presets.map((preset) => {
                const Icon = ICON_MAP[preset.icon];
                return (
                  <button key={preset.icon} type="button" className="property-preset" disabled={isTaken(preset.name)} onClick={() => startForm(preset)}>
                    <Icon size={20} />
                    {preset.name}
                  </button>
                );
              })}
            </div>
            <button type="button" className="property-create-custom" onClick={() => startForm()}>
              <Plus size={14} />
              {t("properties.createCustom", "Create custom")}
            </button>
          </div>
        ) : (
          <>
            <div className="settings-content">
              <div className="property-section-label">{t("fields.name", "Name")}</div>
              <div className="property-custom">
                <input
                  type="text"
                  className="settings-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") save(); }}
                  placeholder={t("properties.namePlaceholder", "Species, Themes...")}
                  aria-label={t("fields.name", "Name")}
                  maxLength={32}
                  autoFocus
                />
                <IconPicker value={icon} onChange={(value) => setIcon(value ?? DEFAULT_PROPERTY_ICON)} />
              </div>
              {trimmedName && !canSave && (
                <div className="settings-error">{t("properties.nameTaken", "You already have a property with this name.")}</div>
              )}

              <div className="property-section-label">{t("propertyFields.title", "Fields")}</div>
              <div className="property-fields">
                {fields.map((field) => (field.id === removingId ? (
                  <div key={field.id} className="property-field-confirm" role="alert">
                    <span>{t("propertyFields.confirmRemove", { count: countFilled(field), field: field.name, defaultValue_one: "Remove {{field}} from {{count}} item?", defaultValue_other: "Remove {{field}} from {{count}} items?" })}</span>
                    <button type="button" onClick={() => setRemovingId(null)}>{t("common:actions.cancel", "Cancel")}</button>
                    <button type="button" className="is-danger" onClick={() => removeField(field.id)}>{t("common:actions.remove", "Remove")}</button>
                  </div>
                ) : (
                  <Fragment key={field.id}>
                    <div className="property-field">
                      <input
                        type="text"
                        className="settings-input"
                        value={field.name}
                        onChange={(e) => patchField(field.id, { name: e.target.value })}
                        placeholder={t("propertyFields.namePlaceholder", "Born, Species...")}
                        aria-label={t("propertyFields.name", "Field name")}
                        maxLength={32}
                        autoFocus={field.isAdded}
                      />
                      <select className="settings-select" value={field.type} onChange={(e) => patchField(field.id, { type: e.target.value })} aria-label={t("propertyFields.type", "Field type")}>
                        {FIELD_TYPES.map((type) => <option key={type} value={type}>{typeLabels[type]}</option>)}
                        <optgroup label={t("propertyFields.fromTimeline", "From this timeline")}>
                          {REFERENCE_TYPES.map((type) => <option key={type} value={type}>{typeLabels[type]}</option>)}
                          {propertyOptions.map((item) => <option key={item.id} value={getPropertyFieldType(item.id)}>{item.name}</option>)}
                        </optgroup>
                      </select>
                      <button type="button" className="settings-select-icon-button" onClick={() => (countFilled(field) > 0 ? setRemovingId(field.id) : removeField(field.id))} aria-label={t("propertyFields.remove", "Remove field")} title={t("propertyFields.remove", "Remove field")}>
                        <X size={14} />
                      </button>
                    </div>
                    {countLost(field) > 0 && (
                      <div className="property-field-note" role="status">
                        {t("propertyFields.typeChangeWarning", { count: countLost(field), defaultValue_one: "{{count}} item has a value that won't show with this type. Switch back to see it again.", defaultValue_other: "{{count}} items have a value that won't show with this type. Switch back to see them again." })}
                      </div>
                    )}
                  </Fragment>
                )))}
              </div>
              <button type="button" className="property-add-field" onClick={() => setFields((prev) => addField(prev, { name: "", type: "text", isAdded: true }))}>
                <Plus size={13} />
                {t("propertyFields.add", "Add field")}
              </button>
              {hasCoordinates && (
                <div className="property-places">
                  <label htmlFor="property-places">
                    {t("properties.placesEvents", "Place events on the map")}
                    <span className="property-field-note">{t("properties.placesEventsHint", "For events and spans without their own coordinates")}</span>
                  </label>
                  <label className="settings-toggle">
                    <input id="property-places" type="checkbox" checked={placesEvents} onChange={(e) => setPlacesEvents(e.target.checked)} />
                    <span className="settings-toggle-slider" />
                  </label>
                </div>
              )}
            </div>

            <div className="settings-footer">
              <button className="settings-footer-button settings-cancel-button" onClick={onClose}>
                {t("common:actions.cancel", "Cancel")}
              </button>
              <button className="settings-footer-button settings-create-button" onClick={save} disabled={!canSave}>
                {isNew ? t("common:actions.create", "Create") : t("common:actions.save", "Save")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
