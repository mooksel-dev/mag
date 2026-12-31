import { NOTHING_NEEDED } from "./nothing-needed.ts";
import { EMPTY_INFO, isSameModel, stripAnsi } from "./session-info.ts";
import type { BackgroundTask, PermissionMode, Session, SessionStatus } from "./types.ts";

// How a session's process ended when nobody ended it: what the person reads of it, and what the list marks. A process
// that ends while the session does nothing is no news: the next message starts it again. And a turn the usage limit
// broke off: when it goes on by itself, or why it does not.

/**
 * - missing: there is no claude to run
 * - start: it ended before it was ready
 * - work: it ended in the middle of its work
 * - mag: mag itself was closed or crashed while the session worked, or had something running
 */
export type EndedWhy = "missing" | "start" | "work" | "mag";

export type Ended = {
  readonly why: EndedWhy;
  /** Of a start that failed, the last lines it left in its terminal, when they are plain words. */
  readonly said: string;
  readonly at: string;
  /** What it did then, to have it go on from there; a mag up to 0.4 did not write it down. */
  readonly was?: CutOff;
  /** Why mag does not have it go on by itself, though it was mag that cut it off. */
  readonly leftToPerson?: LeftToPerson;
};

export type CutOff = { readonly status: SessionStatus; readonly background: readonly BackgroundTask[] };

/** Of one that a mag up to 0.4 cut off: more is not known. */
export const MID_TURN: CutOff = { status: "working", background: [] };

/**
 * - crashed-soon: mag crashed right after it had it go on, and that may be of its making
 * - older: a mag up to 0.4 left it, some time before the workspace was last closed
 * - stopped: the person, or an agent, stopped it before it was its turn
 * - failed: it could not be made to go on; errors.log says why
 * - unclear: Claude may have begun on the message that was to begin its turn, and nothing says so
 * - limit: the usage limit would have refused it
 */
export type LeftToPerson = "crashed-soon" | "older" | "stopped" | "failed" | "unclear" | "limit";

/** When a session goes on by itself, once, after the usage limit broke off its last turn. */
export type GoesOn = {
  /** The end of the limit, by the harness's estimate. */
  readonly at: string;
  /** The line of the refusal in the transcript. With a turn after it that one is the last, and this is over. */
  readonly after: string;
  /** What it ran with then: the limit was that model's, and more rights than it had need the person's word. */
  readonly model: string;
  readonly mode: PermissionMode | "";
};

/**
 * Why a session does not go on by itself after the usage limit:
 * - no-time: the harness did not say until when, or a time that was past or can be none
 * - no-beginning: the transcript has lost the beginning of the turn, and with it whether mag began it and what its steps were
 * - open-step: a step of the turn has no result, so nobody knows whether it went through
 * - again: mag had it go on after a limit already, and that turn met one too
 * - model, mode: it has another one than when it was refused
 * - asked: it asked the person something since
 * - stopped: the person, or an agent, said so
 * - failed: it could not be made to go on; errors.log or the end of its process says why
 */
export type LeftAtLimit = "no-time" | "no-beginning" | "open-step" | "again" | "model" | "mode" | "asked" | "stopped" | "failed";

/** Until when the usage limit that broke off a session's last turn refuses another one, as the harness said, and of which model. */
export type RefusedUntil = { readonly at: string; readonly model: string };

const isModelOf = (model: string, refused: string): boolean => isSameModel(model, refused) || isSameModel(refused, model);

/** Whether a turn begun at this moment would only be refused. Then mag begins none by itself; the person may, for the time is an estimate. */
export const isRefusedAt = ({ failed, refusedUntil, info = EMPTY_INFO }: Pick<Session, "failed" | "refusedUntil" | "info">, atMs: number): boolean =>
  failed === true && refusedUntil !== undefined && atMs < Date.parse(refusedUntil.at) && isModelOf(info.model, refusedUntil.model);

