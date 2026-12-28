import { stripAnsi } from "./session-info.ts";

// How a session's process ended when nobody ended it: what the person reads of it, and what the list marks. A process
// that ends while the session does nothing is no news: the next message starts it again.

/**
 * - missing: there is no claude to run
 * - start: it ended before it was ready
 * - work: it ended in the middle of its work
 * - mag: mag itself was closed or crashed while the session worked
 */
export type EndedWhy = "missing" | "start" | "work" | "mag";

export type Ended = {
  readonly why: EndedWhy;
  /** Of a start that failed, the last lines it left in its terminal, when they are plain words. */
  readonly said: string;
  readonly at: string;
};

/** The shell's own code for a command it cannot find. */
const NOT_FOUND = 127;

export const whyEnded = (code: number, wasReady: boolean): EndedWhy => (wasReady ? "work" : code === NOT_FOUND ? "missing" : "start");

type EndedWords = {
  readonly title: string;
  readonly hint: string;
  /** A message that has it go on from where it was; "" when what was sent is enough. */
  readonly goOn: string;
};

const GO_ON = "You were cut off in the middle of your work. Look at what is done already and go on from there.";

const WORDS: Readonly<Record<EndedWhy, EndedWords>> = {
  missing: {
    title: "Claude Code was not found on this computer",
    hint: "mag runs the claude your terminal finds. Install it from code.claude.com/docs, and once “claude” works in a terminal, send the message again. If it is still not found then, quit mag and open it again.",
    goOn: "",
  },
  start: { title: "Claude Code did not start", hint: "Your message is not lost: send it again once this is fixed.", goOn: "" },
  work: { title: "It was cut off in the middle of its work", hint: "The conversation is whole. It goes on from there when you ask it to.", goOn: GO_ON },
  mag: { title: "mag was closed in the middle of its work", hint: "The conversation is whole. It goes on from there when you ask it to.", goOn: GO_ON },
};

export const endedWords = (ended: Ended): EndedWords => WORDS[ended.why];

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
