import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { agentStates, agentsIn, type AgentCall, type AgentChat, type AgentNow, type AgentsNow, type AgentState, type Runs } from "../shared/agents.ts";
import { toolSummary, toolVerb, type ChatItem } from "../shared/transcript.ts";
import type { Chat } from "../shared/types.ts";

// The agents a session sent, read from what the harness keeps of them: beside a conversation's transcript a folder
// "subagents" with a file agent-<id>.jsonl for each, written like a transcript, and agent-<id>.meta.json that says what
// the agent is and which call sent it. mag keeps nothing of its own about them, and listens to no hook for them: of an
// agent that was stopped the harness sends none, while its files and the session's transcript have all of it.

/** What the harness notes of an agent as it starts. */
type About = {
  readonly id: string;
  readonly file: string;
  /** The call that sent it. */
  readonly call: string;
  readonly name: string;
  readonly type: string;
  readonly model: string;
  /** The agent that sent it; "" for one the session sent. */
  readonly parent: string;
};

const META = /^agent-(.+)\.meta\.json$/;

const word = (value: unknown): string => (typeof value === "string" ? value : "");

/** The agents the harness has files of in a folder; `whole`: every note of one could be read. */
const aboutIn = (folder: string): { readonly about: readonly About[]; readonly whole: boolean } => {
  let whole = true;
  const about = readdirSync(folder).flatMap((name): readonly About[] => {
    const id = META.exec(name)?.[1];
    if (!id) return [];
    try {
      const meta = JSON.parse(readFileSync(join(folder, name), "utf8")) as Readonly<Record<string, unknown>>;
      return [{ id, file: join(folder, `agent-${id}.jsonl`), call: word(meta.toolUseId), name: word(meta.description), type: word(meta.agentType), model: word(meta.model), parent: word(meta.parentAgentId) }];
    } catch {
      // One the harness is writing: it is read the next time.
      whole = false;
      return [];
    }
  });
  return { about, whole };
};

/** So much of a file's end has an agent's last step, unless a single line is longer. */
const TAIL = 256 * 1024;
const LONG_TAIL = 4 * 1024 * 1024;

const tailOf = (file: string, size: number, length: number): string => {
  const from = Math.max(0, size - length);
  const bytes = Buffer.alloc(size - from);
  const fd = openSync(file, "r");
  try {
    return bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, from)).toString("utf8");
  } finally {
    closeSync(fd);
  }
};

type Block = { readonly type?: string; readonly name?: string; readonly input?: Record<string, unknown> };

/** What the end of an agent's file says: the last step it began ("" before its first), and when it last wrote ("" when no line says). */
export type Last = { readonly step: string; readonly at: string };

/** The same, as far as these lines tell: null for what none of them says. */
const lastIn = (lines: readonly string[], agent: string): { readonly step: string | null; readonly at: string | null } => {
  let step: string | null = null;
  let at: string | null = null;
  for (let i = lines.length - 1; i >= 0 && (step === null || at === null); i--) {
    const raw = lines[i] ?? "";
    // The harness's own long lines between an agent's are not read.
    if (!raw.startsWith("{") || !raw.includes("\"agentId\"") || (at !== null && !raw.includes("\"tool_use\""))) continue;
    try {
      const line = JSON.parse(raw) as { readonly type?: string; readonly agentId?: string; readonly timestamp?: string; readonly message?: { readonly content?: readonly Block[] | string } };
      if (line.agentId !== agent) continue;
      at ??= line.timestamp ?? null;
      const content = line.message?.content;
      const began = line.type === "assistant" && Array.isArray(content) ? content.filter(b => b.type === "tool_use").at(-1) : undefined;
      if (began) step = [toolVerb({ name: began.name ?? "Tool", done: false }), toolSummary(began.name ?? "Tool", began.input ?? {})].filter(Boolean).join(" ");
    } catch {
      // The start of the tail is the end of a line, and its end may be a line that is being written.
    }
  }
  return { step, at };
};

/** The last step an agent began and when it last wrote, read from the end of its file. */
export const lastOf = (file: string, agent: string): Last => {
  const size = statSync(file).size;
  let at = "";
  for (const length of [TAIL, LONG_TAIL]) {
    const last = lastIn(tailOf(file, size, length).split("\n"), agent);
    at ||= last.at ?? "";
    if (last.step !== null) return { step: last.step, at };
    if (size <= length) break;
  }
  return { step: "", at };
};

type AgentsDeps = {
  /** The chat in a file, read only as far as it grew; `agent`: the file is that agent's. */
  readFile(key: string, file: string | null, agent?: string): Chat;
};

