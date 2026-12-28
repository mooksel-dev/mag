import type { FilesFound } from "./types.ts";

// "@" and a path in a message is a file to the harness: it reads the path from the folder the session runs in and puts
// the file to the message. The message box offers that folder's files for what is typed after an "@". What it puts in
// is the same text the person could have typed, and the message goes out as it stands.

/** How many files the box offers at a time. */
export const SHOWN_FILES = 8;

/** A file being named: from its "@" to the caret, and what is typed of it so far. */
export type AtToken = { readonly start: number; readonly end: number; readonly query: string };

/** An "@" that begins a word, with what follows it; one inside a word is an address. In quotes the name may have spaces. */
const TYPED = /(?:^|\s)@("[^"\n]*|[^\s"]*)$/;

/** The file being named where the caret stands; null when it stands in none. */
export const atToken = (text: string, caret: number): AtToken | null => {
  const typed = TYPED.exec(text.slice(0, caret));
  if (!typed) return null;
  const word = typed[1] ?? "";
  return { start: caret - word.length - 1, end: caret, query: word.replace(/^"/, "") };
};

/** A file as the harness reads it in a message: in quotes when its path has spaces. */
export const atFile = (path: string): string => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

type Put = { readonly text: string; readonly caret: number };

/**
 * The text with the file in place of what was typed of it, and the caret behind the space that ends the name: the
 * person writes on, and the harness's own list of files stays shut.
 */
export const withFile = (text: string, token: AtToken, path: string): Put => {
  const name = atFile(path);
  const rest = text.slice(token.end);
  const gap = /^[ \t]/.test(rest) ? "" : " ";
  return { text: `${text.slice(0, token.start)}${name}${gap}${rest}`, caret: token.start + name.length + 1 };
};

/** A file's name, and the folder it is in, from the folder the paths are from; "" for none. */
export const inFolder = (path: string): { readonly name: string; readonly folder: string } => {
  const slash = path.lastIndexOf("/");
  return { name: path.slice(slash + 1), folder: path.slice(0, Math.max(0, slash)) };
};

/** A long path with its middle left out: where it starts and where it ends say most. */
export const cutMiddle = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const head = Math.floor((max - 1) / 3);
  return `${text.slice(0, head)}…${text.slice(text.length - (max - 1 - head))}`;
};

const TIER = 10_000;

/** How often the letters typed break off in the text, taken in their order; -1 when it does not have them all. */
const gapsIn = (text: string, typed: string): number => {
  let at = -1;
  let gaps = 0;
  for (let i = 0; i < typed.length; i++) {
    const next = text.indexOf(typed.charAt(i), at + 1);
    if (next < 0) return -1;
    if (at >= 0 && next > at + 1) gaps++;
    at = next;
  }
  return gaps;
};

const within = (tier: number, worse: number): number => tier * TIER - Math.min(TIER - 1, worse);

/**
 * How well a path fits what was typed, in small letters; null when it does not. A name that begins with it is best,
 * then a name that has it, then a path that has it, then its letters in their order in the name, then in the path.
 * Among those the shorter one, and the one whose letters stand together.
 */
const scoreOf = (path: string, typed: string): number | null => {
  const lower = path.toLowerCase();
  const name = lower.slice(lower.lastIndexOf("/") + 1);
  const inName = name.indexOf(typed);
  if (inName >= 0) return within(inName === 0 ? 5 : 4, name.length);
  if (lower.includes(typed)) return within(3, lower.length);
  const apart = gapsIn(name, typed);
  if (apart >= 0) return within(2, apart * 300 + Math.min(299, name.length));
  const far = gapsIn(lower, typed);
  return far < 0 ? null : within(1, far * 300 + Math.min(299, lower.length));
};

type Scored = { readonly path: string; readonly score: number };

const isBefore = (a: Scored, b: Scored): boolean =>
  a.score !== b.score ? a.score > b.score : a.path.length !== b.path.length ? a.path.length < b.path.length : a.path < b.path;

/**
 * The files for what was typed after "@", the best first, and how many more fit. Nothing typed fits nothing: a folder
 * has too many files to offer some of them. It goes through the paths once and keeps only the best, so that a hundred
 * thousand of them do not hold up a key.
 */
export const rankFiles = (paths: readonly string[], query: string, limit = SHOWN_FILES): FilesFound => {
  const typed = query.trim().toLowerCase();
  if (!typed) return { paths: [], more: 0, all: paths.length };
  const best: Scored[] = [];
  let fit = 0;
  for (const path of paths) {
    const score = scoreOf(path, typed);
    if (score === null) continue;
    fit++;
    const one = { path, score };
    const last = best.at(-1);
    if (best.length >= limit && last && !isBefore(one, last)) continue;
    const at = best.findIndex(other => isBefore(one, other));
    best.splice(at < 0 ? best.length : at, 0, one);
    if (best.length > limit) best.pop();
  }
  return { paths: best.map(b => b.path), more: fit - best.length, all: paths.length };
};
