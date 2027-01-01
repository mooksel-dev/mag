import { isGoing, runsOf } from "./schedule.ts";
import { isWorking, type Mark, markOf } from "./status.ts";
import type { Schedule, Session, Topic } from "./types.ts";
import { ownerOf } from "./whose.ts";

// The sidebar's one tree: topics are the branches, and the sessions of a topic stand under it, each under the one it was
// started from, or that took it over. A schedule has no row, only its latest run does: the schedule is on the
// topic's page, with every run there was. Every topic is always there, in the person's order: a filter is for sessions
// only. A row's place never depends on its state.

/**
 * Which sessions are listed. "day": those active in the last 24 hours. "last": those the person wrote in last. Both add
 * what works or has a signal, however old. "all": every one, the closed ones too.
 */
export type Filter = "day" | "last" | "all";

export type SessionRow = {
  readonly session: Session;
  /** How many sessions it stands under. */
  readonly depth: number;
  /** The schedule it is a run of, and how many older runs nobody read have no row. */
  readonly run?: { readonly schedule: Schedule; readonly more: number };
  /** The filter leaves it out: it is here for the way down to a session under it. */
  readonly isWay?: true;
  /** It has rows under it, which the person can fold: whether they did, and the sessions that hides. */
  readonly group?: { readonly open: boolean; readonly hidden: readonly Session[] };
};

export type TopicNode = {
  readonly topic: Topic;
  /** Parents written on this node's own line: each had nothing of its own and only this branch. */
  readonly lead: readonly Topic[];
  readonly depth: number;
  readonly open: boolean;
  readonly foldable: boolean;
  /** It has open sessions and no topics under it, and the filter lists none of them. */
  readonly isLeftOut: boolean;
  readonly rows: readonly SessionRow[];
  /** Its own sessions that are not listed: the open ones the filter leaves out, and on "all" the older closed ones. */
  readonly rest: number;
  readonly kids: readonly TopicNode[];
  /** The open sessions at or below the topic, for a folded one to count; of a schedule's runs those of `currentIn`, as on the topic's page. */
  readonly live: readonly Session[];
  /** Those and every older run that is open: what the marks of a folded topic are about. */
  readonly inside: readonly Session[];
};

type Tree = {
  /** The workspace's own sessions, and those of a topic whose folder is gone. */
  readonly rows: readonly SessionRow[];
  readonly rest: number;
  readonly nodes: readonly TopicNode[];
  /** The open sessions that have a row, by id, also those under a fold: what stays listed while the pointer is over the list. */
  readonly listed: readonly string[];
};

export type TreeInput = {
  readonly root: Topic;
  readonly sessions: readonly Session[];
  readonly schedules: readonly Schedule[];
  readonly filter: Filter;
  readonly now: number;
  /** The topics the person folded (true) or opened (false), by path. */
  readonly folded: Readonly<Record<string, boolean>>;
  /** The sessions whose children the person folded, by id. */
  readonly foldedSessions: Readonly<Record<string, boolean>>;
  /** Topics whose sessions are all listed, whatever the filter leaves out. */
  readonly expanded: ReadonlySet<string>;
  readonly selectedTopic: string | null;
  /** The session on screen: listed whatever the filter and the folds say, with the way down to it. */
  readonly keep: string | null;
  /** Open sessions that stay listed though the filter would let go of them now, as `isHeldStill` says. */
  readonly held: readonly string[];
};

/**
 * Whether the list keeps the rows it has: the pointer is over it, or what the person opened from a row of it, its menu
 * (`session:<id>`) or the field for its name. Either is drawn or gone with the row, wherever the pointer went.
 */
export const isHeldStill = (listed: readonly string[], now: { readonly over: boolean; readonly menuKey: string | null; readonly naming: string | null }): boolean =>
  now.over || listed.some(id => id === now.naming || `session:${id}` === now.menuKey);

/** What is folded, listed in full and held. */
type Folds = Pick<TreeInput, "folded" | "expanded" | "held">;

/**
 * After a click on the arrow of a topic's row. Folding it ends the list in full, however that was asked for. One the
 * filter leaves out is open for as long as it is listed in full, and that is not remembered: opened once, it would list
 * its old sessions on every later day.
 */
export const foldTopic = (node: TopicNode, { folded, expanded, held }: Folds): Folds => {
  const path = node.topic.path;
  if (!node.open) return { folded: { ...folded, [path]: false }, expanded: node.isLeftOut ? new Set([...expanded, path]) : expanded, held };
  return {
    folded: node.isLeftOut ? folded : { ...folded, [path]: true },
    expanded: new Set([...expanded].filter(key => key !== path)),
    held: held.filter(id => !node.inside.some(s => s.id === id && s.topic === path)),
  };
};

