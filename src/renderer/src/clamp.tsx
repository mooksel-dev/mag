import React from "react";

const QUOTED = /^> ?/;

/** A message of the person's: what they answer to, quoted in it line by line, stands back from their own words. */
export const Words: React.FC<{ readonly text: string }> = props =>
  // Either all of a part's lines are quoted, or none.
  props.text.split(/^((?:> ?.*(?:\n|$))+)/m).map((part, i) =>
    QUOTED.test(part)
      ? (
          <span key={i} className="quoted">
            {part.trimEnd().split("\n").map(line => line.replace(QUOTED, "")).join("\n")}
          </span>
        )
      : (
          part.replace(/\n+$/, "")
        ));

/** Six lines of a long message; the rest when it is asked for. */
export const Clamp: React.FC<{ readonly text: string }> = (props) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const [more, setMore] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setMore(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [props.text, open]);
  return (
    <>
      <div ref={ref} className={open ? "" : "six"}>
        <Words text={props.text} />
      </div>
      {more || open
        ? (
            <button className="link" onClick={() => setOpen(!open)}>
              {open ? "Show less" : "Show all"}
            </button>
          )
        : null}
    </>
  );
};
