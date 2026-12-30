// A connection points from the event that stores it to the event it lists. Spans don't connect:
// branch and extend relations already link them.

export const canConnect = (a, b) => !!a && !!b && a !== b && a.type === "event" && b.type === "event";

export function getConnections(el) {
  return Array.isArray(el?.connections) ? el.connections.filter(Boolean) : [];
}

export function withConnections(el, ids) {
  const { connections: _current, ...rest } = el;
  const unique = [...new Set(ids.filter((id) => id && id !== el.id))];
  return unique.length > 0 ? { ...rest, connections: unique } : rest;
}

export function withoutConnections(el, removeIds) {
  const current = getConnections(el);
  const next = current.filter((id) => !removeIds.has(id));
  return next.length === current.length ? el : withConnections(el, next);
}

const startOf = (el) => (el.type === "event" ? el.date : el.start);

// One { fromId, toId, reversed } per connected pair, even when both elements list each other.
// fromId is the earlier element and toId the later one; `reversed` means the arrow points back in time.
export function buildConnectionPairs(elements) {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const seen = new Set();
  const pairs = [];
  for (const holder of elements) {
    for (const otherId of getConnections(holder)) {
      const other = byId.get(otherId);
      if (!canConnect(holder, other)) continue;
      const key = [holder.id, other.id].sort().join("\n");
      if (seen.has(key)) continue;
      seen.add(key);
      const holderFirst = startOf(holder) < startOf(other);
      pairs.push(holderFirst ? { fromId: holder.id, toId: other.id, reversed: false } : { fromId: other.id, toId: holder.id, reversed: true });
    }
  }
  return pairs;
}

// Points pairs at the box standing in for each element, dropping those with nothing left to connect
export function redirectPairs(pairs, standInOf) {
  const seen = new Set();
  return pairs.flatMap((pair) => {
    const fromId = standInOf.get(pair.fromId) ?? pair.fromId;
    const toId = standInOf.get(pair.toId) ?? pair.toId;
    const key = `${fromId}\n${toId}\n${pair.reversed}`;
    if (fromId === toId || seen.has(key)) return [];
    seen.add(key);
    return [{ ...pair, fromId, toId }];
  });
}

export const ARROW_HEAD_LENGTH = 7;
const TIP_GAP = 1;
// Shortest straight run at each end of a line, when there is room for it
const LEAD = 10;
const DASH = 5;
const DASH_GAP = 4;

// pathLength that makes the dashes start and end on a whole dash instead of a stray stub
export function fitDashLength(length) {
  const count = Math.max(1, Math.round((length + DASH_GAP) / (DASH + DASH_GAP)));
  return count * (DASH + DASH_GAP) - DASH_GAP;
}

// x for leaving or entering a box through its top or bottom edge: the middle, unless an event stem is there
const edgeX = (box, edge) => box.left + box.width * (box.stem === edge ? 0.75 : 0.5);

