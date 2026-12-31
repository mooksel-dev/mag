import type { Taken } from "./decisions.ts";
import type { End } from "./ends.ts";
import type { ChatTool } from "./transcript.ts";

// The journal of the person's words: every message sent in a topic and its sessions, with what it answered, and what
// became of it. It is append-only, one file of JSON lines per session, and outlives the harness's own transcripts,
// which are deleted after a while. This file reads its lines; main/journal.ts writes them.

/** Who wrote a message. Only the person's words can carry a decision. */
export type Author = "owner" | "agent" | "mag" | "schedule";

export type SaidLine = {
  readonly k: "said";
  readonly id: string;
  readonly at: string;
  readonly topic: string;
  readonly by: Author;
  /** The session whose agent wrote it. */
  readonly from?: string;
  readonly text: string;
  /** The assistant's text it answered. */
  readonly answers?: string;
  /** The transcript's own id of the message, once the harness took it. */
  readonly uuid?: string;
  /** It asks for no sorting: a slash command, an approved plan, words from before the journal began. */
  readonly quiet?: true;
};

/** The harness took a message mag had sent: by itself, or as a part of another one, and then this is the id of that one. */
export type TakenLine = { readonly k: "taken"; readonly id: string; readonly uuid: string; readonly answers?: string };

/**
 * Where mag has a message that is not taken yet. "held": Claude does not have it, and mag may send it; written with the
 * message itself. "handed": it goes to Claude, written down before its first key; until it is taken, nobody knows whether
 * Claude began on it. The last line that counts holds.
 */
export type PutLine = {
  readonly k: "held" | "handed";
  readonly id: string;
  readonly at: string;
  /**
   * The `n` of this message's last counted line plus 1; 1 for the first. Of two mags that go on from the same line only
   * the first in the file counts, and the other mag leaves the message alone.
   */
  readonly n: number;
  /** The running mag that wrote it. */
  readonly mag: string;
};

/** The sorting of these messages is over: what lasts in them is recorded, or nothing does. */
export type SortedLine = { readonly k: "sorted"; readonly ids: readonly string[]; readonly at: string };

/** A message the harness never got, and the person let go. */
/** The person let go of it, or stopped it before Claude began to answer: it is no longer said. */
export type DroppedLine = { readonly k: "dropped"; readonly id: string; readonly at: string };

/** What a decision set aside, where that stood, and the lines about it in the topic's history. */
export type Replaced = Taken & { readonly topic: string; readonly file: string; readonly note: string };

/** An entry a decision made untrue in a part: it stays where it stands, in other words. */
export type Amended = {
  readonly topic: string;
  readonly file: string;
  readonly id: string;
  /** Its id before, when that one was made from its words: other words, another id. */
  readonly was?: string;
  /** Its lines before that, and its text since. */
  readonly raw: string;
  readonly text: string;
  /** The words it was given, without its date. */
  readonly now: string;
  readonly note: string;
};

/** A rule of a topic above that a decision goes against, only for its own topic. */
export type Against = { readonly topic: string; readonly id: string; readonly lead: string };

/** A decision written into a topic's file. A later line with the same `change` is the same decision, mended. */
export type RecordedLine = {
  readonly k: "recorded";
  readonly change: string;
  /** Claude decided it itself: it rests on no words of the person, and `message` is only where it was. */
  readonly by?: "claude";
  readonly message: string;
  /** The message may settle more, so this does not sort it. A line of a mag that knew no such thing, without this, does. */
  readonly sorts?: false;
  readonly at: string;
  readonly topic: string;
  readonly file: string;
  /** The entry's id in the file, and its text as mag wrote it. */
  readonly entry: string;
  readonly text: string;
  readonly kind: "force" | "dropped" | "leaning";
  /** What the agent gave it as, until the person puts it in their own words. */
  readonly decision?: string;
  readonly reason?: string;
  readonly quote: string;
  readonly replaced: readonly Replaced[];
  readonly amended?: readonly Amended[];
  readonly against?: readonly Against[];
};

export type UndoneLine = { readonly k: "undone"; readonly change: string; readonly at: string };

