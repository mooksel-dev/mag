// A session's conversation as a chat, read from the transcript the harness writes (~/.claude/projects/<dir>/<id>.jsonl).
// mag only reads it: the format is the harness's own and may change, so anything this does not know is left out, and
// the terminal stays the session's truth.
//
// An agent the session sent has a conversation of its own, in a file beside the session's, written the same way. Of
// the agent itself the session's transcript says what the harness knows: its id when it starts, and how it ended, at
// the moment it does. The call that sent it carries that.

import { DRAW_TOOL } from "./drawing.ts";
import { newsNote } from "./news.ts";
import { serverTitle } from "./outside-steps.ts";

export type ChatTool = {
  readonly kind: "tool";
  readonly id: string;
  readonly name: string;
  /** One line: what the call did ("pnpm test", "sessions.ts"). */
  readonly summary: string;
  /** What the call itself says it is for, where the tool asks for that: it is written to be read, and quotes no argument. */
  readonly description?: string;
  /** What it was given, shown when opened: the command, the edit, the query. */
  readonly input: string;
  /** The file it read or changed; "" for a call on no file. */
  readonly path: string;
  readonly startedAt: string;
  /** How long it took; 0 while it runs. */
  readonly tookMs: number;
  /** For an edit: the text it replaced and the text it put in. */
  readonly edit: { readonly before: string; readonly after: string } | null;
  /** For a drawing: all of what was drawn. */
  readonly drawing?: string;
  readonly result: string;
  readonly failed: boolean;
  readonly done: boolean;
  /** It has not begun: the person is asked about it. */
  readonly asked?: boolean;
  /** It never came to a result, and none will come: its turn is over, or its process is gone. */
  readonly cutOff?: true;
  /** The call sent an agent: what the transcript says of it. */
  readonly agent?: AgentRun;
};

/** An agent a call sent, as far as the conversation it was sent from tells. */
export type AgentRun = {
  /** The harness's id of the agent; "" while no line has said it. */
  readonly id: string;
  /** The conversation went on without it: its end comes as a notice of the harness's, not as the call's result. */
  readonly background: boolean;
  /** How it ended, as the harness wrote it; nothing while no line says that it did. */
  readonly end?: { readonly at: string; readonly how: "finished" | "failed" | "stopped"; readonly why: string };
  /** The steps it took and how long it worked, as the harness counted them at its end. */
  readonly steps?: number;
  readonly ms?: number;
};

export type ChatItem =
  | {
    readonly kind: "user";
    readonly id: string;
    readonly text: string;
    readonly images: number;
    readonly at: string;
    /** It came in the middle of a turn. */
    readonly midTurn?: boolean;
    /** Nobody typed it: a program sent it, or the harness did by itself. */
    readonly sent?: true;
  }
  | { readonly kind: "assistant"; readonly id: string; readonly text: string; readonly at: string }
  /** A compaction, an interruption, a background task that ended: shown small. */
  | {
    readonly kind: "note";
    readonly id: string;
    readonly text: string;
    readonly at?: string;
    /** Something that ran in the background ended: that begins a turn, unless it came in the middle of one. */
    readonly task?: true;
    /** The call that had started it, when the harness names it. */
    readonly call?: string;
    readonly midTurn?: boolean;
    /** The turn was broken off. */
    readonly stopped?: true;
    /** Claude could not answer: the harness's words for why. */
    readonly failed?: true;
    /** It was the usage limit: until when, by the harness's estimate; "" when it does not say. */
    readonly limit?: { readonly until: string };
    /** What was before it is out of the session's sight: a line across the chat. */
    readonly cut?: true;
    /** Of a compaction: what Claude Code wrote of the talk before it. Nobody said it. */
    readonly compactionSummary?: string;
    /** mag's own word on where the conversation is read from: its copy, nowhere any more, or a copy with something wrong. */
    readonly source?: "copy" | "nothing" | "trouble";
  }
  /** What stood here until the conversation went back to this place: out of the session's sight, and kept to look at. */
  | { readonly kind: "left"; readonly id: string; readonly at: string; readonly items: readonly ChatItem[] }
  | ChatCommand
  | ChatTool;

/** A slash command the person ran ("/model opus"), or one for the shell ("! git status"). */
export type ChatCommand = {
  readonly kind: "command";
  readonly id: string;
  readonly text: string;
  readonly at: string;
  /** What it printed: as the terminal printed it, or as markdown when the harness also wrote that. */
  readonly output?: { readonly text: string; readonly markdown: boolean };
  /** It stands for a prompt, a skill's or one of the person's own: Claude answers it. */
  readonly prompt?: true;
};

type Block = {
  readonly type?: string;
  readonly text?: string;
  readonly id?: string;
  readonly name?: string;
  readonly input?: Record<string, unknown>;
  readonly tool_use_id?: string;
  readonly content?: unknown;
  readonly is_error?: boolean;
};

