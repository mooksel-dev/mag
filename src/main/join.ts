import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { withMoved } from "../shared/journal.ts";
import type { JoinedWorkspace } from "../shared/types.ts";
import { parseContext, withKey, withTitle } from "./frontmatter.ts";
import { isOpenElsewhere } from "./one-mag.ts";
import { knownDir, knownPlace } from "./outside.ts";
import { readList, writeList } from "./session-file.ts";
import { cwdText, ensureWorkspace, expandHome, folderName, freeName, isWorkspace, journalDir, magDir, scanTopic, topicOfFolder, topicsDir } from "./workspace.ts";

// A workspace that becomes a topic of another one. There is one workspace for all of a person's work, and whoever made
// one for every repository has their topics, decisions and sessions spread over them. Joining brings one of them in:
// its own topic becomes a topic of the workspace that takes it, with the folder it was in as its working folder, its
// topics come under that one, and its sessions, its journal and what was on of its schedules follow under the paths
// they have now. Nothing is written into the workspace that is given up; at the end its .mag is put out of the way,
// so that it is no workspace any more and nothing is joined twice.

type JoinDeps = {
  /** Where mag keeps which schedules are on, on this computer. */
  readonly stateFile: string;
  /** Puts the .mag of the workspace that was joined out of the way: the Trash. */
  discard(path: string): void | Promise<void>;
};

/** A row of sessions.json, as far as a join has to read it. */
type Row = {
  readonly id: string;
  readonly topic?: string;
  readonly schedule?: string;
  readonly status?: string;
  readonly needs?: readonly { readonly start?: { readonly topic: string } }[];
};

const CONTEXT_FILE = "context.md";
/** What a context.md names from the workspace folder. */
const NAMED = ["cwd", "decisions", "state", "backlog"] as const;
/** Beside the journal: files that are copied as they are, each under a name nothing else has. */
const KEPT_BESIDE = ["pictures", "left", "copies", "removing"] as const;

const isInside = (folder: string, path: string): boolean => path === folder || path.startsWith(`${folder}${sep}`);

/** Why the workspace `from` cannot become a topic of `to` now; "" when it can. */
export const joinProblem = (to: string, from: string): string => {
  const [target, source] = [resolve(to), resolve(from)];
  if (!isWorkspace(source)) return `${basename(source)} is no workspace`;
  if (target === source || isInside(magDir(source), target)) return `${basename(source)} cannot be joined to itself`;
  if (isOpenElsewhere(source)) return `${basename(source)} is open in another mag: close it there first`;
  return "";
};

/** Every context.md in a folder of topics. */
const contextsIn = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name.startsWith(".") ? [] : contextsIn(join(dir, entry.name));
    return entry.name === CONTEXT_FILE ? [join(dir, entry.name)] : [];
  });

/** Names the working folder where a new context.md only says how one is named, else as any other key. */
const withCwd = (text: string, cwd: string): string => {
  const hint = /^# cwd: my-repo\b.*$/m;
  return hint.test(text) ? text.replace(hint, () => `cwd: ${cwd}`) : withKey(text, "cwd", cwd);
};

/** A topic nobody worked in: only the context.md it was made with, nothing written in it, and no session. */
const isBlank = (root: string, topic: string): boolean => {
  const dir = join(topicsDir(root), ...topic.split("/"));
  const only = readdirSync(dir).filter(name => name !== ".DS_Store");
  if (only.length !== 1 || only[0] !== CONTEXT_FILE) return false;
  const { meta, body } = parseContext(readFileSync(join(dir, CONTEXT_FILE), "utf8"));
  return body === "" && !meta.summary && !readList<Row>(root).rows.some(row => row.topic === topic);
};

const copyNew = (from: string, to: string) => {
  if (!existsSync(from)) return;
  // One that only the person may read stays so.
  mkdirSync(to, { recursive: true, mode: statSync(from).mode & 0o777 });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [file, there] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) copyNew(file, there);
    else if (!existsSync(there)) cpSync(file, there);
  }
};

/** Writes a file whose words are the old ones: when it was last written tells how far what it says, or what is noted in it, goes. */
const writeAsOf = (file: string, text: string, { atime, mtime }: Stats) => {
  writeFileSync(file, text);
  utimesSync(file, atime, mtime);
};

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** What was on in the workspace that is given up is on in the one that takes it, under the ids the schedules have now. */
const carryOn = (stateFile: string, from: string, to: string, idNow: (id: string) => string) => {
  const state = existsSync(stateFile) ? readJson(stateFile) : null;
  if (typeof state !== "object" || state === null || Array.isArray(state)) return;
  const { [from]: given, ...others } = state as Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  if (!given) return;
  const taken = Object.fromEntries(Object.entries(given).map(([id, entry]) => [idNow(id), entry]));
  const draft = `${stateFile}.${process.pid}.tmp`;
  writeFileSync(draft, JSON.stringify({ ...others, [to]: { ...taken, ...others[to] } }, null, 2));
  renameSync(draft, stateFile);
};

