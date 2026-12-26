import React from "react";
import { ChevronIcon } from "./icons.tsx";

// What is neither the person's word nor the session's answer: a command and what it printed, a setting, something that
// ended. One small line; when it has more to say, a click opens it.

type TraceProps = {
  readonly id: string;
  readonly title?: string;
  /** The line may be longer than there is room: opened, all of it is there. */
  readonly long?: boolean;
  /** It stands open until the person turns it, or something comes after it. */
  readonly open?: boolean;
  readonly line: React.ReactNode;
  /** What is under the line. */
  readonly children?: React.ReactNode;
};

export const Trace: React.FC<TraceProps> = (props) => {
  const [turned, setTurned] = React.useState<boolean | null>(null);
  const opens = props.long === true || Boolean(props.children);
  const open = opens && (turned ?? props.open ?? false);
  const line = <span className="line">{props.line}</span>;
  if (!opens) {
    return (
      <div className="note" data-item={props.id} title={props.title}>
        <span className="chev" />
        {line}
      </div>
    );
  }
  return (
    <>
      <div className={`note opens ${open ? "open" : ""}`} data-item={props.id} title={props.title} onClick={() => setTurned(!open)}>
        <button className="chev" aria-expanded={open} aria-label={open ? "Fold it" : "Show all of it"}>
          <ChevronIcon />
        </button>
        {line}
      </div>
      {open && props.children ? <div className="inside-turn">{props.children}</div> : null}
    </>
  );
};
