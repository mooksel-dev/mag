import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { sessionsFile } from "./workspace.ts";

// sessions.json can be shared: two mags may be open on one workspace. Each writes only the sessions it changed and
// takes everything else as the file has it. A session the file lacks was dropped by someone's older copy, and goes back
// in; so a deleted one leaves its id there, marked, and no copy brings it back.

type Row = { readonly id: string };
type Deleted = Row & { readonly deleted: true };

type SessionList<T extends Row> = {
  readonly rows: readonly T[];
  /** The ids of the sessions the person deleted. */
  readonly deleted: ReadonlySet<string>;
  /** The file could not be read (cut off, a conflict of git in it): where it was put aside. */
  readonly broken?: string;
};

const isDeleted = (row: Row): row is Deleted => "deleted" in row;

/** Files and folders are named by it, and the list may come with a workspace somebody else made: nothing that leads elsewhere. */
export const isId = (value: unknown): value is string => typeof value === "string" && /^[\w-]+$/.test(value);

/** A topic is a path in the folder of topics. One that leads out of it is no topic: what stands there stands under the workspace. */
const topicIn = (topic: unknown): string =>
  typeof topic === "string" && topic.split("/").every(name => !["", ".", ".."].includes(name)) ? topic : "";

type Need = { readonly start?: { readonly topic?: unknown } } | null;

/** The row with the topics it names: its own, and where a session it proposed would start. */
const inTopics = <T extends Row>(row: T): T => {
  const { topic, needs } = row as { readonly topic?: unknown; readonly needs?: unknown };
  return {
    ...row,
    ...(topic !== undefined && { topic: topicIn(topic) }),
    ...(Array.isArray(needs) && { needs: (needs as readonly Need[]).map(need => (need?.start ? { ...need, start: { ...need.start, topic: topicIn(need.start.topic) } } : need)) }),
  };
};

const parse = <T extends Row>(text: string): readonly (T | Deleted)[] | null => {
  try {
    const value: unknown = JSON.parse(text);
    // A row that is no session (a null, a number, an id that is a path) is left out, not a reason to lose the rest.
    return Array.isArray(value) ? value.filter(row => typeof row === "object" && row !== null && isId((row as Row).id)).map(inTopics) : null;
  } catch {
    return null;
  }
};

export const readList = <T extends Row>(root: string): SessionList<T> => {
  const file = sessionsFile(root);
  const all = existsSync(file) ? parse<T>(readFileSync(file, "utf8")) : [];
  if (all === null) {
    const broken = `${file}.broken`;
    copyFileSync(file, broken);
    return { rows: [], deleted: new Set(), broken };
  }
  return {
    rows: all.filter((r): r is T => !isDeleted(r)),
    deleted: new Set(all.filter(isDeleted).map(r => r.id)),
  };
};

/** Whether the session is deleted as the file says at this moment: another mag may have done it, and this one not read it yet. */
export const isDeletedNow = (root: string, id: string): boolean => {
  const file = sessionsFile(root);
  return existsSync(file) && (parse<Row>(readFileSync(file, "utf8")) ?? []).some(row => row.id === id && isDeleted(row));
};

export const writeList = (root: string, list: SessionList<Row>) => {
  const file = sessionsFile(root);
  mkdirSync(dirname(file), { recursive: true });
  // Its own name per process: two mags writing at once must not share the half-written file.
  const draft = `${file}.${process.pid}.tmp`;
  const deleted: readonly Deleted[] = [...list.deleted].map(id => ({ id, deleted: true }));
  writeFileSync(draft, JSON.stringify([...list.rows, ...deleted], null, 2));
  renameSync(draft, file);
};

/** Marks a session as deleted, in the file alone. Throws when the file does not say so afterwards. */
export const markDeleted = (root: string, id: string) => {
  const { rows, deleted, broken } = readList<Row>(root);
  if (broken) throw new Error(`the list of sessions cannot be read: ${broken}`);
  writeList(root, { rows: rows.filter(row => row.id !== id), deleted: new Set([...deleted, id]) });
  if (!isDeletedNow(root, id)) throw new Error("another program wrote the list of sessions at the same moment");
};

/** The list to write: this mag's rows where it changed them, the file's everywhere else. */
export const rowsToWrite = <T extends Row>(file: readonly T[], mine: readonly T[], changed: ReadonlySet<string>): readonly T[] => {
  const own = new Map(mine.map(r => [r.id, r]));
  const there = new Set(file.map(r => r.id));
  return [...file.map(r => (changed.has(r.id) ? own.get(r.id) ?? r : r)), ...mine.filter(r => !there.has(r.id))];
};

/** The list to show: this mag's rows, with what another one added or changed since `seen` (each row as last read). */
export const rowsToShow = <T extends Row>(
  file: readonly T[],
  mine: readonly T[],
  changed: ReadonlySet<string>,
  seen: ReadonlyMap<string, string>,
): readonly T[] => {
  const own = new Map(mine.map(r => [r.id, r]));
  const there = new Set(file.map(r => r.id));
  const pick = (row: T): T => {
    const kept = own.get(row.id);
    return kept && (changed.has(row.id) || seen.get(row.id) === JSON.stringify(row)) ? kept : row;
  };
  return [...file.map(pick), ...mine.filter(r => !there.has(r.id))];
};

export const asSeen = (rows: readonly Row[]): ReadonlyMap<string, string> => new Map(rows.map(r => [r.id, JSON.stringify(r)]));
