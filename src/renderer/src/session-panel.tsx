import React from "react";
import { agentsWords, type AgentCall } from "../../shared/agents.ts";
import { sessionsFrom, waitsIn } from "../../shared/results.ts";
import { nextLabel } from "../../shared/schedule.ts";
import { findMessages, myMessages, outcomes, type Said } from "../../shared/session-index.ts";
import { firstLine, isTimer, markOf, waitWords } from "../../shared/status.ts";
import { clock, shortClock } from "../../shared/time.ts";
import type { ChatItem } from "../../shared/transcript.ts";
import { titlesTo } from "../../shared/tree.ts";
import { rolesOf } from "../../shared/roles.ts";
import type { BackgroundTask, Schedule, Session, Topic } from "../../shared/types.ts";
import { AgentRow, AgentsContext, type SessionAgents } from "./agents.tsx";
import { howOf, type FileHow } from "./file-acts.ts";
import { ClockIcon, Dot, FileIcon, OutIcon, SessionDot } from "./icons.tsx";
import { Folded, Link, Rows, Section } from "./page-parts.tsx";
import type { Doc } from "./viewer.tsx";

// The panel of a session, beside its chat: what it handed out, what still runs and what came of it, each a click away.
// What is over is a line; what there is none of is said once, at the end.

const QUIET_SHOWN = 3;
const OUTCOMES_SHOWN = 3;
const LONG_SHOWN = 12;
const FOUND_SHOWN = 36;

/** What the session left running behind, but the agents: those have rows of their own. */
export const stillRunning = (session: Session, agents: SessionAgents): readonly BackgroundTask[] => (session.background ?? []).filter(t => !agents.known.has(t.id));

type SessionPanelProps = {
  readonly session: Session;
  readonly sessions: readonly Session[];
  readonly schedules: readonly Schedule[];
  readonly tree: Topic;
  readonly items: readonly ChatItem[];
  readonly agents: SessionAgents;
  /** Something else stands in its place: it stays as the person left it meanwhile. */
  readonly hidden: boolean;
  /** The search field takes the cursor, again with each new number. */
  readonly search: number;
  onMessage(id: string): void;
  onSession(id: string): void;
  onSchedule(id: string): void;
  onNewSchedule(): void;
  onFile(path: string, how?: FileHow): void;
  onDoc(doc: Doc): void;
};

export const SessionPanel: React.FC<SessionPanelProps> = (props) => {
  const { items } = props;
  const [query, setQuery] = React.useState("");
  const field = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (props.search > 0) field.current?.select();
  }, [props.search]);
  const found = findMessages(items, query);
  return (
    <aside className="panel" hidden={props.hidden} aria-label="What this session has">
      <input
        ref={field}
        value={query}
        placeholder="Find in this session  ⌘F"
        onChange={e => setQuery(e.target.value)}
        onKeyDown={(e) => {
          const first = found[0];
          if (e.key === "Enter" && first) props.onMessage(first.id);
          if (e.key !== "Escape") return;
          // It is about the words here, and must not stop the session.
          e.preventDefault();
          if (query) setQuery("");
          else field.current?.blur();
        }}
      />
      {query.trim() ? <Found found={found} onMessage={props.onMessage} /> : <Parts {...props} />}
    </aside>
  );
};

const Found: React.FC<{ readonly found: readonly Said[]; onMessage(id: string): void }> = props => (
  <section>
    {props.found.length === 0 ? <p className="none">Nothing said here has that.</p> : null}
    {props.found.slice(0, FOUND_SHOWN).map(said => (
      <button key={said.id} className="prow" title={said.text} onClick={() => props.onMessage(said.id)}>
        <span className="x">{said.text}</span>
        <span className="m">{said.mine ? "you" : ""}</span>
      </button>
    ))}
  </section>
);

