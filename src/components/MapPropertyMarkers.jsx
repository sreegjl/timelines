import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Marker, Popup } from "maplibre-gl";
import { getPropertyIcon } from "../config/elementIcons";
import { DEFAULT_COLOR } from "../utils/mapMarkers";

function PropertyMarker({ map, item, isSelected, coveredOpacity, buildTooltip, onSelect }) {
  const { tag, label, color = DEFAULT_COLOR, lat, lng } = item;
  const Icon = getPropertyIcon(item);
  const popupRef = useRef(null);
  const [node] = useState(() => {
    const element = document.createElement("div");
    element.className = "globe-marker";
    return element;
  });

  const hideTooltip = () => {
    popupRef.current?.remove();
    popupRef.current = null;
  };

  useEffect(() => {
    const marker = new Marker({ element: node }).setLngLat([lng, lat]).setOpacity("1", coveredOpacity).addTo(map);
    return () => {
      hideTooltip();
      marker.remove();
    };
  }, [map, node, lat, lng, coveredOpacity]);

  useEffect(() => {
    node.style.zIndex = isSelected ? "2" : "1";
  }, [node, isSelected]);

  return createPortal(
    <div
      className={`map-property-marker${isSelected ? " is-selected" : ""}`}
      style={{ background: color }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(item);
      }}
      onMouseEnter={() => {
        hideTooltip();
        popupRef.current = new Popup({ closeButton: false, closeOnClick: false, offset: 18, className: "map-element-tooltip" })
          .setLngLat([lng, lat])
          .setDOMContent(buildTooltip({ type: label, title: tag, resolvedColor: color }))
          .addTo(map);
      }}
      onMouseLeave={hideTooltip}
    >
      <Icon size={14} strokeWidth={2.4} />
    </div>,
    node
  );
}

export default function MapPropertyMarkers({ map, items, selectedTag, coveredOpacity, buildTooltip, onSelectTag }) {
  const flownTagRef = useRef(null);

  const flyTo = (item) => {
    flownTagRef.current = item.tag;
    map.flyTo({ center: [item.lng, item.lat], zoom: Math.max(map.getZoom(), 4), duration: 900 });
  };

  useEffect(() => {
    if (!selectedTag) flownTagRef.current = null;
    if (!selectedTag || selectedTag === flownTagRef.current) return;
    const item = items.find(({ tag }) => tag === selectedTag);
    if (item) flyTo(item);
  });

  return items.map((item) => (
    <PropertyMarker
      key={item.id}
      map={map}
      item={item}
      isSelected={item.tag === selectedTag}
      coveredOpacity={coveredOpacity}
      buildTooltip={buildTooltip}
      onSelect={() => {
        flyTo(item);
        onSelectTag?.(item.tag);
      }}
    />
  ));
}
