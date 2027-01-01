import { isAfterLimit } from "./process-end.ts";
import { EMPTY_INFO, isSameModel } from "./session-info.ts";
import { atAbout } from "./time.ts";
import type { ChatItem } from "./transcript.ts";
import { opens } from "./turns.ts";
import type { PermissionMode, Session } from "./types.ts";

// A turn the usage limit broke off: what the transcript says of the refusal, until when the limit stands, when the session
// goes on by itself, or why it does not. What it is told then is in process-end.ts, with the other messages of that kind.

/** When a session goes on by itself, once, after the usage limit broke off its last turn. */
export type GoesOn = {
  /** The end of the limit, by the harness's estimate. */
  readonly at: string;
  /** The line of the refusal in the transcript. With a turn after it that one is the last, and this is over. */
  readonly after: string;
  /** What it ran with then: the limit was that model's, and more rights than it had need the person's word. */
  readonly model: string;
  readonly mode: PermissionMode | "";
};

/**
 * Why a session does not go on by itself after the usage limit:
 * - no-time: the harness did not say until when, or a time that was past or can be none
 * - no-beginning: the transcript has lost the beginning of the turn, and with it whether mag began it and what its steps were
 * - open-step: a step of the turn has no result, so nobody knows whether it went through
 * - again: mag had it go on after a limit already, and that turn met one too
 * - model, mode: it has another one than when it was refused
 * - asked: it asked the person something since
 * - stopped: the person, or an agent, said so
 * - failed: it could not be made to go on; errors.log or the end of its process says why
 */
export type LeftAtLimit = "no-time" | "no-beginning" | "open-step" | "again" | "model" | "mode" | "asked" | "stopped" | "failed";

/** Until when the usage limit that broke off a session's last turn refuses another one, as the harness said, and of which model. */
export type RefusedUntil = { readonly at: string; readonly model: string };

const isModelOf = (model: string, refused: string): boolean => isSameModel(model, refused) || isSameModel(refused, model);

/** Whether a turn begun at this moment would only be refused. Then mag begins none by itself; the person may, for the time is an estimate. */
export const isRefusedAt = ({ failed, refusedUntil, info = EMPTY_INFO }: Pick<Session, "failed" | "refusedUntil" | "info">, atMs: number): boolean =>
  failed === true && refusedUntil !== undefined && atMs < Date.parse(refusedUntil.at) && isModelOf(info.model, refusedUntil.model);

/** Why a session that was to go on after the limit does not any more, by its row; null while it still does. */
export const whyNotAnyMore = ({ goesOn, status, info = EMPTY_INFO }: Pick<Session, "goesOn" | "status" | "info">): LeftAtLimit | null => {
  if (!goesOn) return null;
  if (status === "needs-you") return "asked";
  if (!isModelOf(info.model, goesOn.model)) return "model";
  return info.mode === goesOn.mode ? null : "mode";
};

const LEFT_WORDS: Readonly<Record<LeftAtLimit, string>> = {
  "no-time": "Claude Code did not say until when, so this does not go on by itself.",
  "no-beginning": "The beginning of this turn is lost, so this does not go on by itself: look first what was done.",
  "open-step": "A step has no result, so this does not go on by itself: look first what became of that step.",
  again: "mag had it go on once already, so this does not go on by itself again.",
  model: "The session has another model now, so this does not go on by itself.",
  mode: "The session has another permission mode now, so this does not go on by itself.",
  asked: "The session asked you something since, so this does not go on by itself.",
  stopped: "This does not go on by itself.",
  failed: "mag could not have this go on.",
};
/**
 * What the person reads of it: about when the limit ends, as long as a turn would only be refused, and why this does not go
 * on by itself. "" when mag knows neither, as of a refusal from before mag looked for one.
 */
export const leftAtLimitWords = (session: Pick<Session, "failed" | "refusedUntil" | "info" | "leftAtLimit">, now: Date): string => {
  const { refusedUntil, leftAtLimit } = session;
  return [
    refusedUntil && isRefusedAt(session, now.getTime()) ? `The limit ends ${atAbout(refusedUntil.at, now)}.` : "",
    leftAtLimit ? LEFT_WORDS[leftAtLimit] : "",
  ].filter(Boolean).join(" ");
};

type Refusal = Extract<ChatItem, { readonly kind: "note" }> & { readonly limit: { readonly until: string } };
const isRefusal = (item: ChatItem): item is Refusal => item.kind === "note" && item.limit !== undefined;

/** The line of the transcript an item is a block of. */
const lineOf = (item: ChatItem): string => item.id.replace(/:\d+$/, "");

/** A turn, or an answer in one. A command of the harness's own, such as another effort, is neither. */
const isOfTurn = (item: ChatItem): boolean => opens(item) || item.kind === "assistant" || item.kind === "tool";

/** The refusal of the usage limit these items end with: no turn came after it. */
const lastRefusal = (items: readonly ChatItem[]): Refusal | undefined => items.slice(items.map(isOfTurn).lastIndexOf(true) + 1).filter(isRefusal).at(-1);

/** When the turn was refused that the conversation still ends with, by the line of that; "" when it ends otherwise. */
export const refusedAt = (items: readonly ChatItem[], line: string): string => {
  const last = lastRefusal(items);
  return last && lineOf(last) === line ? last.at ?? "" : "";
};

/** The refusal in this line, wherever it stands: what the harness said, and when. */
export const refusalIn = (items: readonly ChatItem[], line: string): { readonly text: string; readonly at: string } | undefined => {
  const refusal = items.filter(isRefusal).find(item => lineOf(item) === line);
  return refusal?.at ? { text: refusal.text, at: refusal.at } : undefined;
};

/** No usage limit lasts longer: a time after that was given in another unit, or is none. */
const LONGEST_MS = 40 * 24 * 60 * 60_000;

/** Until when the usage limit these items end with stands, by the harness's estimate; "" when it said none that can be. */
export const limitUntil = (items: readonly ChatItem[], now: Date): string => {
  const until = lastRefusal(items)?.limit.until ?? "";
  const leftMs = Date.parse(until) - now.getTime();
  return leftMs > 0 && leftMs <= LONGEST_MS ? until : "";
};

/** What becomes of a session whose last turn the usage limit broke off; null while the conversation does not say yet that it did. */
export const afterLimit = (items: readonly ChatItem[], now: Date): Pick<GoesOn, "at" | "after"> | LeftAtLimit | null => {
  const refusal = lastRefusal(items);
  if (!refusal) return null;
  const begins = items.map(opens).lastIndexOf(true);
  if (begins < 0) return "no-beginning";
  const turn = items.slice(begins, items.indexOf(refusal));
  const first = turn[0];
  if (first?.kind === "user" && isAfterLimit(first.text)) return "again";
  if (turn.some(item => item.kind === "tool" && !item.done)) return "open-step";
  const until = limitUntil(items, now);
  return until ? { at: until, after: lineOf(refusal) } : "no-time";
};
