import { ago } from "./time.ts";
import type { AgentRun, ChatItem, ChatTool } from "./transcript.ts";
import { begins } from "./turns.ts";

// An agent is no step of the session's work: it works for minutes or hours, has a conversation and a report of its own,
// and can fail. How one stands is told from what the harness wrote, and from nothing else: that it ended, and how, is a
// line in the conversation it was sent from; what it does now is the last line of its own file. "Working" is said only
// of one that no line says ended while the process that runs it is there.

/** A call that sent an agent. */
export type AgentCall = ChatTool & { readonly agent: AgentRun };

/** What an agent that no line says ended does now, as its own file tells. */
export type AgentNow = {
  /** The harness's id of the agent; "" when no file of it was found. */
  readonly id: string;
  /** The last step it began, in a line; "" before its first. */
  readonly step: string;
  /** When it last wrote to its file; "" when there is none. */
  readonly at: string;
  /** It wrote since the session's process began: that process may still run it. */
  readonly alive: boolean;
};

/** What the agents of a conversation do now, by the call that sent each. */
export type AgentsNow = { readonly stamp: string; readonly now: Readonly<Record<string, AgentNow>> };

/**
 * How an agent stands.
 * - working: no line says it ended, and the process that runs it is there
 * - finished, failed, stopped: as the harness wrote at its end
 * - cut: no line says it ended, and nothing runs it any more
 * - unknown: its file has not been looked at yet
 */
export type AgentState = "working" | "finished" | "failed" | "stopped" | "cut" | "unknown";

/** An agent's conversation, read from its own file. */
export type AgentChat = {
  readonly stamp: string;
  readonly id: string;
  /** What it was sent for, in the words of the one that sent it. */
  readonly name: string;
  /** The kind of agent ("general-purpose", "Explore") and the model it runs on, as the harness noted them. */
  readonly type: string;
  readonly model: string;
  /** The agent that sent it; "" for one the session sent itself. */
  readonly parent: string;
  readonly items: readonly ChatItem[];
  readonly state: AgentState;
  /** The call that sent it, from the conversation it was sent from; null when that does not have it. */
  readonly call: AgentCall | null;
  /** What it does now, while no line says it ended. */
  readonly self: AgentNow | null;
  /** What its own agents do now, by their calls. */
  readonly now: Readonly<Record<string, AgentNow>>;
  /** The harness no longer has its file. */
  readonly gone: boolean;
};

/** What is known of the process that would run an agent. */
export type Runs = {
  /** The session's process is there. */
  readonly runs: boolean;
  /** The one that sent the agents is at work now: a session in its turn, an agent that has not ended. */
  readonly working: boolean;
};

export const isAgentCall = (item: ChatItem): item is AgentCall => item.kind === "tool" && item.agent !== undefined;

/** Every agent a conversation sent, as its calls stand in it. */
export const agentsIn = (items: readonly ChatItem[]): readonly AgentCall[] => items.filter(isAgentCall);

/**
 * How each agent of a conversation stands, by its call. One the conversation waits for (sent in the foreground) works
 * while that turn goes on; one sent to the background works while its own file says so.
 */
export const agentStates = (items: readonly ChatItem[], now: Readonly<Record<string, AgentNow>> | null, at: Runs): ReadonlyMap<string, AgentState> => {
  const states = new Map<string, AgentState>();
  // What a turn waited for is not waited for once the next one began.
  const lastTurn = items.reduce((last, item, i) => (begins(item) ? i : last), 0);
  items.forEach((item, i) => {
    if (!isAgentCall(item)) return;
    const { end, background } = item.agent;
    if (end) return void states.set(item.id, end.how);
    if (!at.runs) return void states.set(item.id, "cut");
    if (!background) return void states.set(item.id, !item.done && at.working && i >= lastTurn ? "working" : "cut");
    // One whose file nobody looked at yet is not said to work, nor to have been cut.
    const seen = now?.[item.id];
    states.set(item.id, !seen ? "unknown" : seen.alive ? "working" : "cut");
  });
  return states;
};

const MINUTE = 60_000;
/** An agent that wrote nothing for this long is said to be quiet: a long command, or a long thought. */
export const QUIET_MS = 2 * MINUTE;

/** "42s", "14 min", "1 h 18 min": how long an agent works or worked. */
export const agentTime = (ms: number): string => {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < MINUTE) return `${Math.floor(ms / 1000)}s`;
  const min = Math.floor(ms / MINUTE);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 > 0 ? ` ${min % 60} min` : ""}`;
};

/**
 * How long it worked: as the harness counted, or from its start to its end; while it works, until now; of one that was
 * cut, until it last wrote.
 */
export const agentMs = (call: AgentCall, state: AgentState, clock: number, now?: AgentNow): number => {
  const started = Date.parse(call.startedAt);
  if (state === "working") return clock - started;
  if (call.agent.ms !== undefined) return call.agent.ms;
  if (call.agent.end) return Date.parse(call.agent.end.at) - started;
  return state === "cut" && now?.at ? Date.parse(now.at) - started : Number.NaN;
};

/** Why an agent failed, for a row: without the words the harness puts around every error of a request. */
export const shortWhy = (why: string): string => why.replace(/^Agent terminated early due to an API error:\s*/, "").replace(/\s*\(error type [^)]*\)\s*$/, "") || why;

const steps = (n: number | undefined): string => (n === undefined ? "" : n === 1 ? "1 step" : `${n} steps`);

/**
 * What an agent's row says after its name. Of one that is quiet it says since when, and never that it hangs: a command
 * may run for an hour without a line.
 */
export const agentSaid = (call: AgentCall, state: AgentState, now: AgentNow | undefined, clock: number): string => {
  if (state === "working") {
    const quiet = now?.at && clock - Date.parse(now.at) >= QUIET_MS ? `${ago(now.at, clock)} ago` : "";
    return [now?.step ?? "", quiet].filter(Boolean).join(" · ");
  }
  if (state === "finished") return steps(call.agent.steps);
  if (state === "failed") return call.agent.end?.why ? `failed: ${shortWhy(call.agent.end.why)}` : "failed";
  if (state === "stopped") return ["stopped", steps(call.agent.steps)].filter(Boolean).join(" · ");
  return state === "cut" ? "did not finish" : "";
};

/** "3 agents working", "1 agent working". */
export const workingWords = (count: number): string => `${count} agent${count === 1 ? "" : "s"} working`;

const OVER: readonly (readonly [AgentState, string])[] = [["finished", "finished"], ["failed", "failed"], ["stopped", "stopped"], ["cut", "did not finish"]];

/** "14 finished · 1 failed": how the agents that are over ended, in a line. Those not looked at yet are counted apart. */
export const agentsWords = (states: readonly AgentState[]): string => {
  const said = [...OVER, ["unknown", "earlier"] as const].map(([state, word]) => ({ word, count: states.filter(s => s === state).length }));
  return said.filter(o => o.count > 0).map(o => `${o.count} ${o.word}`).join(" · ");
};
