import headless, { type Terminal } from "@xterm/headless";

// What stands on a terminal's screen, as lines of text.

export type Size = { readonly cols: number; readonly rows: number };

export const linesOf = (term: Terminal): readonly string[] => {
  const shown = term.buffer.active;
  return Array.from({ length: term.rows }, (_, i) => shown.getLine(shown.baseY + i)?.translateToString(true) ?? "");
};

/** The screen after all of this output. */
export const screenAfter = async (output: string, size: Size): Promise<readonly string[]> => {
  const term = new headless.Terminal({ ...size, scrollback: 0, allowProposedApi: true });
  await new Promise<void>(done => term.write(output, done));
  const lines = linesOf(term);
  term.dispose();
  return lines;
};
