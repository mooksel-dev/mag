import { readFile, stat } from "node:fs/promises";
import { withLost } from "../shared/conversation-copy.ts";
import { pastLead, type Entry } from "../shared/decisions.ts";
import { holds, latest, passage, snippet, stems } from "../shared/find.ts";
import { saidOf, type Said } from "../shared/session-index.ts";
import { transcriptReader, type ChatItem } from "../shared/transcript.ts";
import { flatten } from "../shared/tree.ts";
import type { Found, Session } from "../shared/types.ts";
import { parseContext } from "./frontmatter.ts";
import { findTranscript, readOn } from "./transcript.ts";
import { filesOf, read, scanTopic, topicPaths } from "./workspace.ts";

// Finds words in what the workspace has written down, and in what was said in its sessions. A transcript is mostly
// what tools printed: of its lines only those with something said are parsed, and of one that grew only what was added.

const DECISIONS_MAX = 6;
const NOTES_MAX = 6;
const SAID_MAX = 12;
const FILE_LIMIT = 500_000;

/** A line that may have something said in it. A quote inside a text is written \" there, so none of these is one. */
const isTalk = (line: Buffer): boolean =>
  line.includes("\"type\":\"assistant\"") ? line.includes("\"type\":\"text\"") : (line.includes("\"type\":\"user\"") || line.includes("\"queued_command\"")) && !line.includes("\"tool_result\"");

/** What a conversation goes back to is the end of a turn, and the harness's lines there are short; a long one is what a tool printed. */
const PLACE_MAX = 1 << 13;

const takeTalk = (reader: ReturnType<typeof transcriptReader>, line: Buffer): void => {
  if (isTalk(line)) return reader.line(line.toString("utf8"));
  if (line.length > PLACE_MAX) return;
  if (line.includes("\"type\":\"last-prompt\"")) reader.line(line.toString("utf8"));
  else if (line.includes("\"uuid\"")) reader.place(line.toString("utf8"));
};

/** What was said in one conversation, good for as long as its transcript and mag's copy are as they were. */
type Talk = {
  readonly reading: Awaited<ReturnType<typeof readOn>> | null;
  readonly copy: readonly ChatItem[];
  readonly said: readonly Said[];
};

type FindDeps = {
  readonly root: string;
  sessions(): readonly Session[];
  /** The conversations a session had, the one it is on last. */
  conversations(session: string): { readonly ids: readonly string[]; readonly cwd: string };
  /** mag's own copy of a conversation. */
  copyOf(session: string, conversation: string): { readonly items: readonly ChatItem[] };
  decisionsOf(topic: string): readonly Entry[];
};

export type Find = ReturnType<typeof createFind>;

export const createFind = (deps: FindDeps) => {
  const { root } = deps;
  /** Of each session, by its conversations. */
  const talks = new Map<string, Map<string, Talk>>();

  /** What was said in one conversation; what the harness deleted of it, as mag kept it. */
  const saidIn = async (session: string, id: string, cwd: string): Promise<readonly Said[]> => {
    const own = talks.get(session) ?? new Map<string, Talk>();
    const known = own.get(id);
    const file = known?.reading?.file ?? findTranscript(id, cwd);
    const reading = file ? await readOn(file, known?.reading ?? undefined, takeTalk).catch(() => null) : null;
    const copy = deps.copyOf(session, id).items;
    if (known && known.reading === reading && known.copy === copy) return known.said;
    const kept = copy.filter(i => i.kind === "user" || i.kind === "assistant" || i.kind === "left");
    const shown = reading?.reader.read();
    const said = (shown ? withLost(shown.items, kept, shown.holds) : kept).flatMap(saidOf);
    talks.set(session, own.set(id, { reading, copy, said }));
    return said;
  };

  type Heard = { readonly session: Session; readonly said: readonly Said[] };
  const readAll = async (): Promise<readonly Heard[]> => {
    // One may be deleted while the others are read: it is not found any more.
    const isThere = (id: string): boolean => deps.sessions().some(s => s.id === id);
    const all: Heard[] = [];
    // One after another: a disk read by many at once is no faster, and mag has other things to do.
    for (const session of deps.sessions()) {
      const { ids, cwd } = isThere(session.id) ? deps.conversations(session.id) : { ids: [], cwd: "" };
      for (const id of ids) all.push({ session, said: await saidIn(session.id, id, cwd) });
    }
    for (const id of [...talks.keys()]) if (!isThere(id)) talks.delete(id);
    return all.filter(heard => isThere(heard.session.id));
  };
  /** A read that goes on: what is typed meanwhile waits for it, and does not begin another. */
  let going: Promise<readonly Heard[]> | null = null;
  const talk = (): Promise<readonly Heard[]> => {
    going ??= readAll().finally(() => (going = null));
    return going;
  };

  const decisions = (words: readonly string[]): readonly Found[] => {
    const all = flatten(scanTopic(root)).flatMap(t =>
      deps.decisionsOf(t.path)
        .filter(e => e.kind !== "other")
        .map(e => ({ kind: "decision" as const, topic: t.path, entry: e.id, text: `${e.lead} ${pastLead(e)}`, at: e.date }))
        .filter(d => holds(d.text, words)));
    // Two topics may name one list.
    const once = all.filter((d, i) => all.findIndex(o => o.entry === d.entry && o.text === d.text) === i);
    return once.sort((a, b) => b.at.localeCompare(a.at)).slice(0, DECISIONS_MAX).map(d => ({ ...d, text: snippet(d.text, words) }));
  };

  const notes = async (words: readonly string[]): Promise<readonly Found[]> => {
    const all = flatten(scanTopic(root)).flatMap((t) => {
      const paths = topicPaths(root, t.path);
      return [
        { topic: t.path, name: "State", path: paths.state },
        { topic: t.path, name: "backlog.md", path: paths.backlog },
        { topic: t.path, name: "About", path: paths.context },
        ...filesOf(root, t.path).filter(f => /\.(md|markdown|txt)$/i.test(f.name)).map(({ topic, name, path }) => ({ topic, name, path })),
      ];
    });
    const found: Found[] = [];
    for (const [i, note] of all.entries()) {
      if (found.length === NOTES_MAX) break;
      if (all.findIndex(o => o.path === note.path) !== i) continue;
      const info = await stat(note.path).catch(() => null);
      if (!info || info.size > FILE_LIMIT) continue;
      const source = note.name === "About" ? parseContext(read(note.path)).body : await readFile(note.path, "utf8");
      if (holds(source, words)) found.push({ kind: "note", ...note, text: snippet(passage(source, words), words) });
    }
    return found;
  };

  return {
    /** The session is deleted: nothing of it is held in memory. */
    forget(session: string) {
      talks.delete(session);
    },

    async written(query: string): Promise<readonly Found[]> {
      const words = stems(query);
      return words.length === 0 ? [] : [...decisions(words), ...(await notes(words))];
    },

    /** Without words it only reads, so that the first of them need not wait for it. */
    async said(query: string): Promise<readonly Found[]> {
      const words = stems(query);
      const all = await talk();
      if (words.length === 0) return [];
      const found = all.flatMap(({ session, said }) =>
        said.filter(s => holds(s.text, words)).map(s => ({ ...s, session: session.id, fork: session.fork === true })));
      return latest(found, SAID_MAX).map(({ session, id, mine, text, at }) => ({ kind: "said", session, item: id, mine, text: snippet(text, words), at }));
    },
  };
};
