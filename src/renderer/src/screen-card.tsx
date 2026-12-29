import React from "react";
import { api } from "../../preload/api.ts";
import { screenAsk, type ScreenAsk } from "../../shared/screen-ask.ts";
import type { Session } from "../../shared/types.ts";
import { Dot } from "./icons.tsx";
import type { Terminals } from "./terminals.ts";

// What the harness asks only in its own terminal, such as whether to trust a folder, shown in the chat with the same
// words and options. An answer moves the terminal's pointer to the option, sees it there, and only then presses Enter.

const UP = "\x1b[A";
const DOWN = "\x1b[B";
const ENTER = "\r";
/** How long the terminal may take to move its pointer after a key. */
const KEY_MS = 600;
/** How long the harness may take to go on after an answer, before the terminal is offered instead. */
const GO_ON_MS = 10_000;
const LINK = /(https?:\/\/\S+)/;

type Screen = {
  /** The question on the screen now. */
  readonly ask: ScreenAsk | null;
  /** Whether the screen has been read at all yet. */
  readonly read: boolean;
  readonly busy: boolean;
  /** It was answered, and the harness has not said what it does next. */
  readonly goesOn: boolean;
  pick(index: number): void;
};

const same = (a: ScreenAsk | null, b: ScreenAsk | null): boolean => JSON.stringify(a) === JSON.stringify(b);

const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

/** Reads the session's terminal while the harness starts, waits on the person or has a dialog open, and no card of its own is there. */
export const useScreenAsk = (session: Session, free: boolean, terminals: Terminals): Screen => {
  const { id, status, dialog } = session;
  const follows = free && (status === "starting" || status === "needs-you" || dialog === true);
  const [ask, setAsk] = React.useState<ScreenAsk | null>(null);
  const [read, setRead] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [answeredAt, setAnsweredAt] = React.useState(0);
  /** The question as the terminal shows it at this moment, for the keys that answer it. */
  const latest = React.useRef<ScreenAsk | null>(null);
  const heard = React.useRef<() => void>(() => {});

  // Before anything is drawn: another session's question must not show for a moment in this one.
  React.useLayoutEffect(() => {
    setAsk(null);
    setRead(false);
    setBusy(false);
    setAnsweredAt(0);
    latest.current = null;
    if (!follows) return;
    const stop = terminals.follow(id, (lines) => {
      const next = screenAsk(lines);
      latest.current = next;
      heard.current();
      setRead(true);
      setAsk(now => (same(now, next) ? now : next));
    });
    return () => {
      latest.current = null;
      heard.current();
      stop();
    };
  }, [id, follows, terminals]);

  React.useEffect(() => {
    if (!answeredAt) return;
    const timer = setTimeout(() => setAnsweredAt(0), GO_ON_MS);
    return () => clearTimeout(timer);
  }, [answeredAt]);

  const pick = async (index: number) => {
    const asked = latest.current;
    if (!asked || busy) return;
    setBusy(true);
    for (let keys = 0; keys <= asked.options.length; keys += 1) {
      const now = latest.current;
      if (!now || now.title !== asked.title || now.options[index]?.label !== asked.options[index]?.label) break;
      if (now.picked === index) {
        api().write(id, ENTER);
        setAnsweredAt(Date.now());
        break;
      }
      const moved = new Promise<void>((done) => {
        heard.current = () => {
          if (latest.current?.picked !== now.picked) done();
        };
      });
      api().write(id, now.picked < index ? DOWN : UP);
      await Promise.race([moved, sleep(KEY_MS)]);
    }
    setBusy(false);
  };

  return {
    ask,
    read,
    busy,
    goesOn: answeredAt > 0 && !ask,
    pick(index) {
      pick(index);
    },
  };
};

type ScreenCardProps = {
  readonly ask: ScreenAsk;
  readonly busy: boolean;
  onPick(index: number): void;
  onTerminal(): void;
};

export const ScreenCard: React.FC<ScreenCardProps> = props => (
  <div className="ask-card screen">
    <div className="q">
      <Dot mark="needs" />
      {props.ask.title}
    </div>
    {props.ask.about.map((text, i) => (
      <p key={i}>
        {text.split(LINK).map((part, j) =>
          LINK.test(part)
            ? (
                <a key={j} href={part} target="_blank" rel="noreferrer">
                  {part}
                </a>
              )
            : (
                part
              ))}
      </p>
    ))}
    {props.ask.options.map((o, i) => (
      <button key={i} className="opt" disabled={props.busy} onClick={() => props.onPick(i)}>
        {o.label}
        {o.detail ? <small>{o.detail}</small> : null}
      </button>
    ))}
    <div className="btns">
      <span className="sp" />
      <button className="btn quiet" title="Answer in Claude Code's own prompt" onClick={props.onTerminal}>
        In the terminal
      </button>
    </div>
  </div>
);
