export default function ElementGlyph({ element, spanById, tagColors = {}, isSelected = false }) {
  const isSpan = element.type === "span";
  const isEra = element.type === "era";
  const tagColor = tagColors[element.tags?.[0]] || null;
  const ownColor = isSpan || isEra ? element.color : spanById?.get(element.parents?.[0])?.color;
  const color = isSelected ? "var(--text-primary)" : ownColor || tagColor || "var(--ui-muted)";

  return (
    <span className="sb-el-glyph" style={{ color }}>
      {isSpan
        ? <span className="sb-el-glyph-span-bar" style={{ background: color }} />
        : isEra
          ? <span className="sb-el-glyph-era-box" style={{ borderColor: color }} />
          : "●"}
    </span>
  );
}
