// A session's conversation as a chat, read from the transcript the harness writes (~/.claude/projects/<dir>/<id>.jsonl).
// mag only reads it: the format is the harness's own and may change, so anything this does not know is left out, and
// the terminal stays the session's truth.

import { DRAW_TOOL } from "./drawing.ts";
import { newsNote } from "./news.ts";
import { serverTitle } from "./outside-steps.ts";

export type ChatTool = {
  readonly kind: "tool";
  readonly id: string;
  readonly name: string;
  /** One line: what the call did ("pnpm test", "sessions.ts"). */
  readonly summary: string;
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
    readonly midTurn?: boolean;
    /** The turn was broken off. */
    readonly stopped?: true;
    /** Claude could not answer: the harness's words for why. */
    readonly failed?: true;
    /** What was before it is out of the session's sight: a line across the chat. */
    readonly cut?: true;
  }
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
  /** A system line's text: a slash command, or what it printed. */
  readonly content?: unknown;
  readonly uuid?: string;
  /** The line it follows. */
  readonly parentUuid?: string | null;
  /** On a "last-prompt" line: the harness went back to before the message that stood last. */
  readonly explicit?: boolean;
  readonly timestamp?: string;
  /** What the harness put in between: among others, a message it took from its queue in the middle of a turn. */
  readonly attachment?: { readonly type?: string; readonly prompt?: unknown; readonly origin?: { readonly kind?: string }; readonly content?: unknown };
  readonly isMeta?: boolean;
  readonly isSidechain?: boolean;
  readonly isCompactSummary?: boolean;
  /** An answer that is none: the request failed, and the text says why. */
  readonly isApiErrorMessage?: boolean;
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
    };
  };
};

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

/** Whether the harness wrote this prompt itself: a background task ended, or another session wrote. */
export const isFromHarness = (prompt: string): boolean => harnessNote(prompt, "") !== null;

/** A message sent while the session worked is kept as an attachment: read it as the user line it is. */
const fromQueue = (line: Line): Line =>
  line.type === "attachment" && line.attachment?.type === "queued_command"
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

/** /compact, or /compact and what to keep. */
const COMPACT_COMMAND = /^\/compact\b/;
const COMPACT_DONE = /^Compacted\b/;
const COMPACTED = "Compacted";

const isCompacted = (item: ChatItem | undefined): boolean => item?.kind === "note" && item.cut === true && item.text === COMPACTED;

/** How many compactions a chat has seen come to an end, also one that was cancelled or had nothing to do. */
export const compactionsIn = (items: readonly ChatItem[]): number =>
  items.filter(i => (i.kind === "command" && COMPACT_COMMAND.test(i.text)) || isCompacted(i)).length;

/** The context in use after the last request, and the model that answered it; 0 tokens right after a compaction. */
type Usage = { readonly tokens: number; readonly model: string };

/** Sources of a message that no person typed in a terminal. */
const SENT: ReadonlySet<string> = new Set(["sdk", "system"]);

