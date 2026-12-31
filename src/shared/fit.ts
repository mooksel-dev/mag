import { pastLead, readEntries, withIds, type Entry } from "./decisions.ts";

// Makes texts fit a limit without cutting an entry in the middle. A file of decisions goes whole while it can; then
// every decision goes by its lead and the newest ones in full. Prose goes by whole blocks. What is left out is always
// named, with the file it is in.

const NEWLINE = 1;

/** How much each text gets of the room: the short ones all they need, the long ones equal shares of the rest. */
export const shares = (sizes: readonly number[], room: number): readonly number[] => {
  const order = sizes.map((size, i) => ({ size, i })).sort((a, b) => a.size - b.size);
  const given = new Array<number>(sizes.length).fill(0);
  let left = room;
  order.forEach(({ size, i }, n) => {
    const share = Math.min(size, Math.floor(left / (order.length - n)));
    given[i] = share;
    left -= share;
  });
  return given;
};

/** The blocks of a text: paragraphs, list items, headings, code. */
const blocksOf = (text: string): readonly string[] => {
  const blocks: string[] = [];
  let fence = false;
  let fresh = true;
  for (const line of text.split("\n")) {
    const mark = /^\s*(```|~~~)/.test(line);
    const starts = !fence && (fresh || /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|\|)/.test(line));
    if (starts || blocks.length === 0) blocks.push(line);
    else blocks[blocks.length - 1] += `\n${line}`;
    if (mark) fence = !fence;
    fresh = !fence && line.trim() === "";
  }
  return blocks;
};

/** The start of a text, up to the last whole word in the room; "" when not one goes in. */
const toWord = (text: string, room: number): string => {
  const start = text.slice(0, Math.max(0, room + 1));
  return start.slice(0, Math.max(0, start.search(/\s\S*$/)));
};

/** The start of a text, up to a whole block, or a sentence when the first block alone is too long, or a word when the first sentence is. */
export const fitProse = (text: string, max: number, file: string): string => {
  const whole = text.trim();
  if (whole.length <= max) return whole;
  const more = `… (the rest is in ${file})`;
  const room = max - more.length - NEWLINE;
  const take = (parts: readonly string[], glue: string): string => {
    let kept = "";
    for (const part of parts) {
      const next = kept ? `${kept}${glue}${part}` : part;
      if (next.length > room) break;
      kept = next;
    }
    return kept;
  };
  const kept = take(blocksOf(whole), "\n") || take(whole.split(/(?<=[.!?…])\s+/), " ") || toWord(whole, room);
  return `${kept.trimEnd()}${kept ? "\n" : ""}${more}`;
};

const kept = (e: Entry): boolean => e.kind !== "other";
const shortOf = (e: Entry): string => `- ${e.lead}${e.date ? ` (${e.date})` : ""} ^${e.id}`;
const fullOf = (e: Entry): string => {
  const [first = "", ...rest] = e.text.split("\n");
  return [`- ${first} ^${e.id}`, ...rest].join("\n");
};

/** Nothing but its date stands past the lead: given by that, it is given whole. */
const isAllLead = (e: Entry): boolean => ["", `(${e.date})`].includes(pastLead(e));

/** How much of a decision a session was given: all its words, only its lead, or nothing. */
export type Given = "whole" | "short" | "left out";

/** How much of each decision of a file stands in a text fitDecisions made, or in a page of it; those that do not are left out. */
export const givenIn = (page: string, source: string): ReadonlyMap<string, Given> => {
  const lines = withIds(source).split("\n");
  const inLines = `\n${page}\n`;
  const has = (text: string): boolean => inLines.includes(`\n${text}\n`);
  return new Map(readEntries(source).filter(kept).flatMap((e): readonly (readonly [string, Given])[] => {
    if (has(lines.slice(e.from, e.to).join("\n").trimEnd()) || has(fullOf(e))) return [[e.id, "whole"]];
    return has(shortOf(e)) ? [[e.id, isAllLead(e) ? "whole" : "short"]] : [];
  }));
};

/** What the model is told of the parts of the file that hold no decisions. */
const othersOf = (entries: readonly Entry[]): string => {
  const names = [...new Set(entries.filter(e => !kept(e)).map(e => e.path[0] ?? ""))].filter(Boolean);
  return names.length > 0 ? ` It also has: ${names.map(n => `"${n}"`).join(", ")}.` : "";
};

/**
 * A file of decisions within the limit: letter for letter with an id at every entry, else the leads of all and the
 * newest in full.
 */
export const fitDecisions = (source: string, max: number, file: string): string => {
  const text = source.replace(/\r\n/g, "\n").replace(/^\s*# (Decisions|Рішення)\s*\n+/i, "");
  const whole = withIds(text).trim();
  if (whole.length <= max) return whole;
  const entries = readEntries(source);
  const list = entries.filter(kept);
  if (list.length === 0) return fitProse(text, max, file);

  const byAge = list.map((e, i) => ({ e, i })).sort((a, b) => b.e.date.localeCompare(a.e.date) || b.i - a.i);
  const note = `(${file} is long, so not all of it is here: under the list stands what is missing.${othersOf(entries)})`;
  const heading = (e: Entry): string => (e.path.length > 0 ? `**${e.path.join(" › ")}**` : "");
  const headings = [...new Set(list.map(heading))].reduce((sum, h) => sum + h.length + 2 * NEWLINE, 0);
  const missing = (short: number, left: number): string => {
    const parts = [short > 0 ? `${short} by their first words` : "", left > 0 ? `${left} older ones not at all` : ""].filter(Boolean);
    return parts.length > 0 ? `(${parts.join(", ")}: all of them are in ${file}.)` : "";
  };
  const spare = note.length + 2 + missing(list.length, list.length).length + NEWLINE;
  let room = max - headings - spare;
  const shown = new Map<Entry, string>();
  for (const { e } of byAge) {
    const line = shortOf(e);
    if (line.length + NEWLINE > room) break;
    shown.set(e, line);
    room -= line.length + NEWLINE;
  }
  for (const { e } of byAge) {
    const short = shown.get(e);
    const full = fullOf(e);
    if (short === undefined || full.length - short.length > room) break;
    shown.set(e, full);
    room -= Math.max(0, full.length - short.length);
  }
  const lines: string[] = [note, ""];
  let under = "";
  for (const e of list) {
    const line = shown.get(e);
    if (line === undefined) continue;
    if (heading(e) !== under) lines.push(...(under || lines.length > 2 ? [""] : []), heading(e));
    under = heading(e);
    lines.push(line);
  }
  const short = [...shown].filter(([e, line]) => line !== fullOf(e) && !isAllLead(e)).length;
  const rest = missing(short, list.length - shown.size);
  return [...lines, ...(rest ? [rest] : [])].join("\n");
};

/** Pieces of a text put together into pages of at most `max`; null when they do not fit so many. */
const packed = (pieces: readonly string[], glue: string, max: number, count: number): readonly string[] | null => {
  const pages: string[] = [];
  for (const piece of pieces) {
    const last = pages.at(-1);
    if (last !== undefined && last.length + glue.length + piece.length <= max) pages[pages.length - 1] = `${last}${glue}${piece}`;
    else pages.push(piece);
  }
  return pages.length <= count && pages.every(p => p.length <= max) ? pages.map(p => p.trim()).filter(Boolean) : null;
};

type Pages = (max: number, count: number, text: string) => readonly string[] | null;

const byBlocks: Pages = (max, count, text) => packed(blocksOf(text), "\n", max, count);

/** Prose in pages with nothing left out; null when they cannot hold it. A block goes on over the page, after a sentence, only when whole blocks would not fit. */
export const wholeInPages: Pages = (max, count, text) => {
  const whole = text.trim();
  return byBlocks(max, count, whole) ?? packed(whole.split(/(?<=[.!?…]\s|\n)/), "", max, count);
};

/** A text in pages of at most `max`, each ending at the end of a block. `fit` makes it fit `count` of them first. */
export const inPages = (max: number, count: number, fit: (room: number) => string, pagesOf: Pages = byBlocks): readonly string[] => {
  // A page ends before the block that does not fit: the pages together hold less than their sizes say.
  for (let room = max * count; room > max; room = Math.floor(room * 0.94)) {
    const pages = pagesOf(max, count, fit(room));
    if (pages) return pages;
  }
  return [fit(max)].filter(Boolean);
};
