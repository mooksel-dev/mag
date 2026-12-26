import { open, readFile, stat } from "node:fs/promises";
import { pastLead, type Entry } from "../shared/decisions.ts";
import { holds, latest, passage, snippet, stems } from "../shared/find.ts";
import { saidOf, type Said } from "../shared/session-index.ts";
import { transcriptReader } from "../shared/transcript.ts";
import { flatten } from "../shared/tree.ts";
import type { Found, Session } from "../shared/types.ts";
import { parseContext } from "./frontmatter.ts";
import { createLeft } from "./left.ts";
import { findTranscript } from "./transcript.ts";
import { filesOf, read, scanTopic, topicPaths } from "./workspace.ts";

// Finds words in what the workspace has written down, and in what was said in its sessions. A transcript is mostly
// what tools printed: of its lines only those with something said are parsed, and of one that grew only what was added.

const DECISIONS_MAX = 6;
const NOTES_MAX = 6;
const SAID_MAX = 12;
const FILE_LIMIT = 500_000;
const CHUNK = 1 << 20;
const NEWLINE = 10;

type Talk = {
  readonly file: string;
  readonly inode: number;
  readonly stamp: string;
  readonly read: number;
  /** The start of a line whose end is not written yet. */
  readonly rest: Buffer;
  readonly reader: ReturnType<typeof transcriptReader>;
  readonly said: readonly Said[];
};

/** A line that may have something said in it. A quote inside a text is written \" there, so none of these is one. */
const isTalk = (line: Buffer): boolean =>
  line.includes("\"type\":\"assistant\"") ? line.includes("\"type\":\"text\"") : (line.includes("\"type\":\"user\"") || line.includes("\"queued_command\"")) && !line.includes("\"tool_result\"");

/** Reads on in a transcript, a piece at a time: mag goes on with its other work in between. */
const readOn = async (file: string, known: Talk | undefined): Promise<Talk> => {
  const info = await stat(file);
  const stamp = `${info.size}:${info.mtimeMs}`;
  if (known?.file === file && known.stamp === stamp) return known;
  const on = known?.file === file && known.inode === info.ino && info.size >= known.read ? known : undefined;
  const reader = on?.reader ?? transcriptReader();
  const from = on?.read ?? 0;
  const handle = await open(file, "r");
  let at = from;
  let begun: readonly Buffer[] = on ? [on.rest] : [];
  try {
    while (at < info.size) {
      const bytes = Buffer.allocUnsafe(Math.min(CHUNK, info.size - at));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, at);
      if (bytesRead === 0) break;
      at += bytesRead;
      let start = 0;
      for (let end = bytes.indexOf(NEWLINE); end >= 0 && end < bytesRead; end = bytes.indexOf(NEWLINE, start)) {
        const line = Buffer.concat([...begun, bytes.subarray(start, end)]);
        begun = [];
        if (isTalk(line)) reader.line(line.toString("utf8"));
        start = end + 1;
      }
      if (start < bytesRead) begun = [...begun, bytes.subarray(start, bytesRead)];
    }
  } finally {
    await handle.close();
  }
  return { file, inode: info.ino, stamp, read: at, rest: Buffer.concat(begun), reader, said: reader.read().items.flatMap(saidOf) };
};

type FindDeps = {
  readonly root: string;
  readonly sessions: () => readonly Session[];
  /** The conversations a session had, the one it is on last. */
  readonly conversations: (session: string) => { readonly ids: readonly string[]; readonly cwd: string };
  readonly decisionsOf: (topic: string) => readonly Entry[];
};

export type Find = ReturnType<typeof createFind>;

export const createFind = (deps: FindDeps) => {
  const { root } = deps;
  const left = createLeft(root);
  const talks = new Map<string, Talk>();

  /** What was said in one conversation; of one the harness deleted, what mag kept. */
  const saidIn = async (id: string, cwd: string): Promise<readonly Said[]> => {
    const known = talks.get(id);
    const file = known?.file ?? findTranscript(id, cwd);
    const talk = file ? await readOn(file, known).catch(() => null) : null;
    if (talk) talks.set(id, talk);
    else talks.delete(id);
    return talk && talk.said.length > 0 ? talk.said : left.read(id).flatMap(saidOf);
  };

  type Heard = { readonly session: Session; readonly said: readonly Said[] };
  const readAll = async (): Promise<readonly Heard[]> => {
    const all: Heard[] = [];
    // One after another: a disk read by many at once is no faster, and mag has other things to do.
    for (const session of deps.sessions()) {
      const { ids, cwd } = deps.conversations(session.id);
      for (const id of ids) all.push({ session, said: await saidIn(id, cwd) });
    }
    return all;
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
        { topic: t.path, name: "Open tasks", path: paths.backlog },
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
