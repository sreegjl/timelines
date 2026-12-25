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
