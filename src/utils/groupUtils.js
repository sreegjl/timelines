import { resolveLabeledDate } from "./dateUtils.js";
import { buildParentMap } from "./spanLinks.js";

// "fit" groups are only as wide as their items, and "range" groups also always cover `group.range`.
// Older groups have no `layout`, and those are bands.
export const GROUP_FIT = "fit";
export const GROUP_RANGE = "range";
export const GROUP_BAND = "band";

export const isFittedGroup = (group) => Boolean(group.parentId) || group.layout === GROUP_FIT || group.layout === GROUP_RANGE;

export const getFittedLayout = (group) => (group.layout === GROUP_RANGE ? GROUP_RANGE : GROUP_FIT);

const byStack = (a, b) => (b.stack ?? 0) - (a.stack ?? 0) || (a.order ?? 0) - (b.order ?? 0);

// Ignores parents that don't exist or would form a loop, so a hand-edited file still opens
export function getGroupParents(groups) {
  const ids = new Set(groups.map((group) => group.id));
  return buildParentMap(groups.filter((group) => ids.has(group.parentId)).map((group) => [group.id, group.parentId]));
}

export function getGroupAncestors(groupId, parents) {
  const ancestors = [];
  for (let id = parents.get(groupId); id; id = parents.get(id)) ancestors.push(id);
  return ancestors;
}

// Every group in sidebar order, parents before their children, with what it inherits filled in
export function resolveGroups(groups) {
  const parents = getGroupParents(groups);
  const childrenOf = new Map();
  for (const group of groups) {
    const key = parents.get(group.id) ?? null;
    if (!childrenOf.has(key)) childrenOf.set(key, []);
    childrenOf.get(key).push(group);
  }
  const resolved = [];
  const visit = (group, parent) => {
    const next = {
      ...group,
      parentId: parent?.id ?? null,
      depth: parent ? parent.depth + 1 : 0,
      layout: parent || isFittedGroup({ layout: group.layout }) ? getFittedLayout(group) : GROUP_BAND,
      belowLine: parent ? parent.belowLine : group.belowLine === true,
      isParentHidden: Boolean(parent && (parent.isParentHidden || parent.visible === false)),
      path: parent ? `${parent.path} / ${group.title || group.id}` : group.title || group.id,
      hasChildren: childrenOf.has(group.id),
    };
    resolved.push(next);
    (childrenOf.get(group.id) ?? []).sort(byStack).forEach((child) => visit(child, next));
  };
  (childrenOf.get(null) ?? [])
    .sort((a, b) => Number(a.belowLine === true) - Number(b.belowLine === true) || byStack(a, b))
    .forEach((group) => visit(group, null));
  return resolved;
}

export function getHiddenGroupIds(groups) {
  return new Set(resolveGroups(groups ?? []).filter((group) => group.visible === false || group.isParentHidden).map((group) => group.id));
}

export function getGroupPaths(groups) {
  return new Map(resolveGroups(groups ?? []).map((group) => [group.id, group.path]));
}

// Without a band there is no bar to collapse into, or to expand from
export const isCollapsedGroup = (group) => group.collapsed === true && !group.hideBand;

export function setGroupsCollapsed(groups, groupIds, isCollapsed) {
  const ids = new Set(groupIds);
  return groups.map((group) => {
    if (!ids.has(group.id)) return group;
    const { collapsed: _collapsed, ...rest } = group;
    return isCollapsed ? { ...rest, collapsed: true } : rest;
  });
}

// The collapsed groups to open before a group shows, or what is in it with `includeSelf`
export function getCollapsedAncestors(groups, groupId, { includeSelf = false } = {}) {
  const ids = new Set(getGroupAncestors(groupId, getGroupParents(groups)));
  if (includeSelf) ids.add(groupId);
  return groups.filter((group) => ids.has(group.id) && isCollapsedGroup(group)).map((group) => group.id);
}

export function getGroupSubtreeIds(groups, groupId) {
  const parents = getGroupParents(groups);
  return new Set(groups
    .filter((group) => group.id === groupId || getGroupAncestors(group.id, parents).includes(groupId))
    .map((group) => group.id));
}

// Titles can repeat under different parents, so the full path is tried first
export function findGroupByName(groups, name) {
  const wanted = name.trim().toLowerCase();
  const id = resolveGroups(groups).find((group) => group.path.toLowerCase() === wanted)?.id;
  return id ? groups.find((group) => group.id === id) : groups.find((group) => (group.title ?? "").toLowerCase() === wanted);
}

const withParent = (group, parentId) => {
  const { parentId: _parentId, ...rest } = group;
  return parentId ? { ...rest, parentId, layout: getFittedLayout(group) } : rest;
};

