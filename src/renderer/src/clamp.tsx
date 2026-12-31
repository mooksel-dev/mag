import React from "react";
import { TalkContext } from "./acts.tsx";

const QUOTED = /^> ?/;

/** What a message answers; a click leads to it when it is a message of this chat. */
const Quote: React.FC<{ readonly text: string; readonly item?: string }> = ({ text, item }) => {
  const talk = React.useContext(TalkContext);
  const from = talk && item ? talk.quoted(text, item) : "";
  if (!talk || !from) return <span className="quoted">{text}</span>;
  return (
    <button className="quoted" title="Go to it" onClick={() => talk.onGo(from)}>
      {text}
    </button>
  );
};

/** A message of the person's: what they answer to, quoted in it line by line, stands back from their own words. */
export const Words: React.FC<{ readonly text: string; readonly item?: string }> = props =>
  // Either all of a part's lines are quoted, or none.
  props.text.split(/^((?:> ?.*(?:\n|$))+)/m).map((part, i) =>
    QUOTED.test(part)
      ? (
          <Quote key={i} item={props.item} text={part.trimEnd().split("\n").map(line => line.replace(QUOTED, "")).join("\n")} />
        )
      : (
          part.replace(/\n+$/, "")
        ));

type ClampProps = {
  readonly text: string;
  readonly item?: string;
  /** The end of it stays in sight and not its beginning: there an answer says what is open, and asks. */
  readonly keeps?: "end";
  /** The text as it is drawn, when that is not a message of the person's. */
  readonly children?: React.ReactNode;
};

/** Some lines of a long text; the rest when it is asked for. */
export const Clamp: React.FC<ClampProps> = (props) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const [more, setMore] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const isEnd = props.keeps === "end";
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => {
      setMore(el.scrollHeight > el.clientHeight + 1);
      if (isEnd) el.scrollTop = el.scrollHeight;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [props.text, open]);
  const button = more || open
    ? (
        <button className="link" onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all"}
        </button>
      )
    : null;
  return (
    <>
      {isEnd ? button : null}
      <div ref={ref} className={open ? "" : isEnd ? `end ${more ? "cut" : ""}` : "six"}>
        {props.children ?? <Words text={props.text} item={props.item} />}
      </div>
      {isEnd ? null : button}
    </>
  );
};
