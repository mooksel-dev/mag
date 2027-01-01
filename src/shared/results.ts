import { askWords } from "./asks.ts";
import { startedAgainWords } from "./closing.ts";
import { needWords, openNeeds } from "./needs.ts";
import { endedWords } from "./process-end.ts";
import { firstLine, isCutByStartingAgain, markOf, waitsLine, waitsOf, type Mark, type Wait } from "./status.ts";
import { dayLabel } from "./time.ts";
import { countMarks, currentIn, isLive, isWithin, workIn } from "./tree.ts";
import type { Report, Schedule, Session, Topic } from "./types.ts";
import { isOf, isUnder } from "./whose.ts";

// What came of the work in a topic and in the topics under it: the tree beside the page says which sessions there are,
// the page says what each one came to.

export type Day = { readonly day: string; readonly rows: readonly Session[] };

export type Results = {
  /** What they said last, by the day they said it, the newest first. */
  readonly days: readonly Day[];
  /** Those before them, in the same order, when there are more than were asked for. */
  readonly earlier: readonly Session[];
};

/** When the session said what it said last. */
export const saidAt = (session: Session): string => session.saidAt ?? session.lastActiveAt;

/** `shown`: how many results at most. */
export const resultsOf = (sessions: readonly Session[], shown: number, at = new Date()): Results => {
  const all = [...sessions].sort((a, b) => saidAt(b).localeCompare(saidAt(a)));
  const listed = all.slice(0, shown);
  const days = [...new Set(listed.map(s => dayLabel(saidAt(s), at)))];
  return {
    days: days.map(day => ({ day, rows: listed.filter(s => dayLabel(saidAt(s), at) === day) })),
    earlier: all.slice(shown),
  };
};

/** How the work stands in a topic and in the topics under it. A session stands in one of these at most. */
export type SessionParts = {
  /** They wait for the person, the one that was active last first. */
  readonly needYou: readonly Session[];
  /** They broke off or were cut off, in the same order. */
  readonly stopped: readonly Session[];
  /** They said something the person has not read, the newest first. */
  readonly unread: readonly Session[];
  /** They work, the one begun last first, and then those that wait, and not for the person. */
  readonly goingOn: readonly Session[];
  /** All the others, closed ones too. A run is among them once the person wrote in it: what the last one said stands with its schedule. */
  readonly rest: readonly Session[];
};

export const sessionsByPart = (topic: string, sessions: readonly Session[], schedules: readonly Schedule[]): SessionParts => {
  const here = sessions.filter(s => isWithin(topic, s.topic));
  const current = currentIn(here, schedules);
  const marked = (from: readonly Session[], ...marks: readonly Mark[]) => from.filter(s => marks.includes(markOf(s)));
  const active = (a: Session, b: Session): number => b.lastActiveAt.localeCompare(a.lastActiveAt);
  const begun = (a: Session, b: Session): number => b.createdAt.localeCompare(a.createdAt);
  return {
    needYou: marked(current, "needs").sort(active),
    stopped: marked(current, "failed").sort(active),
    unread: marked(current, "unread").sort((a, b) => saidAt(b).localeCompare(saidAt(a))),
    goingOn: [...marked(current, "working").sort(begun), ...marked(current, "waits").sort(begun)],
    rest: marked(workIn(here, schedules), "done", "quiet"),
  };
};

export type Own = {
  /** Those the person works with, the one that was active last first. */
  readonly open: readonly Session[];
  /** Those they closed, in the same order. */
  readonly closed: readonly Session[];
};

/** The sessions of the topic itself. A run of its schedules is among them once the person wrote in it. */
export const sessionsOf = (topic: string, sessions: readonly Session[], schedules: readonly Schedule[]): Own => {
  const own = workIn(sessions, schedules)
    .filter(s => s.topic === topic)
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  return { open: own.filter(isLive), closed: own.filter(s => !isLive(s)) };
};

const FIRST: readonly Mark[] = ["needs", "failed", "unread", "working", "waits", "done"];

/**
 * What a session handed out to other sessions: those started from it, by the person or by its agent, or that it took over,
 * and those it gave work to. The ones that wait for the person come first, then what is new, what works, and the rest.
 */
export const sessionsFrom = (session: Session, sessions: readonly Session[]): Own => {
  const waited = new Set(session.waits?.map(w => w.id));
  // One that was under it and was taken over since is the other one's, unless it still works for this one.
  const isGiven = (s: Session): boolean => waited.has(s.id) || (session.gaveTo?.includes(s.id) === true && !isUnder(s, session.id, sessions));
  const from = sessions
    .filter(s => s.id !== session.id && (isOf(s, session.id, sessions) || isGiven(s)))
    .sort((a, b) => FIRST.indexOf(markOf(a)) - FIRST.indexOf(markOf(b)) || b.lastActiveAt.localeCompare(a.lastActiveAt));
  return { open: from.filter(isLive), closed: from.filter(s => !isLive(s)) };
};

