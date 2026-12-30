import React from "react";
import { CaretIcon, CheckIcon } from "./icons.tsx";

/** Calls back on a press outside the element, or Esc. */
export const useDismiss = (open: boolean, ref: React.RefObject<HTMLElement | null>, onClose: () => void) => {
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open, ref]);
};

type PopoverProps = {
  readonly className: string;
  readonly title: string;
  readonly face: React.ReactNode;
  readonly caret?: boolean;
  readonly disabled?: boolean;
  readonly align?: "left" | "right";
  /** Room for lines of text instead of a list to pick from. */
  readonly wide?: boolean;
  /** How far above the button's foot the panel stands; left out: above a chip. */
  readonly rise?: number;
  onOpen?(): void;
  children(close: () => void): React.ReactNode;
};

/** A button that opens a small panel above itself. */
export const Popover: React.FC<PopoverProps> = (props) => {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLSpanElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  return (
    <span ref={ref} style={{ position: "relative", flex: "none" }}>
      <button
        type="button"
        className={props.className}
        title={open ? undefined : props.title}
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => {
          if (!open) props.onOpen?.();
          setOpen(!open);
        }}
      >
        {props.face}
        {props.caret ? <CaretIcon /> : null}
      </button>
      {open
        ? (
            <div className={props.wide ? "pop wide" : "pop"} style={props.align === "right" ? { right: 0, bottom: props.rise ?? 34 } : { left: 0, bottom: props.rise ?? 34 }}>
              {props.children(() => setOpen(false))}
            </div>
          )
        : null}
    </span>
  );
};

type PickProps = {
  readonly on: boolean;
  readonly label: string;
  readonly note?: string;
  /** Words at its right end. */
  readonly aside?: string;
  onPick(): void;
};

export const Pick: React.FC<PickProps> = props => (
  <button type="button" className="pi" onClick={props.onPick}>
    <span className="ck">{props.on ? <CheckIcon /> : null}</span>
    <span>
      {props.label}
      {props.note ? <small>{props.note}</small> : null}
    </span>
    {props.aside ? <span className="k">{props.aside}</span> : null}
  </button>
);
