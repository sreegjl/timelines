import { hasCoords } from "./mapRoutes.js";
import { getFields, getFieldValue } from "./propertyFields.js";
import { getProperties } from "./tagDetails.js";

export function getPropertyMarkers(file, { elements = [], hiddenTags = [], isFiltered = false } = {}) {
  const used = new Set(elements.flatMap((element) => (Array.isArray(element.tags) ? element.tags : [])));
  return getProperties(file).flatMap((property) => {
    const fields = getFields(property).filter((field) => field.type === "coordinates");
    if (fields.length === 0) return [];
    return (file.tagDetails ?? [])
      .filter(({ tag, property: id }) => id === property.id && !hiddenTags.includes(tag) && (!isFiltered || used.has(tag)))
      .flatMap((item) => fields.flatMap((field) => {
        const value = getFieldValue(item, field);
        if (!value) return [];
        return [{
          id: `${field.id}|${item.tag}`,
          tag: item.tag,
          label: fields.length > 1 ? `${property.name} · ${field.name}` : property.name,
          icon: property.icon,
          color: file.tagColors?.[item.tag],
          lat: value.lat,
          lng: value.lng,
        }];
      }));
  });
}

// Opt-in per property: a character's birthplace has coordinates too, but says nothing about where an event was
export function getPlaces(file) {
  const places = new Map();
  for (const property of getProperties(file)) {
    if (property.placesEvents !== true) continue;
    const fields = getFields(property).filter((field) => field.type === "coordinates");
    if (fields.length === 0) continue;
    for (const item of file.tagDetails ?? []) {
      if (item.property !== property.id) continue;
      const value = fields.map((field) => getFieldValue(item, field)).find(Boolean);
      if (value) places.set(item.tag, { tag: item.tag, propertyId: property.id, lat: value.lat, lng: value.lng });
    }
  }
  return places;
}

export function getElementPlace(element, places) {
  if (!places?.size || !Array.isArray(element?.tags) || element.type === "era" || hasCoords(element)) return undefined;
  const found = element.tags.filter((tag) => places.has(tag)).map((tag) => places.get(tag));
  if (found.length < 2) return found[0];
  const order = [...new Set([...places.values()].map(({ propertyId }) => propertyId))];
  return order.map((id) => found.find(({ propertyId }) => propertyId === id)).find(Boolean);
}

export function withPlaceCoords(elements, places) {
  if (!places.size) return elements;
  return elements.map((element) => {
    const place = getElementPlace(element, places);
    return place ? { ...element, lat: place.lat, lng: place.lng } : element;
  });
}

const MARKER_GAP = 26;

// Markers on the same spot go in a ring, so none is hidden under another. A property marker keeps the middle.
export function getMarkerOffsets(markers, propertyMarkers = []) {
  const key = ({ lat, lng }) => `${Number(lat)}|${Number(lng)}`;
  const taken = new Set(propertyMarkers.map(key));
  const bySpot = new Map();
  for (const marker of markers) bySpot.set(key(marker), [...(bySpot.get(key(marker)) ?? []), marker.id]);
  const offsets = new Map();
  for (const [spot, ids] of bySpot) {
    if (ids.length === 1 && !taken.has(spot)) continue;
    const radius = Math.max(taken.has(spot) ? 28 : 16, (ids.length * MARKER_GAP) / (2 * Math.PI));
    const start = ids.length === 2 ? Math.PI : -Math.PI / 2;
    ids.forEach((id, i) => {
      const angle = start + (i * 2 * Math.PI) / ids.length;
      offsets.set(id, [Math.round(radius * Math.cos(angle)), Math.round(radius * Math.sin(angle))]);
    });
  }
  return offsets;
}
