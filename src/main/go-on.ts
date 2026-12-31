import { goOnText, type LeftToPerson } from "../shared/process-end.ts";
import type { MemoryHub } from "./memory.ts";
import type { Sessions } from "./sessions.ts";

// Has sessions that were cut off go on: those that mag cut off as it was closed, by themselves once it is open again,
// each once and one after the other; and any other when the person says so. What mag still held for a session goes in
// behind that. A message that was handed to Claude and never confirmed goes in a second time only when the person says so.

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

  /** Whether something was handed to Claude in its last turn that it may have begun on, though its conversation has nothing of it. */
  const isUnclear = (id: string): boolean => memory.untaken(id).some(m => m.put?.k === "handed");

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
      const unsent = memory.unsent(session);
      const message = unsent.find(m => m.id === id);
      // Pressed twice, or Claude turned out to have it.
      if (!message) return;
      // A mag up to 0.4 did not write down where it had them, and beside a process that runs they would not be shown.
      for (const other of unsent) if (!other.put && other.id !== id) memory.journal.put(session, other.id, "handed");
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
