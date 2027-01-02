import headless, { type IBufferLine, type Terminal } from "@xterm/headless";
import type { Screen } from "../shared/screen-ask.ts";

// What stands on a terminal's screen, as lines of text.

export type Size = { readonly cols: number; readonly rows: number };

const linesAs = (term: Terminal, textOf: (line: IBufferLine) => string): readonly string[] => {
  const shown = term.buffer.active;
  return Array.from({ length: term.rows }, (_, i) => {
    const line = shown.getLine(shown.baseY + i);
    return line ? textOf(line) : "";
  });
};

export const linesOf = (term: Terminal): readonly string[] => linesAs(term, line => line.translateToString(true));

const typedOf = (line: IBufferLine): string =>
  Array.from({ length: line.length }, (_, x) => line.getCell(x))
    .map(cell => (cell && !cell.isDim() && !cell.isInverse() && cell.getChars()) || " ")
    .join("");

/** The screen after all of this output. */
export const screenAfter = async (output: string, size: Size): Promise<Screen> => {
  const term = new headless.Terminal({ ...size, scrollback: 0, allowProposedApi: true });
  await new Promise<void>(done => term.write(output, done));
  const screen = { lines: linesOf(term), typed: linesAs(term, typedOf) };
  term.dispose();
  return screen;
};