// Path from one box to another, in order of preference:
//  - side to side, when they are apart horizontally or on the same row;
//  - straight up or down where the two boxes overlap horizontally, when there is room between them;
//  - a short hook out of the source's right side into the target's top or bottom, when the rows are
//    too close for that and the target reaches further right (stacked events always do);
//  - up or down out of the source, then into the target's left side;
//  - top to bottom otherwise.
// Returns where it leaves and enters (point, direction and which edge of each box).
export function routeConnection(from, to) {
  const MIN_GAP = 24;
  const fromRight = from.left + from.width;
  const toRight = to.left + to.width;
  const fromMidY = from.top + from.height / 2;
  const toMidY = to.top + to.height / 2;
  const sameRow = to.top < from.top + from.height && from.top < to.top + to.height;
  const goingUp = toMidY < fromMidY;
  const vertical = { x: 0, y: goingUp ? -1 : 1 };
  const right = { x: 1, y: 0 };
  const exitEdge = goingUp ? "top" : "bottom";
  const entryEdge = goingUp ? "bottom" : "top";
  const exitY = goingUp ? from.top : from.top + from.height;
  const entryY = goingUp ? to.top + to.height + TIP_GAP : to.top - TIP_GAP;
  const verticalGap = (entryY - exitY) * vertical.y;
  const nearFromStem = (x) => from.stem === exitEdge && Math.abs(x - (from.left + from.width / 2)) < 10;
  const nearToStem = (x) => to.stem === entryEdge && Math.abs(x - (to.left + to.width / 2)) < 10;

  let route = null;
  if (to.left - fromRight >= MIN_GAP || (sameRow && to.left >= fromRight)) {
    route = { start: { x: fromRight, y: fromMidY }, startDir: right, tip: { x: to.left - TIP_GAP, y: toMidY }, dir: right, startEdge: "right", endEdge: "left" };
  }

  const overlapStart = Math.max(from.left, to.left);
  const overlapEnd = Math.min(fromRight, toRight);
  if (!route && overlapEnd - overlapStart >= 2 && verticalGap >= ARROW_HEAD_LENGTH + 7) {
    const inset = Math.min(6, (overlapEnd - overlapStart) / 2);
    // as far right as the overlap allows, stepping left past any stem
    for (let x = overlapEnd - inset; x >= overlapStart + inset; x -= 6) {
      if (nearFromStem(x) || nearToStem(x)) continue;
      route = { start: { x, y: exitY }, startDir: vertical, tip: { x, y: entryY }, dir: vertical, startEdge: exitEdge, endEdge: entryEdge };
      break;
    }
  }

  // Off the middle of the side, toward the target, so it doesn't share a start with a same-row arrow
  const hookShift = Math.max(0, Math.min(from.height / 4, Math.abs(entryY - fromMidY) - (ARROW_HEAD_LENGTH + 3)));
  const hookStart = { x: fromRight, y: fromMidY + vertical.y * hookShift };
  const hookRoom = toRight - fromRight;
  if (!route && hookRoom >= 18 && Math.abs(entryY - hookStart.y) >= ARROW_HEAD_LENGTH + 3) {
    let x = fromRight + Math.min(24, hookRoom - 8);
    if (nearToStem(x)) x = to.left + to.width / 2 + 12;
    if (x <= toRight - 4) route = { start: hookStart, startDir: right, tip: { x, y: entryY }, dir: vertical, startEdge: "right", endEdge: entryEdge };
  }

  if (!route && to.left - from.left >= 18 && Math.abs(toMidY - exitY) >= 10) {
    const x = Math.max(from.left + 4, to.left - 14);
    if (!nearFromStem(x)) route = { start: { x, y: exitY }, startDir: vertical, tip: { x: to.left - TIP_GAP, y: toMidY }, dir: right, startEdge: exitEdge, endEdge: "left" };
  }

  if (route) return route;
  if (verticalGap >= ARROW_HEAD_LENGTH + 7) {
    return { start: { x: edgeX(from, exitEdge), y: exitY }, startDir: vertical, tip: { x: edgeX(to, entryEdge), y: entryY }, dir: vertical, startEdge: exitEdge, endEdge: entryEdge };
  }
  // Rows too close and the boxes stacked almost exactly: loop out of the source's right side and
  // back into the target's right side
  return { start: { x: fromRight, y: fromMidY }, startDir: right, tip: { x: toRight + TIP_GAP, y: toMidY }, dir: { x: -1, y: 0 }, startEdge: "right", endEdge: "right" };
}

const CORNER = 4;

function roundedPolyline(points) {
  let d = `M ${points[0].x} ${points[0].y}`;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const point = points[i];
    const inLength = Math.hypot(point.x - prev.x, point.y - prev.y);
    length += inLength;
    const next = points[i + 1];
    if (!next) {
      d += ` L ${point.x} ${point.y}`;
      continue;
    }
    const outLength = Math.hypot(next.x - point.x, next.y - point.y);
    const r = Math.min(CORNER, inLength / 2, outLength / 2);
    const a = { x: point.x - ((point.x - prev.x) / (inLength || 1)) * r, y: point.y - ((point.y - prev.y) / (inLength || 1)) * r };
    const b = { x: point.x + ((next.x - point.x) / (outLength || 1)) * r, y: point.y + ((next.y - point.y) / (outLength || 1)) * r };
    d += ` L ${a.x} ${a.y} Q ${point.x} ${point.y}, ${b.x} ${b.y}`;
  }
  return { d, length };
}

function segmentHitsBox(a, b, box) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges = [
    [-dx, a.x - box.left], [dx, box.left + box.width - a.x],
    [-dy, a.y - box.top], [dy, box.top + box.height - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q <= 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return false;
  }
  return true;
}

// Room kept between a diagonal and any box it passes. Straight runs only need to miss boxes,
// since rows sit closer together than this.
const CLEARANCE = 8;

