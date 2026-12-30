import { isGoing, runsOf } from "./schedule.ts";
import { isWorking, type Mark, markOf } from "./status.ts";
import type { Schedule, Session, Topic } from "./types.ts";

// The sidebar's one tree: topics are the branches, and the sessions of a topic stand under it, each under the one it was
// started from. A schedule has no row, only its latest run does: the schedule is on the
// topic's page, with every run there was. "Active" and "All" are the same tree in the same order; All only adds what
// Active leaves out: quiet topics, and sessions that were closed. A row's place never depends on its state.

export type Filter = "active" | "all";

export type SessionRow = {
  readonly session: Session;
  /** How many sessions it stands under. */
  readonly depth: number;
  /** The schedule it is a run of, and how many older runs nobody read have no row. */
  readonly run?: { readonly schedule: Schedule; readonly more: number };
};

export type TopicNode = {
  readonly topic: Topic;
  /** Parents written on this node's own line: each had nothing of its own and only this branch. */
  readonly lead: readonly Topic[];
  readonly depth: number;
  readonly open: boolean;
  readonly foldable: boolean;
  readonly rows: readonly SessionRow[];
  /** Closed sessions not listed yet. */
  readonly rest: number;
  readonly kids: readonly TopicNode[];
  /** Every active session at or below the topic, for a folded branch to report. */
  readonly live: readonly Session[];
};

type Tree = {
  /** The workspace's own sessions, and those of a topic whose folder is gone. */
  readonly rows: readonly SessionRow[];
  readonly rest: number;
  readonly nodes: readonly TopicNode[];
  readonly quietTopics: number;
  readonly putAway: number;
};

export type TreeInput = {
  readonly root: Topic;
  readonly sessions: readonly Session[];
  readonly schedules: readonly Schedule[];
  readonly filter: Filter;
  /** What the person folded (true) or opened (false); a branch not named is open while something in it is active. */
  readonly folded: Readonly<Record<string, boolean>>;
  /** Topics whose sessions are all listed. */
  readonly expanded: ReadonlySet<string>;
  /** Topics the person made lately: in Active until they get a session. */
  readonly fresh: readonly string[];
  /** The topic the person is in: always in the tree. */
  readonly here: string;
  readonly selectedTopic: string | null;
  /** A closed session, or an old run, that stays listed: the one on screen. */
  readonly keep: string | null;
};

const PUT_AWAY_SHOWN = 3;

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

/** The session is work the other one gave: that one's agent started it. */
export const isUnder = (session: Session, above: Session): boolean => session.id !== above.id && session.by === above.id;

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

/**
 * Sessions with each one's children right after it, theirs after them. Under a session that is not listed they stand
 * with the closest one above that is; `all` has those in between.
 */
export const nested = (sessions: readonly Session[], all: readonly Session[] = sessions): readonly SessionRow[] => {
  const known = new Map(all.map(s => [s.id, s]));
  const listed = new Set(sessions.map(s => s.id));
  const above = (session: Session): string => {
    const parent = session.parent ? known.get(session.parent) : undefined;
    // A parent is always the older one: two that name each other are both nobody's.
    if (!parent || parent.id === session.id || parent.createdAt > session.createdAt) return "";
    return listed.has(parent.id) ? parent.id : above(parent);
  };
  const under = new Map<string, readonly Session[]>();
  for (const session of sessions) under.set(above(session), [...(under.get(above(session)) ?? []), session]);
  const rows = (parent: string, depth: number): readonly SessionRow[] =>
    (under.get(parent) ?? []).flatMap(session => [{ session, depth }, ...rows(session.id, depth + 1)]);
  return rows("", 0);
};

const newestFirst = (a: Session, b: Session): number => b.lastActiveAt.localeCompare(a.lastActiveAt);

/** Whether a topic made lately, and not used yet, is at or below the path. */
const hasFresh = (path: string, input: Pick<TreeInput, "sessions" | "fresh">): boolean =>
  input.fresh.some(f => isWithin(path, f) && !input.sessions.some(s => isWithin(f, s.topic)));

