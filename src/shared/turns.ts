import { ENDS_MARK, endsIn, isWake, type EndNote } from "./ends.ts";
import { isNothingNeeded } from "./nothing-needed.ts";
import { outsideOf } from "./outside-steps.ts";
import { goOnLine, isGoOn, lostIn } from "./process-end.ts";
import { modelLabel } from "./session-info.ts";
import { isLostNote, type ChatCommand, type ChatItem, type ChatTool } from "./transcript.ts";

// The rows a conversation is drawn as. A turn that is over is one line of what was done and the answer; the turn that
// goes on is shown as it comes. Of the turns nobody asked for, only the last one in a row stands whole.

export type Row =
  | { readonly kind: "item"; readonly item: Exclude<ChatItem, ChatTool> }
  /** The model or the effort was switched, once or several times in a row: only what holds at the end. */
  | { readonly kind: "settings"; readonly id: string; readonly at: string; readonly model: string; readonly effort: string; readonly items: readonly ChatCommand[] }
  | { readonly kind: "tools"; readonly id: string; readonly tools: readonly ChatTool[] }
  | { readonly kind: "drawing"; readonly id: string; readonly tool: ChatTool }
  /** The session put two statements before the person; `question` is mag's id of it. */
  | { readonly kind: "which"; readonly id: string; readonly question: string; readonly at: string }
  /** A session it started, by its id; or proposed, and then `proposal` is mag's id of that: the person may have created it. */
  | { readonly kind: "started"; readonly id: string; readonly name: string; readonly session: string; readonly proposal: string; readonly at: string }
  /** What was done on the way to an answer, folded to a line. */
  | { readonly kind: "work"; readonly id: string; readonly at: string; readonly ms: number; readonly rows: readonly Row[]; readonly tools: readonly ChatTool[] }
  /** A turn nobody asked for, with a later one after it: what began it, and the first words of its answer. */
  | { readonly kind: "aside"; readonly id: string; readonly at: string; readonly by: string; readonly said: string; readonly rows: readonly Row[] };

/** What these did shows under the message it is about; the call itself says nothing more. */
const SILENT: ReadonlySet<string> = new Set(["mcp__mag__record_decision", "mcp__mag__no_decision"]);

const WHICH_TOOL = "mcp__mag__ask_which_holds";

/** The person answered these, so they are a part of the talk. */
export const TALK: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode", WHICH_TOOL]);

/** Keeping of notes: what was said before such a call is still the answer. */
const KEEPING: ReadonlySet<string> = new Set([
  ...SILENT,
  "mcp__mag__write_state",
  "mcp__mag__write_context",
  "mcp__mag__needs_person",
  WHICH_TOOL,
  "TodoWrite",
  "TaskCreate",
  "TaskUpdate",
]);

/** What was said on the way and is longer than this was said to the person, not to oneself. */
const LONG_SAID = 500;

/** The question a call of that tool put to the person; "" when they were asked already. */
const questionOf = (tool: ChatTool): string => /\bas (q[0-9a-f]{6})\b/.exec(tool.result)?.[1] ?? "";

/** The call in the conversation that put that question to the person; "" when it is not there: a subagent of the session asked. */
export const callThatAsked = (items: readonly ChatItem[], question: string): string =>
  items.find(i => i.kind === "tool" && i.name === WHICH_TOOL && questionOf(i) === question)?.id ?? "";

const isDone = (t: ChatTool, name: string): boolean => t.name === name && t.done && !t.failed;

const START_TOOL = "mcp__mag__start_session";
const isStart = (tool: ChatTool): boolean => isDone(tool, START_TOOL);
const startedIn = (tool: ChatTool): string => /\bStarted ([\w-]{8,})\b/.exec(tool.result)?.[1] ?? "";
/** The proposal a call put to the person; "" for anything else. */
const proposalOf = (item: ChatItem): string => (item.kind === "tool" && isStart(item) ? /\bas (p[0-9a-f]{6})\b/.exec(item.result)?.[1] ?? "" : "");

/** Without the calls that put a proposal which was put again later: one session is one row. */
const withoutOldProposals = (items: readonly ChatItem[]): readonly ChatItem[] => {
  const last = new Map(items.map(i => [proposalOf(i), i]));
  return items.filter(i => proposalOf(i) === "" || last.get(proposalOf(i)) === i);
};

