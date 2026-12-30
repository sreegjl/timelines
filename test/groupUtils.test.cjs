const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../src/utils/groupUtils.js");
const group = (id, stack, extra = {}) => ({ id, title: id, order: 10 - stack, stack, ...extra });
const GROUPS = [
  group("wwii", 5, { layout: "fit" }),
  group("china", 4, { parentId: "wwii" }),
  group("hebei", 3, { parentId: "china" }),
  group("europe", 2, { parentId: "wwii" }),
  group("main", 1),
  group("notes", 0, { belowLine: true }),
];
const order = (groups, resolveGroups) => resolveGroups(groups).map((g) => `${"-".repeat(g.depth)}${g.id}`);

test("resolveGroups orders parents before children and fills in what they inherit", async () => {
  const { resolveGroups } = await load();
  assert.deepStrictEqual(order(GROUPS, resolveGroups), ["wwii", "-china", "--hebei", "-europe", "main", "notes"]);
  const byId = Object.fromEntries(resolveGroups(GROUPS.map((g) => (g.id === "wwii" ? { ...g, visible: false } : g))).map((g) => [g.id, g]));
  assert.strictEqual(byId.main.layout, "band");
  assert.strictEqual(byId.hebei.layout, "fit");
  assert.strictEqual(byId.hebei.path, "wwii / china / hebei");
  assert.strictEqual(byId.hebei.isParentHidden, true);
  assert.strictEqual(byId.main.isParentHidden, false);
});

test("missing parents and loops leave groups at the top level instead of dropping them", async () => {
  const { resolveGroups } = await load();
  const broken = [group("a", 2, { parentId: "b" }), group("b", 1, { parentId: "a" }), group("c", 0, { parentId: "gone" }), group("d", 0, { parentId: "d" })];
  assert.deepStrictEqual(order(broken, resolveGroups).sort(), ["-a", "b", "c", "d"].sort());
});

test("getHiddenGroupIds hides everything inside a hidden group", async () => {
  const { getHiddenGroupIds } = await load();
  const hidden = getHiddenGroupIds(GROUPS.map((g) => (g.id === "china" ? { ...g, visible: false } : g)));
  assert.deepStrictEqual([...hidden].sort(), ["china", "hebei"]);
  assert.strictEqual(getHiddenGroupIds(undefined).size, 0);
});

test("findGroupByName tells repeated titles apart by path", async () => {
  const { findGroupByName } = await load();
  const groups = [group("a", 3, { title: "China" }), group("b", 2, { title: "Japan" }), group("a1", 1, { title: "Economy", parentId: "a" }), group("b1", 0, { title: "Economy", parentId: "b" })];
  assert.strictEqual(findGroupByName(groups, "japan / economy").id, "b1");
  assert.strictEqual(findGroupByName(groups, "Economy").id, "a1");
  assert.strictEqual(findGroupByName(groups, "Korea"), undefined);
});

test("moveGroup takes the subtree along and changes parent", async () => {
  const { moveGroup, resolveGroups } = await load();
  assert.deepStrictEqual(order(moveGroup(GROUPS, "china", "main", "after"), resolveGroups), ["wwii", "-europe", "main", "china", "-hebei", "notes"]);
  assert.deepStrictEqual(order(moveGroup(GROUPS, "main", "wwii", "inside"), resolveGroups), ["wwii", "-main", "-china", "--hebei", "-europe", "notes"]);
  assert.deepStrictEqual(order(moveGroup(GROUPS, "main", "china", "after"), resolveGroups), ["wwii", "-china", "--hebei", "-main", "-europe", "notes"]);
  assert.deepStrictEqual(order(moveGroup(GROUPS, "europe", "china", "before"), resolveGroups), ["wwii", "-europe", "-china", "--hebei", "main", "notes"]);
});

test("moveGroup refuses to put a group inside itself", async () => {
  const { moveGroup } = await load();
  assert.strictEqual(moveGroup(GROUPS, "wwii", "hebei", "inside"), GROUPS);
  assert.strictEqual(moveGroup(GROUPS, "wwii", "wwii", "after"), GROUPS);
});

test("groups moved below the line take their children with them", async () => {
  const { moveGroup, moveGroupAcrossLine, resolveGroups } = await load();
  const moved = moveGroup(GROUPS, "wwii", "notes", "after");
  assert.deepStrictEqual(moved.filter((g) => g.belowLine).map((g) => g.id), ["wwii", "china", "hebei", "europe", "notes"]);
  assert.deepStrictEqual(order(moveGroupAcrossLine(GROUPS, "china"), resolveGroups), ["wwii", "-europe", "main", "china", "-hebei", "notes"]);
  assert.strictEqual(moveGroupAcrossLine(GROUPS, "china").find((g) => g.id === "hebei").belowLine, true);
  assert.strictEqual(moveGroupAcrossLine(GROUPS, "notes").find((g) => g.id === "notes").belowLine, false);
});

