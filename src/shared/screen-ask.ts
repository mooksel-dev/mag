// A question the harness asks only in its own terminal (whether to trust a folder, say), read off that terminal's
// screen, so that the chat can show it with its options. Claude Code 2.1 draws them all alike: a rule, a title, what it
// is about, the options with "❯" at the picked one, and a line on the keys.

import { NO_DRAFT, type Draft } from "./draft.ts";

export type Screen = {
  readonly lines: readonly string[];
  /**
   * The same without what is dim or under the cursor. So the harness draws what it proposes in an empty prompt: its first
   * letter under the cursor, the rest dim. What was typed is never dim.
   */
  readonly typed: readonly string[];
};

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
/** A form with switches in it: Enter there is not the answer. */
const SWITCHES = /\bto toggle\b/i;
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
  const keys = plain.slice(end, end + KEYS_WITHIN);
  if (!keys.some(l => KEYS.test(l)) || keys.some(l => SWITCHES.test(l))) return null;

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

/** The harness's prompt: its pointer at the very edge, right under its rule. */
const PROMPT = /^❯(?:\s|$)/;
const EDGE = /^\s*[─━╌▔]{8,}/;
const promptAt = (lines: readonly string[]): number => lines.map((l, i) => PROMPT.test(l) && EDGE.test(lines[i - 1] ?? "")).lastIndexOf(true);

export const hasPrompt = (lines: readonly string[]): boolean => promptAt(lines) >= 0;

/**
 * What is in the harness's prompt: all from its pointer to the rule under it. With no pointer on the screen, as in a
 * prompt that is longer than it, all from the top; with no rule, as another version may draw it, all to the end.
 * `shown`: the same lines, when not all that stands on them counts.
 */
export const promptOn = (lines: readonly string[], shown = lines): string => {
  const [at, edge] = [promptAt(lines), lastOf(lines, EDGE)];
  return shown.slice(Math.max(at, 0), edge > at ? edge : undefined).join("\n");
};

/** A prompt breaks a text where it wraps it, and does not show every sign as it was typed: letters and digits it does. */
const lettersOf = (text: string): string => text.normalize("NFD").replaceAll(/[^\p{L}\p{N}]/gu, "");
/** What stands in a prompt for a long paste, "[Pasted text #1 +12 lines]", and for a picture in one. Each has its own number. */
const FOLDED = /\[(?:Pasted\s+text|Image)\s+(#\d+)/g;
const foldsIn = (prompt: string): readonly string[] => [...prompt.matchAll(FOLDED)].map(([, number = ""]) => number);
/** So many letters of a text's end are not in a prompt by chance. */
const END = 12;

/** Whether a prompt shows this text to its end, and not only what was in it before. */
export const showsText = (prompt: string, text: string, before = ""): boolean => {
  const end = lettersOf(text).slice(-END);
  // Of signs alone the first is enough: of one that is made of several the last can be missing there.
  const [sign = ""] = text.trim();
  const old = foldsIn(before);
  return foldsIn(prompt).some(n => !old.includes(n)) || (end ? lettersOf(prompt).includes(end) : prompt.includes(sign));
};

/** What the screen shows of the person's that is not sent: what is in the prompt, and that something is aside, as is said above it. */
export const draftOn = ({ lines, typed }: Screen): Draft => ({
  ...NO_DRAFT,
  text: lastOf(lines, EDGE) < 0 ? "" : promptOn(lines, typed).replace(PROMPT, "").trim(),
  aside: /draft stashed\s*$/.test(lines[promptAt(lines) - 2] ?? "") ? "…" : "",
});

/**
 * Whether something of the harness's own stands where its prompt was (a question, a menu, a page of settings), and takes
 * the keys. Only when the screen says so itself, by a line on the keys under the last rule: what is not known for one
 * is taken for the prompt, so that a screen drawn in another way does not hold every message back.
 */
export const hasDialog = (lines: readonly string[]): boolean => {
  const edge = lastOf(lines, EDGE);
  if (edge < 0 || hasPrompt(lines)) return false;
  return lines.slice(edge + 1).some(l => KEYS.test(l));
};