/**
 * Brings the workspace `from` into the workspace `to` as a topic and returns it. A topic of `to` that was only made for
 * that folder and never worked in gives its place to it; beside any other of its name it gets a name of its own.
 */
export const joinWorkspace = async (to: string, from: string, deps: JoinDeps): Promise<JoinedWorkspace> => {
  const [target, source] = [resolve(to), resolve(from)];
  const problem = joinProblem(target, source);
  if (problem) throw new Error(problem);
  ensureWorkspace(target);

  const title = scanTopic(source).title;
  const made = topicOfFolder(target, source);
  if (made !== null && !made.includes("/") && isBlank(target, made)) rmSync(join(topicsDir(target), made), { recursive: true });
  const name = freeName(topicsDir(target), folderName(basename(source)));
  if (!name) throw new Error(`No free folder name for "${title}"`);
  const dir = join(topicsDir(target), name);
  const topicNow = (path: string): string => (path === "" ? name : `${name}/${path}`);
  const fileNow = (path: string): string => (isInside(topicsDir(source), path) ? join(dir, path.slice(topicsDir(source).length + 1)) : path);

  // The topics, in a folder no tree shows until all of it is there.
  const staging = join(topicsDir(target), `.joining-${name}`);
  rmSync(staging, { recursive: true, force: true });
  cpSync(topicsDir(source), staging, { recursive: true, preserveTimestamps: true });
  for (const file of contextsIn(staging)) {
    const before = readFileSync(file, "utf8");
    const { meta } = parseContext(before);
    // What a context.md names from the workspace folder is named from the folder of the workspace it is in now.
    const named = NAMED.reduce((text, key) => {
      const value = meta[key];
      if (!value) return text;
      const path = expandHome(value);
      return withKey(text, key, cwdText(target, fileNow(isAbsolute(path) ? resolve(path) : resolve(source, path))));
    }, before);
    // Its own topic had the workspace folder to work in, and that folder's name for a title, without saying so.
    const own = dirname(file) === staging;
    const whole = [
      (text: string) => (own && !meta.cwd ? withCwd(text, cwdText(target, source)) : text),
      (text: string) => (own && !meta.title ? withTitle(text, title) : text),
    ].reduce((text, change) => change(text), named);
    if (whole !== before) writeAsOf(file, whole, statSync(file));
  }
  const topics = contextsIn(staging).length;

  // The journal: every line names its topic and the files of its topic as they are called now.
  const [journal, journalBefore] = [journalDir(target), journalDir(source)];
  mkdirSync(journal, { recursive: true });
  if (!existsSync(join(journal, ".gitignore"))) writeFileSync(join(journal, ".gitignore"), "*\n");
  const lines = existsSync(journalBefore) ? readdirSync(journalBefore).filter(file => file.endsWith(".jsonl")) : [];
  for (const file of lines) {
    const from = join(journalBefore, file);
    if (!existsSync(join(journal, file))) writeAsOf(join(journal, file), withMoved(readFileSync(from, "utf8"), { topic: topicNow, file: fileNow }), statSync(from));
  }
  for (const kept of KEPT_BESIDE) copyNew(join(journalBefore, kept), join(journal, kept));
  // What the person last knew of a file is kept by the file's path.
  mkdirSync(knownDir(target), { recursive: true });
  for (const file of existsSync(knownDir(source)) ? readdirSync(knownDir(source)) : []) {
    const known = readJson(join(knownDir(source), file));
    if (typeof known !== "object" || known === null || typeof (known as { readonly file?: unknown }).file !== "string") continue;
    const now = fileNow((known as { readonly file: string }).file);
    if (!existsSync(knownPlace(target, now))) writeFileSync(knownPlace(target, now), JSON.stringify({ ...known, file: now }));
  }
  // The journal that began first says since when the words are kept.
  const began = [journal, journalBefore].map(at => join(at, ".began")).filter(existsSync).map(file => readFileSync(file, "utf8").trim()).sort()[0];
  if (began) writeFileSync(join(journal, ".began"), began);

  renameSync(staging, dir);

  // The sessions, each under the topic it has now. Nothing of them runs: the workspace they were in is not open.
  const [mine, theirs] = [readList<Row>(target), readList<Row>(source)];
  const here = new Set(mine.rows.map(row => row.id));
  const rows = theirs.rows
    .filter(row => !here.has(row.id) && !mine.deleted.has(row.id))
    .map(row => ({
      ...row,
      topic: topicNow(row.topic ?? ""),
      ...(row.schedule !== undefined && { schedule: topicNow(row.schedule) }),
      ...(row.needs && { needs: row.needs.map(need => (need.start ? { ...need, start: { ...need.start, topic: topicNow(need.start.topic) } } : need)) }),
      ...(row.status !== undefined && row.status !== "closed" && { status: "closed", background: [] }),
    }));
  writeList(target, { rows: [...mine.rows, ...rows], deleted: new Set([...mine.deleted, ...theirs.deleted]) });

  carryOn(deps.stateFile, source, target, topicNow);
  await deps.discard(magDir(source));
  return { topic: name, title, from: source, topics, sessions: rows.length };
};
