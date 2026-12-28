import { needWords, openNeeds } from "./needs.ts";
import { runsOf } from "./schedule.ts";
import { markOf } from "./status.ts";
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

/** A question a session waits for the person with, in a line. */
export type Ask = { readonly session: Session; readonly words: string };

/** What the sessions ask, the one asked last first. */
export const asksOf = (sessions: readonly Session[]): readonly Ask[] =>
  sessions
    .flatMap(session => openNeeds(session).map(need => ({ session, words: needWords(need), at: need.at })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(({ session, words }) => ({ session, words }));

/** How a topic under this one stands, with all that is under it. */
export type Branch = {
  /** What stands in it and waits, in a few words each; none for a topic nothing goes on in. */
  readonly counts: readonly { readonly word: string; readonly asks?: true }[];
  readonly asks: readonly Ask[];
  /** The sessions the person works with there. */
  readonly live: readonly Session[];
};

const some = (n: number, one: string, many = `${one}s`): string => (n === 0 ? "" : `${n} ${n === 1 ? one : many}`);

/** `tasks`: how many tasks are open in it. */
export const branchOf = (topic: Topic, sessions: readonly Session[], schedules: readonly Schedule[], tasks = 0): Branch => {
  const live = sessions.filter(s => isLive(s) && isWithin(topic.path, s.topic));
  const marks = countMarks(live);
  const words = [
    some(marks.working, "working", "working"),
    some(marks.failed, "stopped", "stopped"),
    some(marks.unread, "unread", "unread"),
    some(live.length, "session"),
    some(tasks, "open task"),
    some(schedules.filter(s => isWithin(topic.path, s.topic)).length, "schedule"),
    some(flatten(topic).length - 1, "subtopic"),
  ];
  const needs = some(marks.needs, "needs you", "need you");
  return {
    counts: [...(needs ? [{ word: needs, asks: true as const }] : []), ...words.filter(Boolean).map(word => ({ word }))],
    asks: asksOf(live),
    live,
  };
};