/** The rows from the top down, each as a menu key names it. */
const keysOf = ({ rows, nodes }: Pick<Tree, "rows" | "nodes">): readonly string[] => [
  ...rows.map(r => `session:${r.session.id}`),
  ...nodes.flatMap(n => [`topic:${n.topic.path}`, ...keysOf({ rows: n.rows, nodes: n.kids })]),
];

/** The one row that Tab goes to: the selected one while it is shown, else the first. */
export const tabRow = (tree: Pick<Tree, "rows" | "nodes">, selected: string): string | undefined => {
  const keys = keysOf(tree);
  return keys.includes(selected) ? selected : keys[0];
};

const PUT_AWAY_SHOWN = 3;
const LAST_SHOWN = 15;
const DAY_MS = 24 * 3600 * 1000;

export const isWithin = (topic: string, path: string): boolean =>
  topic === "" || path === topic || path.startsWith(`${topic}/`);

/** The topic above; "" for a topic of the workspace, and for the workspace itself. */
export const parentOf = (path: string): string => path.split("/").slice(0, -1).join("/");

/** Whether the topic can go under this parent: not the workspace itself, not into itself or below, not where it is. */
export const mayMove = (topic: string, parent: string): boolean =>
  topic !== "" && !isWithin(topic, parent) && parentOf(topic) !== parent;

/** A path after the topic `from` became `to`: its own and those below it change, every other one stays. */
export const movedPath = (path: string, from: string, to: string): string =>
  from !== "" && isWithin(from, path) ? `${to}${path.slice(from.length)}` : path;

/** What is kept by topic, after the topic `from` became `to`. */
export const movedKeys = <T>(kept: Readonly<Record<string, T>>, from: string, to: string): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(kept).map(([path, value]) => [movedPath(path, from, to), value]));

/** A place for a topic: in the topic `by`, or beside it, before or after it among its neighbours. */
export type Spot = { readonly at: "in" | "before" | "after"; readonly by: string };

/** The topic that is above whatever goes to this place. */
export const parentAt = (spot: Spot): string => (spot.at === "in" ? spot.by : parentOf(spot.by));

/** A row of the tree that is being dragged. */
export type Dragged =
  | { readonly kind: "session"; readonly id: string; readonly topic: string }
  /** `head` is the first topic written on the row: the topic itself, unless its parents share the row with it. */
  | { readonly kind: "topic"; readonly path: string; readonly head: string };

/** The topic that goes there when its row is let go: among the neighbours of the row it is all the row says. */
export const movedBy = (dragged: Extract<Dragged, { readonly kind: "topic" }>, spot: Spot): string =>
  spot.at !== "in" && parentOf(dragged.head) === parentAt(spot) ? dragged.head : dragged.path;

/** Whether what is dragged can be let go there. Only topics are put in an order: a session goes in a topic. */
export const canDrop = (dragged: Dragged, spot: Spot): boolean => {
  if (dragged.kind === "session") return spot.at === "in" && dragged.topic !== spot.by;
  if (spot.at === "in") return mayMove(dragged.path, spot.by);
  return spot.by !== "" && !isWithin(movedBy(dragged, spot), spot.by);
};

/** How much of a topic's row, at its top and at its bottom, means beside it. */
const EDGE = 0.3;

/**
 * What a pointer means over a topic's row or the rows under it, for a topic that is dragged. `part` is how far down the
 * topic's own row it is: below 0 is above the row, over 1 is under it, where the topic's sessions are. The bottom of a
 * row with rows under it is still in the topic: what comes after it stands under them.
 */
export const spotOn = (part: number, isOpen: boolean): Spot["at"] => {
  if (part < EDGE) return "before";
  return part > (isOpen ? 1 : 1 - EDGE) ? "after" : "in";
};

export const flatten = (topic: Topic): readonly Topic[] => [topic, ...topic.children.flatMap(flatten)];

export const findTopic = (tree: Topic, path: string): Topic | null => flatten(tree).find(t => t.path === path) ?? null;

/** The topic and its ancestors, without the workspace itself: ["mag", "mag/ui"]. */
export const pathsTo = (path: string): readonly string[] =>
  path === "" ? [] : path.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"));

/** The topics down to this one, as their titles read. */
export const titlesTo = (tree: Topic, path: string): readonly Topic[] =>
  pathsTo(path)
    .map(p => findTopic(tree, p))
    .filter((t): t is Topic => t !== null);

