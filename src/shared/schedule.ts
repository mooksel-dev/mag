import { isWorking } from "./status.ts";
import { clock } from "./time.ts";
import type { PermissionMode, Schedule, Session } from "./types.ts";

/** A run is named after its schedule and its moment: a schedule's runs are many. */
export const runName = (title: string, at: Date): string => {
  const day = at.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${title}, ${day} ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

/** What a run is called where its time stands beside it: as its schedule, unless the person gave it a name of its own. */
export const runTitle = (schedule: Schedule, run: Session): string =>
  run.name === runName(schedule.title, new Date(run.createdAt)) ? schedule.title : run.name;

export const runsOf = (schedule: Schedule, sessions: readonly Session[]): readonly Session[] =>
  sessions
    .filter(s => s.schedule === schedule.id && s.topic === schedule.topic)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** It still works, or cannot go on without an answer: the next run would meet it. */
export const isGoing = (run: Session): boolean => !run.hidden && (run.status === "needs-you" || isWorking(run));

/** Whether the next run has to come after it: it is going, or goes on by itself once the usage limit that broke it off is over. */
export const isBeforeNext = (run: Session): boolean => isGoing(run) || (!run.hidden && run.goesOn !== undefined);

/** Whether the run was broken off at that time: it waits for the usage limit still, or began the turn it is on only later. */
export const wasBrokenOff = (run: Session, at: Date): boolean => run.goesOn !== undefined || Date.parse(run.began ?? "") > at.getTime();

/** How a schedule stands, in a word or two for its row. */
export const nextLabel = (schedule: Schedule, now = new Date()): string => {
  if (schedule.problem) return "broken";
  if (schedule.held) return "changed";
  if (!schedule.when) return "by hand";
  if (!schedule.on) return "off";
  // One moment, and it has passed.
  return schedule.next ? clock(schedule.next, now) : "done";
};

/** "Tomorrow 08:30, then 3 Jan 08:30": its next times, as its settings show them. */
export const timesLabel = (times: readonly Date[], isOn: boolean, now = new Date()): string => {
  const said = times.map(t => clock(t.toISOString(), now)).join(", then ");
  return isOn ? said : `Once it is turned on: ${said.replaceAll("Tomorrow", "tomorrow")}`;
};

/** "2026-12-21T07:00:00Z skipped: …" with its moment in words. */
export const noteLabel = (note: string, now = new Date()): string => {
  const [at = "", ...rest] = note.split(" ");
  return at ? `${clock(at, now)} ${rest.join(" ")}` : "";
};

/** From the least a session may do without asking to the most. */
const ORDER: readonly PermissionMode[] = ["plan", "default", "acceptEdits", "auto", "bypassPermissions"];

/** The one of the two that lets a session do less without asking. */
export const lesserMode = (a: PermissionMode, b: PermissionMode): PermissionMode => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

/**
 * Whether a session in the mode `own` may give another one the mode: never more than it has itself. None given is what
 * Claude Code's settings say, which may be anything: it counts as the most.
 */
export const mayGive = (own: PermissionMode | "" | undefined, given: PermissionMode | undefined): boolean =>
  ORDER.indexOf(given ?? "bypassPermissions") <= ORDER.indexOf(own || "default");
