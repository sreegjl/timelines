import { Fragment, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EditRow } from "./DetailsPanel";
import ApproxToggle from "./ApproxToggle";
import TagField from "./TagField";
import { getPropertyIcon } from "../config/elementIcons";
import { getReferenceOptions } from "../utils/fieldReferences";
import { formatFieldValue, getFieldDates, getFieldInputs, getFieldValue, getReferencedProperty, isReferenceType, parseFieldInput, withApproximate, withFieldValue } from "../utils/propertyFields";
import { getProperties } from "../utils/tagDetails";
import { formatElementDate, formatYear, withApproxLabel } from "../utils/timelineUtils";

const yearFormatter = (file) => (year) => formatYear(year, file.negID, file.posID, file.useCalendar === true, file.hideDecimals);

// Skips anything that was deleted or moved since it was picked
function getReferences(field, item, options) {
  const byId = new Map(options.map((option) => [option.id, option]));
  return (getFieldValue(item, field) ?? []).map((id) => byId.get(id)).filter(Boolean);
}

function ReferenceMarker({ type, color }) {
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" style={{ color: color || "var(--ui-muted)" }} aria-hidden="true">
      {type === "span" ? <rect y="5" width="12" height="2" rx="1" fill="currentColor" />
        : type === "era" ? <rect x="2" y="2" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="2" />
          : <circle cx="6" cy="6" r="3" fill="currentColor" />}
    </svg>
  );
}

function ReferenceViewRow({ field, item, timelineData, onOpen }) {
  const references = getReferences(field, item, getReferenceOptions(field.type, timelineData));
  if (references.length === 0) return null;
  const propertyId = getReferencedProperty(field.type);
  const property = getProperties(timelineData.file).find(({ id }) => id === propertyId);
  const PropertyIcon = getPropertyIcon(property);
  return (
    <div className="view-group">
      <label className="property-label" title={field.name}>{field.name}</label>
      <div className="view-separator" />
      <div className="view-link-list view-property-list">
        {references.map(({ id, title, color }) => (
          <button key={id} type="button" className="parent-link connection-link" onClick={() => onOpen(field.type, id)}>
            {PropertyIcon ? <PropertyIcon size={12} /> : <ReferenceMarker type={field.type} color={color} />}
            {title}
          </button>
        ))}
      </div>
    </div>
  );
}

function ReferenceEditRow({ field, item, timelineData, onCommit }) {
  const { t } = useTranslation(["timeline", "common"]);
  const { file } = timelineData;
  const options = getReferenceOptions(field.type, timelineData);
  const byId = new Map(options.map((option) => [option.id, option]));
  const ids = getReferences(field, item, options).map(({ id }) => id);
  const save = (next) => onCommit(withFieldValue(item, field, next.length > 0 ? next : undefined));
  return (
    <TagField
      id={`field-${field.id}`}
      label={field.name}
      addLabel={t("common:actions.add", "Add")}
      placeholder={t("fields.name", "Name")}
      emptyLabel={t("properties.noMatches", "No matches")}
      isProperty
      tags={ids}
      candidates={options.map(({ id }) => id)}
      getTitle={(id) => byId.get(id)?.title ?? id}
      getDetail={options[0]?.element && ((id) => formatElementDate(byId.get(id).element, yearFormatter(file), file.approxID))}
      onAdd={(id) => {
        save([...ids, id]);
        return true;
      }}
      onRemove={(id) => save(ids.filter((value) => value !== id))}
    />
  );
}

export function FieldViewRows({ fields, item, timelineData, onOpen }) {
  const formatFileYear = yearFormatter(timelineData.file);
  const markApproximate = (text) => withApproxLabel(text, timelineData.file.approxID, true);
  return fields.map((field) => {
    if (isReferenceType(field.type)) return <ReferenceViewRow key={field.id} field={field} item={item} timelineData={timelineData} onOpen={onOpen} />;
    const value = getFieldValue(item, field);
    if (value === undefined) return null;
    const text = formatFieldValue(field.type, value, formatFileYear, markApproximate);
    return (
      <div key={field.id} className="view-group view-group-field">
        <label className="property-label" title={field.name}>{field.name}</label>
        <div className="view-separator" />
        <p>{field.type === "link" ? <a href={value} target="_blank" rel="noopener noreferrer" title={value}>{text}</a> : text}</p>
      </div>
    );
  });
}

