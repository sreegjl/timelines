// Files saved before a span could merge into several spans store one target in `mergeParent`.
export function getMergeParents(el) {
  if (Array.isArray(el?.mergeParents)) return el.mergeParents.filter(Boolean);
  return el?.mergeParent ? [el.mergeParent] : [];
}

export function withMergeParents(el, ids) {
  const { mergeParent: _legacy, mergeParents: _current, ...rest } = el;
  const unique = [...new Set(ids.filter(Boolean))];
  return unique.length > 0 ? { ...rest, mergeParents: unique } : rest;
}

export function withoutMergeParents(el, removeIds) {
  const current = getMergeParents(el);
  const next = current.filter((id) => !removeIds.has(id));
  return next.length === current.length ? el : withMergeParents(el, next);
}

// The first parent (`parent` or `extendFrom`) decides a span's row and nesting; `extraParents` only add links.
export function getExtraParents(el) {
  return Array.isArray(el?.extraParents) ? el.extraParents.filter(Boolean) : [];
}

export function getSpanParents(el) {
  return [...new Set([el?.parent, el?.extendFrom, ...getExtraParents(el)].filter(Boolean))];
}

export function withSpanParents(el, ids, { extend = ids[0] === el.extendFrom } = {}) {
  const { parent: _parent, extendFrom: _extendFrom, extraParents: _extraParents, ...rest } = el;
  const [first, ...extra] = new Set(ids.filter((id) => id && id !== el.id));
  if (first) rest[extend ? "extendFrom" : "parent"] = first;
  if (extra.length > 0) rest.extraParents = extra;
  return rest;
}

// Removing the first parent promotes the next one
export function withoutSpanParents(el, removeIds) {
  const current = getSpanParents(el);
  const next = current.filter((id) => !removeIds.has(id));
  return next.length === current.length ? el : withSpanParents(el, next);
}

// Takes [childId, parentId] pairs and skips any that would make a span its own ancestor
export function buildParentMap(pairs) {
  const parentById = new Map();
  for (const [childId, parentId] of pairs) {
    let current = parentId;
    while (current && current !== childId) current = parentById.get(current);
    if (!current) parentById.set(childId, parentId);
  }
  return parentById;
}
