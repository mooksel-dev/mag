import { isGoOn } from "./process-end.ts";

// What mag tells a session of the work under it that ended: the message it types for that, and how the chat shows it.

/** A turn of a session of work that came to its end, on its way to the session that has to know. */
export type End = {
  readonly id: string;
  readonly at: string;
  /** The session that ended its turn. */
  readonly session: string;
  /** The session in whose journal it stands. */
  readonly book: string;
  /** Who has to know: the session that gave the work. */
  readonly to: string;
  /** The end is that of work it gave, so it is woken. What the person asked for there only comes along with something else. */
  readonly wake: boolean;
  readonly failed: boolean;
  readonly text: string;
  /** What it left going when its turn ended, in the words of its list: it comes back by itself. "" for nothing. */
  readonly still?: string;
  readonly given: boolean;
  /** What the session was called and where it was, for when it is deleted before anyone was told. */
  readonly name?: string;
  readonly topic?: string;
};

export type EndLine = { readonly name: string; readonly place: string; readonly end: End };

export const ENDS_MARK = "mag: work under this session came to an end. Nobody typed this message.";
const ALONG_MARK = "mag: work under this session that came to an end since it was last told.";

/** What the agent answers when the person needs to hear nothing. The chat does not show it. */
export const NOTHING_NEEDED = "Nothing needed.";
export const isNothingNeeded = (text: string): boolean => /^[\s*_"“«]*nothing needed[\s*_"”».!]*$/i.test(text);

/** Work that was given comes back whole: who gave it goes on from what it says, and a cut report reads like a whole one. */
export const WOKEN_MAX = 8000;
const ALONG_MAX = 320;
/** All that one message tells, and what of it fits beside other things in a hook's answer. */
const WAKE_MAX = 24_000;
const ENDS_MAX = 8000;
/** What a line takes besides the words of the session: its name, its id, how it ended. */
const LINE_OVER = 220;
/** Less room than this for one of them says nothing. */
export const END_ROOM = LINE_OVER + 180;
/** So many are told at once at most. */
export const ENDS_AT_ONCE = Math.floor(ENDS_MAX / END_ROOM);

const HOW_TO_ANSWER = [
  "One that still has something going is not done with it: mag tells you again after its next turn.",
  "Look at these against what the topic has decided and against each other. Go on with what was waiting for them, and rewrite state.md (write_state) when they change where the work stands.",
  `Write to the person when what they asked for is ready, when they have to decide or do something, or when something does not agree: briefly, the result first. When none of that is so, the whole answer is: ${NOTHING_NEEDED}`,
].join("\n");

const indented = (text: string, max: number): string => {
  const cut = text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "")} … (read_session has the rest)` : text;
  return cut.split("\n").map(l => `  ${l}`.trimEnd()).join("\n");
};

const howOf = (end: End): string =>
  end.failed ? "stopped before it was done" : `finished its turn${end.still ? `, but still has "${end.still}" going` : ""}`;

const lineOf = ({ name, place, end }: EndLine, max: number): string =>
  `- "${name.replace(/"/g, "'")}" (session ${end.session}${place ? `, in "${place}"` : ""}) ${howOf(end)}:\n${indented(end.text.trim() || "(it said nothing)", max)}`;

const all = (lines: readonly EndLine[], room: number): string => {
  const max = Math.floor(room / Math.max(1, lines.length)) - LINE_OVER;
  return lines.map(l => lineOf(l, Math.min(max, l.end.wake ? WOKEN_MAX : ALONG_MAX))).join("\n");
};

/** The message that wakes an idle session. */
export const wakeText = (lines: readonly EndLine[]): string => `${ENDS_MARK}\n\n${all(lines, WAKE_MAX)}\n\n${HOW_TO_ANSWER}`;

/** The same for a session that is at work or was just written to: it only comes along. */
export const alongText = (lines: readonly EndLine[], room = ENDS_MAX): string => `${ALONG_MARK}\n${all(lines, room - ALONG_MARK.length - 1)}`;

export type EndNote = { readonly name: string; readonly session: string; readonly failed: boolean; readonly still: string };

/** A message with which mag itself begins a turn. The answer to it may be that nothing is needed. */
export const isWake = (text: string): boolean => text.includes(ENDS_MARK) || isGoOn(text);

/** The sessions such a message is about; null when it is another message. */
export const endsIn = (text: string): readonly EndNote[] | null =>
  text.includes(ENDS_MARK) || text.includes(ALONG_MARK)
    ? [...text.matchAll(/^- "(.+?)" \(session ([\w-]+)(?:, in ".*?")?\) (finished its turn|stopped before it was done)(?:, but still has "(.+)" going)?:$/gm)].map(
        ([, name = "", session = "", how = "", still = ""]): EndNote => ({ name, session, failed: how !== "finished its turn", still }),
      )
    : null;
