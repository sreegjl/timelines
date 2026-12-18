const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../src/utils/connections.js");

test("withConnections drops duplicates, self links and an empty list", async () => {
  const { withConnections, withoutConnections, getConnections } = await load();
  assert.deepStrictEqual(withConnections({ id: "x" }, ["a", "b", "a", "x"]), { id: "x", connections: ["a", "b"] });
  assert.deepStrictEqual(withConnections({ id: "x", connections: ["a"] }, []), { id: "x" });
  assert.deepStrictEqual(withoutConnections({ id: "x", connections: ["a", "b"] }, new Set(["a"])), { id: "x", connections: ["b"] });
  const untouched = { id: "x", connections: ["a"] };
  assert.strictEqual(withoutConnections(untouched, new Set(["z"])), untouched);
  assert.deepStrictEqual(getConnections({}), []);
});

test("pairs are ordered in time and flag arrows that point back in time, once per pair", async () => {
  const { buildConnectionPairs } = await load();
  const els = [
    { id: "dropped", type: "event", date: 1968.8 },
    { id: "fitted", type: "event", date: 1968.9 },
    { id: "explosion", type: "event", date: 1970.3, connections: ["dropped", "fitted"] },
    // listed from both sides: still one arrow, pointing the way the first holder lists it
    { id: "early", type: "event", date: 1960, connections: ["fitted"] },
    // other types, or a mix of types, never connect
    { id: "s", type: "span", start: 1960, end: 1965, connections: ["fitted"] },
    { id: "era", type: "era", start: 0, end: 1, connections: ["fitted"] },
  ];
  els[1].connections = ["early", "s"];
  assert.deepStrictEqual(buildConnectionPairs(els), [
    { fromId: "early", toId: "fitted", reversed: true },
    { fromId: "dropped", toId: "explosion", reversed: true },
    { fromId: "fitted", toId: "explosion", reversed: true },
  ]);
  assert.deepStrictEqual(buildConnectionPairs([els[0], { ...els[1], connections: ["explosion"] }, { ...els[2], connections: [] }]), [
    { fromId: "fitted", toId: "explosion", reversed: false },
  ]);
});

test("an arrow pointing back in time is the same line with the head at the other end", async () => {
  const { buildConnectionArrows } = await load();
  const boxes = new Map([
    ["a", { left: 0, width: 100, top: 0, height: 40 }],
    ["b", { left: 300, width: 100, top: 150, height: 40 }],
  ]);
  const [forward] = buildConnectionArrows([{ fromId: "a", toId: "b", reversed: false }], boxes);
  const [back] = buildConnectionArrows([{ fromId: "a", toId: "b", reversed: true }], boxes);
  assert.deepStrictEqual([back.fromId, back.toId], ["b", "a"]);
  assert.deepStrictEqual(back.tip, { x: 101, y: 20 });
  assert.deepStrictEqual(back.start, { x: 300, y: 170 });
  assert.strictEqual(Math.abs(back.angle), 180);
  assert.deepStrictEqual(forward.tip, { x: 299, y: 170 });
});

test("a span follows the connected span that ends closest before it", async () => {
  const { buildSpanFollowLinks } = await load();
  const spans = [
    { id: "t1", type: "span", start: 1966, end: 1977 },
    { id: "t2", type: "span", start: 1980, end: 1984, connections: ["t1"] },
    { id: "t0", type: "span", start: 1950, end: 1960, connections: ["t2"] },
    // overlaps t2, so it gets an arrow but no shared row
    { id: "o", type: "span", start: 1982, end: 1990, connections: ["t2"] },
  ];
  assert.deepStrictEqual(buildSpanFollowLinks(spans), { t2: "t1" });
});

test("each span is followed by at most one span", async () => {
  const { buildSpanFollowLinks } = await load();
  const spans = [
    { id: "a", type: "span", start: 0, end: 10 },
    { id: "b", type: "span", start: 12, end: 20, connections: ["a"] },
    { id: "c", type: "span", start: 15, end: 30, connections: ["a"] },
    { id: "d", type: "span", start: 40, end: 50, connections: ["b", "c"] },
  ];
  assert.deepStrictEqual(buildSpanFollowLinks(spans), { b: "a", d: "c" });
});

test("connection paths go side to side when apart", async () => {
  const { connectionPath } = await load();
  const side = connectionPath({ left: 0, width: 100, top: 0, height: 20 }, { left: 200, width: 100, top: 40, height: 20 });
  assert.deepStrictEqual([side.start, side.tip, side.angle], [{ x: 100, y: 10 }, { x: 199, y: 50 }, 0]);
});

