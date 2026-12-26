const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../src/utils/tagDetails.js");

test("tags with the same slug still get different note ids", async () => {
  const { getTagId } = await load();
  const ids = ["a b", "a-b", "A b", "战争", "平和"].map(getTagId);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/);
});

test("tag details round-trip and disappear once empty", async () => {
  const { getTagItem, withTagItem } = await load();
  const file = withTagItem({ title: "T" }, { ...getTagItem(undefined, "war"), noteFile: "war.md" });
  assert.deepEqual(file.tagDetails, [{ tag: "war", noteFile: "war.md" }]);
  const { noteFile, ...cleared } = getTagItem(file.tagDetails, "war");
  assert.equal(noteFile, "war.md");
  assert.deepEqual(withTagItem(file, cleared), { title: "T" });
});

test("renaming a tag moves everything keyed by its name", async () => {
  const { renameTag } = await load();
  const data = {
    file: { tagColors: { war: "#111111", art: "#222222" }, pinnedTags: ["art", "war"], tagDetails: [{ tag: "war", noteFile: "war.md" }] },
    elements: [{ id: "a", tags: ["art", "war"] }, { id: "b", tags: ["art"] }, { id: "c" }],
  };
  const next = renameTag(data, "war", "battle");
  assert.deepEqual(next.file, {
    tagColors: { battle: "#111111", art: "#222222" },
    pinnedTags: ["art", "battle"],
    tagDetails: [{ tag: "battle", noteFile: "war.md" }],
  });
  assert.deepEqual(next.elements, [{ id: "a", tags: ["art", "battle"] }, { id: "b", tags: ["art"] }, { id: "c" }]);
  assert.equal(next.elements[1], data.elements[1]);
});

test("renaming onto an existing tag merges, keeping the existing tag's details", async () => {
  const { renameTag } = await load();
  const next = renameTag({
    file: {
      tagColors: { gandlaf: "#111111", gandalf: "#222222" },
      tagDetails: [{ tag: "gandlaf", noteFile: "typo.md", wikiUrl: "https://a.b/wiki/G" }, { tag: "gandalf", noteFile: "real.md" }],
    },
    elements: [{ id: "a", tags: ["gandlaf", "gandalf"] }, { id: "b", tags: ["gandlaf"] }],
  }, "gandlaf", "gandalf");
  assert.deepEqual(next.file.tagColors, { gandalf: "#222222" });
  assert.deepEqual(next.file.tagDetails, [{ tag: "gandalf", noteFile: "real.md", wikiUrl: "https://a.b/wiki/G" }]);
  assert.deepEqual(next.elements.map((el) => el.tags), [["gandalf"], ["gandalf"]]);
});

test("a new tag never picks up the note of a tag that used to have its name", async () => {
  const { getTagId, getTagItem, renameTag } = await load();
  const noteFile = `${getTagId("war")}.md`;
  const { file } = renameTag({ file: { tagDetails: [{ tag: "war", noteFile }] }, elements: [] }, "war", "battle");
  assert.notEqual(`${getTagItem(file.tagDetails, "war").id}.md`, noteFile);
});

test("tags know their property, and outlive it when it's deleted", async () => {
  const { collectTags, getTagProperties } = await load();
  const characters = { id: "property-1", name: "Characters", icon: "Users" };
  const data = {
    file: { properties: [characters], tagDetails: [{ tag: "Frodo", property: "property-1" }, { tag: "war", noteFile: "war.md" }] },
    elements: [{ id: "a", type: "event", tags: ["Shire"] }, { id: "b", type: "era", tags: ["skipped"] }],
  };
  assert.deepEqual([...getTagProperties(data.file)], [["Frodo", characters]]);
  assert.deepEqual(collectTags(data), ["Frodo", "Shire"]);

  const deleted = { ...data, file: { ...data.file, properties: undefined } };
  assert.equal(getTagProperties(deleted.file).size, 0);
  assert.deepEqual(collectTags(deleted), ["Frodo", "Shire"]);
});