const Parts: React.FC<SessionPanelProps> = (props) => {
  const { session, items, agents } = props;
  const topic = titlesTo(props.tree, session.topic);
  /** A moved session knows the topic it started in, until it starts again. */
  const knows = session.goesBy?.topic ?? session.topic;
  const { open, closed } = sessionsFrom(session, props.sessions);
  const running = stillRunning(session, agents);
  const schedules = props.schedules
    .filter(s => s.topic === session.topic)
    .sort((a, b) => Number(b.id === session.schedule) - Number(a.id === session.schedule));
  const out = outcomes(items);
  const mine = myMessages(items);
  const missing = [
    ...(open.length + closed.length === 0 ? ["no sessions from here"] : []),
    ...(agents.calls.length === 0 ? ["no agents"] : []),
    ...(running.length === 0 ? ["no commands or timers left running"] : []),
    ...(schedules.length === 0 ? [`no schedules in ${topic.at(-1)?.title ?? ""}`] : []),
  ].join(", ");
  const roles = rolesOf(session, props.sessions);
  return (
    <>
      {roles.length > 0
        ? (
            <Section title="Where it comes from">
              {roles.map(role => (
                <button key={`${role.is} ${role.session}`} className="prow role" disabled={!role.session} title={role.title} onClick={() => props.onSession(role.session)}>
                  <span className="k">{role.is}</span>
                  <span className="x">{role.name || "a session that was deleted"}</span>
                  {role.note ? <span className="m">{role.note}</span> : null}
                </button>
              ))}
            </Section>
          )
        : null}
      {open.length + closed.length > 0 ? <Sessions open={open} closed={closed} onSession={props.onSession} /> : null}
      {agents.calls.length > 0 ? <Agents agents={agents} /> : null}
      {running.length > 0
        ? (
            <Section title="Still running">
              {running.map(task => (
                <div key={task.id} className="prow still" title={task.label}>
                  {isTimer(task) ? <ClockIcon /> : <Dot mark="waits" title="It started this and left it running" />}
                  <span className="x">{task.label}</span>
                  <span className="m">{task.next ? `next ${clock(task.next)}` : ""}</span>
                </div>
              ))}
            </Section>
          )
        : null}
      {schedules.length > 0
        ? (
            <Section title="Schedules">
              {schedules.map(s => (
                <button key={s.id} className={`prow ${s.on ? "" : "dim"}`} title={s.id === session.schedule ? "This session is a run of it" : undefined} onClick={() => props.onSchedule(s.id)}>
                  <ClockIcon />
                  <span className="x">{s.title}</span>
                  <span className="m">{nextLabel(s)}</span>
                </button>
              ))}
            </Section>
          )
        : null}
      {out.length > 0
        ? (
            <Section title="Came out">
              <Rows shown={OUTCOMES_SHOWN}>
                {out.map(o =>
                  o.kind === "file"
                    ? (
                        <button
                          key={o.path}
                          className="prow"
                          title={o.path}
                          onClick={e => props.onFile(o.path, howOf(e))}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            props.onFile(o.path, howOf(e));
                          }}
                        >
                          <FileIcon />
                          <span className="x">{o.name}</span>
                        </button>
                      )
                    : (
                        <button key={o.url} className="prow" title={o.url} onClick={() => window.open(o.url)}>
                          <OutIcon />
                          <span className="x">{o.name}</span>
                        </button>
                      ))}
              </Rows>
            </Section>
          )
        : null}
      <div className="rest">
        {mine.length > 0
          ? (
              <Folded title={mine.length === 1 ? "1 message of yours" : `${mine.length} messages of yours`}>
                <Rows shown={LONG_SHOWN}>
                  {mine.map(said => (
                    <button key={said.id} className="prow" title={said.text.slice(0, 400)} onClick={() => props.onMessage(said.id)}>
                      <span className="x">{firstLine(said.text, 120)}</span>
                    </button>
                  ))}
                </Rows>
              </Folded>
            )
          : null}
        <p className="none">
          {"What it knows: "}
          <Link title="What its topic gives a session at the start, as it is now" onClick={() => props.onDoc({ kind: "gets", topic: knows })}>{titlesTo(props.tree, knows).map(t => t.title).join(" + ")}</Link>
        </p>
        {missing
          ? (
              <p className="none">
                {`${missing.charAt(0).toUpperCase()}${missing.slice(1)}. `}
                {schedules.length === 0 ? <Link title="A session that starts here by the clock" onClick={props.onNewSchedule}>New schedule</Link> : null}
              </p>
            )
          : null}
      </div>
    </>
  );
};

type SessionsProps = {
  readonly open: readonly Session[];
  readonly closed: readonly Session[];
  onSession(id: string): void;
};

const WORDS: Readonly<Record<string, string>> = { needs: "waits for you", failed: "stopped", unread: "unread", working: "working" };

const Sessions: React.FC<SessionsProps> = (props) => {
  const row = (s: Session) => {
    const mark = markOf(s);
    return (
      <button key={s.id} className={`prow ${mark} ${s.hidden ? "old" : ""}`} title={[s.name, ...waitsIn(s).map(wait => waitWords(wait)), s.lastMessage].filter(Boolean).join("\n\n")} onClick={() => props.onSession(s.id)}>
        <SessionDot session={s} />
        <span className="x">{s.name}</span>
        <span className="m">{WORDS[mark] ?? shortClock(s.lastActiveAt)}</span>
      </button>
    );
  };
  // Whatever is not simply done stands there, however many there are.
  const busy = props.open.filter(s => markOf(s) !== "done").length;
  return (
    <Section title="Sessions from here">
      <Rows shown={Math.max(busy, QUIET_SHOWN)}>{props.open.map(row)}</Rows>
      {props.closed.length > 0
        ? (
            <Folded title={`${props.closed.length} closed`} hint="Their conversations are kept: any of them opens again">
              <Rows shown={LONG_SHOWN}>{props.closed.map(row)}</Rows>
            </Folded>
          )
        : null}
    </Section>
  );
};

const Agents: React.FC<{ readonly agents: SessionAgents }> = ({ agents }) => {
  const over = agents.calls.filter(call => !agents.atWork.includes(call)).reverse();
  const row = (call: AgentCall) => <AgentRow key={call.id} call={call} bare />;
  return (
    <AgentsContext.Provider value={agents.around}>
      <Section title="Agents">
        {agents.atWork.map(row)}
        {over.length > 0
          ? (
              <Folded title={agentsWords(over.map(call => agents.around.states.get(call.id) ?? "unknown"))}>
                <Rows shown={LONG_SHOWN}>{over.map(row)}</Rows>
              </Folded>
            )
          : null}
      </Section>
    </AgentsContext.Provider>
  );
};
