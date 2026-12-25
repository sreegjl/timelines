import { generateIdFromTitle } from "./idUtils.js";

// Note files use this id, and slugs alone collide ("a b" / "a-b")
export function getTagId(tag) {
  let hash = 0;
  for (const char of tag) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return `${generateIdFromTitle(tag, "tag")}-${hash.toString(36)}`;
}

export function getTagItem(tagDetails, tag) {
  const { tag: _tag, ...details } = tagDetails?.find((entry) => entry.tag === tag) ?? {};
  return { ...details, id: getTagId(tag), title: tag };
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
