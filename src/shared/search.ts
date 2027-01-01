import { flatten, titlesTo } from "./tree.ts";
import type { Schedule, Session, Topic, TopicFile } from "./types.ts";

// Jump to: every session, topic and schedule of the workspace by its name and its place in the tree, and the Connectors page.

export type Target =
  | { readonly kind: "session"; readonly session: Session; readonly name: string; readonly place: string }
  | { readonly kind: "topic"; readonly topic: Topic; readonly name: string; readonly place: string }
  | { readonly kind: "schedule"; readonly schedule: Schedule; readonly name: string; readonly place: string }
  /** A report or a note in a topic's folder. */
  | { readonly kind: "file"; readonly file: TopicFile; readonly name: string; readonly place: string }
  | { readonly kind: "connectors"; readonly name: string; readonly place: string };

const CONNECTORS: Target = { kind: "connectors", name: "Connectors", place: "MCP servers and plugins" };

const place = (tree: Topic, path: string): string =>
  titlesTo(tree, path)
    .map(t => t.title)
    .join(" › ");

const parentPath = (path: string): string => path.split("/").slice(0, -1).join("/");

/**
 * Every word typed has to be in the name or the place. A name that is just what was typed comes first, then one that
 * starts with it, then one that holds the words, then a match by place alone. Within each what is closed comes last, and
 * before that: sessions by the latest activity, then topics in tree order, then schedules, then the files of topics.
 */
export const findTargets = (
  tree: Topic,
  sessions: readonly Session[],
  schedules: readonly Schedule[],
  query: string,
  only?: Target["kind"],
  files: readonly TopicFile[] = [],
): readonly Target[] => {
  const targets: readonly Target[] = [
    ...[...sessions]
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      .map(session => ({ kind: "session" as const, session, name: session.name, place: place(tree, session.topic) || tree.title })),
    ...flatten(tree)
      .map(topic => ({ kind: "topic" as const, topic, name: topic.title, place: place(tree, parentPath(topic.path)) })),
    ...schedules.map(schedule => ({ kind: "schedule" as const, schedule, name: schedule.title, place: place(tree, schedule.topic) || tree.title })),
    CONNECTORS,
    ...files.map(file => ({ kind: "file" as const, file, name: file.name, place: place(tree, file.topic) || tree.title })),
  ].filter(t => !only || t.kind === only);
  const typed = query.trim().toLowerCase();
  // Files are many, and nobody goes through them all: only by name.
  if (!typed) return targets.filter(t => t.kind !== "file");
  const words = typed.split(/\s+/);
  const rank = (t: Target): number => {
    const name = t.name.toLowerCase();
    if (name === typed) return 0;
    if (name.startsWith(typed)) return 1;
    return words.every(w => name.includes(w)) ? 2 : 3;
  };
  return targets
    .filter(t => words.every(w => `${t.name} ${t.place}`.toLowerCase().includes(w)))
    .map((target, i) => ({ target, i, rank: rank(target), isClosed: target.kind === "session" && target.session.hidden === true }))
    .sort((a, b) => a.rank - b.rank || Number(a.isClosed) - Number(b.isClosed) || a.i - b.i)
    .map(({ target }) => target);
};