/** Why a session that was to go on after the limit does not any more, by its row; null while it still does. */
export const whyNotAnyMore = ({ goesOn, status, info = EMPTY_INFO }: Pick<Session, "goesOn" | "status" | "info">): LeftAtLimit | null => {
  if (!goesOn) return null;
  if (status === "needs-you") return "asked";
  if (!isModelOf(info.model, goesOn.model)) return "model";
  return info.mode === goesOn.mode ? null : "mode";
};

const LEFT_WORDS: Readonly<Record<LeftAtLimit, string>> = {
  "no-time": "Claude Code did not say until when, so this does not go on by itself.",
  "no-beginning": "The beginning of this turn is lost, so this does not go on by itself: look first what was done.",
  "open-step": "A step has no result, so this does not go on by itself: look first what became of that step.",
  again: "mag had it go on once already, so this does not go on by itself again.",
  model: "The session has another model now, so this does not go on by itself.",
  mode: "The session has another permission mode now, so this does not go on by itself.",
  asked: "The session asked you something since, so this does not go on by itself.",
  stopped: "This does not go on by itself.",
  failed: "mag could not have this go on.",
};
/** What the person reads of it; "" when mag does not know why, as of a refusal from before mag looked for one. */
export const leftAtLimitWords = (why: LeftAtLimit | undefined): string => (why ? LEFT_WORDS[why] : "");

/** The shell's own code for a command it cannot find. */
const NOT_FOUND = 127;

export const whyEnded = (code: number, wasReady: boolean): EndedWhy => (wasReady ? "work" : code === NOT_FOUND ? "missing" : "start");

type EndedWords = {
  readonly title: string;
  readonly hint: string;
  /** Whether a message of mag has it go on; what was sent to one that did not start is sent again instead. */
  readonly goesOn: boolean;
};

const WHOLE = "The conversation is whole. It goes on from there when you ask it to.";
/** `goOnHint`: when it was mag that started it, to go on, and nobody sent anything. */
const WORDS: Readonly<Record<EndedWhy, { readonly title: string; readonly hint: string; readonly goOnHint?: string }>> = {
  missing: {
    title: "Claude Code was not found on this computer",
    hint: "mag runs the claude your terminal finds. Install it from code.claude.com/docs, and once “claude” works in a terminal, send the message again. If it is still not found then, quit mag and open it again.",
    goOnHint: "mag runs the claude your terminal finds. Install it from code.claude.com/docs. Once “claude” works in a terminal, quit mag and open it again: the session then goes on by itself.",
  },
  start: {
    title: "Claude Code did not start",
    hint: "Your message is not lost: send it again once this is fixed.",
    goOnHint: "The conversation is whole. Have it go on once this is fixed.",
  },
  work: { title: "It was cut off in the middle of its work", hint: WHOLE },
  mag: { title: "mag was closed in the middle of its work", hint: WHOLE },
};

export const endedWords = ({ why, was }: Ended): EndedWords => {
  const { title, hint, goOnHint } = WORDS[why];
  return { title, hint: (was && goOnHint) ?? hint, goesOn: goOnHint === undefined || was !== undefined };
};

/** Also when it could not start after that. */
export const isCutOffByMag = ({ why, was }: Ended): boolean => why === "mag" || (why !== "work" && was !== undefined);

const NOBODY = "Nobody typed this message.";
const LEADS = {
  mag: `mag: it was closed while this session was going, and is open again. ${NOBODY}`,
  work: `mag: the process of this session ended in the middle of its work. ${NOBODY}`,
  limit: `mag: the usage limit that broke off your last turn is over. ${NOBODY}`,
} as const;
const IN_A_TURN = "You were cut off in the middle of your work. Look at what is done already and go on from there.";
const ASKED = "What you had asked the person was not answered: ask it again if it still matters.";
const AGENTS_KEEP = "What an agent did is kept: a message to it by its id (SendMessage) has it go on.";
const START_AGAIN = "Start again what is still needed, and go on with what it was for. A timer may be set again already: look first (CronList).";
const OTHERS_GO_ON = "The sessions you gave work to go on by themselves too, and mag tells you when they are done: do not write to them because of this.";
const GO_ON_FROM_THERE = "Look at what is done and go on from there; do not do again what went through.";
const NOTHING_LEFT = `When nothing is left to do, the whole answer is: ${NOTHING_NEEDED}`;

