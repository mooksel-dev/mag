import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, type Stats } from "node:fs";
import { open, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { transcriptReader, type CameBack, type ChatItem } from "../shared/transcript.ts";
import type { Chat } from "../shared/types.ts";

// Where the harness keeps a session's conversation, and the chat read from it. A transcript only grows, so of one that
// changed only what was added is read: a long conversation is written to many times a minute.

/** Where the harness keeps what is its own: the conversations, its memory, the person's settings. */
export const configDir = (): string => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

const projectsDir = (): string => join(configDir(), "projects");

/** The harness's folder name for a working folder: every character but letters and digits becomes "-". */
export const projectFolder = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, "-");

/** The harness names a conversation by a UUID; beside them in its folders stands what is no conversation, as its memory. */
export const isConversationId = (id: string): boolean => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);

/** What the harness calls the transcript of a conversation; null for what is no conversation. */
const transcriptName = (resumeId: string): string | null => (isConversationId(resumeId) ? `${resumeId}.jsonl` : null);

export const findTranscript = (resumeId: string, cwd: string): string | null => {
  const name = transcriptName(resumeId);
  if (!name) return null;
  const dir = projectsDir();
  const likely = join(dir, projectFolder(cwd), name);
  if (existsSync(likely)) return likely;
  if (!existsSync(dir)) return null;
  return (
    readdirSync(dir)
      .map(p => join(dir, p, name))
      .find(f => existsSync(f)) ?? null
  );
};

/** Where the conversation is, or will be once the harness has written its first line; null for what is no conversation. */
export const transcriptPath = (resumeId: string, cwd: string): string | null => {
  const name = transcriptName(resumeId);
  return name && (findTranscript(resumeId, cwd) ?? join(projectsDir(), projectFolder(cwd), name));
};

/** The files that are known to have something said in them: a transcript only grows. */
const WITH_WORDS = new Set<string>();

/** When a conversation was last written to; 0 when there is none to go on with, only a file with nothing said in it. */
export const conversationAt = (resumeId: string, cwd: string): number => {
  const file = findTranscript(resumeId, cwd);
  if (!file) return 0;
  if (!WITH_WORDS.has(file) && /"type":\s*"(?:user|assistant)"/.test(readFileSync(file, "utf8"))) WITH_WORDS.add(file);
  return WITH_WORDS.has(file) ? statSync(file).mtimeMs : 0;
};

/** Where the harness keeps the conversations of the agents a conversation sent: in a folder beside its transcript. */
export const agentsFolder = (transcript: string): string => join(transcript.slice(0, -".jsonl".length), "subagents");

/**
 * All the harness keeps of a conversation, whatever folder it ran in: the transcript, and the folder beside it with its
 * subagents and long outputs. All of it can go to the Trash, so there is nothing under a name that is no conversation's.
 */
export const conversationFiles = (resumeId: string): readonly string[] => {
  const dir = projectsDir();
  const transcript = transcriptName(resumeId);
  if (!transcript || !existsSync(dir)) return [];
  return readdirSync(dir).flatMap(p => [transcript, resumeId].map(name => join(dir, p, name))).filter(f => existsSync(f));
};

/** The title the harness made up for the session; "" while it has none. */
export const harnessTitle = (resumeId: string, cwd: string): string => {
  const file = findTranscript(resumeId, cwd);
  const line = file ? readFileSync(file, "utf8").split("\n").find(l => l.includes("\"type\":\"ai-title\"")) : undefined;
  try {
    return line ? ((JSON.parse(line) as { readonly aiTitle?: string }).aiTitle ?? "") : "";
  } catch {
    // A line the harness is still writing.
    return "";
  }
};

const readFrom = (file: string, from: number, size: number): Buffer => {
  const bytes = Buffer.alloc(Math.max(0, size - from));
  const fd = openSync(file, "r");
  try {
    return bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, from));
  } finally {
    closeSync(fd);
  }
};

/** How far a transcript is read. */
type Reading = {
  readonly file: string;
  readonly inode: number;
  readonly reader: ReturnType<typeof transcriptReader>;
  /** How much of the file is read, and the start of a line whose end is not written yet. */
  readonly read: number;
  readonly rest: Buffer;
  /** The last of what is read, to tell a file that was added to from one that was written anew. */
  readonly tail: Buffer;
  readonly stamp: string;
};

/** Another file under the name, or one whose time was set back, is told by its number and the time of its last change. */
const stampOf = (info: Stats): string => [info.size, info.mtimeMs, info.ctimeMs, info.ino].join(":");

const TAIL = 1024;
const tailOf = (before: Buffer, added: Buffer): Buffer => Buffer.concat([before, added.subarray(-TAIL)]).subarray(-TAIL);

/** Whether a file that is not as it was only had something added, and can be read on; otherwise it is read from the start. */
const hasGrown = <T extends Reading>(known: T | undefined, file: string, info: Stats): known is T =>
  known?.file === file && known.inode === info.ino && info.size > known.read && readFrom(file, known.read - known.tail.length, known.read).equals(known.tail);

