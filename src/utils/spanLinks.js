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