/** What a call asks the person, in its words: every question of a form, all of a plan; "" for a call that asks nothing. */
const askedIn = (item: ChatItem): string => {
  if (item.kind !== "tool" || !TALK.has(item.name)) return "";
  return item.input.match(/^\s*"question": .*$/gm)?.join("\n") ?? item.input;
};

/**
 * Without the questions nobody answered that were asked again later in the same words: mag was closed while one waited,
 * say, and the session asked it once more when it went on. One question is one row.
 */
const withoutOldQuestions = (items: readonly ChatItem[]): readonly ChatItem[] => {
  const last = new Map(items.map(i => [askedIn(i), i]));
  return items.filter(i => i.kind !== "tool" || !i.cutOff || askedIn(i) === "" || last.get(askedIn(i)) === i);
};

const isDrawn = (item: ChatTool): boolean => item.drawing !== undefined && item.done && !item.failed;

/** The items as they came: tool calls in a row are one row of steps, a drawing that came out stands by itself. */
const plainRows = (items: readonly ChatItem[]): readonly Row[] => {
  const rows: Row[] = [];
  for (const item of items) {
    const last = rows.at(-1);
    if (item.kind !== "tool") {
      rows.push({ kind: "item", item });
      continue;
    }
    if (SILENT.has(item.name)) continue;
    // A copy of an earlier mag has the call without what came back.
    if (isDone(item, WHICH_TOOL) && item.result !== "") {
      const question = questionOf(item);
      if (question) rows.push({ kind: "which", id: item.id, question, at: item.startedAt });
    } else if (isStart(item) && (startedIn(item) || proposalOf(item))) {
      const session = startedIn(item);
      const proposal = proposalOf(item);
      rows.push({ kind: "started", id: item.id, name: item.summary, session, proposal, at: item.startedAt });
    } else if (isDrawn(item)) rows.push({ kind: "drawing", id: item.id, tool: item });
    else if (last?.kind === "tools") rows[rows.length - 1] = { ...last, tools: [...last.tools, item] };
    else rows.push({ kind: "tools", id: item.id, tools: [item] });
  }
  return rows;
};

/**
 * Whether an item begins a turn as the chat draws it: the person wrote, mag did, or something in the background ended. A
 * command of the harness's own (/model) and a place the conversation went back to stand by themselves there, so they count.
 */
export const begins = (item: ChatItem): boolean =>
  (item.kind === "user" && !item.midTurn) || item.kind === "command" || item.kind === "left" || (item.kind === "note" && item.task === true && !item.midTurn);

/** Marks the calls that nothing works on any more: all without a result but those of the turn that goes on, if one does. */
export const markCutOff = (items: readonly ChatItem[], isInTurn: boolean): readonly ChatItem[] => {
  const turn = isInTurn ? items.reduce((last, item, at) => (begins(item) ? at : last), 0) : items.length;
  const isCutOff = (item: ChatItem, at: number): boolean => item.kind === "tool" && !item.done && at < turn;
  return items.some(isCutOff) ? items.map((item, at) => (item.kind === "tool" && isCutOff(item, at) ? { ...item, cutOff: true } : item)) : items;
};

/**
 * Whether an item begins a turn of Claude's, for whose a turn is and how it ended. A command the harness runs by itself is
 * none, nor is a place the conversation went back to: Claude answers neither.
 */
export const opens = (item: ChatItem): boolean =>
  (item.kind === "user" && !item.midTurn) || (item.kind === "command" && item.prompt === true) || (item.kind === "note" && item.task === true && !item.midTurn);

/**
 * Without the harness's notes of what was lost, beside a message of mag that has the session go on and names what stopped:
 * a command has no name in them, so they read as the same said twice. They come right before that message, in the middle
 * of its turn, or right after it. After a turn with a step such a note may be of something started since.
 */
const withoutToldTwice = (items: readonly ChatItem[]): readonly ChatItem[] =>
  items.filter((item, i) => {
    if (!isLostNote(item)) return true;
    const before = items.slice(0, i).filter(other => other.kind !== "note" && (item.midTurn ? begins(other) : other.kind !== "assistant")).at(-1);
    const next = items.slice(i).find(other => other.kind !== "note");
    return ![before, next].some(other => other?.kind === "user" && isGoOn(other.text) && lostIn(other.text) !== "");
  });

/** A conversation cut where its turns begin, by `starts`; what stands before the first of these is a piece of its own. */
export const turnsIn = (items: readonly ChatItem[], starts = begins): readonly (readonly [ChatItem, ...ChatItem[]])[] => {
  const turns: [ChatItem, ...ChatItem[]][] = [];
  for (const item of items) {
    const now = turns.at(-1);
    if (!now || starts(item)) turns.push([item]);
    else now.push(item);
  }
  return turns;
};