const takeAll = (reader: Reader, line: Buffer): void => reader.line(line.toString("utf8"));

const NEWLINE = 10;
const PIECE = 1 << 20;

type Reader = Reading["reader"];

/** Reads on in a transcript, a piece at a time: mag goes on with its other work in between. `take`: what is read of a line. */
export const readOn = async (file: string, known: Reading | undefined, take: (reader: Reader, line: Buffer) => void = takeAll): Promise<Reading> => {
  const info = await stat(file);
  if (known?.file === file && known.stamp === stampOf(info)) return known;
  const on = hasGrown(known, file, info) ? known : undefined;
  const reader = on?.reader ?? transcriptReader();
  const handle = await open(file, "r");
  let at = on?.read ?? 0;
  let begun: readonly Buffer[] = on ? [on.rest] : [];
  let tail = on?.tail ?? Buffer.alloc(0);
  try {
    while (at < info.size) {
      const bytes = Buffer.allocUnsafe(Math.min(PIECE, info.size - at));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, at);
      if (bytesRead === 0) break;
      at += bytesRead;
      tail = tailOf(tail, bytes.subarray(0, bytesRead));
      let start = 0;
      for (let end = bytes.indexOf(NEWLINE); end >= 0 && end < bytesRead; end = bytes.indexOf(NEWLINE, start)) {
        const line = Buffer.concat([...begun, bytes.subarray(start, end)]);
        begun = [];
        take(reader, line);
        start = end + 1;
      }
      if (start < bytesRead) begun = [...begun, bytes.subarray(start, bytesRead)];
    }
  } finally {
    await handle.close();
  }
  return { file, inode: info.ino, stamp: stampOf(info), read: at, rest: Buffer.concat(begun), tail, reader };
};

/** What a transcript shows, and what it holds beside that. */
export type Shown = {
  readonly items: readonly ChatItem[];
  holds(id: string): boolean;
  cameBack(call: string): CameBack | undefined;
  /** Of a file this is all of: it did not change while read and ends with a whole line. When it was last written, and whether it is still as it was read. */
  readonly whole?: { readonly writtenAt: number; isStill(): boolean };
};

/** All of a transcript as it is at the moment this is done, read in pieces and kept nowhere. */
export const readWhole = async (file: string): Promise<Shown> => {
  for (let reading = await readOn(file, undefined); ; reading = await readOn(file, reading)) {
    const info = statSync(file, { throwIfNoEntry: false });
    // Deleted meanwhile: what was read is the last there is of it.
    if (!info) return reading.reader.read();
    const { stamp, rest } = reading;
    const isStill = (): boolean => {
      const last = statSync(file, { throwIfNoEntry: false });
      return last !== undefined && stampOf(last) === stamp;
    };
    if (stampOf(info) === stamp) return { ...reading.reader.read(), ...(rest.length === 0 && { whole: { writtenAt: info.mtimeMs, isStill } }) };
  }
};

type Known = Reading & { readonly chat: Transcript };

/** The chat in a transcript. */
export type Transcript = Chat & Shown;

const EMPTY: Transcript = {
  stamp: "",
  items: [],
  tokens: 0,
  model: "",
  holds() {
    return false;
  },
  cameBack() {
    return undefined;
  },
};

export const createTranscripts = () => {
  const cache = new Map<string, Known>();

  /** The chat in a file, kept under a name of its own; `agent`: the file is that agent's, and the chat its conversation. */
  const readFile = (key: string, file: string | null, agent?: string): Transcript => {
    const known = cache.get(key);
    if (!file || !existsSync(file)) {
      cache.delete(key);
      return EMPTY;
    }
    const info = statSync(file);
    const stamp = stampOf(info);
    if (known && known.file === file && known.stamp === stamp) return known.chat;
    const on = hasGrown(known, file, info) ? known : undefined;
    const reader = on?.reader ?? transcriptReader(agent === undefined ? undefined : { agent });
    const added = readFrom(file, on?.read ?? 0, info.size);
    const bytes = Buffer.concat([on?.rest ?? Buffer.alloc(0), added]);
    const end = bytes.lastIndexOf(NEWLINE) + 1;
    bytes.subarray(0, end).toString("utf8").split("\n").forEach(reader.line);
    const { usage, ...shown } = reader.read();
    const chat: Transcript = { stamp: `${key}:${stamp}`, ...shown, ...usage };
    cache.set(key, {
      file,
      inode: info.ino,
      reader,
      read: (on?.read ?? 0) + added.length,
      rest: Buffer.from(bytes.subarray(end)),
      tail: tailOf(on?.tail ?? Buffer.alloc(0), added),
      stamp,
      chat,
    });
    return chat;
  };

  /** The chat of a session; empty while the harness has written nothing yet. */
  const read = (resumeId: string, cwd: string): Transcript => {
    const known = cache.get(resumeId);
    return readFile(resumeId, known && existsSync(known.file) ? known.file : findTranscript(resumeId, cwd));
  };

  return { read, readFile };
};
