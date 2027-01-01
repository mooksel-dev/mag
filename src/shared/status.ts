import { isNothingNeeded } from "./nothing-needed.ts";
import { isOpen } from "./needs.ts";
import type { CutOff } from "./process-end.ts";
import { clock, untilAbout } from "./time.ts";
import { endedTask, isTaskNotice } from "./transcript.ts";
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

/** After these the harness is past whatever it asked, and its prompt takes text again. */
export const GOES_ON: ReadonlySet<string> = new Set(["PostToolUse", "Stop", "StopFailure", "Interrupt"]);

/** A SessionStart with these begins a process. After /clear and a compaction the same one goes on, with all it runs. */
const NEW_PROCESS: ReadonlySet<string> = new Set(["startup", "resume", "fork"]);

/** /clear and /resume end a conversation, not the session: its process opens another one at once. */
export const opensAnother = (event: HookEvent): boolean => event.reason === "clear" || event.reason === "resume";

/**
 * Whether the event is of an agent the session sent, or of one the harness runs for itself (it sums up, it finds a
 * title), and not of the session's own turn. Every rule below is for the session's own events only.
 */
export const isSentAgents = (event: HookEvent): boolean => Boolean(event.agent_id);

const asksPerson = (event: HookEvent): boolean =>
  event.hook_event_name === "Notification" && WAITING_NOTIFICATIONS.has(event.notification_type ?? "");

/**
 * The session's status after an event of an agent it sent. Such an agent neither begins nor ends the session's turn: it
 * can ask the person, and go on past what it asked. `before`: what the session did when the asking began.
 */
export const statusAfterSentAgent = (current: SessionStatus, event: HookEvent, before: SessionStatus): SessionStatus => {
  if (asksPerson(event)) return "needs-you";
  if (current === "needs-you" && GOES_ON.has(event.hook_event_name)) return before;
  return current;
};

/**
 * Whether nobody wrote the prompt: the harness has word of something the session runs, or a timer of the session's
 * own went off, whose prompt is the label it is listed with.
 */
export const isNobodys = (prompt: string, background: readonly BackgroundTask[]): boolean =>
  isTaskNotice(prompt) || background.some(t => isTimer(t) && t.label === firstLine(prompt, LABEL_MAX));

/**
 * The session's status after a hook event of its own; the status it had when the event says nothing new. `opens`: it
 * starts with a message, which the harness takes only after it says it started.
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
  if (name === "SessionEnd") return opensAnother(event) ? current : "closed";
  // /compact is no turn and ends without a Stop. One the harness begins by itself changes nothing: in the middle of a
  // turn that turn goes on, and at its prompt (it compacts there too, before its cache expires) none has begun.
  if (name === "PreCompact") return event.trigger === "manual" ? "working" : current;
  if (name === "PostCompact") return event.trigger === "manual" && current === "working" ? "your-turn" : current;
  if (asksPerson(event)) return "needs-you";
  // The harness sits at its prompt: a turn that ended without saying so.
  if (name === "Notification" && event.notification_type === "idle_prompt" && current === "working") return "your-turn";
  return current;
};

/** What the session still runs or waits for after an event: Stop lists it; one that starts or ends has nothing. */
export const backgroundAfter = (
  current: readonly BackgroundTask[],
  event: HookEvent,
): readonly BackgroundTask[] => {
  if (event.hook_event_name === "SessionStart") {
    if (!NEW_PROCESS.has(event.source ?? "startup")) return current;
    // Resuming, the harness sets the timers that repeat again.
    return event.source === "resume" ? current.filter(t => t.repeats) : [];
  }
  if (event.hook_event_name === "SessionEnd") return opensAnother(event) ? current : [];
  // The harness says that one of them ended. A turn that is stopped after this lists nothing.
  const ended = event.hook_event_name === "UserPromptSubmit" ? endedTask(event.prompt ?? "") : "";
  if (ended) return current.filter(t => t.id !== ended);
  if (!event.background_tasks && !event.session_crons) return current;
  const tasks = (event.background_tasks ?? []).map((t, i) => ({
    id: t.id ?? String(i),
    type: t.type ?? "task",
    label: firstLine(t.description || t.name || t.command || t.type || "Task", LABEL_MAX),
  }));
  const timers = (event.session_crons ?? []).map((t, i) => ({
    id: t.id ?? `timer-${i}`,
    type: TIMER,
    label: firstLine(t.prompt || "Timer", LABEL_MAX),
    ...(t.next_fire_at && { next: new Date(t.next_fire_at).toISOString() }),
    ...(t.recurring && { repeats: true as const }),
  }));
  return [...tasks, ...timers];
};

