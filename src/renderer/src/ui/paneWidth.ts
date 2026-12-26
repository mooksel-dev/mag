// The widths of the window's resizable panes (PaneHandle). A width is the window's view state, so it lives in the
// renderer's localStorage, one key per pane; nothing stored means the pane's default.
//
// A pane's limits are relative to its container (the grid it sits in): at least `min`, at most `share` of the
// container (and `max`, when it has one) and never so wide that less than `keep` is left for the main column. The
// stylesheet caps the same way (`max(min, min(width, share, max, 100% - keep))`), so a drag never sticks before the
// handle stops.

export type Pane = "rail" | "panel" | "page";

export type PaneLimits = {
  readonly key: string;
  /** Which edge the handle is on: a left pane grows to the right, a right pane to the left. */
  readonly side: "left" | "right";
  readonly min: number;
  /** At most this share of the container's width. */
  readonly share: number;
  /** At most this many pixels, whatever the container. */
  readonly max?: number;
  /** The main column keeps at least this many pixels. */
  readonly keep: number;
  /** The width with nothing stored, as the stylesheet has it. */
  readonly def: number;
};

export const PANES: Record<Pane, PaneLimits> = {
  rail: { key: "mag.pane.rail", side: "left", min: 160, share: 0.4, keep: 480, def: 232 },
  panel: { key: "mag.pane.panel", side: "right", min: 280, share: 0.7, keep: 360, def: 440 },
  // A topic's page column: 420 by default, from 340 up to the container less 380 kept for the chat.
  page: { key: "mag.pane.page", side: "right", min: 340, share: 1, keep: 380, def: 420 },
};

/** The widest the pane may be in a container `container` px wide; never below its minimum. */
export const maxWidth = (pane: Pane, container: number): number => {
  const p = PANES[pane];
  return Math.max(p.min, Math.min(container * p.share, p.max ?? Infinity, container - p.keep));
};

/** `w` within the pane's limits in a container `container` px wide (none: its minimum and maximum), in whole pixels. */
export const clampWidth = (pane: Pane, w: number, container = Infinity): number =>
  Math.round(Math.min(maxWidth(pane, container), Math.max(PANES[pane].min, w)));

/**
 * A stored width, at least the pane's minimum; null when nothing (or nothing numeric) is stored: the default. The
 * window's size is not known here: the stylesheet caps it to the container, so a wider window gives it back.
 */
export const parseWidth = (pane: Pane, raw: string | null): number | null => {
  if (raw === null || raw.trim() === "") return null;
  const w = Number(raw);
  return Number.isFinite(w) ? clampWidth(pane, w) : null;
};

/**
 * The width a drag gives: `start` (the pane's width when it began) moved by `dx` (pointer x now minus at start),
 * within the limits of a container `container` px wide.
 */
export const dragWidth = (pane: Pane, start: number, dx: number, container: number): number =>
  clampWidth(pane, PANES[pane].side === "left" ? start + dx : start - dx, container);
