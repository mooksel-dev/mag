import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alike } from "../shared/decisions.ts";
import type { End } from "../shared/ends.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { cardOf, EMPTY_JOURNAL, readJournal, sameWords, withMoved, type Author, type Brief, type Journal, type JournalLine, type Message, type Moved, type Question, type Recorded, type SaidLine } from "../shared/journal.ts";
import type { ChatItem } from "../shared/transcript.ts";
import { changeFile } from "./safe-write.ts";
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

/** Messages mag wrote before it kept a journal, by how they begin. */
const AGENT_WROTE = /^\[Written by the agent of the session "/;
const MAG_WROTE = /^(Wrap up this session for the topic: rewrite |Bring this topic's files up to date from the sessions held since )/;

/** Who wrote a message mag kept no record of, by how it begins. */
export const authorOf = (text: string): Author => (AGENT_WROTE.test(text) ? "agent" : MAG_WROTE.test(text) ? "mag" : "owner");

/** The harness may keep a long message a little differently from how mag typed it (a picture's place, a cut-off end). */
const almostSame = (a: string, b: string): boolean =>
  a.length > 40 && Math.min(a.length, b.length) > Math.max(a.length, b.length) * 0.8 && alike(a, b) >= 0.95;

export type JournalHub = ReturnType<typeof createJournal>;

export const createJournal = (root: string, now: () => Date = () => new Date()) => {
  const dir = journalDir(root);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, ".gitignore"))) writeFileSync(join(dir, ".gitignore"), "*\n");
  if (!existsSync(join(dir, BEGAN_FILE))) writeFileSync(join(dir, BEGAN_FILE), now().toISOString());
  const began = readFileSync(join(dir, BEGAN_FILE), "utf8").trim();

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

  const append = (session: string, ...lines: readonly JournalLine[]) => {
    if (lines.length === 0) return;
    const file = fileOf(session);
    // A line cut off by a crash must not swallow the next one.
    const torn = existsSync(file) && statSync(file).size > 0 && !readFileSync(file, "utf8").endsWith("\n");
    appendFileSync(file, `${torn ? "\n" : ""}${lines.map(l => JSON.stringify(l)).join("\n")}\n`);
  };

  const sessions = (): readonly string[] =>
    readdirSync(dir)
      .filter(f => f.endsWith(".jsonl"))
      .map(f => f.slice(0, -".jsonl".length));

  const messages = (): readonly Message[] => sessions().flatMap(s => of(s).messages);
  const changes = (): readonly Recorded[] => sessions().flatMap(s => of(s).changes);
  const briefs = (): readonly Brief[] => sessions().flatMap(s => of(s).briefs);
  const ends = (): readonly End[] => sessions().flatMap(s => of(s).ends);
  const questions = (): readonly Question[] => sessions().flatMap(s => of(s).questions);

  return {
    of,
    messages,
    changes,
    briefs,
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

    /** Writes a message down as it is sent; returns its id. */
    said(session: string, message: Send): string {
      const id = newId();
      append(session, {
        k: "said",
        id,
        at: now().toISOString(),
        topic: message.topic,
        by: message.by,
        text: message.text,
        ...(message.from && { from: message.from }),
        ...(message.answers && { answers: message.answers.slice(-ANSWERS_MAX) }),
        ...(isCommand(message.text) && { quiet: true as const }),
      });
      return id;
    },

    sort(ids: readonly string[]) {
      const at = now().toISOString();
      const bySession = new Map<string, readonly string[]>();
      for (const m of messages()) if (ids.includes(m.id)) bySession.set(m.session, [...(bySession.get(m.session) ?? []), m.id]);
      for (const [session, own] of bySession) append(session, { k: "sorted", ids: own, at });
    },

    drop(id: string) {
      const message = messages().find(m => m.id === id);
      if (message) append(message.session, { k: "dropped", id, at: now().toISOString() });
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
      const waiting = mine.filter(m => !m.uuid && !m.dropped);
      const lines: JournalLine[] = [];
      let answers = "";
      let asked = 0;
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
      for (const item of held.items) {
        if (item.kind === "assistant" && !isNothingNeeded(item.text)) answers = item.text.slice(-ANSWERS_MAX);
        if (item.kind !== "user" && item.kind !== "command" && item.kind !== "tool") continue;
        const card = item.kind === "tool" ? cardOf(item) : null;
        if (item.kind === "tool" && !card) continue;
        const at = item.kind === "tool" ? item.startedAt : item.at;
        if (held.since && Date.parse(at) < Date.parse(held.since) - EARLY_MS) continue;
        if (item.kind === "user") asked += 1;
        if (taken.has(item.id)) continue;
        if (item.kind === "tool") {
          if (card) lines.push(found(item.id, at, "owner", card.text, card.answers, card.quiet));
          continue;
        }
        const text = sameWords(item.text);
        const exact = waiting.findIndex(m => sameWords(m.text) === text);
        const sent = exact >= 0 ? exact : waiting.findIndex(m => almostSame(sameWords(m.text), text));
        const match = waiting[sent];
        if (match) {
          waiting.splice(sent, 1);
          lines.push({ k: "taken", id: match.id, uuid: item.id, ...(match.answers === "" && answers && { answers }) });
          continue;
        }
        // A command has no words of a decision, and what a program sent is not the person's.
        if (item.kind === "command" || item.sent || !text) continue;
        const by = asked === 1 && held.first ? held.first : authorOf(item.text);
        lines.push(found(item.id, at, by, item.text, answers));
      }
      append(session, ...lines);
    },
  };
};