export const isLive = (session: Session): boolean => !session.hidden;

/** Sessions to find the one another stands under among: `known` by id, and all that there are, for those that took some over. */
type Among = { readonly known: ReadonlyMap<string, Session>; readonly all: readonly Session[] };

/**
 * The session it stands under, if that is among these. One it was started from is always the older one: two that name
 * each other are both nobody's. One that took it over is newer (shared/whose.ts).
 */
const parentAmong = (session: Session, { known, all }: Among): Session | undefined => {
  const id = ownerOf(session, all);
  const parent = id ? known.get(id) : undefined;
  if (!parent || parent.id === session.id) return undefined;
  return parent.createdAt <= session.createdAt || parent.tookOver?.includes(session.id) ? parent : undefined;
};

const byId = (sessions: readonly Session[]): ReadonlyMap<string, Session> => new Map(sessions.map(s => [s.id, s]));

/** The sessions that took others over: only these are looked through for whose a session is. */
const takersIn = (sessions: readonly Session[]): readonly Session[] => sessions.filter(s => s.tookOver);

/** Sessions with each one's children right after it, theirs after them. A closed one has none: what it started stands by itself. */
export const nested = (sessions: readonly Session[], all = sessions): readonly SessionRow[] => {
  const among: Among = { known: byId(sessions.filter(isLive)), all: takersIn(all) };
  const under = new Map<string, readonly Session[]>();
  for (const session of sessions) {
    const above = parentAmong(session, among)?.id ?? "";
    under.set(above, [...(under.get(above) ?? []), session]);
  }
  const rows = (parent: string, depth: number): readonly SessionRow[] =>
    (under.get(parent) ?? []).flatMap(session => [{ session, depth }, ...rows(session.id, depth + 1)]);
  return rows("", 0);
};

/** The open sessions that stand under this one in its topic, at any depth, in the order of the tree. */
export const openUnder = (session: Session, sessions: readonly Session[]): readonly Session[] => {
  const rows = nested([{ ...session, hidden: false }, ...sessions.filter(s => s.id !== session.id && isLive(s) && s.topic === session.topic)], sessions);
  const at = rows.findIndex(r => r.session.id === session.id);
  const depth = rows[at]?.depth ?? 0;
  const next = rows.findIndex((r, i) => i > at && r.depth <= depth);
  return rows.slice(at + 1, next < 0 ? undefined : next).map(r => r.session);
};

/** The sessions above these that are not among them, as far up as these have each one's parent. */
const parentsAbove = (sessions: readonly Session[], among: Among): ReadonlySet<Session> => {
  const seen = new Set(sessions);
  const way = new Set<Session>();
  for (const session of sessions) {
    for (let above = parentAmong(session, among); above && !seen.has(above); above = parentAmong(above, among)) {
      seen.add(above);
      way.add(above);
    }
  }
  return way;
};

/** The row of this session and those it stands under. */
const wayIn = (rows: readonly SessionRow[], id: string | null): ReadonlySet<SessionRow> => {
  const way = new Set<SessionRow>();
  let depth = Infinity;
  for (const row of rows.slice(0, rows.findIndex(r => r.session.id === id) + 1).reverse()) {
    if (row.depth >= depth) continue;
    way.add(row);
    depth = row.depth;
  }
  return way;
};

/**
 * The rows without those under a folded session, which says what it hides. The session on screen stays, with the way
 * down to it; inside of a fold only the outermost one folds and counts, so that each hidden session is counted once.
 */
const foldRows = (rows: readonly SessionRow[], folded: TreeInput["foldedSessions"], keep: string | null): readonly SessionRow[] => {
  const way = wayIn(rows, keep);
  const shown: SessionRow[] = [];
  for (let at = 0; at < rows.length;) {
    const row = rows[at];
    const next = rows.findIndex((r, i) => i > at && r.depth <= row.depth);
    const end = next < 0 ? rows.length : next;
    const under = rows.slice(at + 1, end);
    const open = !folded[row.session.id];
    if (under.length === 0) shown.push(row);
    else if (open) shown.push({ ...row, group: { open, hidden: [] } });
    else shown.push({ ...row, group: { open, hidden: under.filter(r => !way.has(r)).map(r => r.session) } }, ...under.filter(r => way.has(r)));
    at = open ? at + 1 : end;
  }
  return shown;
};

/** What of a session the person must not miss, the most important first. */
const SIGNALS: readonly Mark[] = ["needs", "failed", "unread", "working"];

