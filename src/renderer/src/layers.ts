import React from "react";

// What is open over the window: a dialog (⌘K, a drawing made large, what a plugin asks for), a menu, the list of a chip.
// Esc closes the one on top, wherever the focus is, and does nothing else. The window's own keys are for what lies under
// all that, so they ask first whether anything is open.

type Layer = { readonly close: React.RefObject<() => void>; readonly isDialog: boolean };

/** The one on top is the last. */
const OPEN: Layer[] = [];

export const isCovered = (): boolean => OPEN.length > 0;

// On its way down, before anything in the window hears of it.
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.isComposing || !isCovered()) return;
  e.preventDefault();
  e.stopPropagation();
  OPEN.at(-1)?.close.current();
}, true);

/** What lies under a dialog takes neither the focus nor a click; the dialog stands beside it, in the body. */
const holdWindow = () => document.getElementById("root")?.toggleAttribute("inert", OPEN.some(layer => layer.isDialog));

/** Over the window for as long as it is `open`; then the focus is where it was before. */
export const useLayer = (open: boolean, onClose: () => void, isDialog = false) => {
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useLayoutEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    const layer: Layer = { close, isDialog };
    OPEN.push(layer);
    holdWindow();
    return () => {
      OPEN.splice(OPEN.indexOf(layer), 1);
      holdWindow();
      // What comes in its place, such as the field for a new name, takes the focus after this.
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, [open, isDialog]);
};
