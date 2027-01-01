import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alike } from "../shared/decisions.ts";
import type { End } from "../shared/ends.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { cardOf, EMPTY_JOURNAL, messageOf, putAt, readJournal, sameWords, withMoved, type Author, type Brief, type Journal, type JournalLine, type Message, type Moved, type PutLine, type Question, type Recorded, type SaidLine, type StateWrite } from "../shared/journal.ts";
import type { ChatItem } from "../shared/transcript.ts";
import { changeFile } from "./safe-write.ts";
import { isDeletedNow } from "./session-file.ts";
import { journalDir } from "./workspace.ts";

// Writes the journal (shared/journal.ts): <workspace>/.mag/journal/<session>.jsonl. A message mag sends is written down
// before it is typed, so one that the harness never got is not lost either. What the person typed in the terminal, or
// while mag was closed, is found in the harness's transcript later (`reconcile`). The folder tells git to ignore it:
// these are the person's own words, for this computer.

const BEGAN_FILE = ".began";
const ANSWERS_MAX = 20_000;
/** A transcript's clock and mag's are the same one; the harness writes a line a little after it was typed. */
const EARLY_MS = 5000;

type Send = {
  readonly topic: string;
  readonly by: Author;
  readonly text: string;
  readonly answers?: string;
  /** The session whose agent wrote it. */
  readonly from?: string;
};

/** What a session's transcript is to its journal. */
type Held = {
  readonly topic: string;
  readonly items: readonly ChatItem[];
  /** A fork's transcript starts with its parent's: what is older than the fork is the parent's. */
  readonly since?: string;
  /** Who wrote the first message, when mag did not write it down (a session from before the journal). */
  readonly first?: Author;
};

const idOf = (uuid: string): string => `m${createHash("sha1").update(uuid).digest("hex").slice(0, 6)}`;
const newId = (): string => `m${randomBytes(3).toString("hex")}`;

/** "/compact", "! ls": words to the harness, not to the agent. */
export const isCommand = (text: string): boolean => /^\/[\w:-]+(\s|$)|^!/.test(text.trim());

/**
 * Claude Code's own commands and their aliases that begin no turn: it runs them itself, and not each of them leaves a line
 * in the transcript. Any other command is a prompt or a program: what is not in this list has its line, as a message has.
 */
const OWN_COMMANDS: ReadonlySet<string> = new Set(
  ("access add-dir advisor agents allowed-tools android app artifacts auto-mode-setup autocompact autofix-pr background bashes bg "
    + "big-bets branch btw buddy bug cd changelog checkpoint chrome clear color compact config context continue copy cost desktop diff "
    + "effort exit export extra-usage fast feedback focus fork heapdump help hooks ide import install-github-app install-slack-app ios "
    + "keybindings list-agents login logout mcp memory mobile model new notifications output-style passes peers permissions plugin "
    + "powerup privacy-settings project quit radio rate-limit-options rc release-notes reload-plugins reload-skills remote-control "
    + "remote-env rename reset restart resume rewind sandbox scroll-speed settings setup-bedrock setup-vertex share skill-doctor skills "
    + "stats status stickers stop tags tasks teleport terminal-setup theme tp tui undo update upgrade usage usage-credits vim voice "
    + "web-setup workflows").split(" "),
);
/** `isReplaced`: whether a skill or command of the person or the project runs under that name instead. */
export const isOwnCommand = (text: string, isReplaced: (name: string) => boolean): boolean => {
  const name = /^\/([\w-]+)(?:\s|$)/.exec(text.trim())?.[1] ?? "";
  return OWN_COMMANDS.has(name) && !isReplaced(name);
};

/** "!ls" stands in the transcript as "! ls". */
const asWritten = (words: string): string => words.replace(/^!\s*/, "! ");

