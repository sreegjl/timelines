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

test("span parents keep the first one as parent or extendFrom", async () => {
  const { getSpanParents, withSpanParents } = await import("../src/utils/spanLinks.js");
  assert.deepStrictEqual(getSpanParents({ parent: "a" }), ["a"]);
  assert.deepStrictEqual(getSpanParents({ extendFrom: "a", extraParents: ["b", "a"] }), ["a", "b"]);
  assert.deepStrictEqual(withSpanParents({ id: "x", parent: "a" }, ["a", "b", "x", "b"]), { id: "x", parent: "a", extraParents: ["b"] });
  assert.deepStrictEqual(withSpanParents({ id: "x", extendFrom: "a" }, ["a", "b"]), { id: "x", extendFrom: "a", extraParents: ["b"] });
  assert.deepStrictEqual(withSpanParents({ id: "x", parent: "a", extraParents: ["b"] }, []), { id: "x" });
});

test("removing the first parent promotes the next one", async () => {
  const { withoutSpanParents } = await import("../src/utils/spanLinks.js");
  assert.deepStrictEqual(withoutSpanParents({ id: "x", extendFrom: "a", extraParents: ["b", "c"] }, new Set(["a"])), { id: "x", parent: "b", extraParents: ["c"] });
  assert.deepStrictEqual(withoutSpanParents({ id: "x", parent: "a", extraParents: ["b"] }, new Set(["b"])), { id: "x", parent: "a" });
  const untouched = { id: "x", parent: "a", extraParents: ["b"] };
  assert.strictEqual(withoutSpanParents(untouched, new Set(["z"])), untouched);
});

test("a parent loop is broken instead of followed forever", async () => {
  const { buildParentMap } = await import("../src/utils/spanLinks.js");
  assert.deepStrictEqual([...buildParentMap([["a", "b"], ["b", "c"], ["c", "a"]])], [["a", "b"], ["b", "c"]]);
  assert.deepStrictEqual([...buildParentMap([["a", "a"]])], []);
});

test("parent column takes several comma-separated titles", async () => {
  const { applyFieldValue } = await import("../src/utils/elementFields.js");
  const opts = { elements: SPANS };
  const both = applyFieldValue(SPANS[3], "parent", "Kingdom A, Kingdom B", opts);
  assert.deepStrictEqual([both.parent, both.extraParents], ["a", ["b"]]);
  assert.strictEqual(applyFieldValue(both, "parent", "Kingdom A, Kingdom B", opts), null);
  assert.strictEqual(applyFieldValue(both, "parent", "Kingdom A, Nowhere", opts), null);
  const extended = applyFieldValue({ ...SPANS[3], extendFrom: "a" }, "parent", "Kingdom B, Kingdom A", opts);
  assert.deepStrictEqual([extended.extendFrom, extended.parent, extended.extraParents], ["b", undefined, ["a"]]);
  const cleared = applyFieldValue(both, "parent", "", opts);
  assert.strictEqual("parent" in cleared || "extraParents" in cleared, false);
});

test("filters and lineage routes include extra parents", async () => {
  const { parseFilterQuery, matchesFilter, buildFilterContext } = await import("../src/utils/filterUtils.js");
  const { buildRoutes } = await import("../src/utils/mapRoutes.js");
  const els = [...SPANS.slice(0, 2), { ...SPANS[3], parent: "a", extraParents: ["b"] }].map((el, i) => ({ ...el, lat: i, lng: i }));
  const context = buildFilterContext(els);
  const run = (q) => els.filter((el) => matchesFilter(el, parseFilterQuery(q), null, context)).map((el) => el.id);
  assert.deepStrictEqual(run("family:b").sort(), ["b", "x"]);
  assert.deepStrictEqual(run('parent:"kingdom b"'), ["x"]);
  assert.deepStrictEqual(buildRoutes(els, "lineage").map((r) => r.id).sort(), ["lineage:a>x", "lineage:b>x"]);
});
