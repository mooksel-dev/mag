import { goOnText, isAfterLimit, type GoesOn, type LeftAtLimit, type LeftToPerson } from "../shared/process-end.ts";
import type { ChatItem } from "../shared/transcript.ts";
import { itemAt } from "../shared/turns.ts";
import { opens } from "./given-work.ts";
import type { MemoryHub } from "./memory.ts";
import type { Sessions } from "./sessions.ts";

// Has sessions that were cut off go on: those that mag cut off as it was closed, by themselves once it is open again,
// each once and one after the other; and any other when the person says so. What mag still held for a session goes in
// behind that. A message that was handed to Claude and never confirmed goes in a second time only when the person says so.

type Refusal = Extract<ChatItem, { readonly kind: "note" }> & { readonly limit: { readonly until: string } };
const isRefusal = (item: ChatItem): item is Refusal => item.kind === "note" && item.limit !== undefined;

/** The line of the transcript an item is a block of. */
const lineOf = (item: ChatItem): string => item.id.replace(/:\d+$/, "");

/** A turn, or an answer in one. A command of the harness's own, such as another effort, is neither. */
const isOfTurn = (item: ChatItem): boolean => opens(item) || item.kind === "assistant" || item.kind === "tool";

/** The refusal of the usage limit these items end with: no turn came after it. */
const lastRefusal = (items: readonly ChatItem[]): Refusal | undefined => items.slice(items.map(isOfTurn).lastIndexOf(true) + 1).filter(isRefusal).at(-1);

/** Whether the conversation still ends with the refusal in this line. */
export const endsAt = (items: readonly ChatItem[], line: string): boolean => {
  const last = lastRefusal(items);
  return last !== undefined && lineOf(last) === line;
};

/** What the harness said as it refused, and when. */
export const refusalIn = (items: readonly ChatItem[], line: string): { readonly text: string; readonly at: string } | undefined => {
  const refusal = items.filter(isRefusal).find(item => lineOf(item) === line);
  return refusal && { text: refusal.text, at: itemAt(refusal) };
};

/** What becomes of a session whose last turn the usage limit broke off; null while the conversation does not say yet that it did. */
export const afterLimit = (items: readonly ChatItem[], now: Date): Pick<GoesOn, "at" | "after"> | LeftAtLimit | null => {
  const refusal = lastRefusal(items);
  if (!refusal) return null;
  const turn = items.slice(Math.max(0, items.map(opens).lastIndexOf(true)), items.indexOf(refusal));
  const first = turn[0];
  if (first?.kind === "user" && isAfterLimit(first.text)) return "again";
  if (turn.some(item => item.kind === "tool" && !item.done)) return "open-step";
  const { until } = refusal.limit;
  return until !== "" && Date.parse(until) > now.getTime() ? { at: until, after: lineOf(refusal) } : "no-time";
};

/** Between two sessions: each is a process that starts, reads its whole conversation and sends it. */
const GAP_MS = 1500;

type GoOnDeps = {
  readonly sessions: Pick<Sessions, "list" | "running" | "toGoOn" | "haveItGoOn" | "couldNotGoOn" | "sendAgain">;
  readonly memory: Pick<MemoryHub, "untaken" | "unsent" | "hasBegun" | "waits" | "died" | "journal" | "wroteOn">;
  /** An error of one session, which must not hold up the others. */
  failed(error: unknown): void;
  readonly gapMs?: number;
};

export type GoOn = ReturnType<typeof createGoOn>;

export const createGoOn = (deps: GoOnDeps) => {
  const { sessions, memory } = deps;
  let timer: NodeJS.Timeout | null = null;

  /** Whether Claude may have begun on something that was sent in its last turn, though its conversation has nothing of it. */
  const isUnclear = (id: string): boolean => memory.untaken(id).some(m => m.put?.k !== "held");

  const leave = (id: string, why: LeftToPerson) => {
    sessions.couldNotGoOn(id, why);
    memory.died(id, "working");
  };

  const haveItGoOn = (id: string) => {
    const session = sessions.list().find(s => s.id === id);
    // It has a process already when the button is pressed twice.
    if (!session?.ended || sessions.running(id)) return;
    // What came after a message Claude may have begun on waits for the person with it.
    const messages = isUnclear(id) ? [] : memory.untaken(id);
    const beginsWithThem = messages.length > 0 && !memory.hasBegun(id);
    const text = beginsWithThem ? "" : goOnText(session.ended, { gaveWork: memory.waits().has(id) });
    sessions.haveItGoOn(id, [...(text ? [{ text, by: "mag" as const }] : []), ...messages]);
  };

  const goThrough = ([id, ...rest]: readonly string[]) => {
    if (id === undefined) return;
    timer = setTimeout(goThrough, deps.gapMs ?? GAP_MS, rest);
    // The person may have come first.
    if (!sessions.toGoOn().some(s => s.id === id)) return;
    try {
      // There is nothing else in that turn to go on with.
      if (isUnclear(id) && !memory.hasBegun(id)) leave(id, "unclear");
      else haveItGoOn(id);
    } catch (error) {
      deps.failed(error);
      leave(id, "failed");
    }
  };

  return {
    haveItGoOn,
    /** The person has a message go in that did not reach Claude, or may not have. */
    sendAgain(session: string, id: string) {
      const message = memory.unsent(session).find(m => m.id === id);
      // Pressed twice, or Claude turned out to have it.
      if (!message) return;
      if (message.by === "owner") memory.wroteOn(session, message.text);
      sessions.sendAgain(session, message);
    },
    start() {
      goThrough(sessions.toGoOn().map(s => s.id));
    },
    dispose() {
      if (timer) clearTimeout(timer);
    },
  };
};
