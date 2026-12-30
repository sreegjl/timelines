const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../src/utils/connections.js");

async function arrowBetween(from, to) {
  const { buildConnectionArrows } = await load();
  return buildConnectionArrows([{ fromId: "from", toId: "to", reversed: false }], new Map([["from", from], ["to", to]]))[0];
}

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
    // only events connect
    { id: "s", type: "span", start: 1960, end: 1965, connections: ["fitted", "s2"] },
    { id: "s2", type: "span", start: 1970, end: 1975 },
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

test("a plain line has no head and meets both bars", async () => {
  const { buildConnectionArrows } = await load();
  const boxes = new Map([
    ["t1", { left: 0, width: 100, top: 10, height: 20 }],
    ["t2", { left: 130, width: 40, top: 10, height: 20 }],
  ]);
  const [line] = buildConnectionArrows([{ fromId: "t1", toId: "t2", reversed: false, plain: true }], boxes);
  assert.ok(line.plain);
  assert.ok(line.d.startsWith("M 100 20 ") && line.d.endsWith(" L 130 20"), line.d);
});

test("a span line between rows runs straight, takes one 45 degree diagonal, then runs straight", async () => {
  const { buildConnectionArrows } = await load();
  const boxes = new Map([
    ["a", { left: 0, width: 100, top: 40, height: 20 }],
    ["b", { left: 200, width: 100, top: 0, height: 20 }],
  ]);
  const [line] = buildConnectionArrows([{ fromId: "a", toId: "b", reversed: false, plain: true }], boxes);
  const corners = [...line.d.matchAll(/Q ([\d.-]+) ([\d.-]+)/g)].map((m) => ({ x: +m[1], y: +m[2] }));
  assert.strictEqual(corners.length, 2);
  assert.strictEqual(corners[0].y, 50);
  assert.strictEqual(corners[1].y, 10);
  assert.strictEqual(corners[1].x - corners[0].x, 40);
});

test("the diagonal moves along so it doesn't cross another box", async () => {
  const { buildConnectionArrows } = await load();
  // the target's row is taken by a box most of the way, so the line drops down after it
  const boxes = new Map([
    ["dill", { left: 0, width: 100, top: 0, height: 20 }],
    ["plum", { left: 100, width: 260, top: 30, height: 20 }],
    ["hat", { left: 400, width: 60, top: 30, height: 20 }],
  ]);
  const [line] = buildConnectionArrows([{ fromId: "dill", toId: "hat", reversed: false, plain: true }], boxes);
  const corners = [...line.d.matchAll(/Q ([\d.-]+) ([\d.-]+)/g)].map((m) => +m[1]);
  assert.ok(corners[1] >= 360, line.d);
});

test("curved connections draw a bezier between the same ends", async () => {
  const { buildConnectionArrows } = await load();
  const boxes = new Map([
    ["a", { left: 0, width: 100, top: 40, height: 20 }],
    ["b", { left: 200, width: 100, top: 0, height: 20 }],
  ]);
  const pair = [{ fromId: "a", toId: "b", reversed: false }];
  const [track] = buildConnectionArrows(pair, boxes);
  const [curve] = buildConnectionArrows(pair, boxes, { curved: true });
  assert.ok(!track.d.includes(" C ") && curve.d.includes(" C "), curve.d);
  assert.deepStrictEqual([curve.start, curve.tip], [track.start, track.tip]);
});

test("connection paths go side to side when apart", async () => {
  const side = await arrowBetween({ left: 0, width: 100, top: 0, height: 20 }, { left: 200, width: 100, top: 40, height: 20 });
  assert.deepStrictEqual([side.start, side.tip, side.angle], [{ x: 100, y: 10 }, { x: 199, y: 50 }, 0]);
});

