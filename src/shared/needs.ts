import type { AgentPick, Need, Picked, Session, StartOptions } from "./types.ts";

// What a session waits for the person with after its turn, and only mag can show: a session it would start, close or
// open again, which the person's word does. What the agent asks is no such thing: it stands in its answer, or in the
// harness's own question form, and is answered in the session.

/** What mag puts before the person. Workspaces of before also hold questions (ask, seen): they mark nothing. */
const PROPOSED: ReadonlySet<Need["kind"]> = new Set(["start", "close", "open"]);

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

/**
 * What a proposed session starts with: the agent's pick, or what the person picked on the card instead. Then it is no
 * pick of the agent's any more, and has no reason to show.
 */
export const startsWith = ({ options, agentPick }: NonNullable<Need["start"]>, picked: Picked = {}): { readonly options: StartOptions; readonly agentPick?: AgentPick } => {
  const next = { ...options, ...picked };
  const isAsProposed = next.model === options.model && next.effort === options.effort;
  return { options: next, ...(agentPick && isAsProposed && { agentPick }) };
};

/** It still waits: a proposal that nobody wrote past. */
export const isOpen = (need: Need): boolean => PROPOSED.has(need.kind) && need.past === undefined;

/**
 * The questions a mag of before kept for the session, apart from its answer: the chat shows their words until the
 * person writes there, since some of them stand nowhere else.
 */
export const askedBefore = (session: Session): readonly Need[] => (session.needs ?? []).filter(n => n.kind === "ask" && n.past === undefined);

/**
 * What the person can answer now. In the middle of a turn that is what the session proposed before it: what it proposes
 * in the turn it is on is explained by its answer, which is not there yet.
 */
export const openNeeds = (session: Session): readonly Need[] => {
  const needs = (session.needs ?? []).filter(isOpen);
  const isInTurn = (session.status === "working" || session.status === "needs-you") && !session.onlyOpens && !session.compacting;
  return isInTurn ? needs.filter(n => session.began !== undefined && n.at < session.began) : needs;
};

/** A message without the lines it quotes: those are somebody else's words. */
export const ownWords = (text: string): string =>
  text
    .split("\n")
    .filter(line => !/^\s*>/.test(line))
    .join("\n");
