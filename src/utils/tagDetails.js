import { generateIdFromTitle } from "./idUtils.js";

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
    file.tagDetails = [...others, { ...details, ...existing, tag: to }];
  }
  const elements = data.elements.map((el) => (el.tags?.includes(from) ? { ...el, tags: replaceTag(el.tags, from, to) } : el));
  return { ...data, file, elements };
}