const TIMER = "timer";
const LABEL_MAX = 100;
export const isTimer = (task: BackgroundTask): boolean => task.type === TIMER;

/** A shell or a monitor may run for good (a dev server), a timer may be days away; anything else ends and wakes the session again. */
const OPEN_ENDED: ReadonlySet<string> = new Set(["shell", "monitor", TIMER]);

/** Whether something of the session's own will bring it back by itself: an agent it started, say. */
export const comesBack = (background: readonly BackgroundTask[]): boolean => background.some(t => !OPEN_ENDED.has(t.type));

type Name = {
  readonly text: string;
  /** The session the name is of. */
  readonly session?: string;
};

/** One thing a session waits for once its turn is over, in words. */
export type Wait = {
  readonly kind: "limit" | "sessions" | "work" | "commands" | "timer";
  /** "Waits for 2 sessions it gave work to:": the names come after it, when there are any. */
  readonly lead: string;
  /** The same in a word or two, where a row has room for little more than the names: "Waits for". */
  readonly brief: string;
  readonly names: readonly Name[];
};

const some = (count: number, one: string, many: string): string => (count === 1 ? one : `${count} ${many}`);

/**
 * What a session waits for once its turn is over, and not from the person: the end of the usage limit that broke that
 * turn off, the sessions it gave work to, work of its own that ends, the commands it left running, its timers. The end of
 * each brings it back by itself.
 */
export const waitsOf = (background: readonly BackgroundTask[], sessions: Session["waits"] = [], goesOn?: Session["goesOn"]): readonly Wait[] => {
  const ending = background.filter(t => !OPEN_ENDED.has(t.type));
  const commands = background.filter(t => OPEN_ENDED.has(t.type) && !isTimer(t));
  const named = (tasks: readonly BackgroundTask[]) => tasks.map(t => ({ text: t.label }));
  const all: readonly Wait[] = [
    {
      kind: "sessions",
      lead: `Waits for ${some(sessions.length, "a session", "sessions")} it gave work to:`,
      brief: "Waits for",
      names: sessions.map(s => ({ text: s.name, session: s.id })),
    },
    { kind: "work", lead: "Waits for work it started:", brief: "Waits for", names: named(ending) },
    { kind: "commands", lead: `Still runs ${some(commands.length, "a command", "commands")} it started:`, brief: "Still runs", names: named(commands) },
    ...background.filter(isTimer).map((t): Wait => {
      const when = t.next ? ` for ${clock(t.next)}` : "";
      return { kind: "timer", lead: `Has a timer${when}:`, brief: `Timer${when}:`, names: named([t]) };
    }),
  ];
  const limit = goesOn && `Waits for the usage limit, ${untilAbout(goesOn.at)}`;
  return [...(limit ? [{ kind: "limit", lead: limit, brief: limit, names: [] } as const] : []), ...all.filter(wait => wait.names.length > 0)];
};

/** What brings the session back. The first of several to end does, while the others go on; but nothing before the usage limit is over. */
const whatNext = (waits: readonly Wait[]): string => {
  const [{ kind, names }] = waits;
  if (waits.every(wait => wait.kind === "timer")) return "Then";
  if (kind === "limit") return waits.length === 1 ? "Then" : "When the limit is over,";
  if (waits.length > 1) return "When one of these is over,";
  return `When ${names.length === 1 ? "that" : "one"} ${kind === "commands" ? "ends" : "is done"},`;
};