/** A session rewrote where a topic stands, at the time its file then has: what the file said before it. */
export type StateLine = {
  readonly k: "state";
  readonly at: string;
  readonly topic: string;
  readonly file: string;
  readonly before: string;
  /** The fingerprint of what it wrote; not in a line of a mag that had no receipts for it. */
  readonly wrote?: string;
};

/** A session rewrote what a topic says of itself: the whole file before it and since. */
export type BriefLine = {
  readonly k: "brief";
  readonly change: string;
  readonly message: string;
  readonly at: string;
  readonly topic: string;
  readonly file: string;
  readonly before: string;
  readonly after: string;
};

/** The person looked at a decision that goes against a rule above, and means it only for its own topic. */
export type KeptLine = { readonly k: "kept"; readonly change: string; readonly at: string };

/** The session's turn came to its end, and who has to know. */
export type EndedLine = Omit<End, "session" | "book" | "given" | "told"> & {
  readonly k: "ended";
  /** The session that ended, when that one was deleted and the end is written down with the one it is for. */
  readonly of?: string;
};
/** These ends were told. A line of before the last two, or of a mag up to 0.4, is of the session the ends are `to`. */
export type GivenLine = {
  readonly k: "given";
  readonly ids: readonly string[];
  readonly at: string;
  /** The session that was told, which may have taken the work over; "" when the person needed no word of them. */
  readonly to?: string;
  /** The message of that session, or its call, that they stood beside, by its id there. */
  readonly with?: string;
};

/** One of two statements that cannot both hold: an entry of a topic, or something found to be so. */
export type Side = {
  readonly text: string;
  readonly date: string;
  /** Where it stands; for something found, where it was found. */
  readonly source: string;
  readonly topic?: string;
  readonly file?: string;
  readonly entry?: string;
};

/** Two statements that do not agree, which the newest word does not settle: the person says which holds. */
export type QuestionLine = {
  readonly k: "question";
  readonly id: string;
  readonly at: string;
  readonly topic: string;
  readonly sides: readonly [Side, Side];
  /** Why they do not agree, and what the agent would keep, in its words. */
  readonly why: string;
  readonly proposal: string;
};
export type Choice = "first" | "second" | "both";
export type AnsweredLine = { readonly k: "answered"; readonly id: string; readonly at: string; readonly pick: Choice };

export type JournalLine =
  | SaidLine
  | TakenLine
  | PutLine
  | SortedLine
  | DroppedLine
  | RecordedLine
  | UndoneLine
  | StateLine
  | BriefLine
  | KeptLine
  | EndedLine
  | GivenLine
  | QuestionLine
  | AnsweredLine;

export type Message = Omit<SaidLine, "k"> & {
  readonly session: string;
  readonly answers: string;
  readonly sorted: boolean;
  readonly dropped: boolean;
  /** The harness took several messages as this one: they are here too, each by itself. */
  readonly joined?: true;
  /** Nothing for one that a mag wrote down before there were such lines: whether Claude had it, it did not say. */
  readonly put?: Omit<PutLine, "id">;
};

/** When it was last held or handed over, or else said. */
export const putAt = (message: Message): string => message.put?.at ?? message.at;

export type Recorded = Omit<RecordedLine, "k"> & { readonly session: string; readonly undone: boolean; readonly kept?: boolean };

export type Brief = Omit<BriefLine, "k"> & { readonly session: string; readonly undone: boolean };

/** A state a session wrote. Its line has no id and names no message: the id is made of what never changes in it, the message is the last one before it. */
export type StateWrite = Omit<StateLine, "k"> & { readonly session: string; readonly change: string; readonly message: string; readonly undone: boolean };

export type Question = Omit<QuestionLine, "k"> & { readonly session: string; readonly pick?: Choice };

export type Journal = {
  readonly messages: readonly Message[];
  readonly changes: readonly Recorded[];
  readonly briefs: readonly Brief[];
  readonly states: readonly StateWrite[];
  readonly ends: readonly End[];
  readonly questions: readonly Question[];
  /** The messages of other sessions' agents the harness took, and whose work has no end yet, in the order it took them. No end is written while something is left that brings the session back by itself. */
  readonly open: ReadonlySet<string>;
};