export const createAgents = (deps: AgentsDeps) => {
  /** What the end of each file says, as long as the file is as it was. */
  const ends = new Map<string, { readonly mark: string; readonly last: Last }>();
  /** The agents of each folder, until a file comes to it or leaves it: a session has dozens, and is asked about often. */
  const known = new Map<string, { readonly mark: number; readonly about: readonly About[] }>();
  const aboutOf = (folders: readonly string[]): readonly About[] =>
    folders.flatMap((folder) => {
      if (!existsSync(folder)) return [];
      const mark = statSync(folder).mtimeMs;
      const kept = known.get(folder);
      if (kept?.mark === mark) return kept.about;
      const read = aboutIn(folder);
      if (read.whole) known.set(folder, { mark, about: read.about });
      return read.about;
    });

  /** What the agents that no line says ended do now. `since`: when the session's process began; "" when it has none. */
  const now = (about: readonly About[], open: readonly AgentCall[], since: string): AgentsNow => {
    const began = since ? Date.parse(since) : Number.POSITIVE_INFINITY;
    const marks: string[] = [];
    const seen = open.map((call): readonly [string, AgentNow] => {
      const of = about.find(a => (a.call !== "" && a.call === call.id) || (call.agent.id !== "" && a.id === call.agent.id));
      if (!of || !existsSync(of.file)) return [call.id, { id: "", step: "", at: "", alive: false }];
      const info = statSync(of.file);
      const mark = `${info.size}:${info.mtimeMs}`;
      const kept = ends.get(of.file);
      const last = kept?.mark === mark ? kept.last : lastOf(of.file, of.id);
      ends.set(of.file, { mark, last });
      // When it wrote is what its own lines say: a file's date changes when the file is copied.
      const at = last.at || new Date(info.mtimeMs).toISOString();
      const alive = Date.parse(at) >= began;
      marks.push(`${call.id}:${mark}:${alive}`);
      return [call.id, { id: of.id, step: last.step, at, alive }];
    });
    return { stamp: marks.join("|"), now: Object.fromEntries(seen) };
  };

  /** The agents among these that nothing says ended. */
  const openIn = (items: readonly ChatItem[]): readonly AgentCall[] => agentsIn(items).filter(call => !call.agent.end);

  return {
    /** What a session's agents do now: of the conversations in these transcripts, whose agents lie in these folders. */
    now(items: readonly ChatItem[], folders: readonly string[], since: string): AgentsNow {
      const open = openIn(items);
      return open.length === 0 ? { stamp: "", now: {} } : now(aboutOf(folders), open, since);
    },

    /**
     * An agent's conversation, by the agent's id or by the call that sent it: of one that failed at once the conversation
     * it was sent from never had the id. `sent`: the conversation of the session, from which the agents it sent itself
     * are known; `at`: how the session stands.
     */
    read(agent: string, folders: readonly string[], sent: readonly ChatItem[], since: string, at: Runs): AgentChat {
      const about = aboutOf(folders);
      const of = about.find(a => a.id === agent) ?? about.find(a => a.call !== "" && a.call === agent);
      const gone: AgentChat = { stamp: "gone", id: agent, name: "", type: "", model: "", parent: "", items: [], state: "unknown", call: null, self: null, now: {}, gone: true };
      if (!of || !existsSync(of.file)) return gone;
      const chat = deps.readFile(`agent:${of.file}`, of.file, of.id);
      // The one that sent it knows how it stands: the session, or the agent above it, which stands as its own sender says.
      const above = (id: string, depth = 0): { readonly items: readonly ChatItem[]; readonly at: Runs } => {
        const parent = about.find(a => a.id === id);
        if (!parent || depth > 8) return { items: sent, at };
        const from = above(parent.parent, depth + 1);
        const own = deps.readFile(`agent:${parent.file}`, parent.file, parent.id).items;
        const states = agentStates(from.items, now(about, openIn(from.items), since).now, from.at);
        const call = agentsIn(from.items).find(c => c.id === parent.call || c.agent.id === parent.id);
        return { items: own, at: { runs: at.runs, working: call !== undefined && states.get(call.id) === "working" } };
      };
      const from = above(of.parent);
      const call = agentsIn(from.items).find(c => c.id === of.call || c.agent.id === of.id) ?? null;
      const around = now(about, openIn(from.items), since);
      const state: AgentState = call ? agentStates(from.items, around.now, from.at).get(call.id) ?? "unknown" : "unknown";
      const below = now(about, openIn(chat.items), since);
      return {
        stamp: [chat.stamp, state, around.stamp, below.stamp].join("|"),
        id: of.id,
        name: of.name || call?.summary || "",
        type: of.type,
        model: of.model,
        parent: of.parent,
        items: chat.items,
        state,
        call,
        self: call ? around.now[call.id] ?? null : null,
        now: below.now,
        gone: false,
      };
    },
  };
};

export type Agents = ReturnType<typeof createAgents>;