const clearOf = (obstacles) => {
  const padded = obstacles.map((box) => ({
    left: box.left - CLEARANCE,
    top: box.top - CLEARANCE,
    width: box.width + 2 * CLEARANCE,
    height: box.height + 2 * CLEARANCE,
  }));
  return (points) => points.every((point, i) => {
    if (i === 0) return true;
    const prev = points[i - 1];
    const diagonal = Math.abs(point.x - prev.x) > 0.5 && Math.abs(point.y - prev.y) > 0.5;
    return !(diagonal ? padded : obstacles).some((box) => segmentHitsBox(prev, point, box));
  });
};

function outward(preferred, lo, hi, step = 4) {
  const values = [preferred];
  for (let k = step; preferred - k >= lo || preferred + k <= hi; k += step) {
    if (preferred - k >= lo) values.push(preferred - k);
    if (preferred + k <= hi) values.push(preferred + k);
  }
  return values;
}

// Lines run straight, take one diagonal to change course, then run straight again, like tracks on a
// circuit board. The diagonal sits in the middle unless that would cross another box.
function trackPoints(start, startDir, end, dir, obstacles = []) {
  const delta = { x: end.x - start.x, y: end.y - start.y };
  const isClear = clearOf(obstacles);
  const pick = (candidates) => candidates.find(isClear) ?? candidates[0];
  if (startDir.x === dir.x && startDir.y === dir.y) {
    const along = delta.x * dir.x + delta.y * dir.y;
    const across = { x: delta.x * Math.abs(dir.y), y: delta.y * Math.abs(dir.x) };
    const shift = Math.abs(across.x + across.y);
    if (shift < 0.5) return [start, end];
    // 45 degrees when there is room, steeper when the gap is short
    const run = Math.min(shift, Math.max(along - 2 * LEAD, along / 3));
    const slack = along - run;
    const margin = Math.min(LEAD, slack / 2);
    return pick(outward(slack / 2, margin, slack - margin).map((first) => {
      const p1 = { x: start.x + dir.x * first, y: start.y + dir.y * first };
      const p2 = { x: p1.x + dir.x * run + across.x, y: p1.y + dir.y * run + across.y };
      return [start, p1, p2, end];
    }));
  }
  if (startDir.x === -dir.x && startDir.y === -dir.y) {
    const out = Math.max(0, (end.x - start.x) * startDir.x) + 16;
    const sign = Math.sign(delta.y) || 1;
    const bend = Math.min(8, Math.abs(delta.y) / 2);
    const turnX = start.x + startDir.x * out;
    return [
      start,
      { x: turnX - startDir.x * bend, y: start.y },
      { x: turnX, y: start.y + sign * bend },
      { x: turnX, y: end.y - sign * bend },
      { x: turnX - startDir.x * bend, y: end.y },
      end,
    ];
  }
  const out = Math.abs(delta.x * startDir.x + delta.y * startDir.y);
  const inward = Math.abs(delta.x * dir.x + delta.y * dir.y);
  const most = Math.min(out, inward);
  return pick(outward(most / 2, Math.min(2, most), most).map((k) => {
    const p1 = { x: start.x + startDir.x * (out - k), y: start.y + startDir.y * (out - k) };
    const p2 = { x: p1.x + startDir.x * k + dir.x * k, y: p1.y + startDir.y * k + dir.y * k };
    return [start, p1, p2, end];
  }));
}

const bezierLength = (p0, p1, p2, p3) => {
  let length = 0;
  let prev = p0;
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    const point = {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    };
    length += Math.hypot(point.x - prev.x, point.y - prev.y);
    prev = point;
  }
  return length;
};