const taskLine = (task: BackgroundTask): string => `- ${task.type} "${task.label}"${task.next ? `, due ${task.next}` : ""}`;

/** The harness sets a timer that repeats again by itself, and one that goes off once only while its time has not come. */
const lostOf = (background: readonly BackgroundTask[]): readonly string[] => background.filter(t => !t.repeats).map(taskLine);

/** The message that has it go on; "" when the start of its process is enough. `gaveWork`: other sessions work for it. */
export const goOnText = (ended: Ended, { gaveWork }: { readonly gaveWork: boolean }): string => {
  const { why, was = MID_TURN } = ended;
  const inTurn = was.status !== "your-turn" && was.status !== "closed";
  const lost = lostOf(was.background);
  if (!inTurn && lost.length === 0) return "";
  const body = inTurn
    ? [
        IN_A_TURN,
        ...(was.status === "needs-you" ? [ASKED] : []),
        `Agents and commands you had in the background ended too. ${AGENTS_KEEP}`,
        ...(lost.length > 0 ? ["Before this turn you had running:", ...lost, START_AGAIN] : []),
      ]
    : ["Your turn was over. This ended before it was done:", ...lost, `${AGENTS_KEEP} ${START_AGAIN}`];
  // When only its own process broke off, theirs did not.
  const others = gaveWork && why !== "work" ? [OTHERS_GO_ON] : [];
  return [why === "work" ? LEADS.work : LEADS.mag, "", ...body, ...others, NOTHING_LEFT].join("\n");
};

/** The message that has it go on once the usage limit is over; `ended`: its process ended while it waited. */
export const limitOverText = (ended: Ended | undefined): string => {
  const lost = lostOf(ended?.was?.background ?? []);
  const stopped = lost.length > 0 ? ["", "Meanwhile this ended before it was done:", ...lost, `${AGENTS_KEEP} ${START_AGAIN}`] : [];
  return [`${LEADS.limit} ${GO_ON_FROM_THERE}`, ...stopped].join("\n");
};

/** Whether mag began the turn with this because a usage limit was over. */
export const isAfterLimit = (text: string): boolean => text.startsWith(LEADS.limit);

export const isGoOn = (text: string): boolean => Object.values(LEADS).some(lead => text.startsWith(lead));

/** The labels of what ended, as taskLine wrote them; "" when it names none. */
export const lostIn = (text: string): string => [...text.matchAll(/^- [^"\n]*"(.*)"/gm)].map(([, label]) => `“${label}”`).join(", ");

/** What the person reads in the place of that message. */
export const goOnLine = (text: string): string => {
  const lost = lostIn(text);
  if (isAfterLimit(text)) return `The usage limit broke this off, and mag had it go on once that was over${lost ? `. Stopped meanwhile: ${lost}` : ""}`;
  const isOwnProcess = text.startsWith(LEADS.work);
  if (!isOwnProcess && !text.includes(IN_A_TURN)) return `mag was closed, and this stopped with it: ${lost}`;
  const line = isOwnProcess ? "Its process ended in the middle of this, and it was asked to go on" : "mag was closed in the middle of this, and had it go on";
  return lost ? `${line}. Stopped with it: ${lost}` : line;
};

const SAID_LINES = 6;
const SAID_MAX = 600;
/** The harness draws its screen with these. What is left of such a picture without them is no text to read. */
// eslint-disable-next-line no-control-regex
const DRAWN = /\x1b\[\?(?:25l|1049h|2026h|2004h)/;

/** The last lines of a terminal's output, for when a program printed why it cannot run; "" for a drawn screen. */
export const lastLines = (output: string): string =>
  DRAWN.test(output)
    ? ""
    : stripAnsi(output)
        .split(/\r?\n/)
        // What a carriage return went back over is not on the screen any more.
        .map(line => line.replace(/\r+$/, "").split("\r").at(-1)?.trimEnd() ?? "")
        .filter(line => line.trim() !== "")
        .slice(-SAID_LINES)
        .join("\n")
        .slice(-SAID_MAX);
