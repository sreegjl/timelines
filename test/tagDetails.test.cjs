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
