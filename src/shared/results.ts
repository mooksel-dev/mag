import { needWords, openNeeds } from "./needs.ts";
import { runsOf } from "./schedule.ts";
import { markOf, waitsOf, type Wait } from "./status.ts";
import { dayLabel } from "./time.ts";
import { countMarks, flatten, isLive, isWithin, withoutRuns } from "./tree.ts";
import type { Schedule, Session, Topic } from "./types.ts";

// What came of the work in a topic and in the topics under it: the tree beside the page says which sessions there are,
// the page says what each one came to.

export type Day = { readonly day: string; readonly rows: readonly Session[] };

export type Results = {
  /** They work right now, the one begun last first: what they come to is still open. */
  readonly now: readonly Session[];
  /** What the others said last, by the day they said it, the newest first; closed ones too. */
  readonly days: readonly Day[];
  /** How many more there are than were asked for. */
  readonly rest: number;
};

/** When the session said what it said last. */
export const saidAt = (session: Session): string => session.saidAt ?? session.lastActiveAt;

/** They wait for the person, who is told so elsewhere on the page. */
export const isStuck = (session: Session): boolean => ["needs", "failed"].includes(markOf(session));

/**
 * `shown`: how many results at most. Of a schedule in a topic under this one only the latest run is there, and none of
 * the topic's own: those are on the page with their schedule.
 */
export const resultsOf = (topic: string, sessions: readonly Session[], schedules: readonly Schedule[], shown: number, at = new Date()): Results => {
  const latest = new Set(schedules.filter(s => s.topic !== topic).flatMap(s => runsOf(s, sessions).slice(0, 1)));
  const plain = new Set(withoutRuns(sessions, schedules));
  const here = sessions.filter(s => isWithin(topic, s.topic) && (plain.has(s) || latest.has(s)) && !isStuck(s));
  const isWorking = (s: Session): boolean => markOf(s) === "working";
  const done = here.filter(s => !isWorking(s)).sort((a, b) => saidAt(b).localeCompare(saidAt(a)));
  const listed = done.slice(0, shown);
  const days = [...new Set(listed.map(s => dayLabel(saidAt(s), at)))];
  return {
    now: here.filter(isWorking).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    days: days.map(day => ({ day, rows: listed.filter(s => dayLabel(saidAt(s), at) === day) })),
    rest: done.length - listed.length,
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
  /** How many of them wait for the person, work, broke off, were not read: only those there are. */
  readonly marks: readonly { readonly mark: "needs" | "working" | "failed" | "unread"; readonly count: number }[];
  /** What it holds, in a few words each; none for a topic that holds nothing. */
  readonly holds: readonly string[];
  /** The sessions that wait for the person, the one that was active last first. */
  readonly waiting: readonly Session[];
};

const some = (n: number, one: string): string => (n === 0 ? "" : `${n} ${one}${n === 1 ? "" : "s"}`);

/** `tasks`: how many tasks are open in it. */
export const branchOf = (topic: Topic, sessions: readonly Session[], schedules: readonly Schedule[], tasks = 0): Branch => {
  const live = sessions.filter(s => isLive(s) && isWithin(topic.path, s.topic));
  const counted = countMarks(live);
  return {
    live,
    marks: (["needs", "working", "failed", "unread"] as const).map(mark => ({ mark, count: counted[mark] })).filter(m => m.count > 0),
    holds: [
      some(live.length, "session"),
      some(tasks, "task"),
      some(schedules.filter(s => isWithin(topic.path, s.topic)).length, "schedule"),
      some(flatten(topic).length - 1, "subtopic"),
    ].filter(Boolean),
    waiting: live.filter(s => markOf(s) === "needs").sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)),
  };
};