const isUnasked = (turn: readonly ChatItem[]): boolean => {
  const first = turn[0];
  return first?.kind === "note" ? first.task === true : first?.kind === "user" && first.text.includes(ENDS_MARK);
};

export const itemAt = (item: ChatItem | undefined): string => (item?.kind === "tool" ? item.startedAt : item && "at" in item ? item.at ?? "" : "");

const endOf = (item: ChatItem): number => {
  const at = Date.parse(itemAt(item));
  return Number.isNaN(at) ? 0 : at + (item.kind === "tool" ? item.tookMs : 0);
};

/** A call that is itself for the person: something drawn, a question, a session started or proposed. */
const isForPerson = (tool: ChatTool): boolean => isDrawn(tool) || isStart(tool) || TALK.has(tool.name);

/** What of a finished turn is said to the person; the rest of it is work. */
const isShown = (item: ChatItem, i: number, answer: number): boolean => {
  if (item.kind === "user" || item.kind === "command" || item.kind === "left") return true;
  if (item.kind === "note") return item.stopped === true || item.failed === true || item.source !== undefined;
  if (item.kind === "assistant") return i > answer || item.text.length >= LONG_SAID;
  return isForPerson(item);
};

/** The answer a turn ended with: all that was said after its last step. "" for one that was broken off, or ended in a step. */
export const answerIn = (turn: readonly ChatItem[]): string => {
  const isBroken = turn.some(i => i.kind === "note" && (i.stopped === true || i.failed === true));
  if (isBroken || turn.filter(i => i.kind === "assistant" || i.kind === "tool").at(-1)?.kind !== "assistant") return "";
  const step = turn.reduce((last, item, i) => (item.kind === "tool" && !KEEPING.has(item.name) ? i : last), -1);
  return turn.slice(step + 1).flatMap(i => (i.kind === "assistant" ? [i.text.trim()] : [])).join("\n\n");
};

/** Whether mag, or something that ended, asked if the person has to know: "nothing needed" is then not shown. */
const mayNeedNothing = (turn: readonly ChatItem[]): boolean => isUnasked(turn) || (turn[0]?.kind === "user" && isWake(turn[0].text));

/** A turn that is over. */
const finishedRows = (turn: readonly ChatItem[]): readonly Row[] => {
  const unasked = isUnasked(turn);
  const items = mayNeedNothing(turn) ? turn.filter(i => i.kind !== "assistant" || !isNothingNeeded(i.text)) : turn;
  const answer = items.reduce((last, item, i) => (item.kind === "tool" && !KEEPING.has(item.name) ? i : last), -1);
  const isSilent = unasked && items.length < turn.length && !items.some(i => i.kind === "assistant");
  const rows: Row[] = [];
  let work: ChatItem[] = [];
  let since = itemAt(turn[0]);
  const flush = () => {
    const tools = work.filter(i => i.kind === "tool").filter(t => !SILENT.has(t.name));
    const said = work.some(i => i.kind !== "tool");
    const first = work[0];
    if (first && tools.length + (said ? 1 : 0) > 0) {
      const inside = plainRows(work);
      const from = Date.parse(since || itemAt(first));
      const to = Math.max(...work.map(endOf));
      if (tools.length === 1 && !said) rows.push(...inside);
      else if (tools.length === 0) rows.push(...inside);
      else rows.push({ kind: "work", id: `work:${first.id}`, at: itemAt(first), ms: Math.max(0, to - from) || 0, rows: inside, tools });
    }
    work = [];
  };
  items.forEach((item, i) => {
    // What began the turn stands before it; when nothing came of it, nobody has to know.
    if (i === 0 && item.kind === "note" && item.task) {
      if (!isSilent) rows.push({ kind: "item", item });
      return;
    }
    if (!isShown(item, i, answer)) return void work.push(item);
    flush();
    since = itemAt(item);
    rows.push(...plainRows([item]));
  });
  flush();
  return rows;
};

