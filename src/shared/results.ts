import { runsOf } from "./schedule.ts";
import { markOf } from "./status.ts";
import { dayLabel } from "./time.ts";
import { isWithin, withoutRuns } from "./tree.ts";
import type { Schedule, Session } from "./types.ts";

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
