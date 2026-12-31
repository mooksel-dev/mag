import { goOnText, isAfterLimit, isRefusedAt, limitOverText, whyNotAnyMore, type GoesOn, type LeftAtLimit, type LeftToPerson } from "../shared/process-end.ts";
import type { ChatItem } from "../shared/transcript.ts";
import type { Session } from "../shared/types.ts";
import { opens } from "./given-work.ts";
import type { MemoryHub } from "./memory.ts";
import type { Sessions } from "./sessions.ts";

// Has sessions that were cut off go on: those that mag cut off as it was closed, by themselves once it is open again,
// and those whose turn the usage limit broke off, by themselves once that is over, each once and one after the other;
// and any other when the person says so. What mag still held for a session goes in behind that. A message that was handed
// to Claude and never confirmed goes in a second time only when the person says so.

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

/** Between two sessions: each is a process that starts, reads its whole conversation and sends it. */
const GAP_MS = 1500;

type GoOnDeps = {
  readonly sessions: Pick<Sessions, "list" | "running" | "quietSince" | "open" | "toGoOn" | "haveItGoOn" | "couldNotGoOn" | "goOnAfterLimit" | "goesOnNoMore" | "sendAgain">;
  readonly memory: Pick<MemoryHub, "untaken" | "unsent" | "hasBegun" | "waits" | "died" | "journal" | "wroteOn" | "refusedAt" | "ends">;
  /** Whether no other mag has the workspace open now. */
  isAlone(): boolean;
  now?(): Date;
  /** An error of one session, which must not hold up the others. */
  failed(error: unknown): void;
  readonly gapMs?: number;
};

export type GoOn = ReturnType<typeof createGoOn>;

export const createGoOn = (deps: GoOnDeps) => {
  const { sessions, memory } = deps;
  const now = deps.now ?? (() => new Date());
  let timer: NodeJS.Timeout | null = null;
  let queue: readonly string[] = [];
  let hasBegun = false;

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

  const isCutOff = (id: string): boolean => sessions.toGoOn().some(s => s.id === id);
  /** The usage limit would refuse what mag has to say to it, and nobody else said anything. */
  const isRefused = (id: string): boolean => {
    const session = sessions.list().find(s => s.id === id);
    return session?.ended !== undefined && isRefusedAt(session, now().getTime()) && memory.untaken(id).length === 0 && goOnText(session.ended, { gaveWork: false }) !== "";
  };
  const goOnFromCut = (id: string) => {
    // There is nothing else in that turn to go on with.
    if (isUnclear(id) && !memory.hasBegun(id)) leave(id, "unclear");
    else if (isRefused(id)) leave(id, "limit");
    else haveItGoOn(id);
  };

  /** Whether the limit is over for it, or something else is by its row: another model, a turn an older mag ran, which passes the wait over. */
  const isDue = (s: Session): boolean =>
    s.goesOn !== undefined && (Date.parse(s.goesOn.at) <= now().getTime() || !s.failed || s.hidden === true || whyNotAnyMore(s) !== null);
  /** Its process runs here, sits at its prompt, and nothing is on its way there; or it has none, and no other mag can have it. */
  const isFree = (s: Session): boolean => {
    if (sessions.running(s.id)) return sessions.quietSince(s.id) !== "";
    return (s.status === "closed" || s.status === "your-turn") && deps.isAlone();
  };

  /**
   * Its process is started first and told in a later look: only then it is known what it runs with, for what was switched
   * outside mag shows on its terminal.
   */
  const goOnFromLimit = (id: string) => {
    const session = sessions.list().find(s => s.id === id);
    if (!session?.goesOn || !isDue(session) || !isFree(session)) return;
    const why = whyNotAnyMore(session);
    const at = memory.refusedAt(id, session.goesOn.after);
    if (why || !session.failed || session.hidden || !at) return sessions.goesOnNoMore(id, why ?? undefined);
    if (!sessions.running(id)) return void sessions.open(id);
    const unsent = memory.unsent(id);
    sessions.goOnAfterLimit(id, limitOverText(session.ended));
    if (unsent.every(m => m.put?.k === "held")) for (const message of unsent.filter(m => m.at > at)) sessions.sendAgain(id, message);
  };

  const goThrough = () => {
    const [id, ...rest] = queue;
    queue = rest;
    timer = id === undefined ? null : setTimeout(goThrough, deps.gapMs ?? GAP_MS);
    if (id === undefined) return;
    const wasCutOff = isCutOff(id);
    try {
      // The person may have come first.
      if (wasCutOff) goOnFromCut(id);
      else goOnFromLimit(id);
    } catch (error) {
      deps.failed(error);
      if (wasCutOff) leave(id, "failed");
      else sessions.goesOnNoMore(id, "failed");
    }
  };

  const add = (ids: readonly string[]) => {
    queue = [...queue, ...ids.filter(id => !queue.includes(id))];
    if (!timer) goThrough();
  };

  /** The limit is over for one that does not go on by itself: work it gave out that ended meanwhile may wake it now. */
  const isOver = (s: Session): boolean => s.refusedUntil !== undefined && s.leftAtLimit !== undefined && !isRefusedAt(s, now().getTime());

  const tick = () => {
    if (!hasBegun) return;
    const free = sessions.list().filter(s => (isDue(s) || isOver(s)) && isFree(s));
    add(free.filter(isDue).map(s => s.id));
    for (const { id } of free.filter(isOver)) memory.ends.look(id);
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
    /** Once the environment sessions start with is known. */
    start() {
      hasBegun = true;
      add(sessions.toGoOn().map(s => s.id));
      tick();
    },
    /** Those whose usage limit is over by now, also when mag was closed or the computer slept meanwhile. */
    tick,
    dispose() {
      hasBegun = false;
      queue = [];
      if (timer) clearTimeout(timer);
    },
  };
};