export function FieldEditRow({ field, item, timelineData, onCommit, canBeApproximate = true }) {
  const { t } = useTranslation("timeline");
  const inputsRef = useRef(null);
  const [isInvalid, setIsInvalid] = useState(false);
  const savedValue = getFieldValue(item, field);
  const saved = getFieldInputs(field.type, savedValue);
  const dates = getFieldDates(field.type, savedValue);
  const approximateLabels = field.type === "range"
    ? [t("fields.approximateStart", "Approximate Start"), t("fields.approximateEnd", "Approximate End")]
    : [t("fields.approximate", "Approximate")];
  const id = `field-${field.id}`;
  const placeholders = {
    text: [t("propertyFields.placeholders.text", "Add text")],
    number: [t("propertyFields.placeholders.number", "Add number")],
    date: [t("propertyFields.placeholders.date", "Year or date")],
    range: [t("propertyFields.placeholders.start", "Start"), t("propertyFields.placeholders.end", "End")],
    coordinates: [t("propertyFields.placeholders.coordinates", "Lat, lng")],
    link: [t("propertyFields.placeholders.link", "Add link")],
  }[field.type];
  const errors = {
    number: t("propertyFields.errors.number", "Enter a number."),
    date: t("propertyFields.errors.date", "Enter a year or a date."),
    range: t("propertyFields.errors.range", "Enter years or dates, with the start before the end."),
    coordinates: t("propertyFields.errors.coordinates", "Enter coordinates like 51.5, -0.12."),
    link: t("propertyFields.errors.link", "Enter a web address."),
  };

  // The canvas swallows mousedown, so clicking it never blurs the input
  useEffect(() => {
    const handleOutsideMouseDown = (e) => {
      const focused = document.activeElement;
      if (inputsRef.current?.contains(focused) && !inputsRef.current.contains(e.target)) focused.blur();
    };
    document.addEventListener("mousedown", handleOutsideMouseDown, true);
    return () => document.removeEventListener("mousedown", handleOutsideMouseDown, true);
  }, []);

  const inputs = () => [...inputsRef.current.querySelectorAll("input")];

  const save = () => {
    const texts = inputs().map((input) => input.value);
    if (texts.every((text, i) => text === saved[i])) {
      setIsInvalid(false);
      return;
    }
    const parsed = parseFieldInput(field.type, texts);
    setIsInvalid(parsed === null);
    if (parsed === null) return;
    const value = dates.reduce((next, date, i) => withApproximate(field.type, next, i, date?.approximate === true), parsed);
    onCommit(withFieldValue(item, field, value));
  };

  return (
    <>
      <EditRow id={id} label={field.name}>
        <div ref={inputsRef} className="property-field-inputs">
          {saved.map((text, i) => (
            <Fragment key={i}>
              <input
                key={text}
                id={i === 0 ? id : undefined}
                type="text"
                className="edit-input"
                defaultValue={text}
                placeholder={placeholders[i]}
                aria-label={saved.length > 1 ? `${field.name}: ${placeholders[i]}` : undefined}
                aria-invalid={isInvalid}
                maxLength={1000}
                onBlur={save}
                onKeyDown={(e) => {
                  if (e.key === "Escape") inputs().forEach((input) => { input.value = input.defaultValue; });
                  if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
                }}
              />
              {canBeApproximate && dates[i] && (
                <ApproxToggle
                  label={approximateLabels[i]}
                  approxID={timelineData.file.approxID}
                  isOn={dates[i].approximate === true}
                  onToggle={() => onCommit(withFieldValue(item, field, withApproximate(field.type, savedValue, i, dates[i].approximate !== true)))}
                />
              )}
            </Fragment>
          ))}
        </div>
      </EditRow>
      {isInvalid && <div className="settings-error property-field-error">{errors[field.type]}</div>}
    </>
  );
}

export function FieldEditRows({ fields, item, timelineData, onCommit }) {
  return fields.map((field) => {
    const Row = isReferenceType(field.type) ? ReferenceEditRow : FieldEditRow;
    return <Row key={`${item.id}-${field.id}-${field.type}`} field={field} item={item} timelineData={timelineData} onCommit={onCommit} />;
  });
}
