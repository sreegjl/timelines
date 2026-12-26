import { generateIdFromTitle } from "./idUtils.js";
import { updateTagReferences } from "./propertyFields.js";

// Note files use this id, and slugs alone collide ("a b" / "a-b")
export function getTagId(tag) {
  let hash = 0;
  for (const char of tag) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return `${generateIdFromTitle(tag, "tag")}-${hash.toString(36)}`;
}

export function getTagItem(tagDetails, tag) {
  const { tag: _tag, ...details } = tagDetails?.find((entry) => entry.tag === tag) ?? {};
  let id = getTagId(tag);
  // A renamed tag keeps its note file, which a new tag with the old name must not reuse
  while (tagDetails?.some((entry) => entry.tag !== tag && entry.noteFile === `${id}.md`)) id += "-2";
  return { ...details, id, title: tag };
}

export function withTagItem(file, item) {
  const { title: tag, ...details } = item;
  delete details.id;
  const others = (file.tagDetails ?? []).filter((entry) => entry.tag !== tag);
  const tagDetails = Object.keys(details).length > 0 ? [...others, { tag, ...details }] : others;
  const next = { ...file, tagDetails };
  if (tagDetails.length === 0) delete next.tagDetails;
  return next;
}

export const replaceTag = (tags, from, to) => [...new Set(tags.map((tag) => (tag === from ? to : tag)))];

// Renaming onto an existing tag merges them; the existing color and details win
export function renameTag(data, from, to) {
  const file = { ...data.file };
  if (Object.hasOwn(file.tagColors ?? {}, from)) {
    const { [from]: color, ...rest } = file.tagColors;
    file.tagColors = { [to]: color, ...rest };
  }
  if (file.pinnedTags?.includes(from)) file.pinnedTags = replaceTag(file.pinnedTags, from, to);
  const details = file.tagDetails?.find((entry) => entry.tag === from);
  if (details) {
    const existing = file.tagDetails.find((entry) => entry.tag === to);
    const others = file.tagDetails.filter((entry) => entry.tag !== from && entry.tag !== to);
    const merged = { ...details, ...existing, tag: to };
    if (details.fields && existing?.fields) merged.fields = { ...details.fields, ...existing.fields };
    file.tagDetails = [...others, merged];
  }
  if (file.tagDetails) file.tagDetails = updateTagReferences(file, from, (tags) => replaceTag(tags, from, to));
  const elements = data.elements.map((el) => (el.tags?.includes(from) ? { ...el, tags: replaceTag(el.tags, from, to) } : el));
  return { ...data, file, elements };
}

// Files can be edited by hand, and one malformed entry would crash the sidebar
export function getProperties(file) {
  if (!Array.isArray(file?.properties)) return [];
  return file.properties.filter((property) => property?.id && typeof property.name === "string");
}

// Tags whose property was deleted are missing here, so they count as regular tags
export function getTagProperties(file) {
  const properties = new Map(getProperties(file).map((property) => [property.id, property]));
  const byTag = new Map();
  for (const { tag, property } of file?.tagDetails ?? []) {
    if (properties.has(property)) byTag.set(tag, properties.get(property));
  }
  return byTag;
}

// Without a propertyId, returns the regular tags. Eras can't have properties.
export function getTagsIn(element, tagProperties, propertyId) {
  const tags = Array.isArray(element.tags) ? element.tags : [];
  if (element.type === "era") return propertyId ? [] : tags;
  return tags.filter((tag) => tagProperties.get(tag)?.id === propertyId);
}

// Swaps only those tags and keeps the rest in place, since the first tag decides the element's color.
// Returns null when nothing changed.
export function withTagsIn(element, tagProperties, propertyId, tags) {
  const replaced = new Set(getTagsIn(element, tagProperties, propertyId));
  const previous = Array.isArray(element.tags) ? element.tags : [];
  const queue = [...tags];
  const kept = previous.flatMap((tag) => (replaced.has(tag) ? queue.splice(0, 1) : [tag]));
  const next = [...new Set([...kept, ...queue])];
  if (next.length === previous.length && next.every((tag, i) => tag === previous[i])) return null;
  const { tags: _tags, ...rest } = element;
  return next.length > 0 ? { ...rest, tags: next } : rest;
}

// Tags that were ever in a property (null once moved out) stay listed even when no element uses them
export function collectTags(data) {
  const tags = new Set((data?.file?.tagDetails ?? []).filter((entry) => entry.property !== undefined).map((entry) => entry.tag));
  for (const el of data?.elements ?? []) {
    if (el.type !== "event" && el.type !== "span") continue;
    for (const tag of Array.isArray(el.tags) ? el.tags : []) if (tag) tags.add(tag);
  }
  return [...tags].sort((a, b) => a.localeCompare(b));
}

export function deleteTag(data, tag) {
  const file = { ...data.file };
  if (Object.hasOwn(file.tagColors ?? {}, tag)) {
    const { [tag]: _color, ...rest } = file.tagColors;
    file.tagColors = rest;
  }
  for (const [key, keep] of [["pinnedTags", (value) => value !== tag], ["tagDetails", (entry) => entry.tag !== tag]]) {
    if (!file[key]) continue;
    file[key] = file[key].filter(keep);
    if (file[key].length === 0) delete file[key];
  }
  if (file.tagDetails) file.tagDetails = updateTagReferences(file, tag, (tags) => tags.filter((value) => value !== tag));
  const elements = data.elements.map((el) => (el.tags?.includes(tag) ? { ...el, tags: el.tags.filter((value) => value !== tag) } : el));
  return { ...data, file, elements };
}
