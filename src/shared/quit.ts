import { isGoing } from "./schedule.ts";
import { markOf } from "./status.ts";
import { atAbout } from "./time.ts";
import type { Schedule, Session } from "./types.ts";

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Its turn is over and nothing of it runs: quitting stops nothing in it. */
export const onlyWaitsForLimit = (session: Session): boolean => session.goesOn !== undefined && !isGoing(session) && (session.background ?? []).length === 0;

/** Of sessions that only wait for the usage limit: when they go on, and that mag has to be there for it. */
const limitWords = (sessions: readonly Session[], until: string): string => {
  const [first, ...later] = [...new Set(sessions.flatMap(s => s.goesOn?.at ?? []))].sort();
  if (!first) return "";
  const goOn = sessions.length === 1 ? "It goes on by itself" : later.length > 0 ? "They go on by themselves, the first" : "They go on by themselves";
  return `${count(sessions.length, "session waits", "sessions wait")} for the usage limit. ${goOn} ${atAbout(first)}, but not before ${until}.`;
};

/**
 * What quitting mag, or going to another workspace, would cut off, in a sentence or two for the question before it; ""
 * for nothing. `until`: when all of it goes on. Sessions that only wait for the usage limit are told of when there is
 * nothing else.
 */
export const cutOffByQuit = (sessions: readonly Session[], schedules: readonly Schedule[], until = "you open mag again"): string => {
  const limited = sessions.filter(onlyWaitsForLimit);
  const going = sessions.filter(s => (isGoing(s) || markOf(s, true) === "waits") && !limited.includes(s)).length;
  const waiting = schedules.filter(s => s.on && s.next).length;
  if (going + waiting === 0) return limitWords(limited, until);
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
