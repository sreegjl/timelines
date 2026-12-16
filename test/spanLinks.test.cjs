const test = require("node:test");
const assert = require("node:assert");

const SPANS = [
  { id: "a", type: "span", title: "Kingdom A", start: 0, end: 100 },
  { id: "b", type: "span", title: "Kingdom B", start: 0, end: 100 },
  { id: "c", type: "span", title: "Rome, East", start: 0, end: 100 },
  { id: "x", type: "span", title: "Splinter", start: 10, end: 50 },
];

test("getMergeParents reads the array and the older single field", async () => {
  const { getMergeParents } = await import("../src/utils/spanLinks.js");
  assert.deepStrictEqual(getMergeParents({ mergeParents: ["a", "b"] }), ["a", "b"]);
  assert.deepStrictEqual(getMergeParents({ mergeParent: "a" }), ["a"]);
  assert.deepStrictEqual(getMergeParents({}), []);
});

test("withMergeParents drops the old field, duplicates and an empty list", async () => {
  const { withMergeParents } = await import("../src/utils/spanLinks.js");
  assert.deepStrictEqual(withMergeParents({ id: "x", mergeParent: "a" }, ["a", "b", "a"]), { id: "x", mergeParents: ["a", "b"] });
  assert.deepStrictEqual(withMergeParents({ id: "x", mergeParents: ["a"] }, []), { id: "x" });
});

test("withoutMergeParents removes only the given targets", async () => {
  const { withoutMergeParents } = await import("../src/utils/spanLinks.js");
  assert.deepStrictEqual(withoutMergeParents({ id: "x", mergeParents: ["a", "b"] }, new Set(["a"])), { id: "x", mergeParents: ["b"] });
  assert.deepStrictEqual(withoutMergeParents({ id: "x", mergeParent: "a" }, new Set(["a"])), { id: "x" });
  const untouched = { id: "x", mergeParents: ["a"] };
  assert.strictEqual(withoutMergeParents(untouched, new Set(["z"])), untouched);
});

test("merge into column takes several comma-separated titles", async () => {
  const { applyFieldValue } = await import("../src/utils/elementFields.js");
  const opts = { elements: SPANS };
  assert.deepStrictEqual(applyFieldValue(SPANS[3], "mergeInto", "kingdom a, Kingdom B, ", opts).mergeParents, ["a", "b"]);
  // a title with a comma in it still matches as a whole
  assert.deepStrictEqual(applyFieldValue(SPANS[3], "mergeInto", "Rome, East", opts).mergeParents, ["c"]);
  assert.strictEqual(applyFieldValue(SPANS[3], "mergeInto", "Kingdom A, Nowhere", opts), null);
  const cleared = applyFieldValue({ ...SPANS[3], mergeParents: ["a"] }, "mergeInto", "", opts);
  assert.strictEqual("mergeParents" in cleared, false);
  assert.strictEqual(applyFieldValue({ ...SPANS[3], mergeParent: "a" }, "mergeInto", "Kingdom A", opts), null);
});

test("lineage routes draw one arrow per merge target", async () => {
  const { buildRoutes } = await import("../src/utils/mapRoutes.js");
  const els = [
    { id: "a", type: "span", title: "A", start: 0, end: 100, lat: 1, lng: 1 },
    { id: "b", type: "span", title: "B", start: 0, end: 100, lat: 2, lng: 2 },
    { id: "x", type: "span", title: "X", start: 10, end: 50, lat: 3, lng: 3, mergeParents: ["a", "b"] },
  ];
  assert.deepStrictEqual(buildRoutes(els, "lineage").map((r) => r.id).sort(), ["lineage:x>a", "lineage:x>b"]);
});

test("family and parent filters count every merge target", async () => {
  const { parseFilterQuery, matchesFilter, buildFilterContext } = await import("../src/utils/filterUtils.js");
  const els = [...SPANS.slice(0, 3), { ...SPANS[3], mergeParents: ["a", "b"] }];
  const context = buildFilterContext(els);
  const run = (q) => els.filter((el) => matchesFilter(el, parseFilterQuery(q), null, context)).map((el) => el.id);
  assert.deepStrictEqual(run("family:a").sort(), ["a", "x"]);
  assert.deepStrictEqual(run("family:b").sort(), ["b", "x"]);
  assert.deepStrictEqual(run('parent:"kingdom b"'), ["x"]);
});