const hasSignal = (session: Session): boolean => SIGNALS.includes(markOf(session));

/** The most important signal among these sessions: the first one that has it, and how many do. */
export const signalOf = (sessions: readonly Session[]): { readonly mark: Mark; readonly session: Session; readonly count: number } | null => {
  for (const mark of SIGNALS) {
    const having = sessions.filter(s => markOf(s) === mark);
    if (having.length > 0) return { mark, session: having[0], count: having.length };
  }
  return null;
};

/**
 * The older run of a schedule that a mark of a folded topic is there for: none when a session the topic counts has it
 * too, for that one has a row once the topic is open.
 */
export const olderRunWith = (mark: Mark, node: Pick<TopicNode, "live" | "inside">): Session | undefined =>
  node.live.some(s => markOf(s) === mark) ? undefined : node.inside.find(s => markOf(s) === mark);

const newestFirst = (a: Session, b: Session): number => b.lastActiveAt.localeCompare(a.lastActiveAt);

/**
 * Whether what is in the topic is listed. Until the person folds or opens it, only a topic with nothing but closed
 * sessions is folded: one with subtopics is not, so that each of them is in sight.
 */
export const isOpen = (topic: Topic, { folded, sessions }: Pick<TreeInput, "folded" | "sessions">): boolean =>
  !(folded[topic.path] ?? (topic.children.length === 0 && !sessions.some(s => isLive(s) && s.topic === topic.path)));

/** The sessions that are no run of a schedule of their topic. */
export const withoutRuns = (sessions: readonly Session[], schedules: readonly Schedule[]): readonly Session[] => {
  const topicOf = new Map(schedules.map(s => [s.id, s.topic]));
  return sessions.filter(s => s.schedule === undefined || topicOf.get(s.schedule) !== s.topic);
};

/** The sessions the person comes back to: a run of a schedule is one once they wrote in it. */
export const workIn = (sessions: readonly Session[], schedules: readonly Schedule[]): readonly Session[] => {
  const plain = new Set(withoutRuns(sessions, schedules));
  return sessions.filter(s => plain.has(s) || s.talked === true);
};

/** Those, and of the other runs the latest of each schedule and each that works or waits for the person: what is told of a topic counts these. */
export const currentIn = (sessions: readonly Session[], schedules: readonly Schedule[]): readonly Session[] => {
  const work = new Set(workIn(sessions, schedules));
  const latest = new Set(schedules.flatMap(s => runsOf(s, sessions).filter(isLive).slice(0, 1)));
  return sessions.filter(s => work.has(s) || latest.has(s) || isGoing(s) || markOf(s) === "needs");
};

