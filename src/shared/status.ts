import { isNothingNeeded, isWake } from "./ends.ts";
import { isOpen } from "./needs.ts";
import type { BackgroundTask, HookEvent, Session, SessionStatus } from "./types.ts";

// The notifications that mean the harness is waiting on the person, not merely idle.
const WAITING_NOTIFICATIONS: ReadonlySet<string> = new Set([
  "permission_prompt",
  "elicitation_dialog",
  "elicitation_url_dialog",
  "agent_needs_input",
]);

const WORKING_EVENTS: ReadonlySet<string> = new Set(["UserPromptSubmit", "PreToolUse", "PostToolUse"]);

const TURN_ENDS: ReadonlySet<string> = new Set(["Stop", "StopFailure", "Interrupt"]);

/** A SessionStart with these begins a process. After /clear and a compaction the same one goes on, with all it runs. */
const NEW_PROCESS: ReadonlySet<string> = new Set(["startup", "resume", "fork"]);

/** /clear and /resume end a conversation, not the session: its process opens another one at once. */
const goesOn = (event: HookEvent): boolean => event.reason === "clear" || event.reason === "resume";

/**
 * The session's status after a hook event; the status it had when the event says nothing new. `opens`: it starts with
 * a message, which the harness takes only after it says it started.
 */
export const nextStatus = (current: SessionStatus, event: HookEvent, opens = false): SessionStatus => {
  const name = event.hook_event_name;
  if (name === "SessionStart") {
    // It asked something before it could start (whether to trust the folder) and has its answer.
    const asked = current === "needs-you" && event.source !== "compact";
    const ready = opens ? "working" : "your-turn";
    return asked || current === "starting" || current === "closed" ? ready : current;
  }
  if (WORKING_EVENTS.has(name)) return "working";
  if (TURN_ENDS.has(name)) return "your-turn";
  if (name === "SessionEnd") return goesOn(event) ? current : "closed";
  // /compact is no turn and ends without a Stop. One the harness begins by itself changes nothing: in the middle of a
  // turn that turn goes on, and at its prompt (it compacts there too, before its cache expires) none has begun.
  if (name === "PreCompact") return event.trigger === "manual" && !event.agent_id ? "working" : current;
  if (name === "PostCompact") return event.trigger === "manual" && !event.agent_id && current === "working" ? "your-turn" : current;
  if (name === "Notification" && WAITING_NOTIFICATIONS.has(event.notification_type ?? "")) return "needs-you";
  // The harness sits at its prompt: a turn that ended without saying so.
  if (name === "Notification" && event.notification_type === "idle_prompt" && current === "working") return "your-turn";
  return current;
};

/** What the session still runs or waits for after an event, at `at`: Stop lists it; one that starts or ends has nothing. */
export const backgroundAfter = (
  current: readonly BackgroundTask[],
  event: HookEvent,
  at = "",
): readonly BackgroundTask[] => {
  if (event.hook_event_name === "SessionStart") return NEW_PROCESS.has(event.source ?? "startup") ? [] : current;
  if (event.hook_event_name === "SessionEnd") return goesOn(event) ? current : [];
  if (!event.background_tasks && !event.session_crons) return current;
  const tasks = (event.background_tasks ?? []).map((t, i) => {
    const id = t.id ?? String(i);
    const known = current.find(c => c.id === id);
    const since = known ? known.since : at;
    return {
      id,
      type: t.type ?? "task",
      label: firstLine(t.description || t.name || t.command || t.type || "Task", 100),
      ...(since && { since }),
    };
  });
  const timers = (event.session_crons ?? []).map((t, i) => ({
    id: t.id ?? `timer-${i}`,
    type: TIMER,
    label: firstLine(t.prompt || "Timer", 100),
    ...(t.next_fire_at && { next: new Date(t.next_fire_at).toISOString() }),
  }));
  return [...tasks, ...timers];
};

const TIMER = "timer";
export const isTimer = (task: BackgroundTask): boolean => task.type === TIMER;

/** A shell or a monitor may run for good (a dev server), a timer may be days away; anything else ends and wakes the session again. */
const OPEN_ENDED: ReadonlySet<string> = new Set(["shell", "monitor", TIMER]);

/** Whether something of the session's own will bring it back by itself: an agent it started, say. */
export const comesBack = (background: readonly BackgroundTask[]): boolean => background.some(t => !OPEN_ENDED.has(t.type));

/** Whether the session's turn came to its end for now: not while it only waits for its own agents, which bring it back. */
export const isOver = (event: HookEvent, background: readonly BackgroundTask[]): boolean =>
  (event.hook_event_name === "Stop" || event.hook_event_name === "StopFailure") && !comesBack(background);

/**
 * Whether there is something new to read: also when agents of the session's own still run, for what it said before they
 * are done is an answer too. `woken`: mag began the turn, and may have been answered that nothing is needed.
 */
export const unreadAfter = (current: boolean, event: HookEvent, woken = false): boolean => {
  // The person wrote, so they have read it; mag's own message says nothing about that.
  if (event.hook_event_name === "UserPromptSubmit") return isWake(event.prompt ?? "") ? current : false;
  if (woken && isNothingNeeded(event.last_assistant_message ?? "")) return current;
  return current || event.hook_event_name === "Stop" || event.hook_event_name === "StopFailure";
};

/**
 * An error of the harness's own work between turns: it sums up a long conversation by itself, before its cache expires,
 * and on a computer that sleeps that request breaks off. Nothing the session was asked for did. Every turn begins with a
 * prompt, so the status tells the two apart.
 */
export const isBetweenTurns = (status: SessionStatus, event: HookEvent): boolean =>
  event.hook_event_name === "StopFailure" && (status === "your-turn" || status === "closed");

/** Whether the last turn broke off on an error (a limit, no connection, a lost login): so until the session goes on. */
export const failedAfter = (current: boolean, event: HookEvent): boolean => {
  if (event.hook_event_name === "StopFailure") return true;
  return WORKING_EVENTS.has(event.hook_event_name) || event.hook_event_name === "Stop" ? false : current;
};

/** The one mark a session carries in every list. Every active session has one; "quiet" is a closed session. */
export type Mark = "needs" | "working" | "failed" | "unread" | "timer" | "done" | "quiet";

/** `viewed`: the person is looking at it right now, so nothing in it is unread. */
export const markOf = (session: Session, viewed = false): Mark => {
  if (session.hidden) return "quiet";
  if (session.status === "needs-you") return "needs";
  if (session.status === "working" || session.status === "starting") return "working";
  if (session.failed || session.ended) return "failed";
  // It asked, and nobody answered: also when that was read.
  if (session.needs?.some(isOpen)) return "needs";
  if (session.unread && !viewed) return "unread";
  const background = session.background ?? [];
  if (background.some(t => !isTimer(t))) return "working";
  return background.length > 0 || session.waits?.length ? "timer" : "done";
};

/** The first line of a text, for a row. */
export const firstLine = (text: string, max = 140): string => {
  const line = text.split("\n").map(l => l.trim()).find(l => l.length > 0) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The first line of what the agent said, for a row: a row shows no markdown, so its marks would stand there as signs. */
export const saidLine = (text: string, max = 140): string =>
  firstLine(text.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").replace(/\*\*|`/g, "").replace(/^\s*#{1,6}\s+/gm, ""), max);
