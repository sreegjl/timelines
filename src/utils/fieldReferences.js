import { collectTags, getTagProperties } from "./tagDetails.js";
import { getReferencedProperty } from "./propertyFields.js";
import { resolveGroups } from "./groupUtils.js";

const ELEMENT_TYPES = ["event", "span", "era"];
const position = (item) => item.date ?? item.start ?? 0;

export function getReferenceOptions(type, data) {
  const file = data?.file;
  if (ELEMENT_TYPES.includes(type)) {
    return (data?.elements ?? [])
      .filter((element) => element.type === type)
      .sort((a, b) => position(a) - position(b))
      .map((element) => ({ id: element.id, title: element.title || element.id, color: element.color || file?.tagColors?.[element.tags?.[0]], element }));
  }
  if (type === "group") {
    return resolveGroups(file?.groups ?? []).map((group) => ({ id: group.id, title: group.path, color: group.bgColor }));
  }
  const tagProperties = getTagProperties(file);
  const propertyId = getReferencedProperty(type);
  return collectTags(data)
    .filter((tag) => tagProperties.get(tag)?.id === propertyId)
    .map((tag) => ({ id: tag, title: tag, color: file?.tagColors?.[tag] }));
}
