const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../src/utils/propertyFields.js");

test("field input parses by type, with undefined for empty and null for invalid", async () => {
  const { parseFieldInput } = await load();
  const cases = [
    ["text", ["  Wizard "], "Wizard"],
    ["text", [" "], undefined],
    ["number", ["1,200"], 1200],
    ["number", ["1,2"], null],
    ["date", ["1204"], { value: 1204 }],
    ["date", ["-44"], { value: -44 }],
    ["date", ["someday"], null],
    ["range", ["10", "20"], { start: { value: 10 }, end: { value: 20 } }],
    ["range", ["", "20"], { end: { value: 20 } }],
    ["range", ["20", "10"], null],
    ["coordinates", ["51.5, -0.12"], { lat: 51.5, lng: -0.12 }],
    ["coordinates", ["nowhere"], null],
    ["link", ["example.com/a"], "https://example.com/a"],
    ["link", ["javascript:alert(1)"], null],
  ];
  for (const [type, texts, expected] of cases) assert.deepEqual(parseFieldInput(type, texts), expected, `${type}: ${texts}`);
});

test("saved values survive being opened and saved again", async () => {
  const { getFieldInputs, parseFieldInput } = await load();
  for (const [type, texts] of [["date", ["1204"]], ["date", ["1204-03-15"]], ["range", ["-300", "5.5"]], ["coordinates", ["51.5, -0.12"]], ["number", ["-1.5"]], ["link", ["https://a.b/c"]]]) {
    const value = parseFieldInput(type, texts);
    assert.deepEqual(parseFieldInput(type, getFieldInputs(type, value)), value, `${type}: ${texts}`);
  }
});

test("values that don't fit the field's type are ignored", async () => {
  const { getFieldValue, getFields, withFieldValue } = await load();
  const item = { fields: { a: "Wizard", b: "javascript:alert(1)", c: { lat: 1 } } };
  assert.equal(getFieldValue(item, { id: "a", type: "text" }), "Wizard");
  assert.equal(getFieldValue(item, { id: "a", type: "date" }), undefined);
  assert.equal(getFieldValue(item, { id: "b", type: "link" }), undefined);
  assert.equal(getFieldValue(item, { id: "c", type: "coordinates" }), undefined);
  assert.deepEqual(getFields({ fields: [null, { id: "x", name: "X", type: "nope" }, { id: "y", name: "Y", type: "text" }] }), [{ id: "y", name: "Y", type: "text" }]);
  assert.deepEqual(withFieldValue({ title: "T", fields: { a: 1 } }, { id: "a" }, undefined), { title: "T" });
});

test("a type change only loses values that don't fit it", async () => {
  const { losesValue } = await load();
  const item = { fields: { site: "https://a.b/", role: "Wizard", at: ["event-1"] } };
  const field = (id, type) => ({ id, type });
  assert.equal(losesValue(item, field("site", "text"), "link"), false);
  assert.equal(losesValue(item, field("role", "text"), "link"), true);
  assert.equal(losesValue(item, field("role", "text"), "text"), false);
  assert.equal(losesValue(item, field("at", "event"), "span"), true);
  assert.equal(losesValue(item, field("at", "event"), "text"), true);
  assert.equal(losesValue(item, field("empty", "text"), "number"), false);
});

test("values are formatted for display", async () => {
  const { formatFieldValue } = await load();
  const formatYear = (year) => (year < 0 ? `${-year} BC` : `${year} AD`);
  assert.equal(formatFieldValue("range", { start: { value: -300 }, end: { value: 20 } }, formatYear), "300 BC – 20 AD");
  assert.equal(formatFieldValue("range", { start: { value: 5 } }, formatYear), "5 AD – ?");
  assert.equal(formatFieldValue("link", "https://www.example.com/"), "example.com");
});

test("dates can be marked approximate", async () => {
  const { formatFieldValue, getFieldDates, withApproximate } = await load();
  const formatYear = (year) => `${year}`;
  const date = withApproximate("date", { value: 630 }, 0, true);
  assert.deepEqual(date, { value: 630, approximate: true });
  assert.equal(formatFieldValue("date", date, formatYear), "c. 630");
  assert.equal(formatFieldValue("date", date, formatYear, (text) => `~${text}`), "~630");
  assert.deepEqual(withApproximate("date", date, 0, false), { value: 630 });

  const range = withApproximate("range", { start: { value: 1 }, end: { value: 2 } }, 1, true);
  assert.deepEqual(range, { start: { value: 1 }, end: { value: 2, approximate: true } });
  assert.equal(formatFieldValue("range", range, formatYear), "1 – c. 2");
  assert.deepEqual(withApproximate("range", { start: { value: 1 } }, 1, true), { start: { value: 1 } });
  assert.deepEqual(getFieldDates("range", { start: { value: 1 } }), [{ value: 1 }, undefined]);

  assert.equal(withApproximate("text", "Wizard", 0, true), "Wizard");
  assert.equal(withApproximate("date", undefined, 0, false), undefined);
  assert.deepEqual(getFieldDates("text", "Wizard"), []);
});

