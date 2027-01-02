// What the person has typed into a session's own prompt and not sent. mag types there too, and Enter would send both as
// one message, so it has the harness put the draft aside first. The keys tell what may be there: a question may have taken
// them, so what the screen shows (`draftOn`) goes before them.

export type Draft = {
  readonly text: string;
  /** An earlier message brought back with the arrow. */
  readonly recalled: boolean;
  /** What the person put aside themself: it comes back with the next message that is sent. */
  readonly aside: string;
};

export const NO_DRAFT: Draft = { text: "", recalled: false, aside: "" };

/** Ctrl+S: the harness puts what stands in its prompt aside, and brings it back once the next message is sent. */
export const PUT_ASIDE = "\x13";

/**
 * F13, which does nothing in the harness but part what it reads in one go. When that is 64 characters or more, it takes
 * all between two escape sequences for a paste, in which no key acts and Enter is a new line: only one by itself is a key.
 */
export const PART = "\x1b[25~";

/** Ctrl+U: takes away what stands before the cursor in a line, then the line's break. On an empty prompt it does nothing. */
const TO_LINE_START = "\x15";
/** No terminal of mag's is narrower: the harness takes a line that is wrapped for several. */
const NARROW = 20;

/** The keys that empty a prompt with this text in it, the cursor at its end. Not Ctrl+C: twice on an empty one it quits. */
export const emptying = (text: string): string =>
  `${TO_LINE_START}${PART}`.repeat(text.split("\n").reduce((sum, line) => sum + 2 * (Math.ceil(line.length / NARROW) + 1), 0));

export const isDrafting = (draft: Draft): boolean => draft.text !== "" || draft.recalled;

/** What the terminal says by itself: that it has the focus, where the mouse is, its answers to the program. */
// eslint-disable-next-line no-control-regex
const REPORTS = /\x1b\[[IO]|\x1b\[<[\d;]+[Mm]|\x1b\[M[\s\S]{3}|\x1b\[[?>=\d;]*[cnRuy]|\x1b[\]P_][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** Whether this came from the person's keys, and not from the terminal by itself. */
export const isPressed = (data: string): boolean => data.replace(REPORTS, "") !== "";

// eslint-disable-next-line no-control-regex
const KEYS = /\x1b\[200~([\s\S]*?)(?:\x1b\[201~|$)|\x1b\r|\x1b\x7f|\x1b[[O][\d;]*[A-Za-z~]|\x1b[\s\S]?|[\s\S]/g;

/** What stands in the prompt once a message was sent: what had been put aside. */
export const afterSending = (draft: Draft): Draft => ({ text: draft.aside, recalled: false, aside: "" });

/** The draft after some keys. */
export const draftAfter = (draft: Draft, data: string): Draft => {
  let { text, recalled, aside } = draft;
  for (const [key, pasted] of data.replace(REPORTS, "").matchAll(KEYS)) {
    if (pasted !== undefined) text += pasted;
    else if (key === "\x1b\r" || key === "\n") text += "\n";
    else if (key === "\r") {
      // A backslash before Enter begins a new line.
      if (text.endsWith("\\")) text = `${text.slice(0, -1)}\n`;
      // With nothing there it sends nothing, and what is aside stays there.
      else if (text || recalled) [text, recalled, aside] = [aside, false, ""];
    } else if (key === PUT_ASIDE) {
      const full = text || (recalled ? "…" : "")
      ;[text, recalled, aside] = full ? ["", false, full] : [aside, false, ""];
    } else if (key === "\x03") [text, recalled] = ["", false];
    else if (key === "\x15") [text, recalled] = [text.endsWith("\n") ? text.slice(0, -1) : text.replace(/[^\n]*$/, ""), false];
    else if (key === "\x7f" || key === "\b") text = text.slice(0, -1);
    else if (key === "\x17" || key === "\x1b\x7f") text = text.replace(/\S*\s*$/, "");
    else if (key === "\x1b[A" || key === "\x1bOA") recalled = true;
    else if (key === "\x1b[B" || key === "\x1bOB") recalled = false;
    else if (key >= " " && !key.startsWith("\x1b")) text += key;
  }
  return { text, recalled, aside };
};
