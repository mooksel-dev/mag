import React from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "./icons.tsx";

type OverlayProps = {
  readonly title: string;
  readonly actions?: React.ReactNode;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
};

/** One thing over the whole window; Esc, × or a click beside it closes it. */
export const Overlay: React.FC<OverlayProps> = (props) => {
  const { onClose } = props;
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc in the chat interrupts the session: here it only closes.
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="over" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="over-sheet" role="dialog" aria-label={props.title}>
        <div className="over-head">
          <b>{props.title}</b>
          <span className="sp" />
          {props.actions}
          <button className="iconbtn" title="Close  esc" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        {props.children}
      </div>
    </div>,
    document.body,
  );
};
