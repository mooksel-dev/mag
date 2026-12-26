// A resizable pane: `usePaneWidth` restores and keeps the width, `PaneHandle` is the drag handle on the pane's inner edge.
import { useState, type CSSProperties, type PointerEvent } from "react";
import { cx } from "./cx.ts";
import { dragWidth, PANES, parseWidth, type Pane } from "./pane-width.ts";

const load = (pane: Pane): number | null => {
  try {
    return parseWidth(pane, localStorage.getItem(PANES[pane].key));
  } catch {
    return null;
  }
};

const save = (pane: Pane, w: number | null) => {
  try {
    if (w === null) localStorage.removeItem(PANES[pane].key);
    else localStorage.setItem(PANES[pane].key, String(w));
  } catch {
    /* view state only */
  }
};

/**
 * A pane's width, restored from localStorage, as the CSS variable `--<pane>-w` the layout reads (none set: the
 * stylesheet's default); `set` keeps it, null goes back to the default.
 */
export const usePaneWidth = (pane: Pane): { readonly width: number | null; readonly style: CSSProperties; set(w: number | null): void } => {
  const [width, setWidth] = useState(() => load(pane));
  const set = (w: number | null) => {
    setWidth(w);
    save(pane, w);
  };
  return { width, style: (width === null ? {} : { [`--${pane}-w`]: `${width}px` }) as CSSProperties, set };
};

/**
 * The drag handle between a pane and the main column: a zero-width item right after a left pane, right before a right
 * one. A drag resizes the pane within its limits (relative to the grid it is in) and keeps the width; a double-click
 * goes back to the default, or does what `onDoubleClick` says.
 */
export const PaneHandle = ({ pane, label, onResize, onDoubleClick, title }: { readonly pane: Pane; readonly label: string; onResize(w: number | null): void; onDoubleClick?(): void; readonly title?: string }) => {
  const [dragging, setDragging] = useState(false);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const handle = e.currentTarget;
    const el = PANES[pane].side === "left" ? handle.previousElementSibling : handle.nextElementSibling;
    if (!el) return;
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = el.getBoundingClientRect().width;
    // The grid the pane and the handle sit in: its width sets the limits, as the stylesheet's percentages do.
    const container = handle.parentElement?.getBoundingClientRect().width ?? window.innerWidth;
    let last: number | null = null;
    handle.setPointerCapture(e.pointerId);
    setDragging(true);
    document.body.classList.add("resizing");
    const move = (m: globalThis.PointerEvent) => {
      const w = dragWidth(pane, w0, m.clientX - x0, container);
      if (w === last) return;
      last = w;
      onResize(w);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      setDragging(false);
      document.body.classList.remove("resizing");
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };
  return (
    <div
      className={cx("pane-handle", dragging && "on")}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title={title ?? "Drag to resize; double-click for the default width"}
      onPointerDown={down}
      onDoubleClick={onDoubleClick ?? (() => onResize(null))}
    />
  );
};
