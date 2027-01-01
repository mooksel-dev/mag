import React from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "./icons.tsx";
import { useLayer } from "./layers.ts";

type OverlayProps = {
  readonly title: string;
  readonly actions?: React.ReactNode;
  onClose(): void;
  readonly children: React.ReactNode;
};

/** One thing over the whole window; Esc, × or a click beside it closes it. */
export const Overlay: React.FC<OverlayProps> = (props) => {
  const { onClose } = props;
  useLayer(true, onClose, true);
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
