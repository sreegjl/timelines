import { displayDateLabel, formatDateForInput, formatYearForInput, parseTimelineInput } from "./dateUtils.js";
import { parseCoordinates } from "./coordinates.js";

export const FIELD_TYPES = ["text", "number", "date", "range", "coordinates", "link"];
export const REFERENCE_TYPES = ["event", "span", "era", "group", "tag"];

const PROPERTY_PREFIX = "property:";
export const getPropertyFieldType = (propertyId) => `${PROPERTY_PREFIX}${propertyId}`;
export const getReferencedProperty = (type) => (type.startsWith(PROPERTY_PREFIX) ? type.slice(PROPERTY_PREFIX.length) : undefined);
export const isReferenceType = (type) => REFERENCE_TYPES.includes(type) || Boolean(getReferencedProperty(type));
const isTagReference = (type) => type === "tag" || Boolean(getReferencedProperty(type));

export function getFields(property) {
  if (!Array.isArray(property?.fields)) return [];
  return property.fields.filter((field) => field?.id && typeof field.name === "string" && typeof field.type === "string" && (FIELD_TYPES.includes(field.type) || isReferenceType(field.type)));
}

const isDate = (value) => Number.isFinite(value?.value);
const isWebLink = (value) => typeof value === "string" && /^https?:\/\/[^\s]+$/i.test(value);

// A field's type can change after it was filled in, so a value only counts if it fits the current type
const FITS = {
  text: (value) => typeof value === "string" && value !== "",
  number: Number.isFinite,
  date: isDate,
  range: (value) => isDate(value?.start) || isDate(value?.end),
  coordinates: (value) => Number.isFinite(value?.lat) && Number.isFinite(value?.lng),
  link: isWebLink,
};
const isReferenceList = (value) => Array.isArray(value) && value.length > 0 && value.every((id) => typeof id === "string");

export function getFieldValue(item, field) {
  const value = item?.fields?.[field.id];
  const fits = FITS[field.type] ?? isReferenceList;
  return fits(value) ? value : undefined;
}

// Reference lists all look alike, but an event's id means nothing in a span field
export function losesValue(item, field, type) {
  if (type === field.type || getFieldValue(item, field) === undefined) return false;
  return (isReferenceType(field.type) && isReferenceType(type)) || getFieldValue(item, { ...field, type }) === undefined;
}

export function withFieldValue(item, field, value) {
  const { [field.id]: _previous, ...rest } = item.fields ?? {};
  const fields = value === undefined ? rest : { ...rest, [field.id]: value };
  const next = { ...item, fields };
  if (Object.keys(fields).length === 0) delete next.fields;
  return next;
}

export function withoutFields(tagDetails, fieldIds) {
  return tagDetails?.map((entry) => fieldIds.reduce((item, id) => (item.fields && id in item.fields ? withFieldValue(item, { id }, undefined) : item), entry));
}

// Its items become regular tags, so fields that pointed to it keep working as tag fields
export function withoutProperty(properties, id) {
  const type = getPropertyFieldType(id);
  return properties.filter((property) => property.id !== id).map((property) => (
    getFields(property).some((field) => field.type === type)
      ? { ...property, fields: property.fields.map((field) => (field?.type === type ? { ...field, type: "tag" } : field)) }
      : property
  ));
}

// index is the gap it lands in, counted before the move
export function moveProperty(properties, id, index) {
  const from = properties.findIndex((property) => property.id === id);
  if (from === -1 || index === from || index === from + 1) return properties;
  const next = [...properties];
  const [moved] = next.splice(from, 1);
  next.splice(from < index ? index - 1 : index, 0, moved);
  return next;
}

// References store tag names, so they have to follow renames and deletes
export function updateTagReferences(file, tag, update) {
  if (!Array.isArray(file.properties) || !file.tagDetails) return file.tagDetails;
  const fields = file.properties.flatMap(getFields).filter((field) => isTagReference(field.type));
  return file.tagDetails.map((entry) => fields.reduce((item, field) => {
    const value = getFieldValue(item, field);
    if (!value?.includes(tag)) return item;
    const next = update(value);
    return withFieldValue(item, field, next.length > 0 ? next : undefined);
  }, entry));
}

const parseDate = (text) => {
  if (!text) return undefined;
  const { value, label } = parseTimelineInput(text);
  if (!Number.isFinite(value)) return null;
  return label ? { value, label } : { value };
};

// Returns undefined when empty and null when invalid
export function parseFieldInput(type, texts) {
  const [text, endText = ""] = texts.map((value) => value.trim());
  if (!text && !endText) return undefined;
  if (type === "number") {
    const number = Number(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replaceAll(",", "") : text);
    return Number.isFinite(number) ? number : null;
  }
  if (type === "date") return parseDate(text);
  if (type === "range") {
    const start = parseDate(text);
    const end = parseDate(endText);
    if (start === null || end === null || (start && end && start.value > end.value)) return null;
    return { ...(start && { start }), ...(end && { end }) };
  }
  if (type === "coordinates") return parseCoordinates(text);
  if (type === "link") {
    const url = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
    return isWebLink(url) && URL.canParse(url) ? url : null;
  }
  return text;
}

const dateInput = (date) => (isDate(date) ? formatDateForInput(date.label) || formatYearForInput(date.value) : "");
const coordinateText = ({ lat, lng }) => `${lat}, ${lng}`;

export function getFieldInputs(type, value) {
  if (type === "range") return [dateInput(value?.start), dateInput(value?.end)];
  if (value === undefined) return [""];
  if (type === "date") return [dateInput(value)];
  if (type === "coordinates") return [coordinateText(value)];
  return [String(value)];
}

const DATE_PARTS = { date: [null], range: ["start", "end"] };
const getDatePart = (value, part) => (part ? value?.[part] : value);

export const getFieldDates = (type, value) => (DATE_PARTS[type] ?? []).map((part) => getDatePart(value, part));

export function withApproximate(type, value, index, isApproximate) {
  const part = DATE_PARTS[type]?.[index];
  const date = getDatePart(value, part);
  if (!isDate(date)) return value;
  const { approximate: _previous, ...rest } = date;
  const next = isApproximate ? { ...rest, approximate: true } : rest;
  return part ? { ...value, [part]: next } : next;
}

export function formatFieldValue(type, value, formatYear, markApproximate = (text) => `c. ${text}`) {
  const date = (entry) => {
    if (!isDate(entry)) return "?";
    const text = displayDateLabel(entry.label) ?? formatYear(entry.value);
    return entry.approximate === true ? markApproximate(text) : text;
  };
  if (type === "date") return date(value);
  if (type === "range") return `${date(value.start)} – ${date(value.end)}`;
  if (type === "coordinates") return coordinateText(value);
  if (type === "link") return value.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return String(value);
}
