import React from "react";
import { useDismiss } from "./popover.tsx";

export type MenuItem = "line" | { readonly label: string; readonly danger?: boolean; readonly onPick: () => void };

export type MenuState = {
  /** What the menu is about: its row stays lit. */
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly items: readonly MenuItem[];
};

const EDGE = 8;

export const ContextMenu: React.FC<{ readonly menu: MenuState; readonly onClose: () => void }> = (props) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const [at, setAt] = React.useState({ left: props.menu.x, top: props.menu.y });
  useDismiss(true, ref, props.onClose);
  React.useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setAt({
      left: Math.min(props.menu.x, window.innerWidth - box.width - EDGE),
      top: Math.min(props.menu.y, window.innerHeight - box.height - EDGE),
    });
  }, [props.menu]);
  return (
    <div className="menu" ref={ref} role="menu" style={at}>
      {props.menu.items.map((item, i) =>
        item === "line"
          ? (
              <hr key={i} />
            )
          : (
              <button
                key={item.label}
                role="menuitem"
                className={item.danger ? "mi danger" : "mi"}
                onClick={() => {
                  props.onClose();
                  item.onPick();
                }}
              >
                {item.label}
              </button>
            ))}
    </div>
  );
};