// The curved alternative to trackPoints, for timelines set to curved connections
function curvePath(start, startDir, end, dir) {
  const along = (end.x - start.x) * dir.x + (end.y - start.y) * dir.y;
  // Straight run at the end, so the curve is already aimed at the box when it gets there
  const lead = Math.min(LEAD, Math.max(0, along / 3));
  const curveEnd = { x: end.x - dir.x * lead, y: end.y - dir.y * lead };
  const delta = { x: curveEnd.x - start.x, y: curveEnd.y - start.y };
  let k1;
  let k2;
  if (startDir.x === dir.x && startDir.y === dir.y) {
    k1 = k2 = Math.max(12, Math.abs(delta.x * dir.x + delta.y * dir.y) / 2);
  } else if (startDir.x === -dir.x && startDir.y === -dir.y) {
    // a U-turn: bulge past whichever end sticks out further
    const bulge = 20 + Math.abs(delta.y) * 0.3;
    k1 = Math.max(0, curveEnd.x - start.x) * startDir.x + bulge;
    k2 = Math.max(0, start.x - curveEnd.x) * startDir.x + bulge;
  } else {
    k1 = 0.55 * Math.abs(delta.x * startDir.x + delta.y * startDir.y);
    k2 = 0.55 * Math.abs(delta.x * dir.x + delta.y * dir.y);
  }
  const c1 = { x: start.x + startDir.x * k1, y: start.y + startDir.y * k1 };
  const c2 = { x: curveEnd.x - dir.x * k2, y: curveEnd.y - dir.y * k2 };
  return {
    d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${curveEnd.x} ${curveEnd.y} L ${end.x} ${end.y}`,
    length: bezierLength(start, c1, c2, curveEnd) + lead,
  };
}

// An arrow's line stops where its head starts; the head is drawn at `tip` pointing along `angle`.
function pathFromRoute({ start, startDir, tip, dir }, { plain = false, obstacles = [], curved = false } = {}) {
  const angle = (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
  // The line runs 1px into the head so no seam shows between them
  const back = plain ? -TIP_GAP : ARROW_HEAD_LENGTH - 1;
  const end = { x: tip.x - dir.x * back, y: tip.y - dir.y * back };
  const path = curved ? curvePath(start, startDir, end, dir) : roundedPolyline(trackPoints(start, startDir, end, dir, obstacles));
  return { ...path, start, tip, angle };
}

// The same line drawn the other way: the head moves to the start, just outside the box it left.
const reverseRoute = ({ start, startDir, tip, dir }) => ({
  start: { x: tip.x + dir.x * TIP_GAP, y: tip.y + dir.y * TIP_GAP },
  startDir: { x: -dir.x, y: -dir.y },
  tip: { x: start.x + startDir.x * TIP_GAP, y: start.y + startDir.y * TIP_GAP },
  dir: { x: -startDir.x, y: -startDir.y },
});

const sideEdge = (edge) => edge === "left" || edge === "right";
const LANE_SPACING = 8;
const EDGE_PAD = 4;

// Slot positions along one edge, nearest the middle first, kept off `taken` positions.
function edgeSlots(lo, hi, centre, spacing, taken, count) {
  const slots = [];
  for (let k = 0; slots.length < count && (centre - k * spacing >= lo || centre + k * spacing <= hi); k++) {
    for (const pos of k === 0 ? [centre] : [centre - k * spacing, centre + k * spacing]) {
      if (pos < lo || pos > hi || slots.length >= count) continue;
      if (taken.some((t) => Math.abs(t - pos) < spacing - 1)) continue;
      slots.push(pos);
    }
  }
  return slots;
}

function slotEdges(arrows, includeEnd) {
  const edges = new Map();
  for (const arrow of arrows) {
    const { route } = arrow;
    for (const [end, id, edge, other] of [["start", arrow.fromId, route.startEdge, "tip"], ["tip", arrow.toId, route.endEdge, "start"]]) {
      if (!includeEnd(arrow, end)) continue;
      const key = `${id}\n${edge}`;
      if (!edges.has(key)) edges.set(key, { id, edge, ends: [] });
      edges.get(key).ends.push({ arrow, end, other });
    }
  }
  return edges;
}

const otherOrder = (axis) => (a, b) =>
  (a.arrow.route[a.other][axis] - b.arrow.route[b.other][axis]) ||
  (a.arrow.route[a.other].x - b.arrow.route[b.other].x) ||
  String(a.arrow.fromId + a.arrow.toId).localeCompare(String(b.arrow.fromId + b.arrow.toId));

// Arrows for every pair whose boxes are both known.
//  - Ends sharing an edge get their own slots, stacked in the order of where each arrow comes from
//    or goes to, so they don't cross on the way in.
//  - Side-to-side arrows between boxes that share some height are dead straight: they leave at the
//    height they arrive at. Two straight arrows that overlap never share a height.
export function buildConnectionArrows(pairs, boxes, { curved = false } = {}) {
  const arrows = [];
  for (const { fromId, toId, reversed, plain } of pairs) {
    const from = boxes.get(fromId);
    const to = boxes.get(toId);
    if (!from || !to) continue;
    const route = routeConnection(from, to);
    const arrow = { fromId, toId, reversed, plain: !!plain, route, lane: null };
    if (route.startEdge === "right" && route.endEdge === "left") {
      const lo = Math.max(from.top, to.top) + EDGE_PAD;
      const hi = Math.min(from.top + from.height, to.top + to.height) - EDGE_PAD;
      if (hi >= lo) arrow.lane = { lo, hi };
    }
    arrows.push(arrow);
  }
  // 1. Slot every end except where a straight arrow leaves; that end follows its arrival height.
  for (const { id, edge, ends } of slotEdges(arrows, (arrow, end) => !(arrow.lane && end === "start")).values()) {
    const box = boxes.get(id);
    const axis = sideEdge(edge) ? "y" : "x";
    if (ends.length < 2 && !(axis === "y" && ends.some(({ arrow }) => arrow.lane))) continue;
    const lo = (axis === "y" ? box.top : box.left) + EDGE_PAD;
    const hi = (axis === "y" ? box.top + box.height : box.left + box.width) - EDGE_PAD;
    const centre = axis === "y" ? box.top + box.height / 2 : ends.reduce((sum, { arrow, end }) => sum + arrow.route[end].x, 0) / ends.length;
    const spacing = Math.min(axis === "y" ? LANE_SPACING : 12, ends.length > 1 ? (hi - lo) / (ends.length - 1) : Infinity);
    ends.sort(otherOrder(axis)).forEach(({ arrow, end }, i) => {
      const pos = centre + (i - (ends.length - 1) / 2) * spacing;
      arrow.route = { ...arrow.route, [end]: { ...arrow.route[end], [axis]: pos } };
    });
  }

  // 2. Straight arrows: same height at both ends, and moved apart where two would lie on each other.
  const lanes = arrows.filter((arrow) => arrow.lane).sort((a, b) => (a.route.start.x - b.route.start.x) || (b.route.tip.x - a.route.tip.x));
  const placed = [];
  for (const arrow of lanes) {
    let y = Math.min(arrow.lane.hi, Math.max(arrow.lane.lo, arrow.route.tip.y));
    const x1 = arrow.route.start.x;
    const x2 = arrow.route.tip.x;
    const overlapping = placed.filter((p) => p.x1 < x2 + 2 && x1 < p.x2 + 2).map((p) => p.y);
    if (overlapping.some((t) => Math.abs(t - y) < LANE_SPACING - 1)) {
      y = edgeSlots(arrow.lane.lo, arrow.lane.hi, y, LANE_SPACING, overlapping, 1)[0] ?? y;
    }
    arrow.route = { ...arrow.route, start: { ...arrow.route.start, y }, tip: { ...arrow.route.tip, y } };
    placed.push({ x1, x2, y });
  }

  // 3. Where straight arrows leave, any other arrows on that edge take the slots around them.
  for (const { id, ends } of slotEdges(arrows, () => true).values()) {
    const fixed = ends.filter(({ arrow, end }) => arrow.lane && end === "start");
    const free = ends.filter(({ arrow }) => !arrow.lane);
    if (fixed.length === 0 || free.length === 0) continue;
    const box = boxes.get(id);
    const taken = fixed.map(({ arrow }) => arrow.route.start.y);
    const slots = edgeSlots(box.top + EDGE_PAD, box.top + box.height - EDGE_PAD, box.top + box.height / 2, LANE_SPACING, taken, free.length).sort((a, b) => a - b);
    if (slots.length < free.length) continue;
    free.sort(otherOrder("y")).forEach(({ arrow, end }, i) => {
      arrow.route = { ...arrow.route, [end]: { ...arrow.route[end], y: slots[i] } };
    });
  }

  // Laid out from earlier to later above; fromId and toId now follow the arrow's direction.
  return arrows.map(({ fromId, toId, reversed, plain, route }) => {
    const obstacles = curved ? [] : [...boxes].filter(([id]) => id !== fromId && id !== toId).map(([, box]) => box);
    const options = { plain, obstacles, curved };
    return reversed
      ? { fromId: toId, toId: fromId, plain, ...pathFromRoute(reverseRoute(route), options) }
      : { fromId, toId, plain, ...pathFromRoute(route, options) };
  });
}
