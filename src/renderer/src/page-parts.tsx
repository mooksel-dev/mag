import React from "react";
import { ChevronIcon } from "./icons.tsx";

// What the parts of a page are made of: a section with its heading, a line that folds what is under it, a link.

type SectionProps = {
  readonly title: string;
  readonly note?: string;
  readonly children: React.ReactNode;
  readonly action?: React.ReactNode;
};

export const Section: React.FC<SectionProps> = props => (
  <section>
    <h3>
      {props.title}
      {props.note ? <small>{props.note}</small> : null}
      <span className="sp" />
      {props.action}
    </h3>
    {props.children}
  </section>
);

type OpensFor = {
  /** What in it the person was led to: it opens for each such thing, also after they folded it. */
  readonly openFor?: object | null;
};

/** `wasOpen`: folded again, a part keeps what is in it as the person left it: made anew, it would lead them once more to what they were led to. */
const useOpen = (openFor: object | null = null) => {
  const [open, setOpen] = React.useState(openFor !== null);
  const wasOpen = React.useRef(open);
  wasOpen.current ||= open;
  // Before it is drawn: what is in it scrolls to the thing in the next frame, and has to be on the screen by then.
  React.useLayoutEffect(() => {
    if (openFor) setOpen(true);
  }, [openFor]);
  return { open, setOpen, wasOpen: wasOpen.current };
};

/** A part that is one line until it is asked for. */
export const FoldedSection: React.FC<SectionProps & OpensFor> = (props) => {
  const { open, setOpen, wasOpen } = useOpen(props.openFor);
  return (
    <section className="folded">
      <h3>
        <button className={open ? "open" : ""} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="chev">
            <ChevronIcon />
          </span>
          {props.title}
          {props.note ? <small>{props.note}</small> : null}
        </button>
        <span className="sp" />
        {props.action}
      </h3>
      {wasOpen ? <div hidden={!open}>{props.children}</div> : null}
    </section>
  );
};

export const Link: React.FC<{ onClick(): void; readonly title?: string; readonly children: React.ReactNode }> = props => (
  <button className="link" title={props.title} onClick={props.onClick}>
    {props.children}
  </button>
);

/** A list folded to one line until it is asked for. */
export const Folded: React.FC<{ readonly title: string; readonly hint?: string; readonly children: React.ReactNode } & OpensFor> = (props) => {
  const { open, setOpen, wasOpen } = useOpen(props.openFor);
  return (
    <>
      <button className={`fold ${open ? "open" : ""}`} title={props.hint} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chev">
          <ChevronIcon />
        </span>
        {props.title}
      </button>
      {wasOpen ? <div className="inside" hidden={!open}>{props.children}</div> : null}
    </>
  );
};

/** The first rows of a list, and a line that brings the rest. */
export const Rows: React.FC<{ readonly shown: number; readonly children: readonly React.ReactNode[] }> = (props) => {
  const [all, setAll] = React.useState(false);
  const rest = all ? 0 : props.children.length - props.shown;
  return (
    <>
      {rest > 0 ? props.children.slice(0, props.shown) : props.children}
      {rest > 0
        ? (
            <button className="fold" onClick={() => setAll(true)}>
              {rest}
              {" "}
              more
            </button>
          )
        : null}
    </>
  );
};