type Line = {
  readonly type?: string;
  readonly subtype?: string;
  /** A system line's text: a slash command, or what it printed. Of a "queue-operation" line: what was put in the queue. */
  readonly content?: unknown;
  /** Of a "queue-operation" line: "enqueue" when the harness put something there. */
  readonly operation?: string;
  /** The agent whose line it is, in an agent's own file. */
  readonly agentId?: string;
  /** What a tool gave back, as the harness keeps it beside the words for the model. */
  readonly toolUseResult?: unknown;
  readonly uuid?: string;
  /** The line it follows. */
  readonly parentUuid?: string | null;
  /** On a "last-prompt" line: the harness went back to before the message that stood last. */
  readonly explicit?: boolean;
  readonly timestamp?: string;
  /** What the harness put in between: among others, a message it took from its queue in the middle of a turn. */
  readonly attachment?: {
    readonly type?: string;
    readonly prompt?: unknown;
    readonly origin?: { readonly kind?: string };
    readonly content?: unknown;
    /** The harness passed the person's words on to an agent, for it to know what is wanted: nobody said them to the agent. */
    readonly forwardedIntent?: unknown;
  };
  readonly isMeta?: boolean;
  readonly isSidechain?: boolean;
  readonly isCompactSummary?: boolean;
  /** An answer that is none: the request failed, and the text says why. */
  readonly isApiErrorMessage?: boolean;
  /** Of such a line: the kind of error, the status of the answer, and of a usage limit when it is over, in seconds. */
  readonly error?: unknown;
  readonly apiErrorStatus?: unknown;
  readonly quotaLimits?: { readonly resetsAt?: unknown } | null;
  readonly apiErrorParams?: { readonly rate_limit_info?: { readonly resetsAt?: unknown } | null } | null;
  /** Who put a user line there, when it was not the person. */
  readonly origin?: { readonly kind?: string };
  /** How it came: "typed", "queued", "sdk", "system". */
  readonly promptSource?: string;
  readonly message?: {
    /** One answer is written as several lines, a block each, with the same id. */
    readonly id?: string;
    readonly role?: string;
    readonly model?: string;
    readonly content?: string | readonly Block[];
    readonly usage?: {
      readonly input_tokens?: number;
      readonly cache_creation_input_tokens?: number;
      readonly cache_read_input_tokens?: number;
      readonly cache_creation?: { readonly ephemeral_5m_input_tokens?: number; readonly ephemeral_1h_input_tokens?: number };
    };
  };
};

/** How the answer begins of a tool of mag that wrote nothing, for the file says something else than the session knows. A long one comes as no error. */
export const NOT_WRITTEN = "Not written:";
const RESULT_LIMIT = 4000;
const INPUT_LIMIT = 4000;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const cut = (value: string, limit: number): string =>
  value.length > limit ? `${value.slice(0, limit)}\n… ${value.length - limit} more characters` : value;

const baseName = (path: string): string => path.split("/").filter(Boolean).pop() ?? path;

const firstLine = (value: string): string => value.split("\n").find(l => l.trim().length > 0)?.trim() ?? "";

