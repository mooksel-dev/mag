import type { Need, NeedAnswer, Session } from "./types.ts";

// What a session waits for the person with after its turn: a question, a choice, something only they can do. Unlike a
// permission it holds nothing up, so the harness says nothing of it: the agent does, with a tool of mag, and its last
// words do when they end with a question.

/** The most that is shown of one, and of the answers to pick from. */
export const NEED_MAX = 300;
export const OPTION_MAX = 60;
export const NEEDS_MAX = 6;
export const OPTIONS_MAX = 4;

const plain = (text: string): string =>
  text
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** A question mark that ends a sentence, not one inside an address. */
const ASKS = /\?(?=["”»')\]*_]*(?:\s|$))/;

/** The question a text ends with: in its last paragraph, the last sentence that asks; "" for none. */
export const questionIn = (text: string): string => {
  const last = text.replace(/```[\s\S]*?(```|$)/g, "").split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).at(-1) ?? "";
  if (!ASKS.test(last)) return "";
  const words = plain(last.replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/gm, ""));
  const asked = words.split(/(?<=[.!?…]["”»')\]*_]*)\s+/).filter(s => ASKS.test(s)).at(-1) ?? words;
  return asked.length > NEED_MAX ? `…${asked.slice(1 - NEED_MAX).trimStart()}` : asked;
};

/** A need in a line: for a row, a title, another session. */
export const needWords = (need: Need): string => {
  switch (need.kind) {
    case "start":
      return `Start a session “${need.text}”?`;
    case "close":
      return `Close “${need.text}”?`;
    case "open":
      return `Open “${need.text}” again?`;
    default:
      return need.text;
  }
};

/** The person's answers, as one message of theirs: what was asked stands above each, quoted. */
export const answerText = (needs: readonly Need[], answers: readonly NeedAnswer[]): string =>
  needs
    .flatMap(need => answers.filter(a => a.need === need.id && a.words !== "").map(a => `> ${need.text.replace(/\s+/g, " ")}\n${a.words}`))
    .join("\n\n");

/** It still waits: nobody wrote past it, and no other session settled it. */
export const isOpen = (need: Need): boolean => need.past === undefined;

/** What went by, for the line the chat keeps of it between two turns: some of it may still matter. */
export const pastNeeds = (session: Session): readonly Need[] =>
  session.status === "your-turn" || session.status === "closed" ? (session.needs ?? []).filter(n => !isOpen(n)) : [];

/**
 * What the person can answer now. While the session works, that is what it asked before: what it asks in the turn it is
 * on is explained by its answer, which is not there yet.
 */
export const openNeeds = (session: Session): readonly Need[] => {
  const needs = (session.needs ?? []).filter(isOpen);
  if (session.status === "your-turn" || session.status === "closed") return needs;
  return needs.filter(n => session.began !== undefined && n.at < session.began);
};

/** A message without the lines it quotes: those are somebody else's words. */
export const ownWords = (text: string): string =>
  text
    .split("\n")
    .filter(line => !/^\s*>/.test(line))
    .join("\n");
