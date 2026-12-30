import { goOnText } from "../shared/process-end.ts";
import type { MemoryHub } from "./memory.ts";
import type { Sessions } from "./sessions.ts";

// Has the sessions that mag cut off as it was closed go on, once it is open again: each once, one after the other. What
// was sent to a session and never taken is sent again behind that.

/** Between two sessions: each is a process that starts, reads its whole conversation and sends it. */
const GAP_MS = 1500;

type GoOnDeps = {
  readonly sessions: Pick<Sessions, "list" | "toGoOn" | "goOnByItself">;
  readonly memory: Pick<MemoryHub, "untaken" | "journal">;
  readonly gapMs?: number;
};

export const createGoOn = ({ sessions, memory, gapMs = GAP_MS }: GoOnDeps) => {
  let timer: NodeJS.Timeout | null = null;

  const goOn = (id: string) => {
    const session = sessions.list().find(s => s.id === id);
    if (!session?.ended) return;
    const { messages, hasBegun } = memory.untaken(id);
    const gaveWork = sessions.list().some(s => s.by === id);
    const text = hasBegun || messages.length === 0 ? goOnText(session.ended, { gaveWork }) : "";
    for (const message of messages) memory.journal.drop(message.id);
    sessions.goOnByItself(id, [...(text ? [{ text, by: "mag" as const }] : []), ...messages]);
  };

  const next = () => {
    const [session] = sessions.toGoOn();
    if (!session) return;
    goOn(session.id);
    timer = setTimeout(next, gapMs);
  };

  return {
    start: next,
    dispose() {
      if (timer) clearTimeout(timer);
    },
  };
};
