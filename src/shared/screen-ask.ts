// A question the harness asks only in its own terminal (whether to trust a folder, say), read off that terminal's
// screen, so that the chat can show it with its options. Claude Code 2.1 draws them all alike: a rule, a title, what it
// is about, the options with "❯" at the picked one, and a line on the keys.

export type ScreenOption = { readonly label: string; readonly detail: string };

export type ScreenAsk = {
  readonly title: string;
  /** What it says under the title, a paragraph each. */
  readonly about: readonly string[];
  readonly options: readonly ScreenOption[];
  /** The option the terminal's pointer is at. */
  readonly picked: number;
};

const POINTER = /^(\s*)❯(\s+)\S/;
const RULE = /^\s*[─━╌]{8,}/;
/** The line on the keys tells a question from the prompt, which has the same pointer ("esc to interrupt" is the prompt's). */
const KEYS = /\benter to \w+|\besc to (?!interrupt)\w+/i;
const KEYS_WITHIN = 4;
const NUMBER = /^\d+\.\s+/;
/** An option to tick, or a list that goes on past what is shown: a click cannot stand for the keys there. */
const NOT_A_CHOICE = /^(?:\[[ x✓✔]?\]|[◯◉☐☑☒◻◼↑↓])/;

const lastOf = (lines: readonly string[], shape: RegExp): number => lines.map(l => shape.test(l)).lastIndexOf(true);

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** The lines as paragraphs: a blank line parts them. */
const paragraphs = (lines: readonly string[]): readonly string[] =>
  lines
    .map(l => l.trim())
    .join("\n")
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean);

/** The question on the screen now; null when there is none, or none that a click can answer. */
export const screenAsk = (lines: readonly string[]): ScreenAsk | null => {
  const at = lastOf(lines, POINTER);
  const pointer = POINTER.exec(lines[at] ?? "");
  if (!pointer) return null;
  const column = (pointer[1] ?? "").length + 1 + (pointer[2] ?? "").length;
  const plain = lines.map((l, i) => (i === at ? l.replace("❯", " ") : l));
  const inList = (i: number): boolean => {
    const line = plain[i];
    return line !== undefined && line.trim() !== "" && indentOf(line) >= column;
  };
  let first = at;
  while (inList(first - 1)) first -= 1;
  let end = at + 1;
  while (inList(end)) end += 1;
  if (!plain.slice(end, end + KEYS_WITHIN).some(l => KEYS.test(l))) return null;

  const options: ScreenOption[] = [];
  let picked = -1;
  for (let i = first; i < end; i += 1) {
    const line = plain[i] ?? "";
    const text = line.trim();
    if (indentOf(line) === column) {
      if (NOT_A_CHOICE.test(text.replace(NUMBER, ""))) return null;
      if (i === at) picked = options.length;
      options.push({ label: text.replace(NUMBER, ""), detail: "" });
      continue;
    }
    const option = options.pop();
    if (!option) return null;
    options.push({ ...option, detail: `${option.detail} ${text}`.trim() });
  }
  if (options.length < 2 || picked < 0) return null;

  const rule = lastOf(plain.slice(0, first), RULE);
  const [head, ...about] = paragraphs(plain.slice(rule + 1, first));
  if (!head) return null;
  const [title = "", ...rest] = head.split("\n");
  return { title, about: [...(rest.length > 0 ? [rest.join("\n")] : []), ...about], options, picked };
};
