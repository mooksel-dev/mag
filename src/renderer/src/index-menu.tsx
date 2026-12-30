import React from "react";
import { findMessages, myMessages, outcomes, type Said } from "../../shared/session-index.ts";
import { firstLine, isTimer } from "../../shared/status.ts";
import { clock } from "../../shared/time.ts";
import type { ChatItem, ChatTool } from "../../shared/transcript.ts";
import type { Session } from "../../shared/types.ts";
import { ClockIcon, Dot, OutIcon } from "./icons.tsx";
import { useDismiss } from "./popover.tsx";
import type { FileHow } from "./file-acts.ts";

const SHOWN = 12;

/** What runs in the session right now: steps not finished, and what it left running behind. */
export const runningIn = (session: Session, items: readonly ChatItem[]): readonly { readonly id: string; readonly label: string }[] => [
  ...(session.status === "working" || session.status === "needs-you"
    ? items.filter((i): i is ChatTool => i.kind === "tool" && !i.done && !i.asked).map(t => ({ id: t.id, label: t.summary || t.name }))
    : []),
  ...(session.background ?? []).filter(t => !isTimer(t)).map(t => ({ id: t.id, label: t.label })),
];

type IndexMenuProps = {
  readonly session: Session;
  readonly items: readonly ChatItem[];
  /** The button that opens it: a press there is its own. */
  readonly anchor: React.RefObject<HTMLElement | null>;
  onMessage(id: string): void;
  onFile(path: string, how?: FileHow): void;
  onClose(): void;
};

/** What a long session holds: what runs, what came out, the person's messages, and a search over all of it. */
export const IndexMenu: React.FC<IndexMenuProps> = (props) => {
  const [query, setQuery] = React.useState("");
  const [all, setAll] = React.useState(false);
  useDismiss(true, props.anchor, props.onClose);
  const running = runningIn(props.session, props.items);
  const timers = (props.session.background ?? []).filter(isTimer);
  const out = outcomes(props.items);
  const mine = myMessages(props.items);
  const found = findMessages(props.items, query);

  const go = (said: Said) => {
    props.onClose();
    props.onMessage(said.id);
  };

  return (
    <div className="menu index">
      <input
        autoFocus
        value={query}
        placeholder="Find in this session"
        onChange={e => setQuery(e.target.value)}
        onKeyDown={(e) => {
          const first = found[0];
          if (e.key === "Enter" && first) go(first);
        }}
      />
      {query.trim()
        ? (
            <>
              {found.length === 0 ? <p>Nothing said here has that.</p> : null}
              {found.slice(0, SHOWN * 3).map(said => (
                <button key={said.id} className="mi" onClick={() => go(said)}>
                  <span className="n">{said.text}</span>
                  <span className="k">{said.mine ? "you" : ""}</span>
                </button>
              ))}
            </>
          )
        : (
            <>
              {running.length > 0 ? <h6>Running</h6> : null}
              {running.map(r => (
                <div key={r.id} className="mi" title={r.label}>
                  <Dot mark="working" />
                  <span className="n">{r.label}</span>
                </div>
              ))}
              {timers.length > 0 ? <h6>Timers</h6> : null}
              {timers.map(t => (
                <div key={t.id} className="mi" title={t.label}>
                  <ClockIcon />
                  <span className="n">{t.label}</span>
                  <span className="k">{t.next ? clock(t.next) : ""}</span>
                </div>
              ))}
              {out.length > 0 ? <h6>Came out</h6> : null}
              {out.slice(0, all ? undefined : SHOWN).map(o =>
                o.kind === "file"
                  ? (
                      <button
                        key={o.path}
                        className="mi"
                        title={o.path}
                        onClick={() => {
                          props.onClose();
                          props.onFile(o.path);
                        }}
                      >
                        <span className="n">{o.name}</span>
                      </button>
                    )
                  : (
                      <button key={o.url} className="mi" title={o.url} onClick={() => window.open(o.url)}>
                        <span className="n">{o.name}</span>
                        <span className="k">
                          <OutIcon />
                        </span>
                      </button>
                    ))}
              {mine.length > 0 ? <h6>Your messages</h6> : null}
              {mine.slice(0, all ? undefined : SHOWN).map(said => (
                <button key={said.id} className="mi" title={said.text.slice(0, 400)} onClick={() => go(said)}>
                  <span className="n">{firstLine(said.text, 120)}</span>
                </button>
              ))}
              {!all && (out.length > SHOWN || mine.length > SHOWN)
                ? (
                    <button className="mi" onClick={() => setAll(true)}>
                      <span className="link">Show all</span>
                    </button>
                  )
                : null}
              {running.length + timers.length + out.length + mine.length === 0 ? <p>Nothing here yet.</p> : null}
            </>
          )}
    </div>
  );
};
