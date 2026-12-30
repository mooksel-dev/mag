import React from "react";
import { api } from "../../preload/api.ts";
import { agentMs, agentSaid, agentStates, agentTime, agentsIn, workingWords, type AgentCall, type AgentNow, type AgentState } from "../../shared/agents.ts";
import type { Mark } from "../../shared/status.ts";
import type { ChatItem } from "../../shared/transcript.ts";
import type { Session } from "../../shared/types.ts";
import { ChevronIcon, Dot } from "./icons.tsx";

// An agent a session sent, in the chat: a row of its own, which says how the agent stands for as long as it lives, and
// opens its conversation beside the chat. While some of them work, a line at the end of the chat says so.

/** An agent to show: the session it is of, and its id (or the call that sent it, while the id is not known). */
export type AgentRef = { readonly session: string; readonly agent: string; readonly name: string };

/** What a row of an agent has to know of the conversation it stands in. */
type AgentsAround = {
  readonly session: string;
  readonly states: ReadonlyMap<string, AgentState>;
  readonly now: Readonly<Record<string, AgentNow>>;
  /** Shows an agent's conversation beside the chat. */
  onAgent?(agent: AgentRef): void;
};

export const AgentsContext = React.createContext<AgentsAround | null>(null);

const NOTHING: Readonly<Record<string, AgentNow>> = {};

/**
 * What the agents of a session that no line says ended do now. Asked for while there are such, and again whenever one
 * of them writes or the session's process starts or ends. null until it is known.
 */
export const useAgentsNow = (session: string, items: readonly ChatItem[], status: string): Readonly<Record<string, AgentNow>> | null => {
  const open = React.useMemo(() => agentsIn(items).filter(call => !call.agent.end).map(call => call.id).join(), [items]);
  const [kept, setKept] = React.useState<{ readonly session: string; readonly now: Readonly<Record<string, AgentNow>> } | null>(null);
  React.useEffect(() => {
    if (!open) return;
    let alive = true;
    let stamp: string | undefined;
    const load = async () => {
      const next = await api().invoke("session:agents", session, stamp).catch(() => null);
      if (!alive || !next) return;
      stamp = next.stamp;
      setKept({ session, now: next.now });
    };
    void load();
    const off = api().onAgents(changed => changed === session && void load());
    return () => {
      alive = false;
      off();
    };
  }, [session, open, status]);
  if (!open) return NOTHING;
  return kept?.session === session ? kept.now : null;
};

/** The agents a session sent, and how each stands now. */
export type SessionAgents = {
  /** What their rows read. */
  readonly around: AgentsAround;
  /** All of them, the first one sent first. */
  readonly calls: readonly AgentCall[];
  readonly atWork: readonly AgentCall[];
  /** Their ids at the harness, as far as it told them. */
  readonly known: ReadonlySet<string>;
};

export const useSessionAgents = (session: Session, items: readonly ChatItem[], onAgent: (agent: AgentRef) => void): SessionAgents => {
  const { id, status } = session;
  const now = useAgentsNow(id, items, status);
  return React.useMemo(() => {
    const calls = agentsIn(items);
    const states = agentStates(items, now, { runs: status !== "closed", working: ["working", "needs-you", "starting"].includes(status) });
    return {
      around: { session: id, states, now: now ?? {}, onAgent },
      calls,
      atWork: calls.filter(call => states.get(call.id) === "working"),
      known: new Set(calls.map(call => call.agent.id).filter(Boolean)),
    };
  }, [id, items, now, status, onAgent]);
};

const TICK_MS = 5000;

/** The time, told again every few seconds while something is counted by it. */
export const useClock = (counting: boolean): number => {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    if (!counting) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [counting]);
  return now;
};

const MARKS: Readonly<Record<AgentState, Mark>> = { working: "working", finished: "done", failed: "failed", stopped: "quiet", cut: "quiet", unknown: "quiet" };

const TITLES: Readonly<Record<AgentState, string>> = {
  working: "It works now",
  finished: "",
  failed: "",
  stopped: "Someone stopped it before it was done",
  cut: "Nothing says it ended, and nothing runs it any more: Claude Code's process ended while it worked",
  unknown: "",
};

type AgentRowProps = {
  readonly call: AgentCall;
  /** Among agents only: that it is one is said above. */
  readonly bare?: boolean;
};

/** An agent in a line: how it stands, what it was sent for, what it does now or how it ended, and for how long. */
export const AgentRow: React.FC<AgentRowProps> = ({ call, bare }) => {
  const around = React.useContext(AgentsContext);
  const state = around?.states.get(call.id) ?? call.agent.end?.how ?? "unknown";
  const now = around?.now[call.id];
  const clock = useClock(state === "working");
  const open = around?.onAgent;
  return (
    <button
      className="step agent"
      data-state={state}
      title={(state === "failed" ? call.agent.end?.why : TITLES[state]) || undefined}
      disabled={!open}
      onClick={() => open?.({ session: around?.session ?? "", agent: call.agent.id || now?.id || call.id, name: call.summary })}
    >
      <Dot mark={MARKS[state]} />
      {bare ? null : <span className="v">Agent</span>}
      <span className="what words">{call.summary || "Agent"}</span>
      <span className={`said ${state === "failed" ? "bad" : ""}`}>{agentSaid(call, state, now, clock)}</span>
      <span className="dur">{agentTime(agentMs(call, state, clock, now))}</span>
    </button>
  );
};

/** Whether the person unfolded the line, by session: it stays as they left it. */
const UNFOLDED = new Map<string, boolean>();

/** The agents of a session that work now: one line at the end of the chat, and all of them under it when it is opened. */
export const AgentsLine: React.FC<{ readonly session: string; readonly calls: readonly AgentCall[] }> = ({ session, calls }) => {
  const [open, setOpen] = React.useState(() => UNFOLDED.get(session) ?? false);
  const clock = useClock(calls.length > 0);
  React.useEffect(() => setOpen(UNFOLDED.get(session) ?? false), [session]);
  if (calls.length === 0) return null;
  const longest = Math.max(...calls.map(call => clock - Date.parse(call.startedAt)));
  const turn = () => {
    UNFOLDED.set(session, !open);
    setOpen(!open);
  };
  return (
    <>
      <div className={`note opens agents-now ${open ? "open" : ""}`} onClick={turn}>
        <Dot mark="working" />
        <span className="line">
          {workingWords(calls.length)}
          {calls.length > 1 ? " · longest " : " · "}
          {agentTime(longest)}
        </span>
        <button className="chev" aria-expanded={open} aria-label={open ? "Fold them" : "Show them"}>
          <ChevronIcon />
        </button>
      </div>
      {open
        ? (
            <div className="inside-turn">
              {calls.map(call => <AgentRow key={call.id} call={call} bare />)}
            </div>
          )
        : null}
    </>
  );
};
