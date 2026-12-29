import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { transcriptReader } from "../shared/transcript.ts";
import type { Chat } from "../shared/types.ts";

// Where the harness keeps a session's conversation, and the chat read from it. A transcript only grows, so of one that
// changed only what was added is read: a long conversation is written to many times a minute.

/** Where the harness keeps what is its own: the conversations, its memory, the person's settings. */
export const configDir = (): string => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

const projectsDir = (): string => join(configDir(), "projects");

/** The harness's folder name for a working folder: every character but letters and digits becomes "-". */
export const projectFolder = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, "-");

export const findTranscript = (resumeId: string, cwd: string): string | null => {
  const dir = projectsDir();
  const likely = join(dir, projectFolder(cwd), `${resumeId}.jsonl`);
  if (existsSync(likely)) return likely;
  if (!existsSync(dir)) return null;
  return (
    readdirSync(dir)
      .map(p => join(dir, p, `${resumeId}.jsonl`))
      .find(f => existsSync(f)) ?? null
  );
};

/** Where the conversation is, or will be once the harness has written its first line. */
export const transcriptPath = (resumeId: string, cwd: string): string => findTranscript(resumeId, cwd) ?? join(projectsDir(), projectFolder(cwd), `${resumeId}.jsonl`);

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

/** All the harness keeps of a conversation: the transcript, and the folder beside it with its subagents and long outputs. */
export const conversationFiles = (resumeId: string, cwd: string): readonly string[] => {
  const file = findTranscript(resumeId, cwd);
  return file ? [file, file.slice(0, -".jsonl".length)].filter(f => existsSync(f)) : [];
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

type Known = {
  readonly file: string;
  readonly inode: number;
  readonly reader: ReturnType<typeof transcriptReader>;
  /** How much of the file is read, and the start of a line whose end is not written yet. */
  readonly read: number;
  readonly rest: Buffer;
  readonly stamp: string;
  readonly chat: Chat;
};

const EMPTY: Chat = { stamp: "", items: [], tokens: 0, model: "" };
const NEWLINE = 10;

const readFrom = (file: string, from: number, size: number): Buffer => {
  const bytes = Buffer.alloc(Math.max(0, size - from));
  const fd = openSync(file, "r");
  try {
    return bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, from));
  } finally {
    closeSync(fd);
  }
};

export const createTranscripts = () => {
  const cache = new Map<string, Known>();

  /** The chat in a file, kept under a name of its own; `agent`: the file is that agent's, and the chat its conversation. */
  const readFile = (key: string, file: string | null, agent?: string): Chat => {
    const known = cache.get(key);
    if (!file || !existsSync(file)) return EMPTY;
    const info = statSync(file);
    const stamp = `${info.size}:${info.mtimeMs}`;
    if (known && known.file === file && known.stamp === stamp) return known.chat;
    // Shorter than what is read, or another file under the name: from the start.
    const on = known && known.file === file && known.inode === info.ino && info.size >= known.read ? known : undefined;
    const reader = on?.reader ?? transcriptReader(agent === undefined ? undefined : { agent });
    const added = readFrom(file, on?.read ?? 0, info.size);
    const bytes = Buffer.concat([on?.rest ?? Buffer.alloc(0), added]);
    const end = bytes.lastIndexOf(NEWLINE) + 1;
    bytes.subarray(0, end).toString("utf8").split("\n").forEach(reader.line);
    const { items, usage } = reader.read();
    const chat: Chat = { stamp: `${key}:${stamp}`, items, tokens: usage.tokens, model: usage.model };
    cache.set(key, {
      file,
      inode: info.ino,
      reader,
      read: (on?.read ?? 0) + added.length,
      rest: Buffer.from(bytes.subarray(end)),
      stamp,
      chat,
    });
    return chat;
  };

  /** The chat of a session; empty while the harness has written nothing yet. */
  const read = (resumeId: string, cwd: string): Chat => {
    const known = cache.get(resumeId);
    return readFile(resumeId, known && existsSync(known.file) ? known.file : findTranscript(resumeId, cwd));
  };

  return { read, readFile };
};
