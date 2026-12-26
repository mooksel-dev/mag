// A code block's frame: the block, with Copy in its top-right corner. Copy copies the block's raw text (as the fence
// holds it: no colouring markup), says "Copied" for a moment, shows on hover and on keyboard focus, and stays in the
// corner while a long block scrolls by. Plain createElement, no JSX: node's tests load it as it is.
import { createElement as h, useEffect, useRef, useState, type ReactNode } from "react";

/** How long Copy says "Copied" (or "Failed"). */
export const COPIED_MS = 1500;

/** Copy for a block's raw text; "Copied" for COPIED_MS once the clipboard has it, "Failed" when it refused. */
export const CopyButton = ({ text }: { readonly text: string }) => {
  const [said, setSaid] = useState<"Copied" | "Failed" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const say = (s: "Copied" | "Failed") => {
    setSaid(s);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(null), COPIED_MS);
  };
  return h(
    "button",
    {
      type: "button",
      className: said ? `mag-copy ${said.toLowerCase()}` : "mag-copy",
      "aria-label": said ?? "Copy code",
      title: "Copy the code",
      onClick() {
        navigator.clipboard.writeText(text).then(
          () => say("Copied"),
          () => say("Failed"),
        );
      },
    },
    said ?? "Copy",
  );
};

/** A code block (its `<pre>`, as `children`) with Copy for `text` in its corner. */
export const CodeFrame = ({ text, children }: { readonly text: string; readonly children?: ReactNode }) => {
  // The bar comes first and has no height: sticky at the top, it keeps Copy in view while the block scrolls by.
  return h("div", { className: "mag-code" }, h("div", { className: "mag-code-bar" }, h(CopyButton, { text })), children);
};
