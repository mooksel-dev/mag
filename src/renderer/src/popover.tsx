import React from "react";
import { CaretIcon, CheckIcon } from "./icons.tsx";
import { useLayer } from "./layers.ts";

/** Calls back on a press outside the element, or Esc. */
export const useDismiss = (open: boolean, ref: React.RefObject<HTMLElement | null>, onClose: () => void) => {
  useLayer(open, onClose);
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close.current();
    };
    window.addEventListener("pointerdown", press, true);
    return () => window.removeEventListener("pointerdown", press, true);
  }, [open, ref]);
};

const HEIGHT = 420;
const WIDTH = 340;
const WIDE = 430;
const GAP = 12;

/** `room`: from the edge of the button it starts at to the far edge of the sheet. */
type Place = { readonly under: boolean; readonly height: number; readonly width: number; readonly room: number };

/** Above the button, as long as that has room; a button high up in a chat has it below. Never past the sheet, which cuts it. */
const placeFor = (button: HTMLElement, isFromRight: boolean): Place => {
  const at = button.getBoundingClientRect();
  const frame = button.closest(".scroll")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  const above = at.top - frame.top - GAP;
  const below = frame.bottom - at.bottom - GAP;
  const under = above < HEIGHT && below > above;
  const sheet = (button.closest(".sheet") ?? document.body).getBoundingClientRect();
  return {
    under,
    height: Math.min(HEIGHT, under ? below : above),
    width: sheet.width - 2 * GAP,
    room: (isFromRight ? at.right - sheet.left : sheet.right - at.left) - GAP,
  };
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
  const isFromRight = props.align === "right";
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
          setPlace(open ? null : placeFor(e.currentTarget, isFromRight));
        }}
      >
        {props.caret ? <span>{props.face}</span> : props.face}
        {props.caret ? <CaretIcon /> : null}
      </button>
      {place
        ? (
            <div
              className={props.wide ? "pop wide" : "pop"}
              style={{
                // Moved back by what has no room from there.
                ...(isFromRight ? { right: 0, translate: `max(0px, 100% - ${place.room}px)` } : { left: 0, translate: `min(0px, ${place.room}px - 100%)` }),
                ...(place.under ? { top: rise, bottom: "auto" } : { bottom: rise }),
                maxHeight: place.height,
                maxWidth: Math.min(props.wide ? WIDE : WIDTH, place.width),
              }}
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
