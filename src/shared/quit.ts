import { isGoing } from "./schedule.ts";
import { markOf } from "./status.ts";
import type { Schedule, Session } from "./types.ts";

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * What quitting mag, or going to another workspace, would cut off, in a sentence or two for the question before it; ""
 * for nothing. `until`: when all of it goes on.
 */
export const cutOffByQuit = (sessions: readonly Session[], schedules: readonly Schedule[], until = "you open mag again"): string => {
  const going = sessions.filter(s => isGoing(s) || markOf(s, true) === "waits").length;
  const waiting = schedules.filter(s => s.on && s.next).length;
  return [
    going > 0 ? `${count(going, "session is", "sessions are")} still going. ${going === 1 ? "It stops now and goes on by itself" : "They stop now and go on by themselves"} when ${until}.` : "",
    waiting > 0 ? `${count(waiting, "schedule", "schedules")} will not run until ${until}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
};

/** The number on the Dock icon: the sessions that wait for the person. "" takes it off. */
export const badgeOf = (sessions: readonly Session[]): string => {
  const needs = sessions.filter(s => markOf(s) === "needs").length;
  return needs > 0 ? String(needs) : "";
};