export const buildTree = (input: TreeInput): Tree => {
  const known = new Set(flatten(input.root).map(t => t.path));
  // What is left of a topic whose folder is gone is work of the workspace.
  const sessions = input.sessions.map((s): Session => (known.has(s.topic) ? s : { ...s, topic: "" }));
  const current = new Set(currentIn(sessions, input.schedules));
  const liveIn = (path: string): readonly Session[] => sessions.filter(s => current.has(s) && isLive(s) && isWithin(path, s.topic));
  const plain = new Set(withoutRuns(sessions, input.schedules));
  const takers = takersIn(sessions);
  const work = new Set(workIn(sessions, input.schedules));
  const lastWritten = new Set(
    sessions
      .filter(s => s.wrote !== undefined && isLive(s) && current.has(s))
      .sort((a, b) => (b.wrote ?? "").localeCompare(a.wrote ?? ""))
      .slice(0, LAST_SHOWN),
  );
  const isPicked = (s: Session): boolean =>
    hasSignal(s)
    || (input.filter === "day" ? Date.parse(s.lastActiveAt) > input.now - DAY_MS : lastWritten.has(s));

  /** The closed ones of these to list, and how many are left; `key` is what the person opened to see them all. */
  const awayOf = (mine: readonly Session[], key: string): { readonly listed: readonly Session[]; readonly rest: number } => {
    const away = mine.filter(s => !isLive(s)).sort(newestFirst);
    if (input.filter !== "all") return { listed: away.filter(s => s.id === input.keep), rest: 0 };
    const listed = input.expanded.has(key) ? away : away.filter((s, i) => i < PUT_AWAY_SHOWN || s.id === input.keep);
    return { listed, rest: away.length - listed.length };
  };

  /**
   * The rows of a topic's open sessions: those the filter asks for, those that are held, and the way down to them. An
   * older run has one only while it works, asks, was written in or is on screen; else the latest run says how many of them
   * nobody read, and has a row for that.
   */
  const openRows = (path: string, { expanded, held }: Pick<TreeInput, "expanded" | "held">): readonly SessionRow[] => {
    const open = sessions.filter(s => s.topic === path && isLive(s));
    const scheduled = input.schedules
      .filter(s => s.topic === path)
      .map(schedule => ({ schedule, runs: runsOf(schedule, sessions).filter(r => isLive(r) || (r.id === input.keep && !r.talked)) }));
    const inOrder = [...open.filter(s => plain.has(s)), ...scheduled.flatMap(s => s.runs)];
    const listsAll = input.filter === "all" || expanded.has(path);
    const isAsked = (s: Session): boolean => s.id === input.keep || (current.has(s) && (listsAll || isPicked(s)));
    const picked = inOrder.filter(s => isAsked(s) || held.includes(s.id));
    const among: Among = { known: byId(open), all: takers };
    const withRow = new Set([...picked, ...parentsAbove(picked, among)]);
    const runs = new Map<Session, SessionRow["run"]>();
    for (const { schedule, runs: all } of scheduled) {
      const latest = all.find(isLive);
      const more = all.filter(r => !withRow.has(r) && ["unread", "failed"].includes(markOf(r))).length;
      for (const run of all) runs.set(run, { schedule, more: run === latest ? more : 0 });
      if (latest && more > 0) withRow.add(latest);
    }
    const parents = new Set([...withRow].map(s => parentAmong(s, among)));
    const isWay = (s: Session): boolean => parents.has(s) && !isAsked(s) && !runs.get(s)?.more;
    return nested(inOrder.filter(s => withRow.has(s)), takers).map(row => ({
      ...row,
      ...(runs.has(row.session) && { run: runs.get(row.session) }),
      ...(isWay(row.session) && { isWay: true }),
    }));
  };
  const openRowsOf = new Map([...known].map(path => [path, openRows(path, input)]));

  const own = (path: string, open = openRowsOf.get(path) ?? []): Pick<Tree, "rows" | "rest"> => {
    const withRow = new Set(open.map(r => r.session));
    const leftOut = sessions.filter(s => s.topic === path && isLive(s) && current.has(s) && !withRow.has(s));
    const { listed, rest } = awayOf(sessions.filter(s => s.topic === path && work.has(s)), path);
    return {
      rows: [...foldRows(open, input.foldedSessions, input.keep), ...listed.map((session): SessionRow => ({ session, depth: 0 }))],
      rest: leftOut.length + rest,
    };
  };

  const node = (topic: Topic, depth: number, lead: readonly Topic[] = []): TopicNode => {
    const mine = own(topic.path);
    const byFilter = own(topic.path, openRows(topic.path, { expanded: new Set(), held: [] }));
    const kids = topic.children;
    const live = liveIn(topic.path);
    const hasRows = mine.rows.length > 0 || kids.length > 0;
    // One with no topics under it that the filter leaves empty stays shut: the number on its row says what is in it.
    const open = hasRows && isOpen(topic, { ...input, sessions });
    // Any session of its own counts, listed or not: a filter must not move a topic to another line.
    const only = kids.length === 1 && !sessions.some(s => s.topic === topic.path) ? kids[0] : undefined;
    if (only && open && topic.path !== input.selectedTopic) return node(only, depth, [...lead, topic]);
    return {
      topic,
      lead,
      depth,
      open,
      foldable: hasRows || mine.rest > 0,
      isLeftOut: kids.length === 0 && live.length > 0 && byFilter.rows.length === 0,
      rows: open ? mine.rows : [],
      rest: open ? mine.rest : 0,
      kids: open ? kids.map(k => node(k, depth + 1)) : [],
      live,
      inside: sessions.filter(s => isLive(s) && isWithin(topic.path, s.topic)),
    };
  };

  const top = own("");
  return {
    ...top,
    nodes: input.root.children.map(t => node(t, 0)),
    listed: [...openRowsOf.values()].flat().map(r => r.session).filter(isLive).map(s => s.id),
  };
};

/** How many sessions of each mark: what a folded branch and a topic's row say. One that works and has an answer that was not read is both. */
export const countMarks = (sessions: readonly Session[]): Readonly<Record<Mark, number>> => {
  const count = (mark: Mark) => sessions.filter(s => markOf(s) === mark).length;
  return {
    needs: count("needs"),
    working: sessions.filter(isWorking).length,
    failed: count("failed"),
    unread: count("unread"),
    waits: count("waits"),
    done: count("done"),
    quiet: count("quiet"),
  };
};
