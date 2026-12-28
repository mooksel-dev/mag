import { sameWords } from "./journal.ts";
import { ownWords } from "./needs.ts";
import { inWords } from "./pictures.ts";
import type { ChatItem } from "./transcript.ts";

// An answer to one message of a chat: what it answers stands quoted above it, as the person's answers to what a session
// asked do. The harness reads it as it is; the chat finds the message again by the quoted words.

const QUOTE_MAX = 280;

/** Words as they are read, without markdown. */
const bare = (text: string): string =>
  sameWords(
    text
      .replace(/^\s*```.*$/gm, "")
      .replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6})\s+/gm, "")
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
      .replace(/\*\*|__|`/g, ""),
  );

/** What to quote of a message, or of the part of it the person marked: its beginning, in a line. */
export const quoteOf = (text: string): string => {
  const words = bare(ownWords(inWords(text)));
  return words.length > QUOTE_MAX ? `${words.slice(0, QUOTE_MAX).replace(/\s+\S*$/, "")}…` : words;
};

export const replyText = (quote: string, words: string): string => `> ${quote}\n${words}`;

/** The message these quoted words are from: the last one with them before this one; "" for none. */
export const quotedFrom = (items: readonly ChatItem[], quote: string, before: string): string => {
  const words = bare(quote.replace(/…$/, ""));
  const end = items.findIndex(i => i.id === before);
  const isFrom = (item: ChatItem): boolean => (item.kind === "user" || item.kind === "assistant") && bare(item.kind === "user" ? ownWords(item.text) : item.text).includes(words);
  return (words && items.slice(0, Math.max(0, end)).filter(isFrom).at(-1)?.id) || "";
};