/** A command's first words that say something: not a comment, not the folder it goes to first. */
const commandLine = (command: string): string => {
  const said = command.split("\n").filter(l => l.trim() !== "" && !/^\s*#/.test(l) && !/^\s*cd\s+\S+\s*$/.test(l));
  return firstLine(said.join("\n")).replace(/^cd\s+\S+\s*&&\s*/, "") || firstLine(command);
};

/** The tool an agent hands its report back with: its words are the agent's answer. */
const REPORT_TOOL = "SubagentHandback";

/** One line for a tool call, from what it was given. */
export const toolSummary = (name: string, input: Record<string, unknown>): string => {
  const path = text(input.file_path) || text(input.notebook_path) || text(input.path);
  switch (name) {
    case "Bash":
      return text(input.description) || commandLine(text(input.command));
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return baseName(path);
    case "Grep":
    case "Glob":
      return `${text(input.pattern)}${path ? ` in ${baseName(path)}` : ""}`;
    case "WebFetch":
      return text(input.url);
    case "WebSearch":
      return text(input.query);
    case "Task":
    case "Agent":
      return text(input.description);
    case "AskUserQuestion": {
      const questions = Array.isArray(input.questions) ? (input.questions as readonly { readonly question?: unknown }[]) : [];
      return firstLine(text(questions[0]?.question));
    }
    case "ExitPlanMode":
      return firstLine(text(input.plan).replace(/[*`#]/g, "").trim());
    case DRAW_TOOL:
      return firstLine(text(input.title));
    case "mcp__mag__start_session":
      return text(input.name) || firstLine(text(input.message));
    case "mcp__mag__send_message":
      return firstLine(text(input.message));
    case "mcp__mag__list_sessions":
    case "mcp__mag__list_topics":
    case "mcp__mag__write_state":
    case "mcp__mag__write_context":
      return "";
    case "mcp__mag__needs_person": {
      const waiting = Array.isArray(input.waiting) ? (input.waiting as readonly { readonly what?: unknown }[]) : [];
      return waiting.map(w => firstLine(text(w.what))).join(" · ");
    }
    case "ToolSearch": {
      // "select:mcp__chrome__navigate,mcp__chrome__computer": their names say nothing to a person, and stand inside.
      const count = /^select:/.test(text(input.query)) ? text(input.query).split(",").length : 0;
      return count === 1 ? "a tool" : count > 1 ? `${count} tools` : "tools";
    }
    case "Skill":
      return text(input.skill) || text(input.command);
    case REPORT_TOOL:
      return "";
    case "TaskStop":
    case "KillShell":
      return "something in the background";
    case "TaskOutput":
    case "BashOutput":
      return "what runs in the background";
    case "Monitor":
      return text(input.description) || commandLine(text(input.command));
    default: {
      const first = Object.values(input).find(v => typeof v === "string" && v.length > 0);
      return typeof first === "string" ? firstLine(first) : "";
    }
  }
};

/** The tools whose calls carry a description of the call; in any other a field of that name is what it was given. */
const DESCRIBED: ReadonlySet<string> = new Set(["Bash", "Monitor", "Agent", "Task"]);

const toolInput = (name: string, input: Record<string, unknown>): string => {
  if (name === "Bash") return text(input.command);
  if (name === "Write") return text(input.content);
  if (name === "Edit" || name === "MultiEdit") return text(input.file_path);
  if (name === DRAW_TOOL) return text(input.code);
  return JSON.stringify(input, null, 2);
};

const resultText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as readonly Block[])
    .map(b => (b.type === "text" ? text(b.text) : b.type === "image" ? "[image]" : ""))
    .filter(Boolean)
    .join("\n");
};

/** What the harness writes into a prompt that the person did not type: commands, their output, reminders. */
const COMMAND_TAG = /^<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat)>/;

const SHELL_TAG = /^<bash-(input|stdout|stderr)>/;

const tag = (value: string, name: string): string | null => {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(value);
  return match ? (match[1] ?? "") : null;
};

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
/** What the harness puts around a paste, and says of it: nothing the person wrote. */
const PASTE_MARK = /\s*<\/?pasted_content[^>]*>\s*/g;
const withoutMarks = (value: string): string => value.replace(REMINDER, "").replace(PASTE_MARK, "\n").trim();

const unescaped = (value: string): string =>
  value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");

const TASK_NAME_MAX = 80;
/** Exit codes of a command that was stopped, not of one that went wrong. */
const STOPPED_CODES = /exit code (?:130|137|143|144)\b/;

/** What ended in the background, as the person would say it; the harness's own words when they are others. */
const endedNote = (summary: string): string => {
  const [, kind = "", name = "", how = ""] = /^(Background command|Agent|Monitor event:) "([\s\S]*)"([\s\S]*)$/.exec(summary) ?? [];
  if (!kind) return firstLine(summary) || "A background task ended.";
  const line = firstLine(name);
  const title = `“${line.length > TASK_NAME_MAX ? `${line.slice(0, TASK_NAME_MAX - 1)}…` : line}”`;
  if (kind === "Monitor event:") return `${title}: something new`;
  const who = kind === "Agent" ? `The agent ${title}` : title;
  if (/stopped/.test(how) || STOPPED_CODES.test(how)) return `${who} was stopped`;
  if (!/failed/.test(how)) return `${who} finished`;
  const why = firstLine(how.replace(/^\s*failed(?: with|:)?\s*/, ""));
  return `${who} did not work out${why ? `: ${why}` : ""}`;
};

/**
 * A line the harness itself put into the conversation in the person's place, when a background task ended or another
 * session wrote: what to show of it, or null for words the person typed.
 */
const harnessNote = (value: string, origin: string): string | null => {
  const start = value.trimStart();
  if (origin === "task-notification" || start.startsWith("<task-notification>") || start.startsWith("[SYSTEM NOTIFICATION")) {
    return endedNote(unescaped(tag(value, "summary") ?? "").trim());
  }
  return origin === "peer" || start.startsWith("Another Claude session sent a message") ? "A message from another session." : null;
};

/** The harness, resumed, on what its last process ran and did not finish: of a command it does not say which. */
export const isLostNote = (item: ChatItem): item is Extract<ChatItem, { readonly kind: "note" }> =>
  item.kind === "note" && item.task === true && /\bfinish before the previous session ended\b/.test(item.text);

/** Whether the prompt is the harness's word about something the session runs behind its turn: it ended, or it has news. */
export const isTaskNotice = (prompt: string): boolean => prompt.trimStart().startsWith(NOTICE);

/** The id of what ended, when the notice says how it did; "" for one with news of something that goes on (a monitor), and for any other prompt. */
export const endedTask = (prompt: string): string =>
  isTaskNotice(prompt) && tag(prompt, "status") !== null ? (tag(prompt, "task-id") ?? "").trim() : "";

/** The call that started what a notice is about; "" when it names none, and for any other prompt. */
export const noticeCall = (prompt: string): string => (isTaskNotice(prompt) ? (tag(prompt, "tool-use-id") ?? "").trim() : "");

/** Whether the harness wrote this prompt itself: a background task ended, or another session wrote. */
export const isFromHarness = (prompt: string): boolean => harnessNote(prompt, "") !== null;

const startedBy = (notice: string): { readonly call?: string } => (noticeCall(notice) ? { call: noticeCall(notice) } : {});

/** The tools that send an agent: "Task" is the name the harness had for it before. */
const AGENT_TOOLS: ReadonlySet<string> = new Set(["Agent", "Task"]);
const NOTICE = "<task-notification>";
/** The harness's words for an agent that someone stopped. */
const STOPPED: ReadonlySet<string> = new Set(["killed", "stopped"]);
/** What a call says when the person, not an error, broke it off. */
const BROKEN_OFF = /interrupted by user|doesn't want to proceed|was rejected/i;
/** What the harness writes in the place of a result when the session was closed, or its turn ended, before the call was done. */
const CUT_OFF = /^\[(?:Tool|Agent) call |\nThis command was cut off: it was killed while Claude Code was shutting down/;

const numberIn = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

/** How a notice of the harness's says an agent ended; null for one that says something else. */
const endIn = (said: string, at: string, name: string): Pick<AgentRun, "end" | "steps" | "ms"> | null => {
  const status = (tag(said, "status") ?? "").trim();
  const how = status === "completed" ? "finished" : status === "failed" ? "failed" : STOPPED.has(status) ? "stopped" : null;
  if (!how) return null;
  const summary = unescaped(tag(said, "summary") ?? "").trim();
  const after = summary.startsWith(`Agent "${name}"`) ? summary.slice(`Agent "${name}"`.length) : (/^Agent "[\s\S]*"([\s\S]*)$/.exec(summary)?.[1] ?? "");
  const why = how === "failed" ? firstLine(after.replace(/^\s*failed(?: with|:)?\s*/, "")) : "";
  const steps = tag(said, "tool_uses");
  const ms = tag(said, "duration_ms");
  return { end: { at, how, why }, steps: steps === null ? undefined : numberIn(Number(steps)), ms: ms === null ? undefined : numberIn(Number(ms)) };
};

/** A message sent while the session worked is kept as an attachment: read it as the user line it is. */
const fromQueue = (line: Line): Line =>
  line.type === "attachment" && line.attachment?.type === "queued_command" && !line.attachment.forwardedIntent
    ? { ...line, type: "user", message: { content: line.attachment.prompt as string | readonly Block[] }, origin: line.attachment.origin }
    : line;

/** What a line of the harness's says of a command: which one was run, or what it printed ("" for nothing). */
type Ran = { readonly text: string; readonly prompt?: true } | { readonly printed: string };

/** A shell command the person ran with "!", or what it printed. */
const shellRan = (value: string): Ran => {
  const input = tag(value, "bash-input");
  if (input !== null) return { text: `! ${input.trim()}` };
  return { printed: [tag(value, "bash-stdout"), tag(value, "bash-stderr")].filter(Boolean).join("\n").replace(ANSI, "").trim() };
};

/** A command line or a command's output, from the tags the harness wrote. */
const commandRan = (value: string): Ran => {
  const name = tag(value, "command-name");
  if (name !== null) {
    const args = tag(value, "command-args") ?? "";
    const command = name.startsWith("/") ? name : `/${name}`;
    // Of a command that is a prompt the harness writes the message first, of its own ones the name.
    return { text: `${command} ${args}`.trim(), ...(value.trimStart().startsWith("<command-message>") && { prompt: true }) };
  }
  return { printed: (tag(value, "local-command-stdout") ?? tag(value, "local-command-stderr") ?? "").replace(ANSI, "").trim() };
};

/** It is /compact, or /compact and what to keep. */
export const asksToCompact = (text: string): boolean => /^\/compact\b/.test(text.trim());
const COMPACT_DONE = /^Compacted\b/;
const COMPACTED = "Compacted";

export const isCompacted = (item: ChatItem | undefined): boolean => item?.kind === "note" && item.cut === true && item.text === COMPACTED;

/** How many compactions a chat has seen come to an end, also one that was cancelled or had nothing to do. */
export const compactionsIn = (items: readonly ChatItem[]): number =>
  items.filter(i => (i.kind === "command" && asksToCompact(i.text)) || isCompacted(i)).length;

/** When a request went, and for how many minutes the provider keeps what the model read then. */
export type Cached = { readonly at: string; readonly minutes: number };

/** The context in use after the last request, and the model that answered it; 0 tokens right after a compaction. */
type Usage = { readonly tokens: number; readonly model: string; readonly cached?: Cached };

/** For how many minutes a provider keeps it: which of the two was asked for stands in the transcript. */
export const CACHED_LONG = 60;
const CACHED_SHORT = 5;

/** Sources of a message that no person typed in a terminal. */
const SENT: ReadonlySet<string> = new Set(["sdk", "system"]);

const INTERRUPTED = /^\[Request interrupted by user/;

/** What the harness puts in Claude's place when nothing was asked of it: nobody said it. */
const FILLER = "No response requested.";

/** The harness's word for the usage limit, in its hook and in its transcript. */
export const USAGE_LIMIT = "rate_limit";
const TOO_MANY = 429;
/** The last moment a date can name. */
const LAST_MS = 8.64e15;

/** What a line says of the usage limit; nothing for one that is about anything else. */
const limitIn = (line: Line): { readonly limit?: { readonly until: string } } => {
  if (line.error !== USAGE_LIMIT || line.apiErrorStatus !== TOO_MANY) return {};
  const seconds = numberIn(line.quotaLimits?.resetsAt) ?? numberIn(line.apiErrorParams?.rate_limit_info?.resetsAt);
  const isTime = seconds !== undefined && seconds > 0 && seconds * 1000 <= LAST_MS;
  return { limit: { until: isTime ? new Date(seconds * 1000).toISOString() : "" } };
};

/** The chat in a transcript's text; lines it cannot read are skipped. */
export const parseTranscript = (source: string): readonly ChatItem[] => readTranscript(source).items;

const isSaid = (item: ChatItem): item is Extract<ChatItem, { readonly kind: "user" | "command" }> => item.kind === "user" || item.kind === "command";
const isAnswer = (item: ChatItem): boolean => item.kind === "assistant" || item.kind === "tool";

/** What a hook of mag's or the harness says in between, which answers nobody. */
const isAside = (item: ChatItem): boolean => item.kind === "note" && !item.stopped && !item.failed && !item.task && !item.cut;

/** The harness marks a turn it stopped a moment before it tells of it. */
const MARK_MS = 500;
const MARK_LOOK = 6;

/**
 * The message whose turn was stopped at this time before its answer began: the harness took it out of the conversation.
 * Its line stands last, and nothing says "Interrupted"; it does when an answer had begun or another message waited.
 */
export const takenBackAt = (items: readonly ChatItem[], at: number): Extract<ChatItem, { readonly kind: "user" }> | null => {
  if (items.slice(-MARK_LOOK).some(i => i.kind === "note" && i.stopped && Date.parse(i.at ?? "") >= at - MARK_MS)) return null;
  const last = items.filter(i => !isAside(i)).at(-1);
  return last?.kind === "user" ? last : null;
};

/** What came back from a call. */
export type CameBack = Pick<ChatTool, "result" | "failed" | "done">;

type Read = {
  readonly items: readonly ChatItem[];
  readonly usage: Usage;
  /** Whether the transcript has the line or the call with this id, also one that is not shown: the conversation went back from it. */
  holds(id: string): boolean;
  /**
   * What came back from a call the transcript does not have; nothing for any other. The harness deletes one that was
   * silent for a month, also while a question of it stands, and begins the next one with the answer.
   */
  cameBack(call: string): CameBack | undefined;
};

/** The chat and the context it last used. */
export const readTranscript = (source: string): Read => {
  const reader = transcriptReader();
  source.split("\n").forEach(reader.line);
  return reader.read();
};

const lineIn = (raw: string): Line | null => {
  if (!raw.startsWith("{")) return null;
  try {
    return JSON.parse(raw) as Line;
  } catch {
    return null;
  }
};

type TranscriptReader = {
  line(raw: string): void;
  /** Takes of a line only that it is there: a message that follows it may go back to it. */
  place(raw: string): void;
  read(): Read;
};

/**
 * Reads a transcript line by line: it only grows, so a long one is never read twice. `of`: the file is an agent's own,
 * and what is read is that agent's conversation, in which its task is what was said to it and its report is its answer.
 */
export const transcriptReader = (of?: { readonly agent: string }): TranscriptReader => {
  let usage: Usage = { tokens: 0, model: "" };
  const items: ChatItem[] = [];
  const tools = new Map<string, number>();
  /** The call that sent each agent, by the agent's id. */
  const sentBy = new Map<string, string>();
  /** The answer a call belongs to, and when that answer's last call was written: calls start once it is whole. */
  const answerOf = new Map<string, string>();
  const wholeAt = new Map<string, number>();
  /** Every line and every call there is, whatever became of it. */
  const held = new Set<string>();
  /** What came back from calls that are not there. */
  const lone = new Map<string, CameBack>();
  /**
   * How many items there were after each line. The harness only adds to the file: when the conversation goes back, the
   * next message follows an earlier line than the last. Gone back to its very start, a line after that message says so.
   */
  const after = new Map<string, number>();
  /** The last message while nothing has come after it, and whether it followed an earlier line. */
  let open: { readonly index: number; readonly isBack: boolean } | null = null;
  /** Takes these items out of the conversation; an answer among them is kept to look at. */
  const leave = (from: number, to: number) => {
    const taken = items.splice(from, to - from);
    const isAnswered = taken.some(isAnswer);
    const gone = taken.flatMap(i => (i.kind === "left" ? i.items : isAnswered ? [i] : []));
    const first = gone.find(isSaid);
    if (first) items.splice(from, 0, { kind: "left", id: `left:${first.id}`, at: first.at, items: gone });
    for (const [line, count] of after) if (count > from) after.delete(line);
    for (const [call, index] of tools) if (index >= from) tools.delete(call);
  };
  /** Adds what the person said behind the line it follows. */
  const say = (item: ChatItem, parent: string) => {
    const from = after.get(parent) ?? items.length;
    const isBack = items.slice(from).some(isSaid);
    if (isBack) leave(from, items.length);
    open = { index: items.length, isBack };
    items.push(item);
  };
  const set = (index: number, patch: Partial<ChatTool>) => {
    items[index] = { ...(items[index] as ChatTool), ...patch };
  };
  /**
   * The call that sent an agent, by the agent's id or by the call's own; none for one that left the conversation. An
   * agent that was written to again is told of under the call that wrote to it, so its own id goes first.
   */
  const callOf = (call: string, agent = ""): { readonly index: number; readonly tool: ChatTool & { readonly agent: AgentRun } } | null => {
    for (const index of [tools.get(sentBy.get(agent) ?? ""), tools.get(call)]) {
      const tool = index === undefined ? undefined : items[index];
      if (index !== undefined && tool?.kind === "tool" && tool.agent) return { index, tool: { ...tool, agent: tool.agent } };
    }
    return null;
  };
  /** The harness says that something in the background ended: when that is an agent, its call says so from now on. */
  const ended = (said: string, at: string) => {
    if (!said.includes(NOTICE)) return;
    // Those that were at work when the session was closed are all in one notice.
    const agents = [...said.matchAll(/<task-id>([^<]*)<\/task-id>/g)].map(m => (m[1] ?? "").trim());
    for (const agent of agents.length > 0 ? agents : [""]) {
      const by = callOf((tag(said, "tool-use-id") ?? "").trim(), agent);
      // It is said twice, as it happens and as the model is told: the first one stands.
      if (!by || by.tool.agent.end) continue;
      const end = endIn(said, at, by.tool.summary);
      if (end) set(by.index, { agent: { ...by.tool.agent, ...end } });
    }
  };
  /** What a call that sent an agent got back: that it started in the background, or all of its work. */
  const answered = (index: number, call: string, block: Block, result: unknown, at: string) => {
    const tool = items[index] as ChatTool;
    if (!tool.agent) return;
    const said = resultText(block.content);
    const got = typeof result === "object" && result !== null ? (result as Readonly<Record<string, unknown>>) : {};
    const id = text(got.agentId) || /\bagentId: (\w+)/.exec(said)?.[1] || tool.agent.id;
    if (id) sentBy.set(id, call);
    if (got.status === "async_launched" || /^Async agent launched/.test(said)) return set(index, { agent: { id, background: true } });
    const isError = block.is_error === true;
    const how = !isError ? "finished" : BROKEN_OFF.test(said) ? "stopped" : "failed";
    set(index, {
      agent: { id, background: false, end: { at, how, why: how === "failed" ? firstLine(said) : "" }, steps: numberIn(got.totalToolUseCount), ms: numberIn(got.totalDurationMs) },
    });
  };

  /** A command is one item with what it printed, which the harness writes on a line of its own after it. */
  const ran = (id: string, at: string, what: Ran, parent: string): void => {
    const last = items.at(-1);
    if (!("printed" in what)) {
      // The /compact that worked is written after the compaction, with what it printed: the line across says it already.
      if (what.text !== "/compact" || !isCompacted(last)) say({ kind: "command", id, at, ...what }, parent);
      return;
    }
    if (!what.printed || COMPACT_DONE.test(what.printed)) return;
    const output = { text: what.printed, markdown: false };
    if (last?.kind === "command" && !last.output && !last.prompt) items[items.length - 1] = { ...last, output };
    else items.push({ kind: "note", id, text: what.printed, at });
  };

  const take = (read: Line): void => {
    if (read.type === "last-prompt" && read.explicit && open && !open.isBack) {
      leave(0, open.index);
      open = null;
      return;
    }
    if (read.type === "queue-operation") {
      if (read.operation === "enqueue" && typeof read.content === "string") ended(read.content, read.timestamp ?? "");
      return;
    }
    const line = fromQueue(read);
    const parent = line === read ? line.parentUuid ?? "" : "";
    const midTurn = line === read ? {} : { midTurn: true };
    const sent = SENT.has(line.promptSource ?? "") ? { sent: true as const } : {};
    const id = line.uuid ?? String(items.length);
    const at = line.timestamp ?? "";

    // A slash command run in the terminal, and what it printed (with the terminal's colours).
    if (line.type === "system" && line.subtype === "local_command" && typeof line.content === "string") {
      open = null;
      ran(id, at, commandRan(line.content), parent);
      return;
    }
    // What a hook of mag's told the model: news of decisions show, in a line.
    if (line.type === "attachment" && line.attachment?.type === "hook_additional_context") {
      const note = newsNote([line.attachment.content].flat().map(text).join("\n"));
      if (note !== null) items.push({ kind: "note", id, text: note, at });
      return;
    }
    if (line.type !== "user" && line.type !== "assistant") return;
    const content = line.message?.content;

    // What a command printed, again as markdown for the model (/context's tables): shown instead of the terminal's.
    const last = items.at(-1);
    if (line.type === "user" && line.isMeta && typeof content === "string" && last?.kind === "command" && last.output && !last.output.markdown) {
      if (content.trimStart().startsWith("#")) items[items.length - 1] = { ...last, output: { text: content.trim(), markdown: true } };
      return;
    }

    if (line.type === "user" && line.isCompactSummary) {
      const summary = withoutMarks(typeof content === "string" ? content : resultText(content));
      items.push({ kind: "note", id, text: COMPACTED, at, cut: true, ...(summary && { compactionSummary: summary }) });
      // What it takes now is known only with the next answer.
      usage = { ...usage, tokens: 0 };
      return;
    }
    if (line.type === "user" && line.isMeta) return;
    open = null;

    if (typeof content === "string") {
      if (line.type !== "user") return;
      const said = withoutMarks(content);
      const note = harnessNote(said, line.origin?.kind ?? "");
      if (note !== null) {
        ended(said, at);
        items.push({ kind: "note", id, text: note, at, task: true, ...startedBy(said), ...midTurn });
      } else if (SHELL_TAG.test(said)) {
        ran(id, at, shellRan(said), parent);
      } else if (COMMAND_TAG.test(content.trim())) {
        ran(id, at, commandRan(content), parent);
      } else if (INTERRUPTED.test(content)) {
        items.push({ kind: "note", id, text: "Interrupted", at, stopped: true });
      } else if (said) {
        say({ kind: "user", id, text: said, images: 0, at, ...midTurn, ...sent }, parent);
      }
      return;
    }
    if (!Array.isArray(content)) return;

    if (line.type === "user") {
      for (const block of content) {
        if (block.type !== "tool_result") continue;
        const call = block.tool_use_id ?? "";
        const result = resultText(block.content);
        const isCutOff = block.is_error === true && CUT_OFF.test(result);
        const index = tools.get(call);
        if (index === undefined) {
          if (!held.has(call) && !isCutOff) lone.set(call, { result: cut(result, RESULT_LIMIT), failed: block.is_error === true, done: true });
          continue;
        }
        if (isCutOff) {
          set(index, { result: cut(result, RESULT_LIMIT), cutOff: true });
          continue;
        }
        const tool = items[index] as ChatTool;
        const written = Date.parse(tool.startedAt);
        const started = Math.max(written, wholeAt.get(answerOf.get(call) ?? "") ?? 0);
        set(index, {
          result: cut(result, RESULT_LIMIT),
          failed: block.is_error === true || (tool.name.startsWith("mcp__mag__write_") && result.startsWith(NOT_WRITTEN)),
          done: true,
          tookMs: Math.max(0, Date.parse(at) - started) || 0,
        });
        answered(index, call, block, line.toolUseResult, at);
      }
      const whole = content
        .filter(b => b.type === "text")
        .map(b => text(b.text))
        .join("\n");
      const typed = withoutMarks(whole);
      const note = harnessNote(typed, line.origin?.kind ?? "");
      const images = content.filter(b => b.type === "image").length;
      if (note !== null) {
        ended(typed, at);
        items.push({ kind: "note", id, text: note, at, task: true, ...startedBy(typed), ...midTurn });
      } else if (INTERRUPTED.test(typed)) items.push({ kind: "note", id, text: "Interrupted", at, stopped: true });
      else if (COMMAND_TAG.test(typed.trim())) {
        ran(id, at, commandRan(typed), parent);
      } else if (typed.trim() || images > 0) say({ kind: "user", id, text: typed, images, at, ...midTurn, ...sent }, parent);
      return;
    }

    const used = line.message?.usage;
    if (used && line.message?.model && line.message.model !== "<synthetic>") {
      const added = used.cache_creation;
      // A request that added nothing does not say for how long: as it was. Never said: an hour, so that no switch is called free that is not.
      const minutes = added?.ephemeral_1h_input_tokens ? CACHED_LONG : added?.ephemeral_5m_input_tokens ? CACHED_SHORT : usage.cached?.minutes ?? CACHED_LONG;
      usage = {
        tokens: (used.input_tokens ?? 0) + (used.cache_creation_input_tokens ?? 0) + (used.cache_read_input_tokens ?? 0),
        model: line.message.model,
        ...(at && { cached: { at, minutes } }),
      };
    }
    content.forEach((block, i) => {
      if (block.type === "text" && text(block.text).trim()) {
        if (line.isApiErrorMessage) items.push({ kind: "note", id: `${id}:${i}`, text: text(block.text).trim(), at, failed: true, ...limitIn(line) });
        else if (line.message?.model !== "<synthetic>" || text(block.text).trim() !== FILLER) items.push({ kind: "assistant", id: `${id}:${i}`, text: text(block.text), at });
      } else if (block.type === "tool_use") {
        const name = block.name ?? "Tool";
        const input = block.input ?? {};
        // An agent's report is what it says to the one that sent it, not a step of its work.
        if (of && name === REPORT_TOOL) {
          if (text(input.message).trim()) items.push({ kind: "assistant", id: `${id}:${i}`, text: text(input.message), at });
          return;
        }
        // Written to again, an agent that ended is at work once more, and its next end will be said.
        const again = name === "SendMessage" ? callOf("", text(input.to)) : null;
        if (again?.tool.agent.end) set(again.index, { agent: { id: again.tool.agent.id, background: true } });
        tools.set(block.id ?? `${id}:${i}`, items.length);
        if (block.id) held.add(block.id);
        const answer = line.message?.id;
        if (answer) {
          answerOf.set(block.id ?? "", answer);
          wholeAt.set(answer, Date.parse(at));
        }
        items.push({
          kind: "tool",
          id: block.id ?? `${id}:${i}`,
          name,
          summary: toolSummary(name, input),
          ...(DESCRIBED.has(name) && text(input.description) && { description: text(input.description) }),
          input: cut(toolInput(name, input), INPUT_LIMIT),
          path: text(input.file_path) || text(input.notebook_path),
          startedAt: at,
          tookMs: 0,
          edit:
            name === "Edit"
              ? { before: cut(text(input.old_string), INPUT_LIMIT), after: cut(text(input.new_string), INPUT_LIMIT) }
              : null,
          ...(name === DRAW_TOOL && { drawing: text(input.code) }),
          result: "",
          failed: false,
          done: false,
          ...(AGENT_TOOLS.has(name) && { agent: { id: "", background: false } }),
        });
      }
    });
  };

  const add = (raw: string, takeIn: (line: Line) => void) => {
    const line = lineIn(raw);
    // An agent's lines stand in a file of its own; one that the session's file has is not the session's.
    if (!line || (of ? line.agentId !== of.agent : line.isSidechain)) return;
    const last = items.at(-1);
    if (line.uuid) held.add(line.uuid);
    takeIn(line);
    // One that says nothing stands where the line before it does.
    if (line.uuid) after.set(line.uuid, items.at(-1) === last ? after.get(line.parentUuid ?? "") ?? items.length : items.length);
  };

  // A copy: the reader goes on changing its own.
  return {
    line(raw) {
      add(raw, take);
    },
    place(raw) {
      add(raw, (line) => {
        if ((line.type === "user" || line.type === "assistant") && !line.isMeta) open = null;
      });
    },
    read() {
      return {
        items: [...items],
        usage,
        holds(id) {
          return held.has(id);
        },
        cameBack(call) {
          return lone.get(call);
        },
      };
    },
  };
};

const VERBS: Readonly<Record<string, readonly [done: string, doing: string]>> = {
  Read: ["Read", "Reading"],
  Edit: ["Edited", "Editing"],
  MultiEdit: ["Edited", "Editing"],
  NotebookEdit: ["Edited", "Editing"],
  Write: ["Wrote", "Writing"],
  Bash: ["Ran", "Running"],
  Grep: ["Searched", "Searching"],
  Glob: ["Searched", "Searching"],
  ToolSearch: ["Loaded", "Loading"],
  WebSearch: ["Searched", "Searching"],
  WebFetch: ["Fetched", "Fetching"],
  AskUserQuestion: ["Asked you", "Asking you"],
  ExitPlanMode: ["Planned", "Planning"],
  [DRAW_TOOL]: ["Drew", "Drawing"],
  mcp__mag__start_session: ["Started", "Starting"],
  mcp__mag__send_message: ["Told", "Telling"],
  mcp__mag__write_state: ["Wrote the state", "Writing the state"],
  mcp__mag__write_context: ["Wrote the description", "Writing the description"],
  mcp__mag__needs_person: ["Asked you", "Asking you"],
  mcp__mag__update_session: ["Changed a session", "Changing a session"],
  mcp__mag__list_sessions: ["Looked at the sessions", "Looking at the sessions"],
  mcp__mag__read_session: ["Read a session", "Reading a session"],
  mcp__mag__list_topics: ["Looked at the topics", "Looking at the topics"],
  mcp__mag__read_topic: ["Read a topic", "Reading a topic"],
  mcp__mag__ask_which_holds: ["Asked you", "Asking you"],
  mcp__mag__create_topic: ["Made a topic", "Making a topic"],
  mcp__mag__rename_topic: ["Renamed a topic", "Renaming a topic"],
  mcp__mag__delete_session: ["Deleted a session", "Deleting a session"],
  Skill: ["Used a skill", "Using a skill"],
  Monitor: ["Watches", "Watches"],
  TaskStop: ["Stopped", "Stopping"],
  KillShell: ["Stopped", "Stopping"],
  TaskOutput: ["Looked at", "Looking at"],
  BashOutput: ["Looked at", "Looking at"],
  Agent: ["Agent", "Agent"],
  Task: ["Agent", "Agent"],
  SubagentHandback: ["Reported", "Reporting"],
};

/** Marks the calls the open asks are about: they wait for the person, they don't run. Of two with the same words the last one asks: the other is of a turn before. */
export const markAsked = (
  items: readonly ChatItem[],
  asks: readonly { readonly tool: string; readonly input: Record<string, unknown> }[],
): readonly ChatItem[] => {
  if (asks.length === 0) return items;
  const calls = items.filter(i => i.kind === "tool").filter(i => !i.done && !i.cutOff);
  const asked = new Set(asks.map(({ tool, input }) => {
    const ofTool = calls.filter(call => call.name === tool);
    const same = ofTool.filter(call => call.input === cut(toolInput(tool, input), INPUT_LIMIT));
    // The harness gives its hook the fields of a question in an order of its own. What the call's line says is the same then.
    const alike = tool === "AskUserQuestion" ? ofTool.filter(call => call.summary === toolSummary(tool, input)) : [];
    return (same.at(-1) ?? alike.at(-1))?.id;
  }));
  return items.map(i => (i.kind === "tool" && asked.has(i.id) ? { ...i, asked: true } : i));
};

/** A tool's name for a sentence: "mag: start session" for a connector's, its own name otherwise. */
export const toolTitle = (name: string): string => {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return server && tool ? `${server.replace(/_/g, " ")}: ${tool.replace(/_/g, " ")}` : name;
};

/** mag did not start the session: it put a card with it before the person. */
export const isProposed = (name: string, done: boolean, result: string): boolean => name === "mcp__mag__start_session" && done && /\bProposed to the person\b/.test(result);

/** The call put nothing before the person: it only took off what waits no more, here or in another session. */
const isTakenOff = (name: string, result: string): boolean => name === "mcp__mag__needs_person" && /^(Nothing waits for them now|Taken off there)/.test(result);

/** What a step did, in a word; the tool's own name for one mag has no word for. */
export const toolVerb = (tool: Pick<ChatTool, "name" | "done"> & { readonly result?: string }): string => {
  if (tool.result !== undefined && isProposed(tool.name, tool.done, tool.result)) return "Proposed";
  if (tool.result !== undefined && isTakenOff(tool.name, tool.result)) return "Took a question off";
  const verb = VERBS[tool.name];
  if (verb) return verb[tool.done ? 0 : 1];
  const [, server = "", name = ""] = /^mcp__(.+?)__(.+)$/.exec(tool.name) ?? [];
  if (!name) return tool.name;
  const words = name.replace(/[_-]+/g, " ");
  return server === "mag" ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : `${serverTitle(server)}: ${words}`;
};

const COUNTED: readonly { readonly verb: string; readonly one: string; readonly many: string }[] = [
  { verb: "Read", one: "read a file", many: "read # files" },
  { verb: "Searched", one: "searched once", many: "searched # times" },
  { verb: "Edited", one: "made an edit", many: "made # edits" },
  { verb: "Wrote", one: "wrote a file", many: "wrote # files" },
  { verb: "Ran", one: "ran a command", many: "ran # commands" },
  { verb: "Agent", one: "sent an agent", many: "sent # agents" },
];

/** "14 steps · read 9 files, ran 3 commands": a run of steps in one line. */
export const stepsSummary = (tools: readonly ChatTool[]): string => {
  const verbs = tools.map(t => toolVerb({ name: t.name, done: true }));
  const parts = COUNTED.flatMap((c) => {
    const count = verbs.filter(v => v === c.verb).length;
    return count === 0 ? [] : [count === 1 ? c.one : c.many.replace("#", String(count))];
  });
  return [`${tools.length} steps`, parts.join(", ")].filter(Boolean).join(" · ");
};