test("a tag stays in its property through edits, renames and merges", async () => {
  const { getTagItem, renameTag, withTagItem } = await load();
  const file = withTagItem({}, { ...getTagItem(undefined, "gandlaf"), property: "property-1" });
  const edited = withTagItem(file, { ...getTagItem(file.tagDetails, "gandlaf"), noteFile: "g.md" });
  const { file: renamed } = renameTag({ file: edited, elements: [{ id: "a", tags: ["gandalf"] }] }, "gandlaf", "gandalf");
  assert.deepEqual(renamed.tagDetails, [{ tag: "gandalf", property: "property-1", noteFile: "g.md" }]);
});

test("deleting a tag removes it everywhere", async () => {
  const { deleteTag } = await load();
  const next = deleteTag({
    file: { tagColors: { war: "#111111", art: "#222222" }, pinnedTags: ["war"], tagDetails: [{ tag: "war" }, { tag: "art" }] },
    elements: [{ id: "a", tags: ["art", "war"] }, { id: "b" }],
  }, "war");
  assert.deepEqual(next, {
    file: { tagColors: { art: "#222222" }, tagDetails: [{ tag: "art" }] },
    elements: [{ id: "a", tags: ["art"] }, { id: "b" }],
  });
});

test("malformed properties are ignored", async () => {
  const { getProperties } = await load();
  const good = { id: "property-1", name: "Characters", icon: "Users" };
  assert.deepEqual(getProperties({ properties: [{ id: "property-2", title: "Role" }, null, { name: "No id" }, good] }), [good]);
  assert.deepEqual(getProperties({ properties: {} }), []);
  assert.deepEqual(getProperties(undefined), []);
});

test("a tag moved out of a property stays listed without any elements", async () => {
  const { collectTags, getTagItem, getTagProperties, withTagItem } = await load();
  const file = { properties: [{ id: "property-1", name: "Characters" }], tagDetails: [{ tag: "Frodo", property: "property-1" }] };
  const moved = withTagItem(file, { ...getTagItem(file.tagDetails, "Frodo"), property: null });
  assert.equal(getTagProperties(moved).size, 0);
  assert.deepEqual(collectTags({ file: moved, elements: [] }), ["Frodo"]);
});

test("merging tags keeps the fields only one of them had", async () => {
  const { renameTag } = await load();
  const tagDetails = [{ tag: "gandlaf", fields: { a: "Wizard", b: 1 } }, { tag: "gandalf", fields: { b: 2 } }];
  assert.deepEqual(renameTag({ file: { tagDetails }, elements: [] }, "gandlaf", "gandalf").file.tagDetails, [{ tag: "gandalf", fields: { a: "Wizard", b: 2 } }]);
});

test("editing one property's tags leaves the other tags and their order alone", async () => {
  const { getTagsIn, withTagsIn } = await load();
  const tagProperties = new Map([["Frodo", { id: "p1" }], ["Sam", { id: "p1" }], ["Shire", { id: "p2" }]]);
  const event = { id: "a", type: "event", tags: ["war", "Frodo", "Shire", "art"] };
  assert.deepEqual(getTagsIn(event, tagProperties, "p1"), ["Frodo"]);
  assert.deepEqual(getTagsIn(event, tagProperties), ["war", "art"]);
  assert.deepEqual(withTagsIn(event, tagProperties, "p1", ["Sam", "Frodo"]).tags, ["war", "Sam", "Shire", "art", "Frodo"]);
  assert.deepEqual(withTagsIn(event, tagProperties, undefined, ["art"]).tags, ["art", "Frodo", "Shire"]);
  assert.deepEqual(withTagsIn(event, tagProperties, "p1", []).tags, ["war", "Shire", "art"]);
  assert.equal(withTagsIn(event, tagProperties, "p1", ["Frodo"]), null);
  assert.deepEqual(withTagsIn({ id: "b", tags: ["war"] }, tagProperties, undefined, []), { id: "b" });
  assert.deepEqual(getTagsIn({ type: "era", tags: ["Frodo"] }, tagProperties), ["Frodo"]);
});
