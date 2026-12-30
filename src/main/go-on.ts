import { goOnText } from "../shared/process-end.ts";
import type { MemoryHub } from "./memory.ts";
import type { Sessions } from "./sessions.ts";

// Has sessions that were cut off go on: those that mag cut off as it was closed, by themselves once it is open again,
// each once and one after the other; and any other when the person says so. What was sent to a session and never taken is
// sent again behind that.

/** Between two sessions: each is a process that starts, reads its whole conversation and sends it. */
const GAP_MS = 1500;

type GoOnDeps = {
  readonly sessions: Pick<Sessions, "list" | "running" | "toGoOn" | "haveItGoOn" | "couldNotGoOn">;
  readonly memory: Pick<MemoryHub, "untaken" | "hasBegun" | "waits" | "died" | "journal">;
  /** An error of one session, which must not hold up the others. */
  failed(error: unknown): void;
  readonly gapMs?: number;
};

export type GoOn = ReturnType<typeof createGoOn>;

export const createGoOn = (deps: GoOnDeps) => {
  const { sessions, memory } = deps;
  let timer: NodeJS.Timeout | null = null;

  const haveItGoOn = (id: string) => {
    const session = sessions.list().find(s => s.id === id);
    // It has a process already when the button is pressed twice.
    if (!session?.ended || sessions.running(id)) return;
    const messages = memory.untaken(id);
    const beginsWithThem = messages.length > 0 && !memory.hasBegun(id);
    const text = beginsWithThem ? "" : goOnText(session.ended, { gaveWork: memory.waits().has(id) });
    for (const message of messages) memory.journal.drop(message.id);
    sessions.haveItGoOn(id, [...(text ? [{ text, by: "mag" as const }] : []), ...messages]);
  };

  const goThrough = ([id, ...rest]: readonly string[]) => {
    if (id === undefined) return;
    timer = setTimeout(goThrough, deps.gapMs ?? GAP_MS, rest);
    // The person may have come first.
    if (!sessions.toGoOn().some(s => s.id === id)) return;
    try {
      haveItGoOn(id);
    } catch (error) {
      deps.failed(error);
      sessions.couldNotGoOn(id);
      memory.died(id, "working");
    }
  };

  return {
    haveItGoOn,
    start() {
      goThrough(sessions.toGoOn().map(s => s.id));
    },
    dispose() {
      if (timer) clearTimeout(timer);
    },
  };
};
