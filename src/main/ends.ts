import { randomBytes } from "node:crypto";
import { alongText, END_ROOM, ENDS_AT_ONCE, isWake, wakeText, WOKEN_MAX, type End, type EndLine } from "../shared/ends.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import type { Message } from "../shared/journal.ts";
import { comesBack } from "../shared/status.ts";
import type { ChatItem } from "../shared/transcript.ts";
import type { Session } from "../shared/types.ts";
import { createGivenWork } from "./given-work.ts";
import type { JournalHub } from "./journal.ts";

// Work that ends has to reach the one who gave it. An end is written down in the journal of the session that ended, and
// stays there until it was told: a session at work gets it with its next step, an idle one is woken, once for all that
// end about the same time. What the person asked for there themself wakes nobody: it comes along with the next message.
// But work that was given stays owed until its end was told, also when the person wrote or answered something meanwhile.
// A session nobody gave work has nobody to tell: its own mark says to the person that it is done.

/** Ends closer together than this wake a session once. */
const GATHER_MS = 20_000;
/** Turns in a row that only ended work began. After that it waits for the person: two sessions must not go on for ever. */
const WAKES_MAX = 25;
const TEXT_MAX = WOKEN_MAX + 1;
const STILL_MAX = 160;

type EndsDeps = {
  readonly journal: JournalHub;
  list(): readonly Session[];
  /** The person deleted it: it is not only missing from the list at the moment. */
  isDeleted(id: string): boolean;
  titleOf(topic: string): string;
  /** The whole conversation of a session. */
  itemsOf(session: string): readonly ChatItem[];
  send(session: string, text: string): void;
  /** The end will be told by the one who gave the work: it is nothing for the person to read by itself. */
  onHandled(session: string): void;
  now(): Date;
  readonly gatherMs?: number;
};

const isBusy = (s: Session): boolean => s.status === "working" || s.status === "starting" || s.status === "needs-you";