// Writes the sidebar order back to the groups, which stay in their original array order
function withTreeOrder(groups, ordered) {
  const patches = new Map(ordered.map((group, index) => [group.id, {
    order: index,
    stack: ordered.length - 1 - index,
    parentId: group.parentId,
    belowLine: group.belowLine,
  }]));
  const parents = new Map(ordered.map((group) => [group.id, group.parentId]));
  return groups.map((group) => {
    const { parentId, ...patch } = patches.get(group.id);
    const rootId = getGroupAncestors(group.id, parents).at(-1) ?? group.id;
    const next = parentId === (group.parentId ?? null) ? group : withParent(group, parentId);
    return { ...next, ...patch, belowLine: patches.get(rootId).belowLine };
  });
}

function splitSubtree(groups, groupId) {
  const ids = getGroupSubtreeIds(groups, groupId);
  const ordered = resolveGroups(groups);
  return { moved: ordered.filter((group) => ids.has(group.id)), rest: ordered.filter((group) => !ids.has(group.id)) };
}

// position: "before" or "after" the target as a sibling, or "inside" as its first child
export function moveGroup(groups, groupId, targetId, position) {
  const { moved, rest } = splitSubtree(groups, groupId);
  const targetIndex = rest.findIndex((group) => group.id === targetId);
  if (moved.length === 0 || targetIndex < 0) return groups;
  const target = rest[targetIndex];
  let insertAt = targetIndex;
  if (position === "inside") insertAt += 1;
  if (position === "after") {
    insertAt += 1;
    while (rest[insertAt]?.depth > target.depth) insertAt += 1;
  }
  moved[0] = { ...moved[0], parentId: position === "inside" ? target.id : target.parentId, belowLine: target.belowLine };
  return withTreeOrder(groups, [...rest.slice(0, insertAt), ...moved, ...rest.slice(insertAt)]);
}

// Moves a group to the other side of the timeline, next to the line
export function moveGroupAcrossLine(groups, groupId) {
  const { moved, rest } = splitSubtree(groups, groupId);
  if (moved.length === 0) return groups;
  const firstBelow = rest.findIndex((group) => group.belowLine);
  const insertAt = firstBelow < 0 ? rest.length : firstBelow;
  moved[0] = { ...moved[0], parentId: null, belowLine: !moved[0].belowLine };
  return withTreeOrder(groups, [...rest.slice(0, insertAt), ...moved, ...rest.slice(insertAt)]);
}

// Children take the deleted group's place. Its elements go to the returned group.
export function removeGroup(groups, groupId) {
  const parentId = getGroupParents(groups).get(groupId) ?? null;
  const ordered = resolveGroups(groups)
    .filter((group) => group.id !== groupId)
    .map((group) => (group.parentId === groupId ? { ...group, parentId } : group));
  const remaining = groups
    .filter((group) => group.id !== groupId)
    .map((group) => (group.parentId === groupId ? { ...group, layout: getFittedLayout(group) } : group));
  return { groups: withTreeOrder(remaining, ordered), elementsGroupId: parentId ?? remaining[0]?.id };
}

const elementDates = (element) => (element.type === "event"
  ? [{ value: element.date, label: element.dateLabel }]
  : [{ value: element.start, label: element.startLabel }, { value: element.end, label: element.endLabel }]);

const resolveDate = (date) => (Number.isFinite(date?.value) ? resolveLabeledDate(date.value, date.label) : null);

// The dates a group's elements cover, in the format of `group.range`
export function getElementsRange(elements) {
  const dates = elements.flatMap(elementDates)
    .filter((date) => Number.isFinite(date.value))
    .map(({ value, label }) => (label ? { value, label } : { value }))
    .sort((a, b) => resolveDate(a) - resolveDate(b));
  return dates.length > 0 ? { start: dates[0], end: dates.at(-1) } : undefined;
}

export function countOutsideRange(elements, range) {
  const start = resolveDate(range?.start) ?? -Infinity;
  const end = resolveDate(range?.end) ?? Infinity;
  return elements.filter((element) => elementDates(element).some((date) => {
    const value = resolveDate(date);
    return value !== null && (value < start || value > end);
  })).length;
}

// Distances from the line, with each box as near as it can be without passing an earlier one that
// shares its horizontal range. Bands pass infinite left/right.
export function packOutward(boxes, { gap, sideGap, obstacles = [] }) {
  const placed = [...obstacles];
  return boxes.map(({ left, right, height, gap: boxGap = gap }) => {
    let near = 0;
    for (const other of placed) {
      if (left < other.right + sideGap && right + sideGap > other.left) {
        near = Math.max(near, other.far + Math.max(boxGap, other.gap ?? gap));
      }
    }
    placed.push({ left, right, far: near + height, gap: boxGap });
    return near;
  });
}
