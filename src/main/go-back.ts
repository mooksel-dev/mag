import headless from "@xterm/headless";
import { isAbout, menuIn, passed, type MenuNow } from "../shared/go-back.ts";
import type { Proc } from "./proc.ts";

// Takes a conversation back in the menu of the harness's /rewind, reading off the terminal's screen what each key did.
// Nothing is confirmed there but the question that names the very message; whatever else comes, the menu is closed.

const UP = "\x1b[A";
const DOWN = "\x1b[B";
const ESC = "\x1b";
const ENTER = "\r";
const ENTER_MS = 150;
/** How long the menu may take to open, to follow a key, and to bring the conversation back. */
const OPENS_MS = 6000;
const KEY_MS = 1500;
const BACK_MS = 20_000;
/** The screen is drawn when nothing more has come for this long. */
const DRAWN_MS = 16;

const TALK_ONLY = "Restore conversation";
const WITH_FILES = "Restore code and conversation";

const NOT_FOUND = "Claude Code did not find that message in its list, so nothing was changed.";
const NO_FILES = "Claude Code kept no copy of the files from then, so nothing was changed.";

export type Size = { readonly cols: number; readonly rows: number };

type Way = {
  /** What the terminal has shown so far. */
  readonly seen: string;
  readonly size: Size;
  /** What was said from the message on, the latest first and it last. */
  readonly messages: readonly string[];
  /** The files as they were then too. */
  readonly files: boolean;
};

const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

/** Goes back to before the message; returns why it could not, "" when it did. */
export const goBackIn = async (pty: Proc, { seen, size, messages, files }: Way): Promise<string> => {
  const term = new headless.Terminal({ ...size, scrollback: 0, allowProposedApi: true });
  let over = false;
  let last = Date.now();
  term.write(seen);
  pty.onData((data) => {
    if (over) return;
    last = Date.now();
    term.write(data);
  });
  const screen = (): MenuNow | null => {
    const shown = term.buffer.active;
    return menuIn(Array.from({ length: term.rows }, (_, i) => shown.getLine(shown.baseY + i)?.translateToString(true) ?? ""));
  };
  /** Waits until the screen, wholly drawn, is what is looked for; null when it does not come to be. */
  const until = async <T>(look: (now: MenuNow | null) => T | null, ms: number): Promise<T | null> => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      const found = Date.now() - last >= DRAWN_MS ? look(screen()) : null;
      if (found !== null) return found;
      await sleep(DRAWN_MS / 2);
    }
    return null;
  };
  const press = <T>(key: string, look: (now: MenuNow | null) => T | null, ms = KEY_MS): Promise<T | null> => {
    pty.write(key);
    return until(look, ms);
  };
  const listed = (now: MenuNow | null) => (now?.kind === "list" ? now : null);
  const asked = (now: MenuNow | null) => (now?.kind === "ask" ? now : null);

  /** From the question to the list and out of it. Never where the menu is not: there Esc is another key. */
  const close = async () => {
    for (let now = screen(); now; now = screen()) {
      const { drawn } = now;
      if (!(await press(ESC, next => (next?.drawn === drawn ? null : true)))) return;
    }
  };

  const go = async (): Promise<string> => {
    pty.write("/rewind");
    await sleep(ENTER_MS);
    let line = await press(ENTER, listed, OPENS_MS);
    if (!line) return "Claude Code did not open its list of messages, so nothing was changed.";
    for (let count = passed(messages, 0, line.said); count < messages.length; count = passed(messages, count, line.said)) {
      const before: string = line.drawn;
      line = await press(UP, now => (now?.drawn === before ? null : listed(now)));
      if (!line) return NOT_FOUND;
    }
    let ask = await press(ENTER, asked);
    if (!ask || !isAbout(ask.said, messages.at(-1) ?? "")) return NOT_FOUND;
    const wanted = ask.options.indexOf(files ? WITH_FILES : TALK_ONLY);
    if (wanted < 0) return files ? NO_FILES : NOT_FOUND;
    while (ask.picked !== wanted) {
      const before: number = ask.picked;
      ask = await press(before < wanted ? DOWN : UP, now => (asked(now)?.picked === before ? null : asked(now)));
      if (!ask) return NOT_FOUND;
    }
    return (await press(ENTER, now => (now ? null : true), BACK_MS)) ? "" : "Claude Code did not say whether it went back. Look in the terminal.";
  };

  try {
    const why = await go();
    if (why) await close();
    return why;
  } finally {
    over = true;
    term.dispose();
  }
};
