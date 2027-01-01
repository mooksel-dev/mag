import React from "react";
import { callThatAsked } from "../../shared/turns.ts";
import { api } from "../../preload/api.ts";
import { markAsked } from "../../shared/transcript.ts";
import { markCutOff } from "../../shared/turns.ts";
import type { Ask, Schedule, Session, Topic } from "../../shared/types.ts";
import { useSessionAgents, type AgentRef } from "./agents.tsx";
import { ChatView, type Target } from "./chat-view.tsx";
import { useChat } from "./conversation.tsx";
import { Crumbs } from "./crumbs.tsx";
import { EndedCard } from "./ended.tsx";
import { Dot, PanelIcon } from "./icons.tsx";
import { isCovered } from "./layers.ts";
import { SessionPanel, stillRunning } from "./session-panel.tsx";
import type { Terminals } from "./terminals.ts";
import type { FileHow } from "./file-acts.ts";
import type { Doc } from "./viewer.tsx";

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
  readonly sessions: readonly Session[];
  readonly schedules: readonly Schedule[];
  /** A file or an agent's conversation is open on the right, where the panel stands otherwise. */
  readonly isPlaceTaken: boolean;
  onFreePlace(): void;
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
  onSchedule(id: string): void;
  onNewSchedule(topic: string): void;
  onDoc(doc: Doc): void;
  onFile(path: string, how?: FileHow): void;
  onAgent(agent: AgentRef): void;
  onStop(): void;
  onStartAgain(): void;
  onOpenAgain(): void;
  onContinue(kind: "session" | "coordinator"): void;
};

const PANEL_KEY = "mag.session-panel";
/** Narrower than this the chat needs the room, until the person asks for the panel. */
const ROOM_FOR_PANEL = 1200;

/** As the person left it, in any session; before they did, where there is room. */
const isPanelOn = (): boolean => (localStorage.getItem(PANEL_KEY) ?? (window.innerWidth >= ROOM_FOR_PANEL ? "on" : "off")) === "on";

export const SessionView: React.FC<SessionViewProps> = (props) => {
  const { session, view } = props;
  const id = session.id;
  const running = session.status !== "closed";
  const read = useChat(id, running, session.status);
  const isInTurn = session.status === "working" || session.status === "needs-you";
  const chat = React.useMemo(() => ({ ...read, items: markAsked(markCutOff(read.items, isInTurn), props.asks) }), [read, isInTurn, props.asks]);
  const host = React.useRef<HTMLDivElement>(null);
  const agents = useSessionAgents(session, chat.items, props.onAgent);
  const [panel, setPanel] = React.useState(isPanelOn);
  /** The ⌘Fs pressed in a session: with each the panel's search takes the cursor, and in no other session. */
  const [search, setSearch] = React.useState({ session: id, count: 0 });
  const [target, setTarget] = React.useState<Target | null>(null);
  const active = agents.atWork.length + stillRunning(session, agents).length;
  const isPanelShown = panel && !props.isPlaceTaken;
  const showPanel = (on: boolean) => {
    localStorage.setItem(PANEL_KEY, on ? "on" : "off");
    setPanel(on);
    if (on) props.onFreePlace();
  };
  const togglePanel = () => {
    setSearch({ session: id, count: 0 });
    showPanel(!isPanelShown);
  };

  React.useEffect(() => {
    setTarget(null);
    setSearch({ session: id, count: 0 });
  }, [id]);

  // Once the conversation is there.
  React.useEffect(() => {
    if (!props.goTo) return;
    // Who comes for a question names it: it stands in the chat at the call that asked, or at its end.
    const id = callThatAsked(chat.items, props.goTo.id) || props.goTo.id;
    if (chat.items.some(i => i.id === id) || chat.questions?.[id]) setTarget({ ...props.goTo, id });
  }, [props.goTo, chat.items.length > 0]);

  const find = React.useRef<() => void>(() => undefined);
  find.current = () => {
    showPanel(true);
    setSearch(now => ({ session: id, count: now.session === id ? now.count + 1 : 1 }));
  };
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || !e.metaKey || e.shiftKey || isCovered()) return;
      e.preventDefault();
      find.current();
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
          via={props.schedule ? { title: props.schedule.title, onOpen() { props.onSchedule(props.schedule?.id ?? ""); } } : undefined}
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
        <button
          className="iconbtn idx"
          title={`${isPanelShown ? "Hide" : "Show"} what this session has  ⌘F`}
          aria-label="What this session has"
          aria-expanded={isPanelShown}
          onClick={togglePanel}
        >
          {active > 0 && !isPanelShown
            ? (
                <>
                  <Dot mark={agents.atWork.length > 0 ? "working" : "waits"} />
                  {active}
                </>
              )
            : null}
          <PanelIcon />
        </button>
      </header>
      <div className="beside">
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
                  agents={agents}
                  onStop={props.onStop}
                  onStartAgain={props.onStartAgain}
                  onOpenAgain={props.onOpenAgain}
                  onContinue={props.onContinue}
                />
              )
            : null}
          {/* Kept while the chat is shown, so the session's screen is there the moment it is needed. */}
          <div className="terminal-host" hidden={view === "chat"} ref={host} />
          {view === "terminal" && !running
            ? (
                <div className="terminal-over">
                  {session.ended && !session.goesOn && session.status === "closed"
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
        {panel
          ? (
              <SessionPanel
                key={id}
                hidden={!isPanelShown}
                session={session}
                sessions={props.sessions}
                schedules={props.schedules}
                tree={props.tree}
                items={chat.items}
                agents={agents}
                search={search.session === id ? search.count : 0}
                onMessage={(message) => {
                  props.onView("chat");
                  setTarget({ id: message });
                }}
                onSession={props.onSession}
                onSchedule={props.onSchedule}
                onNewSchedule={() => props.onNewSchedule(session.topic)}
                onFile={props.onFile}
                onDoc={props.onDoc}
              />
            )
          : null}
      </div>
    </>
  );
};