test("removing a field clears its values and nothing else", async () => {
  const { withoutFields } = await load();
  const tagDetails = [{ tag: "Frodo", property: "p", fields: { a: 1, b: 2 } }, { tag: "Sam", property: "p", fields: { a: 1 } }, { tag: "war" }];
  const next = withoutFields(tagDetails, ["a"]);
  assert.deepEqual(next, [{ tag: "Frodo", property: "p", fields: { b: 2 } }, { tag: "Sam", property: "p" }, { tag: "war" }]);
  assert.equal(next[2], tagDetails[2]);
});

test("reference fields hold a list of ids and ignore other values", async () => {
  const { getFieldValue, getFields } = await load();
  const fields = [{ id: "a", name: "Members", type: "property:p1" }, { id: "b", name: "Battles", type: "event" }];
  assert.deepEqual(getFields({ fields }), fields);
  const item = { fields: { a: ["Frodo"], b: "Wizard" } };
  assert.deepEqual(getFieldValue(item, fields[0]), ["Frodo"]);
  assert.equal(getFieldValue(item, fields[1]), undefined);
  assert.equal(getFieldValue(item, { id: "a", type: "text" }), undefined);
});

test("reference options come from the matching kind only", async () => {
  const { getReferenceOptions } = await import("../src/utils/fieldReferences.js");
  const data = {
    file: { properties: [{ id: "p1", name: "Characters" }], tagDetails: [{ tag: "Frodo", property: "p1" }], groups: [{ id: "g1", title: "West" }] },
    elements: [{ id: "e2", type: "event", title: "Late", date: 9, tags: ["war", "Frodo"] }, { id: "e1", type: "event", title: "Early", date: 1 }, { id: "s1", type: "span", title: "Trip", start: 2 }],
  };
  const ids = (type) => getReferenceOptions(type, data).map(({ id }) => id);
  assert.deepEqual(ids("event"), ["e1", "e2"]);
  assert.deepEqual(ids("span"), ["s1"]);
  assert.deepEqual(ids("group"), ["g1"]);
  assert.deepEqual(ids("tag"), ["war"]);
  assert.deepEqual(ids("property:p1"), ["Frodo"]);
  assert.deepEqual(ids("property:gone"), []);
});

test("references follow tag renames, deletes and deleted properties", async () => {
  const { withoutProperty } = await load();
  const { deleteTag, renameTag } = await import("../src/utils/tagDetails.js");
  const properties = [{ id: "p1", name: "Characters" }, { id: "p2", name: "Factions", fields: [{ id: "m", name: "Members", type: "property:p1" }, { id: "n", name: "Motto", type: "text" }] }];
  const data = { file: { properties, tagDetails: [{ tag: "Frodo", property: "p1" }, { tag: "Fellowship", property: "p2", fields: { m: ["Frodo"], n: "Frodo" } }] }, elements: [] };
  assert.deepEqual(renameTag(data, "Frodo", "Bilbo").file.tagDetails[0], { tag: "Fellowship", property: "p2", fields: { m: ["Bilbo"], n: "Frodo" } });
  assert.deepEqual(deleteTag(data, "Frodo").file.tagDetails, [{ tag: "Fellowship", property: "p2", fields: { n: "Frodo" } }]);
  assert.deepEqual(withoutProperty(properties, "p1"), [{ ...properties[1], fields: [{ id: "m", name: "Members", type: "tag" }, properties[1].fields[1]] }]);
});

test("moving a property puts it in the chosen gap", async () => {
  const { moveProperty } = await load();
  const properties = ["a", "b", "c"].map((id) => ({ id }));
  const order = (id, index) => moveProperty(properties, id, index).map((property) => property.id).join("");
  assert.equal(order("a", 3), "bca");
  assert.equal(order("a", 2), "bac");
  assert.equal(order("c", 0), "cab");
  for (const [id, index] of [["b", 1], ["b", 2], ["gone", 0]]) assert.equal(moveProperty(properties, id, index), properties);
});