const LINE_MAX = 160;
/** The first line of an answer, without its markdown. */
const saidIn = (turn: readonly ChatItem[]): string => {
  const said = turn.flatMap(i => (i.kind === "assistant" && !isNothingNeeded(i.text) ? [i.text] : [])).at(-1) ?? "";
  const line = said.split("\n").map(l => l.trim()).find(Boolean) ?? "";
  const bare = line.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`|^#{1,6}\s+/g, "");
  return bare.length > LINE_MAX ? `${bare.slice(0, LINE_MAX - 1)}…` : bare;
};

const endedWords = (e: EndNote): string => `“${e.name}” ${e.failed ? "stopped before it was done" : "finished"}`;

const beganBy = (turn: readonly ChatItem[]): string => {
  const first = turn[0];
  if (first?.kind === "user") return (endsIn(first.text) ?? []).map(endedWords).join(", ");
  return first?.kind === "note" ? first.text : "";
};

/** What a command set, by what it printed; null for any other, and for one that changed nothing. */
const settingIn = (command: ChatCommand): { readonly model?: string; readonly effort?: string } | null => {
  const said = command.output?.text ?? "";
  const [, name = ""] = /^Set model to (`[^`]+`|\S+(?: [\d.]+)?)/.exec(said) ?? [];
  if (name) return { model: modelLabel(/claude-[a-z]+-\d[\w-]*/.exec(name)?.[0] ?? name.replaceAll("`", "")) };
  const [, effort = ""] = /^Set effort level to (\w+)/.exec(said) ?? [];
  return effort ? { effort } : null;
};

/** Settings switched one after the other, with nothing said in between, are one row. */
const withSettings = (rows: readonly Row[]): readonly Row[] => {
  const out: Row[] = [];
  for (const row of rows) {
    const command = row.kind === "item" && row.item.kind === "command" ? row.item : null;
    const set = command && settingIn(command);
    const last = out.at(-1);
    if (!command || !set) out.push(row);
    else if (last?.kind === "settings") out[out.length - 1] = { ...last, ...set, at: command.at, items: [...last.items, command] };
    else out.push({ kind: "settings", id: command.id, at: command.at, model: "", effort: "", ...set, items: [command] });
  }
  return out;
};

/** What a row says of a session that was cut off and went on; "" for any other row. */
const goOnIn = (row: Row | undefined): string => (row?.kind === "item" && row.item.kind === "user" && isGoOn(row.item.text) ? goOnLine(row.item.text) : "");

/** The same said of it several times in a row is said once: mag was closed again and again while a question waited, say. */
const withoutSameGoOn = (rows: readonly Row[]): readonly Row[] => rows.filter((row, i) => goOnIn(row) === "" || goOnIn(row) !== goOnIn(rows[i + 1]));

/** The rows of a conversation. `live`: its last turn still goes on. */
export const rowsOf = (items: readonly ChatItem[], live = false): readonly Row[] =>
  withoutSameGoOn(withSettings(turnRows(withoutToldTwice(withoutOldQuestions(withoutOldProposals(items))), live)));

/** This many steps in a row are listed as they are; more fold to one line. */
const LISTED = 4;
/** Of a long run that still goes on, the latest are listed. */
const LATEST = 3;

/** Those of the steps in a row that are seen without a click. */
export const listedSteps = (tools: readonly ChatTool[]): readonly ChatTool[] => {
  if (tools.length <= LISTED) return tools;
  return tools.some(t => !t.done && !t.cutOff) ? tools.slice(-LATEST) : [];
};

/** The steps a conversation ends with, as far as they are seen without a click; none when it ends with anything else. */
export const stepsAtEnd = (items: readonly ChatItem[], live: boolean): readonly ChatTool[] => {
  const last = rowsOf(items, live).at(-1);
  return last?.kind === "tools" ? listedSteps(last.tools) : [];
};

const turnRows = (items: readonly ChatItem[], live: boolean): readonly Row[] => {
  const turns = turnsIn(items);
  return turns.flatMap((turn, i): readonly Row[] => {
    if (live && i === turns.length - 1) return plainRows(turn);
    const rows = finishedRows(turn);
    const next = turns[i + 1];
    const said = saidIn(turn);
    // The person may have answered the last one: what they answered has to stand above their words.
    if (!isUnasked(turn) || !next || !isUnasked(next) || !said) return rows;
    return [{ kind: "aside", id: `aside:${turn[0]?.id ?? i}`, at: itemAt(turn[0]), by: beganBy(turn), said, rows }];
  });
};

export const rowId = (row: Row): string => (row.kind === "item" ? row.item.id : row.id);

export const rowAt = (row: Row): string => {
  if (row.kind === "tools") return row.tools[0]?.startedAt ?? "";
  if (row.kind === "drawing") return row.tool.startedAt;
  return row.kind === "item" ? itemAt(row.item) : row.at;
};