export const EMPTY_JOURNAL: Journal = { messages: [], changes: [], briefs: [], states: [], ends: [], questions: [], open: new Set() };

const parseLine = (raw: string): JournalLine | null => {
  try {
    const value = JSON.parse(raw) as JournalLine;
    return typeof value === "object" && value !== null && "k" in value ? value : null;
  } catch {
    // The end of a line cut off by a crash.
    return null;
  }
};

/** A message as it is written down, before anything becomes of it. */
export const messageOf = (line: SaidLine, session: string): Message => {
  const { k: _k, ...said } = line;
  return { ...said, session, answers: said.answers ?? "", sorted: said.quiet === true, dropped: false };
};

export const readJournal = (session: string, source: string): Journal => {
  const messages = new Map<string, Message>();
  const changes = new Map<string, Recorded>();
  const briefs = new Map<string, Brief>();
  const states = new Map<string, StateWrite>();
  const ends = new Map<string, End>();
  const questions = new Map<string, Question>();
  const patch = (id: string, more: Partial<Message>) => {
    const known = messages.get(id);
    if (known) messages.set(id, { ...known, ...more });
  };
  const open = new Set<string>();
  /** The harness's ids of what came to its end: when mag finds only later what a message was made of, that does not open it again. */
  const over = new Set<string>();
  /** The message written down as the harness has it, by its id there; "" for one that has only parts so far. */
  const found = new Map<string, string>();
  const take = (id: string, uuid: string) => {
    if (messages.get(id)?.by === "agent" && !over.has(uuid)) open.add(id);
  };
  const close = (id: string) => {
    open.delete(id);
    const uuid = messages.get(id)?.uuid;
    if (uuid) over.add(uuid);
  };
  const join = (id: string) => {
    open.delete(id);
    patch(id, { joined: true });
  };
  for (const raw of source.split("\n")) {
    const line = raw === "" ? null : parseLine(raw);
    if (!line) continue;
    switch (line.k) {
      case "said": {
        // Two mags can find the same words in a transcript: the first line stands.
        if (messages.has(line.id)) break;
        messages.set(line.id, messageOf(line, session));
        if (!line.uuid) break;
        if (found.has(line.uuid)) join(line.id);
        else take(line.id, line.uuid);
        found.set(line.uuid, line.id);
        break;
      }
      case "taken":
        join(found.get(line.uuid) ?? "");
        found.set(line.uuid, found.get(line.uuid) ?? "");
        take(line.id, line.uuid);
        patch(line.id, { uuid: line.uuid, ...(line.answers !== undefined && { answers: line.answers }) });
        break;
      case "held":
      case "handed":
        if (line.n === (messages.get(line.id)?.put?.n ?? 0) + 1) patch(line.id, { put: { k: line.k, at: line.at, n: line.n, mag: line.mag } });
        break;
      case "sorted":
        for (const id of line.ids) patch(id, { sorted: true });
        break;
      case "dropped":
        patch(line.id, { dropped: true, sorted: true });
        break;
      case "recorded": {
        const { k: _k, ...recorded } = line;
        changes.set(line.change, { ...recorded, session, undone: false });
        if (!line.by && line.sorts !== false) patch(line.message, { sorted: true });
        break;
      }
      case "brief": {
        const { k: _k, ...brief } = line;
        briefs.set(line.change, { ...brief, session, undone: false });
        break;
      }
      case "state": {
        const { k: _k, ...state } = line;
        const change = `state:${session}:${line.at}`;
        // One that Claude does not have yet did not lead to it.
        const message = [...messages.values()].filter(m => !m.dropped && m.uuid !== undefined).at(-1)?.id ?? "";
        states.set(change, { ...state, session, change, message, undone: false });
        break;
      }
      case "kept": {
        const known = changes.get(line.change);
        if (known) changes.set(line.change, { ...known, kept: true });
        break;
      }
      case "ended": {
        const { k: _k, ...end } = line;
        ends.set(line.id, { ...end, session: line.of ?? session, book: session, given: false });
        if (!line.wake || line.of) break;
        // One that names no work is of a mag that kept them by the session: it stood for all of them.
        for (const id of line.message ? [line.message] : [...open]) close(id);
        break;
      }
      case "given":
        for (const id of line.ids) {
          const known = ends.get(id);
          if (known) ends.set(id, { ...known, given: true, told: { at: line.at, ...(line.to !== undefined && { to: line.to }), ...(line.with && { with: line.with }) } });
        }
        break;
      case "question": {
        const { k: _k, ...question } = line;
        questions.set(line.id, { ...question, session });
        break;
      }
      case "answered": {
        const known = questions.get(line.id);
        if (known) questions.set(line.id, { ...known, pick: line.pick });
        break;
      }
      case "undone": {
        const known = changes.get(line.change);
        if (known) changes.set(line.change, { ...known, undone: true });
        const brief = briefs.get(line.change);
        if (brief) briefs.set(line.change, { ...brief, undone: true });
        const state = states.get(line.change);
        if (state) states.set(line.change, { ...state, undone: true });
        break;
      }
    }
  }
  return { messages: [...messages.values()], changes: [...changes.values()], briefs: [...briefs.values()], states: [...states.values()], ends: [...ends.values()], questions: [...questions.values()], open };
};