test("property items with coordinates become map markers", async () => {
  const { getPropertyMarkers } = await import("../src/utils/propertyMarkers.js");
  const file = {
    properties: [
      { id: "p1", name: "Locations", icon: "MapPin", fields: [{ id: "c", name: "Coordinates", type: "coordinates" }] },
      { id: "p2", name: "Characters", icon: "Users", fields: [{ id: "b", name: "Born", type: "coordinates" }, { id: "d", name: "Died", type: "coordinates" }] },
    ],
    tagColors: { Shire: "#00aa00" },
    tagDetails: [
      { tag: "Shire", property: "p1", fields: { c: { lat: 1, lng: 2 } } },
      { tag: "Mordor", property: "p1", fields: { c: { lat: 3, lng: 4 } } },
      { tag: "Bree", property: "p1" },
      { tag: "Frodo", property: "p2", fields: { d: { lat: 5, lng: 6 } } },
      { tag: "war", fields: { c: { lat: 7, lng: 8 } } },
    ],
  };
  const markers = getPropertyMarkers(file);
  assert.deepEqual(markers.map(({ tag, label }) => [tag, label]), [["Shire", "Locations"], ["Mordor", "Locations"], ["Frodo", "Characters · Died"]]);
  assert.deepEqual(markers[0], { id: "c|Shire", tag: "Shire", label: "Locations", icon: "MapPin", color: "#00aa00", lat: 1, lng: 2 });
  const tags = (options) => getPropertyMarkers(file, options).map(({ tag }) => tag);
  assert.deepEqual(tags({ hiddenTags: ["Shire"] }), ["Mordor", "Frodo"]);
  assert.deepEqual(tags({ isFiltered: true, elements: [{ tags: ["Mordor"] }, {}] }), ["Mordor"]);
  assert.deepEqual(getPropertyMarkers(undefined), []);
});

test("elements without coordinates use their location's", async () => {
  const { getElementPlace, getPlaces, withPlaceCoords } = await import("../src/utils/propertyMarkers.js");
  const coordinates = (id) => [{ id, name: "Coordinates", type: "coordinates" }];
  const file = {
    properties: [{ id: "p2", name: "Characters", fields: coordinates("b") }, { id: "p1", name: "Locations", placesEvents: true, fields: coordinates("c") }, { id: "p3", name: "Planets", placesEvents: true, fields: coordinates("d") }],
    tagDetails: [
      { tag: "Frodo", property: "p2", fields: { b: { lat: 5, lng: 6 } } },
      { tag: "Mars", property: "p3", fields: { d: { lat: 7, lng: 8 } } },
      { tag: "Bree", property: "p1" },
      { tag: "Shire", property: "p1", fields: { c: { lat: 0, lng: 2 } } },
      { tag: "Mordor", property: "p1", fields: { c: { lat: 3, lng: 4 } } },
    ],
  };
  const places = getPlaces(file);
  const placeOf = (element) => getElementPlace(element, places)?.tag;
  assert.equal(placeOf({ type: "event", tags: ["Bree", "Mordor", "Shire"] }), "Mordor");
  assert.equal(placeOf({ type: "span", tags: ["Frodo", "Shire"] }), "Shire");
  assert.equal(placeOf({ type: "span", tags: ["Mars", "Shire"] }), "Shire");
  assert.equal(placeOf({ type: "span", tags: ["Frodo"] }), undefined);
  assert.equal(placeOf({ type: "event", tags: ["Shire"], lat: 1 }), "Shire");
  assert.equal(placeOf({ type: "event", tags: ["Shire"], lat: 1, lng: 1 }), undefined);
  assert.equal(placeOf({ type: "era", tags: ["Shire"] }), undefined);
  assert.equal(placeOf({ type: "event" }), undefined);

  const elements = [{ id: "a", type: "event", tags: ["Shire"] }, { id: "b", type: "event", tags: ["Shire"], lat: 9, lng: 9 }];
  assert.deepEqual(withPlaceCoords(elements, places).map(({ lat, lng }) => [lat, lng]), [[0, 2], [9, 9]]);
  assert.equal(elements[0].lat, undefined);
  assert.equal(withPlaceCoords(elements, getPlaces(undefined)), elements);

  const { buildFilterContext, matchesFilter, parseFilterQuery } = await import("../src/utils/filterUtils.js");
  const context = buildFilterContext(elements, file);
  const withCoords = [...elements, { id: "c", type: "event" }].filter((el) => matchesFilter(el, parseFilterQuery("has:coords"), null, context));
  assert.deepEqual(withCoords.map(({ id }) => id), ["a", "b"]);
});

test("markers on the same spot are spread out", async () => {
  const { getMarkerOffsets } = await import("../src/utils/propertyMarkers.js");
  const at = (id, lat) => ({ id, lat, lng: 1 });
  const offsets = getMarkerOffsets([at("a", 1), at("b", "1"), at("c", 2), at("d", 3)], [{ lat: 3, lng: 1 }]);
  // JSON, since rounding can give -0
  assert.equal(JSON.stringify([...offsets]), '[["a",[-16,0]],["b",[16,0]],["d",[0,-28]]]');
});