/** Messages mag wrote before it kept a journal, by how they begin. */
const AGENT_WROTE = /^\[Written by the agent of the session "/;
const MAG_WROTE = /^(Wrap up this session for the topic: rewrite |Bring this topic's files up to date from the sessions held since )/;

/** Who wrote a message mag kept no record of, by how it begins. */
export const authorOf = (text: string): Author => (AGENT_WROTE.test(text) ? "agent" : MAG_WROTE.test(text) ? "mag" : "owner");

/** The harness may keep a long message a little differently from how mag typed it (a picture's place, a cut-off end). */
const almostSame = (a: string, b: string): boolean =>
  a.length > 40 && Math.min(a.length, b.length) > Math.max(a.length, b.length) * 0.8 && alike(a, b) >= 0.95;

type UserItem = Extract<ChatItem, { readonly kind: "user" }>;
type Sent = { readonly message: Message; readonly words: string };

const asSent = (message: Message): Sent => ({ message, words: sameWords(message.text) });
const inOrder = (sent: readonly Sent[]): readonly Sent[] => [...sent].sort((a, b) => putAt(a.message).localeCompare(putAt(b.message)));

/** mag has it, as far as it knows: what the harness took is looked for among the others first. */
const isHeld = ({ message }: Sent): boolean => !message.uuid && message.put?.k === "held";

/**
 * The messages the harness took together as this one; none when it was sent just so. What is left standing in the
 * harness's prompt has the next message typed behind it, so such a text is made up of messages alone, one after the
 * other as they were sent, with nothing but white space between them. The last of them was never taken by itself. One
 * before it may have been, also as such a whole: then that counts, and so do its parts.
 */
const partsOf = (whole: UserItem, sent: readonly Sent[]): readonly Message[] => {
  const text = sameWords(whole.text);
  const ownLine = idOf(whole.id);
  const isBefore = ({ message, words }: Sent): boolean => words !== "" && message.at <= whole.at && message.id !== ownLine;
  const last = sent.filter(s => (!s.message.uuid || s.message.uuid === whole.id) && isBefore(s) && text.endsWith(s.words));
  if (last.length === 0 || last.some(s => s.words === text)) return [];
  /** For each beginning of the text that is still to be found: the messages that make up what is behind it, by their place. */
  const behind = new Map<string, ReadonlyMap<string, Message>>([[text, new Map()]]);
  for (const one of sent.filter(isBefore).reverse()) {
    for (const [front, parts] of [...behind]) {
      if (!front.endsWith(one.words) || (front === text && !last.includes(one))) continue;
      const rest = front.slice(0, -one.words.length).trimEnd();
      // The same words sent twice and taken once: the later message has the place.
      behind.set(rest, new Map([[`${rest.length}-${front.length}`, one.message], ...parts, ...(behind.get(rest) ?? [])]));
    }
  }
  return [...(behind.get("")?.values() ?? [])];
};

/** One message: its id is unique in its session only. */
export type MessageRef = Pick<Message, "session" | "id">;
const isSame = (a: MessageRef, b: MessageRef): boolean => a.session === b.session && a.id === b.id;

/** What a session is told to call a message by: one of its own by the id, another session's with that session behind it. */
export const nameFor = (reader: string, m: MessageRef): string => (m.session === reader ? m.id : `${m.id}@${m.session}`);

export type JournalHub = ReturnType<typeof createJournal>;

export const createJournal = (root: string, now: () => Date = () => new Date()) => {
  const dir = journalDir(root);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, ".gitignore"))) writeFileSync(join(dir, ".gitignore"), "*\n");
  if (!existsSync(join(dir, BEGAN_FILE))) writeFileSync(join(dir, BEGAN_FILE), now().toISOString());
  const began = readFileSync(join(dir, BEGAN_FILE), "utf8").trim();
  /** This mag, among those that write to the journal. */
  const mag = randomBytes(4).toString("hex");

  type Known = { readonly stamp: string; readonly journal: Journal };
  const cache = new Map<string, Known>();
  const fileOf = (session: string): string => join(dir, `${session}.jsonl`);

  const known = (session: string): Known => {
    const file = fileOf(session);
    if (!existsSync(file)) return { stamp: "", journal: EMPTY_JOURNAL };
    // Another mag may write to it too: read again whenever it is not as it was.
    const info = statSync(file);
    const stamp = `${info.size}:${info.mtimeMs}`;
    const before = cache.get(session);
    if (before?.stamp === stamp) return before;
    const next = { stamp, journal: readJournal(session, readFileSync(file, "utf8")) };
    cache.set(session, next);
    return next;
  };
  const of = (session: string): Journal => known(session).journal;
  const putOf = (session: string, id: string): Message["put"] => of(session).messages.find(m => m.id === id)?.put;

  const append = (session: string, ...lines: readonly JournalLine[]) => {
    // What another mag deleted a moment ago must not begin again with a line.
    if (lines.length === 0 || isDeletedNow(root, session)) return;
    const file = fileOf(session);
    // A line cut off by a crash must not swallow the next one.
    const torn = existsSync(file) && statSync(file).size > 0 && !readFileSync(file, "utf8").endsWith("\n");
    const added = `${torn ? "\n" : ""}${lines.map(l => JSON.stringify(l)).join("\n")}\n`;
    appendFileSync(file, added);
    // Deleted while this was on its way: the journal is in the Trash already, and this is all there is of another one.
    if (isDeletedNow(root, session) && existsSync(file) && readFileSync(file, "utf8") === added) rmSync(file);
  };

  const sessions = (): readonly string[] =>
    readdirSync(dir)
      .filter(f => f.endsWith(".jsonl"))
      .map(f => f.slice(0, -".jsonl".length));

  const messages = (): readonly Message[] => sessions().flatMap(s => of(s).messages);
  const changes = (): readonly Recorded[] => sessions().flatMap(s => of(s).changes);
  const briefs = (): readonly Brief[] => sessions().flatMap(s => of(s).briefs);
  const states = (): readonly StateWrite[] => sessions().flatMap(s => of(s).states);
  const ends = (): readonly End[] => sessions().flatMap(s => of(s).ends);
  const questions = (): readonly Question[] => sessions().flatMap(s => of(s).questions);

  return {
    of,
    messages,
    changes,
    briefs,
    states,
    ends,
    questions,
    append,
    fileOf,
    /** Changes with the session's journal. */
    stamp(session: string): string {
      return known(session).stamp;
    },

    find(id: string): Message | null {
      return messages().find(m => m.id === id) ?? null;
    },

    /** The message a session calls by such a name. */
    named(reader: string, name: string): Message | null {
      const [id = "", session = reader] = name.split("@");
      return messages().find(m => isSame(m, { session, id })) ?? null;
    },

    /** Writes a message down as it is sent, and that mag holds it; returns its id. */
    said(session: string, message: Send): string {
      const id = newId();
      const at = now().toISOString();
      append(session, {
        k: "said",
        id,
        at,
        topic: message.topic,
        by: message.by,
        text: message.text,
        ...(message.from && { from: message.from }),
        ...(message.answers && { answers: message.answers.slice(-ANSWERS_MAX) }),
        ...(isCommand(message.text) && { quiet: true as const }),
      }, { k: "held", id, at, n: 1, mag });
      return id;
    },

    sort(list: readonly MessageRef[]) {
      const at = now().toISOString();
      const bySession = new Map<string, readonly string[]>();
      for (const m of messages()) if (!m.sorted && list.some(l => isSame(l, m))) bySession.set(m.session, [...(bySession.get(m.session) ?? []), m.id]);
      for (const [session, own] of bySession) append(session, { k: "sorted", ids: own, at });
    },

    /**
     * Writes down where mag has a message. `after`: the count of the line this follows from; false when another mag was
     * first to go on from that one.
     */
    put(session: string, id: string, k: PutLine["k"], after: number = putOf(session, id)?.n ?? 0): number | false {
      append(session, { k, id, at: now().toISOString(), n: after + 1, mag });
      const put = putOf(session, id);
      return put?.n === after + 1 && put.mag === mag && after + 1;
    },

    /** An id is only sure within its session. */
    drop(session: string, id: string) {
      if (of(session).messages.some(m => m.id === id)) append(session, { k: "dropped", id, at: now().toISOString() });
    },

    /**
     * A topic was moved: every journal names it, and the files in its folder, as they are called now. The one time a
     * journal is rewritten and not added to: its lines are looked up by the topic and by the file they are about.
     */
    moved(to: Moved) {
      for (const session of sessions()) changeFile(fileOf(session), text => withMoved(text, to));
    },

    /** Brings a session's journal up to its transcript: which messages the harness took, and what was typed past mag. */
    reconcile(session: string, held: Held) {
      const mine = of(session).messages;
      const taken = new Set(mine.flatMap(m => (m.uuid ? [m.uuid] : [])));
      const inChat = new Set(held.items.flatMap(i => (i.kind === "left" ? i.items : [i])).map(i => i.id));
      let sent = inOrder(mine.map(asSent));
      const lines: JournalLine[] = [];
      let answers = "";
      let asked = 0;
      const handedOver = (): readonly Sent[] => sent.filter(s => !isHeld(s));
      const waiting = (isSame: (words: string) => boolean): Message | undefined =>
        [...handedOver(), ...sent].find(({ message, words }) => !message.uuid && !message.dropped && isSame(words))?.message;
      const take = (message: Message, uuid: string) => {
        sent = sent.map(s => (s.message === message ? { ...s, message: { ...message, uuid } } : s));
        lines.push({ k: "taken", id: message.id, uuid, ...(message.answers === "" && answers && { answers }) });
      };
      const found = (uuid: string, at: string, by: Author, text: string, answered: string, quiet?: true): SaidLine => ({
        k: "said",
        id: idOf(uuid),
        at,
        topic: held.topic,
        by,
        text,
        uuid,
        ...(answered && { answers: answered }),
        ...((quiet || at < began) && { quiet: true as const }),
      });
      /** What is found now may be the beginning of a later one. */
      const write = (line: SaidLine) => {
        lines.push(line);
        sent = inOrder([...sent, asSent(messageOf(line, session))]);
      };
      const takeTogether = (whole: UserItem, parts: readonly Message[]) => {
        // One that still stands in the chat by itself stays tied to that.
        const joined = parts.filter(p => !p.uuid || !inChat.has(p.uuid));
        for (const part of joined) take(part, whole.id);
        // Nobody else's words may count as the person's. A whole that is all theirs is sorted in the place of its parts.
        const other = parts.find(p => p.by !== "owner");
        const unsorted = other ? [] : joined.filter(p => !p.sorted).map(p => p.id);
        if (unsorted.length > 0) lines.push({ k: "sorted", ids: unsorted, at: now().toISOString() });
        if (mine.some(m => m.id === idOf(whole.id))) return;
        write({ ...found(whole.id, whole.at, other?.by ?? "owner", whole.text, answers), ...(other?.from && { from: other.from }) });
      };
      for (const item of held.items) {
        if (item.kind === "assistant" && !isNothingNeeded(item.text)) answers = item.text.slice(-ANSWERS_MAX);
        if (item.kind !== "user" && item.kind !== "command" && item.kind !== "tool") continue;
        const card = item.kind === "tool" ? cardOf(item) : null;
        if (item.kind === "tool" && !card) continue;
        const at = item.kind === "tool" ? item.startedAt : item.at;
        if (held.since && Date.parse(at) < Date.parse(held.since) - EARLY_MS) continue;
        if (item.kind === "user") {
          asked += 1;
          const ofHandedOver = partsOf(item, handedOver());
          const parts = ofHandedOver.length > 0 ? ofHandedOver : partsOf(item, sent);
          if (parts.length > 0) {
            takeTogether(item, parts);
            continue;
          }
        }
        if (taken.has(item.id)) continue;
        if (item.kind === "tool") {
          if (card) write(found(item.id, at, "owner", card.text, card.answers, card.quiet));
          continue;
        }
        const text = sameWords(item.text);
        const match = waiting(words => asWritten(words) === asWritten(text)) ?? waiting(words => almostSame(words, text));
        if (match) {
          take(match, item.id);
          continue;
        }
        // A command has no words of a decision, and what a program sent is not the person's.
        if (item.kind === "command" || item.sent || !text) continue;
        const by = asked === 1 && held.first ? held.first : authorOf(item.text);
        write(found(item.id, at, by, item.text, answers));
      }
      append(session, ...lines);
    },
  };
};
