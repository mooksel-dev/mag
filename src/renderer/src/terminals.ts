import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITerminalOptions } from "@xterm/xterm";
import type { Api } from "../../shared/types.ts";

// One xterm per session, kept for the life of the window, so switching between sessions keeps each one's screen and
// scrollback. A terminal made for a session that already runs is filled from the main process's snapshot first; the
// data that came while the snapshot was on its way is in it already.

type Entry = {
  readonly term: Terminal;
  readonly fit: FitAddon;
  readonly element: HTMLDivElement;
  // eslint-disable-next-line no-restricted-syntax -- set once the snapshot is written
  ready: boolean;
};

/** Always dark: Claude Code picks its colours for its own theme, which mag does not know. */
const LOOK: ITerminalOptions = {
  fontFamily: "Menlo, Monaco, monospace",
  fontSize: 13,
  lineHeight: 1.15,
  cursorBlink: true,
  cursorStyle: "block",
  theme: {
    background: "#1d1c22",
    foreground: "#ecebef",
    cursor: "#ecebef",
    selectionBackground: "rgba(120, 185, 255, .3)",
  },
};

export type ScreenSize = { readonly cols: number; readonly rows: number };

/** What a session's process starts with, until its terminal is shown and sized to the window. */
const START_SIZE: ScreenSize = { cols: 120, rows: 32 };

export const createTerminals = (api: Api) => {
  const entries = new Map<string, Entry>();

  api.onData((id, data) => {
    const entry = entries.get(id);
    if (entry?.ready) entry.term.write(data);
  });

  const fit = (id: string) => {
    const entry = entries.get(id);
    if (!entry || entry.element.offsetWidth === 0) return;
    entry.fit.fit();
    api.resize(id, entry.term.cols, entry.term.rows);
  };

  const ensure = (id: string): Entry => {
    const existing = entries.get(id);
    if (existing) return existing;
    const element = document.createElement("div");
    element.className = "terminal-surface";
    const term = new Terminal({
      ...LOOK,
      scrollback: 20_000,
      allowProposedApi: true,
      macOptionIsMeta: true,
    });
    const addon = new FitAddon();
    term.loadAddon(addon);
    term.onData(data => api.write(id, data));
    const entry: Entry = { term, fit: addon, element, ready: false };
    entries.set(id, entry);
    void api.invoke("pty:snapshot", id).then((snapshot) => {
      if (snapshot) term.write(snapshot);
      entry.ready = true;
    });
    return entry;
  };

  /** Puts the session's terminal into a host element, alone, sized to it. */
  const mount = (id: string, host: HTMLElement) => {
    const entry = ensure(id);
    if (entry.element.parentElement !== host) {
      host.replaceChildren(entry.element);
      if (!entry.term.element) entry.term.open(entry.element);
    }
    requestAnimationFrame(() => {
      fit(id);
      entry.term.focus();
    });
  };

  /** A session started again (resumed): its old screen is cleared and refilled from the new process. */
  const reset = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    entry.term.reset();
  };

  const dispose = (id: string) => {
    entries.get(id)?.term.dispose();
    entries.delete(id);
  };

  /**
   * Follows what a session's terminal shows, line by line, without showing it. A terminal of its own that never types:
   * the one the person sees answers the harness's queries, and such an answer coming late could pass for a key.
   */
  const follow = (id: string, onLines: (lines: readonly string[]) => void): (() => void) => {
    const { cols, rows }: ScreenSize = entries.get(id)?.term ?? START_SIZE;
    const term = new Terminal({ cols, rows, scrollback: 0, allowProposedApi: true });
    let ready = false;
    // The lines read right only when the harness draws them for the same width.
    api.resize(id, cols, rows);
    const read = term.onWriteParsed(() => {
      const screen = term.buffer.active;
      onLines(Array.from({ length: term.rows }, (_, i) => screen.getLine(screen.baseY + i)?.translateToString(true) ?? ""));
    });
    const stop = api.onData((from, data) => {
      if (from === id && ready) term.write(data);
    });
    let over = false;
    void api.invoke("pty:snapshot", id).then((snapshot) => {
      if (over) return;
      if (snapshot) term.write(snapshot);
      ready = true;
    });
    return () => {
      over = true;
      stop();
      read.dispose();
      term.dispose();
    };
  };

  return { mount, fit, reset, dispose, follow };
};

export type Terminals = ReturnType<typeof createTerminals>;
