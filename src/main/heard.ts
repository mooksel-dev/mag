import { appendFileSync, existsSync, renameSync, statSync } from "node:fs";
import type { HookEvent, SessionStatus } from "../shared/types.ts";

// What the harness said of each session and what mag made of it, a line an event, in a file beside errors.log. mag
// never reads it: it is there for whoever has to find out why a session was shown as it was. Nothing anybody wrote or
// ran is in it: no prompt, no answer, no input of a tool, no path.

const MAX_BYTES = 2_000_000;

/** What became of an event: the status before and after it, or why mag left it out. */
type Outcome = { readonly was?: SessionStatus; readonly now?: SessionStatus; readonly left?: string };

const lineOf = (at: string, session: string, event: HookEvent, outcome: Outcome): string =>
  JSON.stringify({
    at,
    session,
    event: event.hook_event_name,
    // Of an agent the session sent; one the harness runs for itself has no type.
    ...(event.agent_id && { agent: event.agent_type || "the harness's own" }),
    ...(event.notification_type && { notification: event.notification_type }),
    ...(event.source && { source: event.source }),
    ...(event.trigger && { trigger: event.trigger }),
    ...(event.reason && { reason: event.reason }),
    ...(event.error && { error: event.error }),
    ...(event.background_tasks && { runs: event.background_tasks.map(t => t.type ?? "task") }),
    ...(event.session_crons && { timers: event.session_crons.length }),
    ...outcome,
  });

export type Heard = {
  note(session: string, event: HookEvent, outcome: Outcome): void;
};

/** `file` grows to MAX_BYTES, then goes on as `file`.1, and one such is kept. */
export const createHeard = (file: string, now: () => Date = () => new Date()): Heard => ({
  note(session, event, outcome) {
    try {
      if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`);
      appendFileSync(file, `${lineOf(now().toISOString(), session, event, outcome)}\n`);
    } catch {
      // A disk that is full must not keep a session from being heard.
    }
  },
});