export const createEnds = (deps: EndsDeps) => {
  const { journal } = deps;
  const gather = deps.gatherMs ?? GATHER_MS;
  const timers = new Map<string, NodeJS.Timeout>();
  /** What each session was sent a message about that its harness has not taken yet: not told, but on its way. */
  const telling = new Map<string, readonly End[]>();

  const sessionOf = (id: string | undefined): Session | undefined => (id ? deps.list().find(s => s.id === id) : undefined);

  const given = createGivenWork({ journal, sessionOf, isDeleted: deps.isDeleted, itemsOf: deps.itemsOf });

  /** The last word that had the session work, when the harness has not taken it: mag's own messages only pass on what others gave. */
  const untaken = (id: string): Message | undefined => {
    const last = [...journal.of(id).messages].reverse().find(m => m.by !== "mag" && !m.dropped && !given.isReport(m));
    return last?.uuid === undefined ? last : undefined;
  };

  /** What the session was given and is not done, also what still waits to be taken up. */
  const pendingIn = (id: string): readonly Message[] => {
    const waiting = untaken(id);
    return [...given.unfinished(id), ...(waiting && given.isWork(waiting) ? [waiting] : [])];
  };

  /** The one that gave the work. It also hears, without being woken, of what the person asks for in that session later. */
  const receiverOf = (session: Session, work: Message | null): { readonly to: Session; readonly wake: boolean } | null => {
    const to = sessionOf(work?.from) ?? sessionOf(session.by);
    return to && to.id !== session.id ? { to, wake: work !== null } : null;
  };

  /** The ends this session was not told yet: the last one of each, unless that session is at work again. */
  const waitingFor = (to: string): readonly End[] => {
    const last = new Map<string, End>();
    const onTheirWay = new Set(telling.get(to)?.map(e => e.id));
    for (const end of journal.ends()) {
      if (end.to !== to || end.given || onTheirWay.has(end.id)) continue;
      // Of a deleted session there is nothing left to read: each of its ends says what it can.
      const key = end.book === end.session ? end.session : end.id;
      // The one who gave the work waits for it, whatever the session did after that.
      last.set(key, { ...end, wake: end.wake || last.get(key)?.wake === true });
    }
    return [...last.values()]
      .filter((end) => {
        const session = sessionOf(end.session);
        const isDeleted = end.book !== end.session || !session;
        return isDeleted ? end.name !== undefined : !isBusy(session);
      })
      .sort((a, b) => a.at.localeCompare(b.at));
  };

  /** As many as can be told at once: first those of work that was given. */
  const some = (ends: readonly End[], count: number): readonly End[] => {
    const chosen = new Set([...ends].sort((a, b) => Number(b.wake) - Number(a.wake)).slice(0, Math.max(0, count)));
    return ends.filter(e => chosen.has(e));
  };

  const give = (ends: readonly End[]) => {
    const all = journal.ends();
    for (const end of ends) {
      const told = all.filter(e => e.session === end.session && e.to === end.to && !e.given && e.at <= end.at);
      for (const book of new Set(told.map(e => e.book))) {
        journal.append(book, { k: "given", ids: told.filter(e => e.book === book).map(e => e.id), at: deps.now().toISOString() });
      }
    }
  };

  const asLines = (ends: readonly End[], to: Session): readonly EndLine[] =>
    ends.flatMap((end) => {
      const session = sessionOf(end.session);
      const topic = session?.topic ?? end.topic ?? to.topic;
      return [{ end, name: session?.name ?? end.name ?? "", place: topic === to.topic ? "" : deps.titleOf(topic) }];
    });

  /** How many turns only mag began since someone last wrote there. */
  const wakesInRow = (id: string): number => {
    const messages = journal.of(id).messages;
    const last = messages.reduce((at, m, i) => (m.by === "mag" ? at : i), -1);
    return messages.length - 1 - last;
  };

  /** Whether it can still be begun by mag at all: not when the person closed it, nor when it went on by itself for too long. */
  const listens = (to: Session | undefined): to is Session => to !== undefined && !to.hidden && wakesInRow(to.id) < WAKES_MAX;
  const mayWake = (to: Session | undefined): to is Session => listens(to) && !isBusy(to);

  /** Something changed at this session, or for it: when it is idle and work it gave has ended, it is woken a little later. */
  const look = (id: string) => {
    if (timers.has(id) || !mayWake(sessionOf(id)) || !waitingFor(id).some(e => e.wake)) return;
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        const to = sessionOf(id);
        const ends = some(waitingFor(id), ENDS_AT_ONCE);
        if (!mayWake(to) || !ends.some(e => e.wake)) return;
        // Written down as told once the harness took it: it may not start, and then nobody was told.
        telling.set(id, [...(telling.get(id) ?? []), ...ends]);
        deps.send(id, wakeText(asLines(ends, to)));
      }, gather),
    );
  };

  type NoteMore = { readonly quiet?: boolean; readonly isGoing?: boolean };
  /** `quiet`: somebody stopped it by hand. Whoever gave the work hears of it with their next step, unless that is waited for too. */
  const note = (session: Session, work: Message | null, text: string, failed: boolean, { quiet = false, isGoing = false }: NoteMore = {}) => {
    const found = receiverOf(session, work);
    if (!found || (quiet && !found.wake)) return;
    const { to } = found;
    const still = (session.background ?? []).map(t => t.label.replace(/"/g, "'")).join(", ").slice(0, STILL_MAX);
    const wake = found.wake && (!quiet || given.unfinished(to.id).length > 0);
    // What is written down of a deleted session goes with it, so this stands with the one it is for.
    journal.append(isGoing ? to.id : session.id, {
      ...(isGoing && { of: session.id }),
      k: "ended",
      id: `e${randomBytes(3).toString("hex")}`,
      at: deps.now().toISOString(),
      to: to.id,
      wake,
      failed,
      text: text.slice(0, TEXT_MAX),
      ...(!failed && still && { still }),
      name: session.name,
      topic: session.topic,
    });
    if (wake && listens(to)) deps.onHandled(session.id);
    look(to.id);
  };

  /**
   * What a session was at when it was cut off: a piece of given work, null for the person's own, nothing when it was at
   * none. One that only starts may have been opened to look at, or not have got its message yet.
   */
  const wasAt = (id: string, status: Session["status"]): Message | null | undefined => {
    const waiting = untaken(id);
    if (waiting && given.isWork(waiting)) return waiting;
    if (status === "starting") return given.unfinished(id).at(-1) ?? (waiting ? null : undefined);
    return given.ofTurn(id).works.at(-1) ?? null;
  };

  /** It waits for work it gave itself: its turn is over, its work is not. */
  const stillWaits = (id: string): boolean =>
    waitingFor(id).some(e => e.wake)
    || deps.list().some(s => isBusy(s) && pendingIn(s.id).some(m => (m.from ?? s.by) === id));

  /** The sessions that wait for work they gave, and what for. */
  const waits = (): ReadonlyMap<string, readonly { readonly id: string; readonly name: string }[]> => {
    const all = new Map<string, readonly { readonly id: string; readonly name: string }[]>();
    for (const s of deps.list()) {
      const pending = isBusy(s) || comesBack(s.background ?? []) ? pendingIn(s.id) : [];
      for (const giver of new Set(pending.flatMap(m => m.from ?? s.by ?? []))) all.set(giver, [...(all.get(giver) ?? []), { id: s.id, name: s.name }]);
    }
    return all;
  };

  /** The last thing it said that says something. */
  const lastSaid = (id: string): string =>
    deps.itemsOf(id).reduce((said, i) => (i.kind === "assistant" && !isNothingNeeded(i.text) ? i.text : said), "");

  return {
    look,
    waits,

    /**
     * Its turn is over and agents it sent are still at it: whoever gave the work tells of it in the end. What the person
     * asked meanwhile is theirs to read, also while that work is still owed.
     */
    paused(id: string) {
      const session = sessionOf(id);
      if (!session) return;
      const { works, isPersons } = given.ofTurn(id);
      given.over(id);
      if (!isPersons && works.some(work => listens(receiverOf(session, work)?.to))) deps.onHandled(id);
    },

    /** The harness says that a turn begins, and with what. */
    began: given.began,

    /** The harness took a message: when it was mag's about ended work, that work is told now. */
    taken(id: string, prompt: string) {
      if (!isWake(prompt)) return;
      give(telling.get(id) ?? []);
      telling.delete(id);
    },

    /** The session's process is gone: what it had not taken is not told, and comes with the next message. */
    lost(id: string) {
      telling.delete(id);
    },

    /** A turn ended, with nothing left that would bring the session back by itself. */
    ended(id: string, text: string, failed: boolean) {
      const session = sessionOf(id);
      if (!session) return;
      const work = given.ofTurn(id).works.at(-1) ?? null;
      given.over(id);
      if (!failed && stillWaits(id)) return;
      if (failed || !isNothingNeeded(text)) note(session, work, text, failed);
      // It has nothing to tell the person, but somebody waits for what it was doing.
      else if (work) note(session, work, lastSaid(id), false);
    },

    /** Its process ended by itself while it had something to do. */
    died(id: string, status: Session["status"]) {
      const session = sessionOf(id);
      const work = wasAt(id, status);
      given.over(id);
      if (session && work !== undefined) note(session, work, "Its process ended before it was done. A message to it starts it again where it was.", true);
    },

    /** Someone stopped it by hand: interrupted it or closed it. */
    stopped(id: string, how: string, status: Session["status"]) {
      const session = sessionOf(id);
      const work = wasAt(id, status);
      given.over(id);
      if (session && work !== undefined) note(session, work, how, true, { quiet: true });
    },

    /** It is about to be deleted: who waits for it is told what it said last, or that nothing more comes. */
    removed(id: string, status: Session["status"]) {
      const session = sessionOf(id);
      if (!session) return;
      const untold = journal.of(id).ends.filter(e => !e.given && e.session === id);
      for (const { session: _session, book: _book, given: _given, ...end } of untold) {
        journal.append(end.to, { k: "ended", ...end, name: session.name, topic: session.topic, of: id });
      }
      const isAtWork = status === "working" || status === "starting" || status === "needs-you";
      const work = isAtWork ? wasAt(id, status) : undefined;
      if (work !== undefined) note(session, work, "It was deleted before it was done.", true, { quiet: true, isGoing: true });
      for (const to of new Set(untold.map(e => e.to))) look(to);
    },

    /** What a session that does something now is told along with it; "" for nothing. */
    along(id: string, room: number): string {
      const to = sessionOf(id);
      // What there is no room for comes with the next step.
      const ends = to ? some(waitingFor(id), Math.min(ENDS_AT_ONCE, Math.floor(room / END_ROOM))) : [];
      if (!to || ends.length === 0) return "";
      give(ends);
      return alongText(asLines(ends, to), room);
    },

    /**
     * Finds the ends nobody wrote down, because mag was closed or crashed. Only for work an agent gave: the person knows
     * where they left theirs.
     */
    rebuild() {
      const last = deps
        .list()
        .flatMap((session) => {
          const work = isBusy(session) || session.hidden ? undefined : given.ofTurn(session.id).works.at(-1);
          return work?.from && !work.sorted ? [{ session, work }] : [];
        })
        // What was given last comes first: whoever gave it may have been waiting for it in turn.
        .sort((a, b) => b.work.at.localeCompare(a.work.at));
      for (const { session, work } of last) {
        const ends = journal.of(session.id).ends.filter(e => e.session === session.id);
        const items = deps.itemsOf(session.id).filter(i => i.kind === "assistant" || i.kind === "user" || i.kind === "tool");
        const end = items.at(-1);
        if (!end) continue;
        const at = end.kind === "tool" ? end.startedAt : end.at;
        // Told or not, that one is known.
        if (at < work.at || ends.some(e => e.at >= at)) continue;
        if (end.kind === "assistant") {
          if (!isNothingNeeded(end.text) && !stillWaits(session.id)) note(session, work, end.text, false);
        } else note(session, work, "It was cut off in the middle of its work when mag closed. A message to it goes on from there.", true);
      }
      for (const session of deps.list()) look(session.id);
    },

    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
};