/** Where the topics and their files are after a topic was moved: each as it is now, or as it was. */
export type Moved = { topic(path: string): string; file(path: string): string };

const movedValue = (value: unknown, moved: Moved, key = ""): unknown => {
  if (typeof value === "string") return key === "topic" ? moved.topic(value) : key === "file" ? moved.file(value) : value;
  if (Array.isArray(value)) return value.map(item => movedValue(item, moved));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, movedValue(v, moved, k)]));
};

/**
 * A journal after a topic was moved: every line names the topic and its files as they are called now, also in what a
 * decision replaced, changed or goes against, and in the sides of a question. A line that says nothing of them, or that
 * cannot be read, stays letter for letter.
 */
export const withMoved = (source: string, moved: Moved): string =>
  source
    .split("\n")
    .map((raw) => {
      if (!raw.includes("\"topic\"") && !raw.includes("\"file\"")) return raw;
      const line = parseLine(raw);
      if (!line) return raw;
      const next = JSON.stringify(movedValue(line, moved));
      return next === JSON.stringify(line) ? raw : next;
    })
    .join("\n");

/** The words of a message without the marks the harness puts around pasted text, for comparing. */
export const sameWords = (text: string): string =>
  text
    .replace(/<\/?pasted_content[^>]*>/g, " ")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();

/** A quote and a message as bare words: case, punctuation, markdown and line ends do not count. */
const bareWords = (text: string): string =>
  ` ${(sameWords(text).toLowerCase().replace(/['’ʼ`]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;

/** Whether the quote is in the message, as whole words that follow one another. */
export const isQuoted = (quote: string, text: string): boolean => {
  const words = bareWords(quote);
  // "👍" or "+": no word in it, so it has to stand there as it is.
  return words.trim() === "" ? quote.trim() !== "" && text.includes(quote.trim()) : bareWords(text).includes(words);
};

/** How many words a quote has. */
export const wordCount = (quote: string): number => bareWords(quote).split(" ").filter(Boolean).length;

/** The person's answers to a question form, and what was asked, from the call and its result. */
export const cardOf = (tool: ChatTool): { readonly text: string; readonly answers: string; readonly quiet?: true } | null => {
  if (!tool.done || tool.failed) return null;
  if (tool.name === "ExitPlanMode") return { text: "Approved the plan.", answers: tool.input, quiet: true };
  if (tool.name !== "AskUserQuestion") return null;
  // "[User dismissed the question …]" is the harness's note, not an answer.
  const picked = [...tool.result.matchAll(/"="([\s\S]*?)"(?=, "|\. |$)/g)].map(m => m[1] ?? "").filter(a => !a.startsWith("["));
  return picked.length > 0 ? { text: picked.join("; "), answers: tool.input } : null;
};