const INTERRUPTED = /^\[Request interrupted by user/;

/** What the harness puts in Claude's place when nothing was asked of it: nobody said it. */
const FILLER = "No response requested.";

/** The chat in a transcript's text; lines it cannot read are skipped. */
export const parseTranscript = (source: string): readonly ChatItem[] => readTranscript(source).items;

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

type Read = { readonly items: readonly ChatItem[]; readonly usage: Usage };

/** The chat and the context it last used. */
export const readTranscript = (source: string): Read => {
  const reader = transcriptReader();
  source.split("\n").forEach(reader.line);
  return reader.read();
};

/** Reads a transcript line by line: it only grows, so a long one is never read twice. */
export const transcriptReader = (): { line(raw: string): void; read(): Read } => {
  let usage: Usage = { tokens: 0, model: "" };
  const items: ChatItem[] = [];
  const tools = new Map<string, number>();
  /** The answer a call belongs to, and when that answer's last call was written: calls start once it is whole. */
  const answerOf = new Map<string, string>();
  const wholeAt = new Map<string, number>();
  /**
   * The last message while nothing has answered it. Stopped then, the harness takes it out of the conversation, but its
   * line stays: the next message follows the same line as it did, or, when it was the first, a line says so after it.
   */
  let open: { readonly index: number; readonly parent: string } | null = null;
  /** Where an unanswered message begins and ends, when another came after it. */
  let passed: { readonly from: number; readonly to: number } | null = null;
  const say = (item: ChatItem, before: typeof open, parent: string) => {
    const isBack = before !== null && parent !== "" && before.parent === parent;
    if (isBack) items.splice(before.index);
    passed = before && !isBack ? { from: before.index, to: items.length } : null;
    open = { index: items.length, parent };
    items.push(item);
  };
  const set = (index: number, patch: Partial<ChatTool>) => {
    items[index] = { ...(items[index] as ChatTool), ...patch };
  };

  /** A command is one item with what it printed, which the harness writes on a line of its own after it. */
  const ran = (id: string, at: string, what: Ran): void => {
    const last = items.at(-1);
    if (!("printed" in what)) {
      // The /compact that worked is written after the compaction, with what it printed: the line across says it already.
      if (what.text !== "/compact" || !isCompacted(last)) items.push({ kind: "command", id, at, ...what });
      return;
    }
    if (!what.printed || COMPACT_DONE.test(what.printed)) return;
    const output = { text: what.printed, markdown: false };
    if (last?.kind === "command" && !last.output && !last.prompt) items[items.length - 1] = { ...last, output };
    else items.push({ kind: "note", id, text: what.printed, at });
  };

  const take = (raw: string): void => {
    if (!raw.startsWith("{")) return;
    const read = ((): Line | null => {
      try {
        return JSON.parse(raw) as Line;
      } catch {
        return null;
      }
    })();
    if (!read || read.isSidechain) return;
    if (read.type === "last-prompt" && read.explicit && open && passed) {
      items.splice(passed.from, passed.to - passed.from);
      open = { ...open, index: passed.from };
      passed = null;
      return;
    }
    const line = fromQueue(read);
    const midTurn = line === read ? {} : { midTurn: true };
    const sent = SENT.has(line.promptSource ?? "") ? { sent: true as const } : {};
    const id = line.uuid ?? String(items.length);
    const at = line.timestamp ?? "";

    // A slash command run in the terminal, and what it printed (with the terminal's colours).
    if (line.type === "system" && line.subtype === "local_command" && typeof line.content === "string") {
      open = null;
      ran(id, at, commandRan(line.content));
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
      items.push({ kind: "note", id, text: COMPACTED, at, cut: true });
      // What it takes now is known only with the next answer.
      usage = { ...usage, tokens: 0 };
      return;
    }
    if (line.type === "user" && line.isMeta) return;
    const unanswered = open;
    const parent = line === read ? line.parentUuid ?? "" : "";
    open = null;

    if (typeof content === "string") {
      if (line.type !== "user") return;
      const said = withoutMarks(content);
      const note = harnessNote(said, line.origin?.kind ?? "");
      if (note !== null) {
        items.push({ kind: "note", id, text: note, at, task: true, ...midTurn });
      } else if (SHELL_TAG.test(said)) {
        ran(id, at, shellRan(said));
      } else if (COMMAND_TAG.test(content.trim())) {
        ran(id, at, commandRan(content));
      } else if (INTERRUPTED.test(content)) {
        items.push({ kind: "note", id, text: "Interrupted", at, stopped: true });
      } else if (said) {
        say({ kind: "user", id, text: said, images: 0, at, ...midTurn, ...sent }, unanswered, parent);
      }
      return;
    }
    if (!Array.isArray(content)) return;

    if (line.type === "user") {
      for (const block of content) {
        if (block.type !== "tool_result") continue;
        const index = tools.get(block.tool_use_id ?? "");
        if (index === undefined) continue;
        const written = Date.parse((items[index] as ChatTool).startedAt);
        const started = Math.max(written, wholeAt.get(answerOf.get(block.tool_use_id ?? "") ?? "") ?? 0);
        set(index, {
          result: cut(resultText(block.content), RESULT_LIMIT),
          failed: block.is_error === true,
          done: true,
          tookMs: Math.max(0, Date.parse(at) - started) || 0,
        });
      }
      const whole = content
        .filter(b => b.type === "text")
        .map(b => text(b.text))
        .join("\n");
      const typed = withoutMarks(whole);
      const note = harnessNote(typed, line.origin?.kind ?? "");
      const images = content.filter(b => b.type === "image").length;
      if (note !== null) items.push({ kind: "note", id, text: note, at, task: true, ...midTurn });
      else if (INTERRUPTED.test(typed)) items.push({ kind: "note", id, text: "Interrupted", at, stopped: true });
      else if (COMMAND_TAG.test(typed.trim())) {
        ran(id, at, commandRan(typed));
      } else if (typed.trim() || images > 0) say({ kind: "user", id, text: typed, images, at, ...midTurn, ...sent }, unanswered, parent);
      return;
    }

    const used = line.message?.usage;
    if (used && line.message?.model && line.message.model !== "<synthetic>") {
      usage = {
        tokens: (used.input_tokens ?? 0) + (used.cache_creation_input_tokens ?? 0) + (used.cache_read_input_tokens ?? 0),
        model: line.message.model,
      };
    }
    content.forEach((block, i) => {
      if (block.type === "text" && text(block.text).trim()) {
        if (line.isApiErrorMessage) items.push({ kind: "note", id: `${id}:${i}`, text: text(block.text).trim(), at, failed: true });
        else if (line.message?.model !== "<synthetic>" || text(block.text).trim() !== FILLER) items.push({ kind: "assistant", id: `${id}:${i}`, text: text(block.text), at });
      } else if (block.type === "tool_use") {
        const name = block.name ?? "Tool";
        const input = block.input ?? {};
        tools.set(block.id ?? `${id}:${i}`, items.length);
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
        });
      }
    });
  };

  // A copy: the reader goes on changing its own.
  return {
    line: take,
    read() {
      return { items: [...items], usage };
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
};

/** Marks the calls the open asks are about: they wait for the person, they don't run. */
export const markAsked = (
  items: readonly ChatItem[],
  asks: readonly { readonly tool: string; readonly input: Record<string, unknown> }[],
): readonly ChatItem[] => {
  if (asks.length === 0) return items;
  const isAsked = (tool: ChatTool) => asks.some(a => a.tool === tool.name && cut(toolInput(a.tool, a.input), INPUT_LIMIT) === tool.input);
  return items.map(i => (i.kind === "tool" && !i.done && isAsked(i) ? { ...i, asked: true } : i));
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
