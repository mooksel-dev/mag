import React from "react";
import { shortClock } from "../../shared/time.ts";
import { didOf, knownDids, outsideIn, workTime, type Did, type Row } from "../../shared/turns.ts";
import { Around } from "./around.ts";
import { ChevronIcon } from "./icons.tsx";

// What a finished turn did, in a line. All of its steps are inside; what it changed outside this computer is never
// hidden there, for it cannot be taken back by looking at the files.

type WorkProps = {
  readonly row: Extract<Row, { readonly kind: "work" }>;
  /** The message the person goes to is inside. */
  readonly found: boolean;
  readonly onSession?: (id: string) => void;
  readonly children: React.ReactNode;
};

export const Work: React.FC<WorkProps> = (props) => {
  const { nameOf } = React.useContext(Around);
  const [turned, setTurned] = React.useState<boolean | null>(null);
  const open = turned ?? props.found;
  const { row } = props;
  const time = workTime(row.ms);
  const outside = outsideIn(row.tools);
  const steps = `${row.tools.length} step${row.tools.length === 1 ? "" : "s"}`;
  const dids = knownDids(didOf(row.tools), nameOf);
  const word = (did: Did): React.ReactNode => {
    const name = (did.session && nameOf(did.session)) || did.name;
    if (!name) return did.text;
    return (
      <>
        {did.text}
        {" "}
        {did.session && props.onSession && nameOf(did.session)
          ? (
              <button
                className="link"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onSession?.(did.session ?? "");
                }}
              >
                {name}
              </button>
            )
          : (
              `“${name}”`
            )}
      </>
    );
  };
  return (
    <div className="worked">
      <div className={`turn ${open ? "open" : ""}`} onClick={() => setTurned(!open)}>
        <button className="chev" aria-expanded={open} aria-label={open ? "Hide the steps" : "Show the steps"}>
          <ChevronIcon />
        </button>
        <span>
          {time
            ? (
                <b>
                  {time}
                  {" "}
                  of work
                </b>
              )
            : null}
          {dids.map((did, i) => (
            <React.Fragment key={i}>
              {i > 0 || time ? " · " : ""}
              {word(did)}
            </React.Fragment>
          ))}
          {time || dids.length > 0 ? " · " : ""}
          {steps}
        </span>
      </div>
      {outside.length > 0
        ? (
            <p className="outside" title="What these steps changed outside this computer, as far as mag can tell by the commands">
              <b>Outside</b>
              {" "}
              {outside.join(" · ")}
            </p>
          )
        : null}
      {open ? <div className="inside-turn">{props.children}</div> : null}
    </div>
  );
};

type AsideProps = {
  readonly row: Extract<Row, { readonly kind: "aside" }>;
  readonly found: boolean;
  readonly children: React.ReactNode;
};

/** A turn nobody asked for that a later one followed: when, after what, and the first words of its answer. */
export const Aside: React.FC<AsideProps> = (props) => {
  const [turned, setTurned] = React.useState<boolean | null>(null);
  const open = turned ?? props.found;
  const { row } = props;
  return (
    <div className="worked">
      <div className={`turn aside ${open ? "open" : ""}`} title={row.by} onClick={() => setTurned(!open)}>
        <button className="chev" aria-expanded={open} aria-label={open ? "Fold it" : "Show all of it"}>
          <ChevronIcon />
        </button>
        <span>
          <time>{shortClock(row.at)}</time>
          {" "}
          {row.said}
        </span>
      </div>
      {open ? <div className="inside-turn">{props.children}</div> : null}
    </div>
  );
};
