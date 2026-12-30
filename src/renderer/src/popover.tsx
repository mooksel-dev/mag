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

const HEIGHT = 420;
const GAP = 12;

type Place = { readonly under: boolean; readonly height: number };

/** Above the button, as long as that has room; a button high up in a chat has it below. */
const placeFor = (button: HTMLElement): Place => {
  const at = button.getBoundingClientRect();
  const frame = button.closest(".scroll")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  const above = at.top - frame.top - GAP;
  const below = frame.bottom - at.bottom - GAP;
  const under = above < HEIGHT && below > above;
  return { under, height: Math.min(HEIGHT, under ? below : above) };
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
  /** How far the panel stands from the far edge of the button; left out: as beside a chip. */
  readonly rise?: number;
  onOpen?(): void;
  children(close: () => void): React.ReactNode;
};

/** A button that opens a small panel beside itself. */
export const Popover: React.FC<PopoverProps> = (props) => {
  const [place, setPlace] = React.useState<Place | null>(null);
  const open = place !== null;
  const close = () => setPlace(null);
  const rise = props.rise ?? 34;
  const ref = React.useRef<HTMLSpanElement>(null);
  useDismiss(open, ref, close);
  return (
    <span ref={ref} style={{ position: "relative", flex: "none" }}>
      <button
        type="button"
        className={props.className}
        title={open ? undefined : props.title}
        aria-expanded={open}
        disabled={props.disabled}
        onClick={(e) => {
          if (!open) props.onOpen?.();
          setPlace(open ? null : placeFor(e.currentTarget));
        }}
      >
        {props.face}
        {props.caret ? <CaretIcon /> : null}
      </button>
      {place
        ? (
            <div
              className={props.wide ? "pop wide" : "pop"}
              style={{ [props.align === "right" ? "right" : "left"]: 0, ...(place.under ? { top: rise, bottom: "auto" } : { bottom: rise }), maxHeight: place.height }}
            >
              {props.children(close)}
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
