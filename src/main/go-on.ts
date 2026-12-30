import { goOnText } from "../shared/process-end.ts";
import type { MemoryHub } from "./memory.ts";
import type { Sessions } from "./sessions.ts";

// Has sessions that were cut off go on: those that mag cut off as it was closed, by themselves once it is open again,
// each once and one after the other; and any other when the person says so. What was sent to a session and never taken is
// sent again behind that.

/** Between two sessions: each is a process that starts, reads its whole conversation and sends it. */
const GAP_MS = 1500;

type GoOnDeps = {
  readonly sessions: Pick<Sessions, "list" | "toGoOn" | "haveItGoOn" | "callOff">;
  readonly memory: Pick<MemoryHub, "untaken" | "waits" | "journal">;
  readonly gapMs?: number;
};

export const createGoOn = ({ sessions, memory, gapMs = GAP_MS }: GoOnDeps) => {
  let timer: NodeJS.Timeout | null = null;

  const now = (id: string) => {
    const session = sessions.list().find(s => s.id === id);
    if (!session?.ended) return;
    const { messages, hasBegun } = memory.untaken(id);
    const text = hasBegun || messages.length === 0 ? goOnText(session.ended, { gaveWork: memory.waits().has(id) }) : "";
    for (const message of messages) memory.journal.drop(message.id);
    sessions.haveItGoOn(id, [...(text ? [{ text, by: "mag" as const }] : []), ...messages]);
  };

  const next = () => {
    const [session] = sessions.toGoOn();
    if (!session) return;
    try {
      now(session.id);
    } catch (error) {
      // eslint-disable-next-line no-console -- it must not hold up the others, and its card tells the person
      console.error(`"${session.name}" does not go on by itself`, error);
      sessions.callOff(session.id);
    }
    timer = setTimeout(next, gapMs);
  };

  return {
    start: next,
    now,
    dispose() {
      if (timer) clearTimeout(timer);
    },
  };
};
