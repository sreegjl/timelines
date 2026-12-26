import { useState } from "react";

export default function TagField({ id, label, addLabel, placeholder, tags, candidates, isProperty = false, getTitle = (tag) => tag, getDetail, emptyLabel, removeButton, startAdding = false, onAdd, onRemove, onInput }) {
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(startAdding);
  const needle = query.trim().toLowerCase();
  // With an emptyLabel only existing items can be picked, otherwise typing makes a new one
  const isPickOnly = Boolean(emptyLabel);
  const matches = candidates.filter((tag) => !tags.includes(tag) && getTitle(tag).toLowerCase().includes(needle));
  const suggestions = isPickOnly ? matches.slice(0, 50) : matches;

  const close = () => {
    setQuery("");
    setIsOpen(false);
  };

  return (
    <div className="form-group">
      {removeButton}
      <div className="edit-row edit-row-tags">
        <label htmlFor={id} title={isProperty ? label : undefined}>{label}</label>
        <div className="tag-edit-flow">
          {tags.map((tag) => (
            <div key={tag} className={`tag-edit-chip${isProperty ? " property-edit-item" : ""}`}>
              <span>{getTitle(tag)}</span>
              <button type="button" className="tag-edit-remove" onClick={() => onRemove(tag)} aria-label={`Remove ${getTitle(tag)}`}>×</button>
            </div>
          ))}
          <div className="branch-picker tag-picker tag-edit-picker">
            {!isOpen ? (
              <button type="button" className="tag-add-chip" onClick={() => setIsOpen(true)}>+ {addLabel}</button>
            ) : (
              <input
                id={id}
                type="text"
                value={query}
                onChange={(e) => {
                  const value = e.target.value;
                  onInput?.();
                  // a comma finishes the tags before it (also covers pasting "a, b, c")
                  const lastComma = isPickOnly ? -1 : value.lastIndexOf(",");
                  const isAdded = lastComma !== -1 && onAdd(value.slice(0, lastComma));
                  setQuery(isAdded ? value.slice(lastComma + 1).trimStart() : value);
                }}
                onBlur={close}
                placeholder={placeholder}
                className="tag-edit-input"
                onKeyDown={(e) => {
                  if (e.key === "Escape") close();
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  const picked = isPickOnly ? suggestions[0] : query;
                  if (needle && picked && onAdd(picked)) close();
                }}
                autoFocus
              />
            )}
            {isOpen && (suggestions.length > 0 || isPickOnly) && (
              <div className="branch-suggestions">
                {suggestions.length === 0 && <div className="branch-suggestion-empty">{emptyLabel}</div>}
                {suggestions.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="branch-suggestion-item"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (onAdd(tag)) close();
                    }}
                  >
                    <span className="branch-suggestion-title">{getTitle(tag)}</span>
                    {getDetail && <span className="sb-el-date">{getDetail(tag)}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
