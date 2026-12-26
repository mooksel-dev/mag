// How words are found in a text, and how the place is shown.

/** The words of a query, each cut to a stem: in an inflected language the text has them in other forms. */
export const stems = (query: string): readonly string[] =>
  query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(w => w.length > 1)
    .map(w => (w.length > 5 ? w.slice(0, Math.ceil(w.length * 0.7)) : w));

/** How many of the words the text has. */
export const hits = (text: string, words: readonly string[]): number => {
  const low = text.toLowerCase();
  return words.filter(w => low.includes(w)).length;
};

export const holds = (text: string, words: readonly string[]): boolean => words.length > 0 && hits(text, words) === words.length;

const BEFORE = 40;
/** A text reads best from its start: it is cut there only when the words would be out of sight. */
const FROM_START = 120;
const SNIPPET = 220;

/** The text in one line without markdown, cut to where the first of the words is. */
export const snippet = (text: string, words: readonly string[]): string => {
  const line = text
    .replace(/```\w*/g, " ")
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*(?:#{1,6}|[-*+]|\d+[.)]|>)\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  const low = line.toLowerCase();
  const at = Math.min(...words.map(w => low.indexOf(w)).filter(i => i >= 0), line.length);
  // Cut at a word, not inside one.
  const from = at === line.length || at <= FROM_START ? 0 : line.indexOf(" ", at - BEFORE) + 1;
  const end = from + SNIPPET;
  return `${from > 0 ? "…" : ""}${line.slice(from, end)}${end < line.length ? "…" : ""}`;
};

/** The text in pieces, those that are one of the words, in any form, apart from the rest. */
export const marked = (text: string, words: readonly string[]): readonly { readonly text: string; readonly hit: boolean }[] => {
  if (words.length === 0) return [{ text, hit: false }];
  const any = [...words].sort((a, b) => b.length - a.length).join("|");
  return text
    .split(new RegExp(`((?:${any})[\\p{L}\\p{N}]*)`, "giu"))
    .map((piece, i) => ({ text: piece, hit: i % 2 === 1 }))
    .filter(p => p.text !== "");
};

/** The passage of a file (a paragraph, or an item of a list) that has the most of the words. */
export const passage = (text: string, words: readonly string[]): string => {
  const parts = text.split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d+[.)])\s)/).filter(p => p.trim() !== "");
  return parts.reduce((best, part) => (hits(part, words) > hits(best, words) ? part : best), parts[0] ?? "").trim();
};

/** Messages that hold the words, the latest first; one that a fork took over from its parent only once. */
export const latest = <T extends { readonly text: string; readonly at: string; readonly fork: boolean }>(all: readonly T[], max: number): readonly T[] => {
  const seen = new Map<string, T>();
  for (const one of all) {
    const before = seen.get(one.text);
    if (!before || (before.fork && !one.fork)) seen.set(one.text, one);
  }
  return [...seen.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, max);
};