const MISSED: Readonly<Record<NonNullable<Session["missed"]>, string>> = {
  lost: "A message did not reach Claude",
  unclear: "A message may not have reached Claude",
};

/**
 * What a session wants of the person, in a line: what it asks in its chat, or that only its terminal shows that; a message
 * that was lost, what it proposed. "" for one that wants nothing of them.
 */
export const waitsWith = (session: Session): string => {
  const asked = (session.asks ?? []).map(askWords);
  const isInTerminal = session.dialog || (session.status === "needs-you" && asked.length === 0);
  return [
    ...asked,
    ...(isInTerminal ? ["Claude Code asks something in its terminal"] : []),
    ...(session.missed && !session.dialog ? [MISSED[session.missed]] : []),
    ...(session.asksWhich ? ["Asks which of two statements holds"] : []),
    ...openNeeds(session).map(needWords),
  ].join(" · ");
};

/** Why a session stopped, in a line; "" for one that did not. */
export const whyStopped = (session: Session, titleOf: (topic: string) => string): string => {
  if (markOf(session) !== "failed") return "";
  // Of a session's first turn nobody wrote down when it began.
  const { began = "", ended, saidAt = "", lastMessage } = session;
  // Only a start that failed left words of its own.
  if (ended) return [endedWords(ended).title, firstLine(ended.said)].filter(Boolean).join(": ");
  if (isCutByStartingAgain(session)) {
    // It goes by the topic it started again in, also once it was moved on from there.
    const { topic } = session.goesBy ?? session;
    return startedAgainWords(topic === null ? "" : titleOf(topic));
  }
  // The harness's own words for an error are the last thing said in that turn; an answer from before it is no reason.
  return (saidAt >= began && lastMessage) || "Its turn broke off on an error";
};

/**
 * What a session waits for that is not the person; nothing while it is at work itself, nor once the person closed it,
 * as nothing brings that one back. What it left going is told at the end of a turn, and gone with its process.
 */
export const waitsIn = (session: Session): readonly Wait[] => {
  if (session.hidden || session.status === "working" || session.status === "starting") return [];
  return waitsOf(session.status === "your-turn" ? (session.background ?? []) : [], session.waits, session.goesOn);
};

/**
 * What the end of a session's chat says of that: the same as its row. Not while the session stands at a question, for it
 * goes on with the answer; nor of the usage limit alone, which the refusal in the chat says itself.
 */
export const waitsAtEnd = (session: Session): readonly Wait[] => {
  const waits = session.status === "needs-you" ? [] : waitsIn(session);
  return waits.every(wait => wait.kind === "limit") ? [] : waits;
};

/** What the row of a session says under the pointer of how it stands: what it wants of the person or why it stopped, what else it waits for, what it said last. */
export const standingLines = (session: Session, titleOf: (topic: string) => string): readonly string[] => {
  const wants = waitsWith(session);
  const stopped = whyStopped(session, titleOf);
  const said = session.lastMessage === stopped ? "" : session.lastMessage;
  return [wants && `Waits for you: ${wants}`, stopped && `Stopped: ${stopped}`, waitsLine(waitsIn(session)), said].filter(Boolean);
};

/** How a topic under this one stands, with all that is under it. */
export type Branch = {
  /** The sessions the person works with there. */
  readonly live: readonly Session[];
  /** How many of them wait for the person, broke off, were not read, work: only those there are. A report that waits there for a session the person closed is unread too. */
  readonly marks: readonly { readonly mark: "needs" | "failed" | "unread" | "working"; readonly count: number }[];
};

export const branchOf = (topic: Topic, sessions: readonly Session[], schedules: readonly Schedule[], reports: readonly Report[] = []): Branch => {
  const live = currentIn(sessions.filter(s => isWithin(topic.path, s.topic)), schedules).filter(isLive);
  const counted = countMarks(live);
  const waiting = reports.filter(r => isWithin(topic.path, r.topic));
  // The session a report is of stands there once, with the report.
  const both = live.filter(s => markOf(s) === "unread" && waiting.some(r => r.session === s.id));
  const counts = { ...counted, unread: counted.unread - both.length + waiting.length };
  return {
    live,
    marks: (["needs", "failed", "unread", "working"] as const).map(mark => ({ mark, count: counts[mark] })).filter(m => m.count > 0),
  };
};
