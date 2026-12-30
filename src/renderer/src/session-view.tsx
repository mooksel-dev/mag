import React from "react";
import { markOf } from "../../shared/status.ts";
import { callThatAsked } from "../../shared/turns.ts";
import { api } from "../../preload/api.ts";
import { markAsked } from "../../shared/transcript.ts";
import type { Ask, Schedule, Session, Topic } from "../../shared/types.ts";
import type { AgentRef } from "./agents.tsx";
import { ChatView, type Target } from "./chat-view.tsx";
import { useChat } from "./conversation.tsx";
import { Crumbs } from "./crumbs.tsx";
import { EndedCard } from "./ended.tsx";
import { Dot, ListIcon } from "./icons.tsx";
import { IndexMenu, runningIn } from "./index-menu.tsx";
import type { Terminals } from "./terminals.ts";
import type { FileHow } from "./file-acts.ts";

/** How a session is shown: as a chat from its transcript, or as the harness's own terminal. */
export type View = "chat" | "terminal";

type SessionViewProps = {
  readonly session: Session;
  readonly parent: Session | null;
  /** The session whose agent started it. */
  readonly by: Session | null;
  /** The schedule it is a run of. */
  readonly schedule: Schedule | null;
  readonly tree: Topic;
  readonly asks: readonly Ask[];
  /** The message it was started with in this window. */
  readonly first: string | null;
  /** A message to bring into sight. */
  readonly goTo?: Target | null;
  readonly view: View;
  readonly terminals: Terminals;
  onView(view: View): void;
  onTopic(path: string): void;
  onSession(id: string): void;
  onSchedule(): void;
  onFile(path: string, how?: FileHow): void;
  onAgent(agent: AgentRef): void;
  onStop(): void;
};

export const SessionView: React.FC<SessionViewProps> = (props) => {
  const { session, view } = props;
  const id = session.id;
  const running = session.status !== "closed";
  const read = useChat(id, running, session.status);
  const chat = React.useMemo(() => ({ ...read, items: markAsked(read.items, props.asks) }), [read, props.asks]);
  const host = React.useRef<HTMLDivElement>(null);
  const index = React.useRef<HTMLSpanElement>(null);
  const [indexOpen, setIndexOpen] = React.useState(false);
  const [target, setTarget] = React.useState<Target | null>(null);
  const active = runningIn(session, chat.items).length;

  React.useEffect(() => {
    setIndexOpen(false);
    setTarget(null);
  }, [id]);

  // Once the conversation is there.
  React.useEffect(() => {
    if (!props.goTo) return;
    // Who comes for a question names it: it stands in the chat at the call that asked, or at its end.
    const id = callThatAsked(chat.items, props.goTo.id) || props.goTo.id;
    if (chat.items.some(i => i.id === id) || chat.questions?.[id]) setTarget({ ...props.goTo, id });
  }, [props.goTo, chat.items.length > 0]);

  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || !e.metaKey || e.shiftKey) return;
      e.preventDefault();
      setIndexOpen(true);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // A terminal of a session whose process is gone brings it back: there would be nothing to show otherwise. Once: one that
  // ends while it is looked at stays as it is, with its last words on the screen.
  const shown = React.useRef("");
  const open = () => {
    props.terminals.reset(id);
    void api().invoke("session:open", id);
  };
  React.useEffect(() => {
    if (view !== "terminal") shown.current = "";
    else if (running) shown.current = id;
    else if (shown.current !== id) {
      shown.current = id;
      open();
    }
  }, [id, running, view]);

  React.useEffect(() => {
    if (host.current && running && view === "terminal") props.terminals.mount(id, host.current);
  }, [id, running, view, props.terminals]);

  React.useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(() => props.terminals.fit(id));
    observer.observe(element);
    return () => observer.disconnect();
  }, [id, props.terminals]);

  return (
    <>
      <header className="head">
        <Crumbs
          tree={props.tree}
          topic={session.topic}
          via={props.schedule ? { title: props.schedule.title, onOpen: props.onSchedule } : undefined}
          current={session.name}
          onTopic={props.onTopic}
        />
        <div className="seg big">
          <button
            className={view === "chat" ? "on" : ""}
            title="The conversation, read from the transcript Claude Code writes"
            onClick={() => props.onView("chat")}
          >
            Chat
          </button>
          <button
            className={view === "terminal" ? "on" : ""}
            title="Claude Code itself, as it draws in a terminal"
            onClick={() => props.onView("terminal")}
          >
            Terminal
          </button>
        </div>
        <span ref={index}>
          <button
            className="iconbtn idx"
            title={active > 0 ? `${active} still going in this session  ⌘F` : "In this session  ⌘F"}
            aria-label="In this session"
            aria-expanded={indexOpen}
            onClick={() => setIndexOpen(!indexOpen)}
          >
            {active > 0
              ? (
                  <>
                    <Dot mark={markOf(session, true) === "waits" ? "waits" : "working"} />
                    {active}
                  </>
                )
              : (
                  <ListIcon />
                )}
          </button>
          {indexOpen
            ? (
                <IndexMenu
                  session={session}
                  items={chat.items}
                  anchor={index}
                  onClose={() => setIndexOpen(false)}
                  onFile={props.onFile}
                  onMessage={(message) => {
                    props.onView("chat");
                    setTarget({ id: message });
                  }}
                />
              )
            : null}
        </span>
      </header>
      <div className="talk">
        {view === "chat"
          ? (
              <ChatView
                session={session}
                parent={props.parent}
                by={props.by}
                chat={chat}
                tree={props.tree}
                asks={props.asks}
                first={props.first}
                target={target}
                terminals={props.terminals}
                onTerminal={() => props.onView("terminal")}
                onFile={props.onFile}
                onSession={props.onSession}
                onAgent={props.onAgent}
                onStop={props.onStop}
              />
            )
          : null}
        {/* Kept while the chat is shown, so the session's screen is there the moment it is needed. */}
        <div className="terminal-host" hidden={view === "chat"} ref={host} />
        {view === "terminal" && !running
          ? (
              <div className="terminal-over">
                {session.ended && session.status === "closed"
                  ? (
                      <EndedCard brief ended={session.ended} action={{ label: "Start it again", run: open }} />
                    )
                  : (
                      <div className="stopped">
                        <div>
                          <span>Claude Code was closed here. The conversation is kept.</span>
                        </div>
                        <button className="btn" onClick={open}>
                          Open it again
                        </button>
                      </div>
                    )}
              </div>
            )
          : null}
      </div>
    </>
  );
};