/** All that a session waits for as one sentence, and what becomes of it then: in pieces, so that a name can lead to its session. */
export const waitPieces = (waits: readonly Wait[]): readonly Name[] => {
  if (waits.length === 0) return [];
  const said = waits.flatMap(({ lead, names }, at) => [
    { text: at === 0 ? lead : `; ${lead.charAt(0).toLowerCase()}${lead.slice(1)}` },
    ...names.flatMap((name, i) => [{ text: i === 0 ? " " : ", " }, name.session ? name : { text: `“${name.text}”` }]),
  ]);
  return [...said, { text: `. ${whatNext(waits)} it goes on by itself.` }];
};

/** The same where nothing can be clicked; "" when it waits for nothing. */
export const waitsLine = (waits: readonly Wait[]): string => waitPieces(waits).map(({ text, session }) => (session ? `“${text}”` : text)).join("");

/** One of them in the few words a row has room for. */
export const briefWait = ({ brief, names }: Wait): string => [brief, names.map(n => `“${n.text}”`).join(", ")].filter(Boolean).join(" ");

/**
 * Whether there is something new to read, after an event: what a turn ended with is an answer also while agents the
 * session sent still work. Only the person's look takes that away (`seen` in sessions.ts): a prompt may be an agent's,
 * a schedule's or the harness's own. `woken`: mag began the turn, and may have been answered that nothing is needed.
 */
export const unreadAfter = (current: boolean, event: HookEvent, woken = false): boolean => {
  if (event.hook_event_name !== "Stop" && event.hook_event_name !== "StopFailure") return current;
  return current || !(woken && isNothingNeeded(event.last_assistant_message ?? ""));
};

/**
 * Until when the person saw what stands in the session, so that what came after is new to them; "" when they never went
 * away from it. An answer that is not unread they have read, also when nothing told mag that they went: it was closed
 * with the session before them.
 */
export const seenUntil = ({ looked = "", saidAt = "", unread }: Pick<Session, "looked" | "saidAt" | "unread">): string =>
  looked && !unread && saidAt > looked ? saidAt : looked;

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

/** Whether a turn of it was on: also one that had only begun, or asked the person something. */
export const inTurn = ({ status }: Pick<CutOff, "status">): boolean => status === "working" || status === "needs-you" || status === "starting";

/**
 * Whether it started again in the middle of its work, its own or that of an agent it sent, and began no turn since. A
 * command it had only left running was no work of its own.
 */
export const isCutByStartingAgain = ({ stopped, began = "" }: Session): boolean =>
  stopped?.how === "started-again" && began <= stopped.at && (inTurn(stopped) || comesBack(stopped.background));

/** The one mark a session carries in every list. Every open session has one; "quiet" is one that is not open. */
export type Mark = "needs" | "working" | "failed" | "unread" | "waits" | "done" | "quiet";

/** `viewed`: the person is looking at it right now, so nothing in it is unread. */
export const markOf = (session: Session, viewed = false): Mark => {
  if (session.hidden) return "quiet";
  if (session.status === "needs-you" || session.dialog || session.missed || session.asksWhich) return "needs";
  if (session.status === "working" || session.status === "starting") return "working";
  if ((session.failed || session.ended || isCutByStartingAgain(session)) && !session.goesOn) return "failed";
  // It proposed a session, and the person pressed nothing: also when that was read.
  if (session.needs?.some(isOpen)) return "needs";
  if (session.goesOn) return "waits";
  if (session.unread && !viewed) return "unread";
  const background = session.background ?? [];
  // An agent it sent works for it and brings it back. A command it left running is not the session at work.
  if (comesBack(background)) return "working";
  return background.length > 0 || session.waits?.length ? "waits" : "done";
};

/** Whether it works: its own turn goes on, or an agent it sent is at it, also when its mark says first that it was not read. */
export const isWorking = (session: Session): boolean => markOf(session, true) === "working";

/** The first line of a text, for a row. */
export const firstLine = (text: string, max = 140): string => {
  const line = text.split("\n").map(l => l.trim()).find(l => l.length > 0) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The first line of what the agent said, for a row: a row shows no markdown, so its marks would stand there as signs. */
export const saidLine = (text: string, max = 140): string =>
  firstLine(text.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").replace(/\*\*|`/g, "").replace(/^\s*#{1,6}\s+/gm, ""), max);