test("overlapping boxes with room between them get a straight arrow through the overlap", async () => {
  // a span two rows above, starting before the source ends
  const up = await arrowBetween({ left: 120, width: 120, top: 270, height: 20 }, { left: 220, width: 400, top: 222, height: 20 });
  assert.deepStrictEqual([up.start, up.tip, up.angle], [{ x: 234, y: 270 }, { x: 234, y: 243 }, -90]);
  // steps off an event stem
  const stem = await arrowBetween({ left: 0, width: 100, top: 300, height: 20, stem: "bottom" }, { left: 0, width: 100, top: 100, height: 20, stem: "bottom" });
  assert.strictEqual(stem.start.x, 94);
  const onStem = await arrowBetween({ left: 0, width: 100, top: 300, height: 20 }, { left: 0, width: 180, top: 100, height: 20, stem: "bottom" });
  assert.strictEqual(onStem.start.x, 76);
});

test("rows too close for a straight arrow get a hook out of the right side", async () => {
  // the screenshot case: boxes 6px apart, the later one shifted right
  const events = await arrowBetween({ left: 80, width: 530, top: 236, height: 100, stem: "bottom" }, { left: 305, width: 535, top: 130, height: 100, stem: "bottom" });
  assert.deepStrictEqual([events.start, events.tip, events.angle], [{ x: 610, y: 261 }, { x: 634, y: 231 }, -90]);
  // neighbouring span rows, 4px apart
  const spans = await arrowBetween({ left: 220, width: 400, top: 222, height: 20 }, { left: 440, width: 360, top: 246, height: 20 });
  assert.deepStrictEqual([spans.start, spans.tip, spans.angle], [{ x: 620, y: 235 }, { x: 644, y: 245 }, 90]);
  // little room past the source: a shorter hook
  const short = await arrowBetween({ left: 110, width: 180, top: 222, height: 20 }, { left: 209, width: 108, top: 246, height: 20 });
  assert.deepStrictEqual(short.tip, { x: 309, y: 245 });
});

test("a narrow overlap still gets a straight arrow", async () => {
  const path = await arrowBetween({ left: 65, width: 54, top: 270, height: 20 }, { left: 110, width: 180, top: 222, height: 20 });
  assert.deepStrictEqual([path.start, path.tip], [{ x: 114.5, y: 270 }, { x: 114.5, y: 243 }]);
});

test("a later box ending first on the next row is entered from its left side", async () => {
  const path = await arrowBetween({ left: 0, width: 300, top: 222, height: 20 }, { left: 100, width: 100, top: 246, height: 20 });
  assert.deepStrictEqual([path.start, path.tip, path.angle], [{ x: 86, y: 242 }, { x: 99, y: 256 }, 0]);
});

test("spans on the same row stay side to side even with a small gap", async () => {
  const path = await arrowBetween({ left: 0, width: 100, top: 0, height: 20 }, { left: 105, width: 50, top: 0, height: 20 });
  assert.deepStrictEqual([path.tip, path.angle], [{ x: 104, y: 10 }, 0]);
});

test("dashes are fitted to end on a whole dash", async () => {
  const { fitDashLength } = await load();
  assert.strictEqual(fitDashLength(100), 104);
  assert.strictEqual(fitDashLength(1), 5);
});

test("boxes stacked almost exactly on close rows loop round into the target's right side", async () => {
  const path = await arrowBetween({ left: 280, width: 168, top: 511, height: 31 }, { left: 292, width: 168, top: 471, height: 31 });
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

test("redirectPairs points connections at the bar their event is collapsed into", async () => {
  const { redirectPairs } = await load();
  const pairs = [
    { fromId: "a", toId: "x", reversed: false },
    { fromId: "b", toId: "x", reversed: false },
    { fromId: "a", toId: "b", reversed: false },
    { fromId: "x", toId: "y", reversed: true },
  ];
  assert.deepStrictEqual(redirectPairs(pairs, new Map([["a", "bar"], ["b", "bar"]])), [
    { fromId: "bar", toId: "x", reversed: false },
    { fromId: "x", toId: "y", reversed: true },
  ]);
});