test("removeGroup moves children and elements up to the parent", async () => {
  const { removeGroup, resolveGroups } = await load();
  const nested = removeGroup(GROUPS, "china");
  assert.strictEqual(nested.elementsGroupId, "wwii");
  assert.deepStrictEqual(order(nested.groups, resolveGroups), ["wwii", "-hebei", "-europe", "main", "notes"]);
  const top = removeGroup(GROUPS, "wwii");
  assert.deepStrictEqual(order(top.groups, resolveGroups), ["china", "-hebei", "europe", "main", "notes"]);
  assert.strictEqual(top.groups.find((g) => g.id === "china").layout, "fit");
  assert.strictEqual("parentId" in top.groups.find((g) => g.id === "china"), false);
});

test("packOutward only stacks boxes that share a horizontal range", async () => {
  const { packOutward } = await load();
  const options = { gap: 10, sideGap: 5 };
  const box = (left, right, height = 20) => ({ left, right, height });
  assert.deepStrictEqual(packOutward([box(0, 100), box(200, 300), box(50, 250)], options), [0, 0, 30]);
  assert.deepStrictEqual(packOutward([box(0, 100), box(103, 200)], options), [0, 30]);
  const band = box(-Infinity, Infinity);
  assert.deepStrictEqual(packOutward([box(0, 10), band, box(500, 510), band], options), [0, 30, 60, 90]);
  assert.deepStrictEqual(packOutward([box(0, 10), box(90, 99)], { ...options, obstacles: [{ left: 0, right: 50, far: 40 }] }), [50, 0]);
  assert.deepStrictEqual(packOutward([band, { ...box(0, 10), gap: 15 }, band, band], options), [0, 35, 70, 100]);
});

test("a custom range survives nesting and unnesting", async () => {
  const { moveGroup, removeGroup, resolveGroups } = await load();
  const range = { start: { value: 1939 }, end: { value: 1945 } };
  const groups = [
    { id: "europe", title: "Europe", stack: 1, order: 0, layout: "range", range },
    { id: "war", title: "War", stack: 0, order: 1 },
  ];
  const nested = moveGroup(groups, "europe", "war", "inside");
  assert.deepStrictEqual(resolveGroups(nested).map(({ id, layout }) => [id, layout]), [["war", "band"], ["europe", "range"]]);
  const europe = removeGroup(nested, "war").groups[0];
  assert.strictEqual(europe.layout, "range");
  assert.deepStrictEqual(europe.range, range);
});

test("getElementsRange and countOutsideRange read events and spans", async () => {
  const { getElementsRange, countOutsideRange } = await load();
  const elements = [
    { type: "span", start: 1941, end: 1946 },
    { type: "event", date: 1939.5, dateLabel: "1939-07" },
    { type: "event", date: 1944 },
  ];
  assert.deepStrictEqual(getElementsRange(elements), { start: { value: 1939.5, label: "1939-07" }, end: { value: 1946 } });
  assert.strictEqual(getElementsRange([]), undefined);
  assert.strictEqual(countOutsideRange(elements, { start: { value: 1940 }, end: { value: 1945 } }), 2);
  assert.strictEqual(countOutsideRange(elements, { start: { value: 1940 } }), 1);
  assert.strictEqual(countOutsideRange(elements, undefined), 0);
});

test("collapsing keeps other settings, and needs a band to collapse into", async () => {
  const { getCollapsedAncestors, isCollapsedGroup, setGroupsCollapsed } = await load();
  const groups = [
    { id: "europe", title: "Europe" },
    { id: "france", title: "France", parentId: "europe" },
    { id: "paris", title: "Paris", parentId: "france" },
  ];
  const collapsed = setGroupsCollapsed(groups, ["europe", "paris"], true);
  assert.deepStrictEqual(collapsed.map(isCollapsedGroup), [true, false, true]);
  assert.deepStrictEqual(getCollapsedAncestors(collapsed, "paris"), ["europe"]);
  assert.deepStrictEqual(getCollapsedAncestors(collapsed, "paris", { includeSelf: true }), ["europe", "paris"]);
  assert.deepStrictEqual(setGroupsCollapsed(collapsed, ["europe", "paris"], false), groups);
  assert.strictEqual(isCollapsedGroup({ collapsed: true, hideBand: true }), false);
});