/** Steps and notes are no news. Nor is a step that waits for a permission: once given, nothing tells it from the others. */
const isNews = (item: ChatItem): boolean => {
  if (item.kind === "tool") return isForPerson(item);
  if (item.kind === "user") return endsIn(item.text) !== null;
  return item.kind === "assistant" || (item.kind === "note" && item.failed === true);
};

/**
 * Whether something came between two times for the person to read or to answer: the line in the chat goes by this, the dot
 * in the tree by unreadAfter. What was said on the way to a "nothing needed" that is not shown is none. It looks at what
 * was said and not at the rows, which fold while the person reads.
 */
export const hasNews = (items: readonly ChatItem[], left: string, back: string): boolean =>
  turnsIn(items).some((turn) => {
    const said = turn.filter(item => item.kind === "assistant").at(-1);
    const cameToNothing = mayNeedNothing(turn) && said !== undefined && isNothingNeeded(said.text);
    return turn.some(item => itemAt(item) > left && itemAt(item) <= back && isNews(item) && !(cameToNothing && item.kind === "assistant"));
  });

/** Whether the row has the message somewhere inside. */
export const holds = (row: Row, id: string): boolean =>
  rowId(row) === id || (row.kind === "settings" && row.items.some(i => i.id === id)) || ((row.kind === "work" || row.kind === "aside") && row.rows.some(r => holds(r, id)));

/** Something a finished turn did, in words; `session`: the one it is about. */
export type Did = { readonly text: string; readonly session?: string };

const MINUTE = 60_000;
/** "40 sec", "2 min", "1 h 5 min"; "" for a moment. */
export const workTime = (ms: number): string => {
  if (ms < 10_000) return "";
  if (ms < MINUTE) return `${Math.round(ms / 1000)} sec`;
  const min = Math.round(ms / MINUTE);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 > 0 ? ` ${min % 60} min` : ""}`;
};

const times = (n: number, one: string, many: string): readonly Did[] => (n === 0 ? [] : [{ text: n === 1 ? one : many.replace("#", String(n)) }]);

/** The session a call of mag's tools was about. */
const sessionIn = (tool: ChatTool): string => /"session":\s*"([\w-]+)"/.exec(tool.input)?.[1] ?? "";

/** What of the work is worth a word: the sessions it spoke to, what it wrote down, what it changed. */
export const didOf = (tools: readonly ChatTool[]): readonly Did[] => {
  const about = (name: string): readonly string[] => [...new Set(tools.filter(t => isDone(t, name)).map(sessionIn).filter(Boolean))];
  const files = new Set(tools.filter(t => ["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(t.name) && t.done && !t.failed).map(t => t.path));
  return [
    ...about("mcp__mag__send_message").map((session): Did => ({ text: "wrote to", session })),
    ...about("mcp__mag__read_session").map((session): Did => ({ text: "read", session })),
    ...times(tools.filter(t => t.name === "Agent" || t.name === "Task").length, "sent an agent", "sent # agents"),
    ...times(files.size, "changed a file", "changed # files"),
    ...times(tools.filter(t => t.name === "WebSearch").length, "searched the web", "searched the web # times"),
    ...(tools.some(t => isDone(t, "mcp__mag__write_context")) ? [{ text: "wrote the description" }] : []),
    ...(tools.some(t => isDone(t, "mcp__mag__write_state")) ? [{ text: "wrote the state" }] : []),
  ];
};

/** The same, with the sessions nobody can name any more counted: "read 2 sessions". */
export const knownDids = (dids: readonly Did[], nameOf: (session: string) => string | undefined): readonly Did[] => {
  const isNameless = (did: Did): boolean => did.session !== undefined && !nameOf(did.session);
  return dids.flatMap((did, i): readonly Did[] => {
    if (!isNameless(did)) return [did];
    const alike = dids.filter(d => isNameless(d) && d.text === did.text);
    if (alike[0] !== dids[i]) return [];
    return [{ text: alike.length === 1 ? `${did.text} a session` : `${did.text} ${alike.length} sessions` }];
  });
};

/** What it changed outside this computer, each once, with how often. */
export const outsideIn = (tools: readonly ChatTool[]): readonly string[] => {
  const count = new Map<string, number>();
  for (const label of tools.filter(t => t.done && !t.failed).flatMap(outsideOf)) count.set(label, (count.get(label) ?? 0) + 1);
  return [...count].map(([label, n]) => (n > 1 ? `${label} ×${n}` : label));
};
