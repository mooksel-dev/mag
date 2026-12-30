import { needWords, openNeeds } from "./needs.ts";
import { runsOf } from "./schedule.ts";
import { markOf, waitsOf, type Mark, type Wait } from "./status.ts";
import { dayLabel } from "./time.ts";
import { countMarks, isLive, isWithin, withoutRuns } from "./tree.ts";
import type { Schedule, Session, Topic } from "./types.ts";

// What came of the work in a topic and in the topics under it: the tree beside the page says which sessions there are,
// the page says what each one came to.

export type Day = { readonly day: string; readonly rows: readonly Session[] };

export type Results = {
  /** What they said last, by the day they said it, the newest first. */
  readonly days: readonly Day[];
  /** How many more there are than were asked for. */
  readonly rest: number;
};

/** When the session said what it said last. */
export const saidAt = (session: Session): string => session.saidAt ?? session.lastActiveAt;

/** The sessions without the runs of schedules, but for the latest of each: what the ones before it came to is past. */
const withLatestRuns = (sessions: readonly Session[], schedules: readonly Schedule[]): readonly Session[] => {
  const latest = new Set(schedules.flatMap(s => runsOf(s, sessions).slice(0, 1)));
  const plain = new Set(withoutRuns(sessions, schedules));
  return sessions.filter(s => plain.has(s) || latest.has(s));
};

/** `shown`: how many results at most. */
export const resultsOf = (sessions: readonly Session[], shown: number, at = new Date()): Results => {
  const all = [...sessions].sort((a, b) => saidAt(b).localeCompare(saidAt(a)));
  const listed = all.slice(0, shown);
  const days = [...new Set(listed.map(s => dayLabel(saidAt(s), at)))];
  return {
    days: days.map(day => ({ day, rows: listed.filter(s => dayLabel(saidAt(s), at) === day) })),
    rest: all.length - listed.length,
  };
};

/** How the work stands in a topic and in the topics under it. A session stands in one of these at most. */
export type SessionParts = {
  /** They wait for the person or broke off, the one that was active last first. */
  readonly needYou: readonly Session[];
  /** They said something the person has not read, the newest first. */
  readonly unread: readonly Session[];
  /** They work, the one begun last first, and then those that wait, and not for the person. */
  readonly goingOn: readonly Session[];
  /** All the others, closed ones too. The runs of schedules are not among them: what the last one said stands with its schedule. */
  readonly rest: readonly Session[];
};

export const sessionsByPart = (topic: string, sessions: readonly Session[], schedules: readonly Schedule[]): SessionParts => {
  const here = sessions.filter(s => isWithin(topic, s.topic));
  const marked = (from: readonly Session[], ...marks: readonly Mark[]) => from.filter(s => marks.includes(markOf(s)));
  const current = withLatestRuns(here, schedules);
  const begun = (a: Session, b: Session): number => b.createdAt.localeCompare(a.createdAt);
  return {
    needYou: [...marked(here, "needs"), ...marked(current, "failed")].sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)),
    unread: marked(current, "unread").sort((a, b) => saidAt(b).localeCompare(saidAt(a))),
    goingOn: [...marked(current, "working").sort(begun), ...marked(current, "waits").sort(begun)],
    rest: marked(withoutRuns(here, schedules), "done", "quiet"),
  };
};

export type Own = {
  /** Those the person works with, the one that was active last first. */
  readonly open: readonly Session[];
  /** Those they closed, in the same order. */
  readonly closed: readonly Session[];
};

/** The sessions of the topic itself. The runs of its schedules are not among them: they stand with their schedule. */
export const sessionsOf = (topic: string, sessions: readonly Session[], schedules: readonly Schedule[]): Own => {
  const own = withoutRuns(sessions, schedules)
    .filter(s => s.topic === topic)
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  return { open: own.filter(isLive), closed: own.filter(s => !isLive(s)) };
};

/** Why a session waits for the person, where a line can say it: what it proposed, a dialog, a lost message; "" for one that waits in its own chat only. */
export const waitsWith = (session: Session): string =>
  [
    ...(session.dialog ? ["Claude Code asks something in its terminal"] : session.missed ? ["A message did not reach Claude"] : []),
    ...(session.asksWhich ? ["Asks which of two statements holds"] : []),
    ...openNeeds(session).map(needWords),
  ].join(" · ");

/**
 * What a session waits for that is not the person; nothing while it is at work itself, nor once the person closed it,
 * as nothing brings that one back. What it left going is told at the end of a turn, and gone with its process.
 */
export const waitsIn = (session: Session): readonly Wait[] => {
  if (session.hidden || session.status === "working" || session.status === "starting") return [];
  return waitsOf(session.status === "your-turn" ? (session.background ?? []) : [], session.waits);
};

/** How a topic under this one stands, with all that is under it. */
export type Branch = {
  /** The sessions the person works with there. */
  readonly live: readonly Session[];
  /** How many of them wait for the person, broke off, were not read, work: only those there are. */
  readonly marks: readonly { readonly mark: "needs" | "failed" | "unread" | "working"; readonly count: number }[];
};

export const branchOf = (topic: Topic, sessions: readonly Session[]): Branch => {
  const live = sessions.filter(s => isLive(s) && isWithin(topic.path, s.topic));
  const counted = countMarks(live);
  return {
    live,
    marks: (["needs", "failed", "unread", "working"] as const).map(mark => ({ mark, count: counted[mark] })).filter(m => m.count > 0),
  };
};
