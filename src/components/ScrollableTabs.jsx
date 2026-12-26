import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export default function ScrollableTabs({ children }) {
  const tabsRef = useRef(null);
  const [hasMoreLeft, setHasMoreLeft] = useState(false);
  const [hasMoreRight, setHasMoreRight] = useState(false);

  const sync = useCallback(() => {
    const { scrollLeft, clientWidth, scrollWidth } = tabsRef.current;
    setHasMoreLeft(scrollLeft > 1);
    setHasMoreRight(scrollLeft + clientWidth < scrollWidth - 1);
  }, []);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(sync);
    observer.observe(tabsRef.current);
    return () => observer.disconnect();
  }, [sync]);

  // Adding or removing a tab changes the content width without resizing the row
  useLayoutEffect(sync, [children, sync]);

  const scroll = (direction) => tabsRef.current.scrollBy({ left: direction * tabsRef.current.clientWidth * 0.7, behavior: "smooth" });

  const nudge = (direction) => { tabsRef.current.scrollLeft += direction * 10; };

  // The arrows are mouse-only: keyboard focus already scrolls the tabs into view
  return (
    <div className="sidebar-tabs-scroller">
      <div
        ref={tabsRef}
        className={`sidebar-tabs${hasMoreLeft ? " has-more-left" : ""}${hasMoreRight ? " has-more-right" : ""}`}
        onScroll={sync}
        onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY; }}
      >
        {children}
      </div>
      {hasMoreLeft && (
        <button type="button" className="sidebar-tabs-arrow is-left" onClick={() => scroll(-1)} onDragOver={() => nudge(-1)} tabIndex={-1} aria-hidden="true">
          <ChevronLeft size={14} strokeWidth={2.4} />
        </button>
      )}
      {hasMoreRight && (
        <button type="button" className="sidebar-tabs-arrow is-right" onClick={() => scroll(1)} onDragOver={() => nudge(1)} tabIndex={-1} aria-hidden="true">
          <ChevronRight size={14} strokeWidth={2.4} />
        </button>
      )}
    </div>
  );
}