test("overlapping boxes with room between them get a straight arrow through the overlap", async () => {
  const { connectionPath } = await load();
  // a span two rows above, starting before the source ends
  const up = connectionPath({ left: 120, width: 120, top: 270, height: 20 }, { left: 220, width: 400, top: 222, height: 20 });
  assert.deepStrictEqual([up.start, up.tip, up.angle], [{ x: 234, y: 270 }, { x: 234, y: 243 }, -90]);
  // steps off an event stem
  const stem = connectionPath({ left: 0, width: 100, top: 300, height: 20, stem: "bottom" }, { left: 0, width: 100, top: 100, height: 20, stem: "bottom" });
  assert.strictEqual(stem.start.x, 94);
  const onStem = connectionPath({ left: 0, width: 100, top: 300, height: 20 }, { left: 0, width: 180, top: 100, height: 20, stem: "bottom" });
  assert.strictEqual(onStem.start.x, 76);
});

test("rows too close for a straight arrow get a hook out of the right side", async () => {
  const { connectionPath } = await load();
  // the screenshot case: boxes 6px apart, the later one shifted right
  const events = connectionPath({ left: 80, width: 530, top: 236, height: 100, stem: "bottom" }, { left: 305, width: 535, top: 130, height: 100, stem: "bottom" });
  assert.deepStrictEqual([events.start, events.tip, events.angle], [{ x: 610, y: 261 }, { x: 634, y: 231 }, -90]);
  // neighbouring span rows, 4px apart
  const spans = connectionPath({ left: 220, width: 400, top: 222, height: 20 }, { left: 440, width: 360, top: 246, height: 20 });
  assert.deepStrictEqual([spans.start, spans.tip, spans.angle], [{ x: 620, y: 235 }, { x: 644, y: 245 }, 90]);
  // little room past the source: a shorter hook
  const short = connectionPath({ left: 110, width: 180, top: 222, height: 20 }, { left: 209, width: 108, top: 246, height: 20 });
  assert.deepStrictEqual(short.tip, { x: 309, y: 245 });
});

test("a narrow overlap still gets a straight arrow", async () => {
  const { connectionPath } = await load();
  const path = connectionPath({ left: 65, width: 54, top: 270, height: 20 }, { left: 110, width: 180, top: 222, height: 20 });
  assert.deepStrictEqual([path.start, path.tip], [{ x: 114.5, y: 270 }, { x: 114.5, y: 243 }]);
});

test("a later box ending first on the next row is entered from its left side", async () => {
  const { connectionPath } = await load();
  const path = connectionPath({ left: 0, width: 300, top: 222, height: 20 }, { left: 100, width: 100, top: 246, height: 20 });
  assert.deepStrictEqual([path.start, path.tip, path.angle], [{ x: 86, y: 242 }, { x: 99, y: 256 }, 0]);
});

test("spans on the same row stay side to side even with a small gap", async () => {
  const { connectionPath } = await load();
  const path = connectionPath({ left: 0, width: 100, top: 0, height: 20 }, { left: 105, width: 50, top: 0, height: 20 });
  assert.deepStrictEqual([path.tip, path.angle], [{ x: 104, y: 10 }, 0]);
});

test("dashes are fitted to end on a whole dash", async () => {
  const { fitDashLength } = await load();
  assert.strictEqual(fitDashLength(100), 104);
  assert.strictEqual(fitDashLength(1), 5);
});

test("boxes stacked almost exactly on close rows loop round into the target's right side", async () => {
  const { connectionPath } = await load();
  const path = connectionPath({ left: 280, width: 168, top: 511, height: 31 }, { left: 292, width: 168, top: 471, height: 31 });
  assert.deepStrictEqual([path.start, path.tip, path.angle], [{ x: 448, y: 526.5 }, { x: 461, y: 486.5 }, 180]);
});

test("arrows along a row are straight, each at its own height", async () => {
  const { buildConnectionArrows } = await load();
  // transistor -> walkabout passes the battery; battery -> walkabout runs alongside it
  const boxes = new Map([
    ["transistor", { left: 0, width: 100, top: 100, height: 40, stem: "bottom" }],
    ["battery", { left: 200, width: 100, top: 100, height: 40, stem: "bottom" }],
    ["walkabout", { left: 400, width: 100, top: 100, height: 40, stem: "bottom" }],
  ]);
  const arrows = buildConnectionArrows([{ fromId: "transistor", toId: "walkabout" }, { fromId: "battery", toId: "walkabout" }], boxes);
  for (const arrow of arrows) assert.strictEqual(arrow.start.y, arrow.tip.y);
  assert.notStrictEqual(arrows[0].tip.y, arrows[1].tip.y);
});

test("curved arrows into one edge keep the order of where they come from", async () => {
  const { buildConnectionArrows } = await load();
  const boxes = new Map([
    ["high", { left: 0, width: 100, top: 0, height: 40 }],
    ["low", { left: 0, width: 100, top: 300, height: 40 }],
    ["target", { left: 300, width: 100, top: 150, height: 40 }],
  ]);
  const [fromHigh, fromLow] = buildConnectionArrows([{ fromId: "high", toId: "target" }, { fromId: "low", toId: "target" }], boxes);
  assert.ok(fromHigh.tip.y < fromLow.tip.y);
});