/** A schedule that is on waits for its time; one that was turned on and is held waits for the person. */
const isWaiting = (schedule: Schedule): boolean => schedule.on || schedule.held;

type OpenInput = Pick<TreeInput, "sessions" | "schedules" | "folded" | "fresh">;

const hasActive = (path: string, input: Omit<OpenInput, "folded">): boolean =>
  input.sessions.some(s => isLive(s) && isWithin(path, s.topic))
  || input.schedules.some(s => isWaiting(s) && isWithin(path, s.topic))
  || hasFresh(path, input);

export const isOpen = (path: string, input: OpenInput): boolean => !(input.folded[path] ?? !hasActive(path, input));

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
  const shown = (topic: Topic): boolean =>
    input.filter === "all" || isWithin(topic.path, input.here) || hasActive(topic.path, { ...input, sessions });
  const plain = new Set(withoutRuns(sessions, input.schedules));
  const work = new Set(workIn(sessions, input.schedules));

  /** The closed ones of these to list, and how many are left; `key` is what the person opened to see them all. */
  const awayOf = (mine: readonly Session[], key: string): { readonly listed: readonly Session[]; readonly rest: number } => {
    const away = mine.filter(s => !isLive(s)).sort(newestFirst);
    if (input.filter === "active") return { listed: away.filter(s => s.id === input.keep), rest: 0 };
    const listed = input.expanded.has(key) ? away : away.filter((s, i) => i < PUT_AWAY_SHOWN || s.id === input.keep);
    return { listed, rest: away.length - listed.length };
  };

  /** The runs that have a row: of each schedule the latest, and each that works, asks, or was written in. */
  const runsIn = (path: string): ReadonlyMap<Session, SessionRow["run"]> =>
    new Map(
      input.schedules
        .filter(s => s.topic === path)
        .flatMap((schedule) => {
          const live = runsOf(schedule, sessions).filter(r => isLive(r) || (r.id === input.keep && !r.talked));
          const latest = live.find(isLive);
          const isShown = (r: Session): boolean => current.has(r) || r.id === input.keep;
          const more = live.filter(r => !isShown(r) && ["unread", "failed"].includes(markOf(r))).length;
          return live.filter(isShown).map((r): readonly [Session, SessionRow["run"]] => [r, { schedule, more: r === latest ? more : 0 }]);
        }),
    );

  const own = (path: string): Pick<Tree, "rows" | "rest"> => {
    const mine = sessions.filter(s => s.topic === path);
    const runs = runsIn(path);
    const { listed, rest } = awayOf(mine.filter(s => work.has(s)), path);
    const rows = nested([...mine.filter(s => plain.has(s) && isLive(s)), ...runs.keys()], sessions);
    return {
      rows: [
        ...rows.map((row): SessionRow => ({ ...row, ...(runs.has(row.session) && { run: runs.get(row.session) }) })),
        ...listed.map((session): SessionRow => ({ session, depth: 0 })),
      ],
      rest,
    };
  };

  const node = (topic: Topic, depth: number, lead: readonly Topic[] = []): TopicNode => {
    const mine = own(topic.path);
    const kids = topic.children.filter(shown);
    const open = isOpen(topic.path, { ...input, sessions });
    const holds = mine.rows.length > 0 || mine.rest > 0;
    const only = kids.length === 1 && !holds ? kids[0] : undefined;
    if (only && open && topic.path !== input.selectedTopic) return node(only, depth, [...lead, topic]);
    const foldable = holds || kids.length > 0;
    return {
      topic,
      lead,
      depth,
      open: open && foldable,
      foldable,
      rows: open ? mine.rows : [],
      rest: open ? mine.rest : 0,
      kids: open ? kids.map(k => node(k, depth + 1)) : [],
      live: liveIn(topic.path),
    };
  };

  const top = own("");
  return {
    ...top,
    nodes: input.root.children.filter(shown).map(t => node(t, 0)),
    quietTopics: flatten(input.root).filter(t => t.path !== "" && !shown(t)).length,
    putAway: sessions.filter(s => !isLive(s) && work.has(s)).length,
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
