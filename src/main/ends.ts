import { randomBytes } from "node:crypto";
import { alongText, END_ROOM, ENDS_AT_ONCE, ENDS_MARK, endName, waitingIn, wakeText, WOKEN_MAX, type End, type EndLine } from "../shared/ends.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { sameWords, type Message } from "../shared/journal.ts";
import { remembered } from "../shared/remembered.ts";
import { comesBack } from "../shared/status.ts";
import { isWithin } from "../shared/tree.ts";
import { itemAt } from "../shared/turns.ts";
import type { ChatItem } from "../shared/transcript.ts";
import type { Awaited, BackgroundTask, OwedWork, Report, Session, ToldReport, WorkRef } from "../shared/types.ts";
import { isRefusedAt } from "../shared/usage-limit.ts";
import { leadOf, workTakerOf } from "../shared/whose.ts";
import { createGivenWork, firstWords, nameOfWork, type Whose } from "./given-work.ts";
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
  /** The usage limit broke off its last turn, and it goes on with that by itself: it is still at it. */
  isWaitingForLimit(session: Session): boolean;
  /** The whole conversation of a session. */
  itemsOf(session: string): readonly ChatItem[];
  send(session: string, text: string): void;
  /** The end will be told by the one who gave the work: it is nothing for the person to read by itself. */
  onHandled(session: string): void;
  now(): Date;
  readonly gatherMs?: number;
};

/** What went with a session's process, where its row does not say it any more. */
export type Went = {
  /** What it had running. */
  readonly background?: readonly BackgroundTask[];
  /** It starts again at once: the ids of the messages that go to the next process. */
  readonly keeps?: readonly string[];
  readonly isDeleted?: boolean;
};

const isBusy = (s: Session): boolean => s.status === "working" || s.status === "starting" || s.status === "needs-you";

export const createEnds = (deps: EndsDeps) => {
  const { journal } = deps;
  const gather = deps.gatherMs ?? GATHER_MS;
  const timers = new Map<string, NodeJS.Timeout>();
  /** What each session was sent a message about that its harness has not taken yet: not told, but on its way. */
  const telling = new Map<string, readonly { readonly text: string; readonly ends: readonly string[] }[]>();
  /** What each session was told, in the turn it is on, of ended work it had given. */
  const toldInTurn = new Map<string, readonly End[]>();

  /** While something is worked out for all the sessions at once: they are asked for at every message, and do not change meanwhile. */
  let listForAll: readonly Session[] | null = null;
  const list = (): readonly Session[] => listForAll ?? deps.list();
  const forAll = <T>(workOut: () => T): T => {
    listForAll = deps.list();
    try {
      return workOut();
    } finally {
      listForAll = null;
    }
  };

  const sessionOf = (id: string | undefined): Session | undefined => (id ? list().find(s => s.id === id) : undefined);

  const given = createGivenWork({ journal, list, isDeleted: deps.isDeleted, itemsOf: deps.itemsOf });

  /** What was sent to it after the last message the harness took: not taken up yet. An end that names one was told already. */
  const untaken = (id: string): readonly Message[] => {
    const { messages, ends } = journal.of(id);
    const after = messages.reduce((last, m, i) => (m.uuid ? i : last), -1) + 1;
    return messages.slice(after).filter(m => m.by !== "mag" && !m.dropped && !given.isReport(m) && !ends.some(e => e.message === m.id));
  };

  /**
   * The one that gave the work, also when it is not in the list at the moment; nobody when the person deleted it. The one
   * that began the session also hears, without being woken, of what the person asks for there later. Either may have been
   * taken over by another one.
   */
  const receiverOf = (session: Session, work: Message | null): string | null => {
    const to = work ? given.giverOf(work) : leadOf(session, list());
    return to && to !== session.id && (sessionOf(to) || !deps.isDeleted(to)) ? to : null;
  };

  /**
   * Whether the turn a session is on may still belong to this end: until it is known to be for another piece of given
   * work. What the person says there now may change what the end said.
   */
  const mayGoOn = (session: Session, end: End): boolean => {
    const isWaiting = deps.isWaitingForLimit(session);
    if (!isBusy(session) && !isWaiting) return false;
    if (!end.wake) return !isWaiting;
    const { works, isPersons } = given.ofTurn(session.id);
    // A limit can last for days: only what is said of the very work it goes on with waits for that.
    if (isWaiting) return works.some(m => m.id === end.message);
    return isPersons || works.length === 0 || works.some(m => m.id === end.message);
  };

  /** The ends this session was not told yet, but for those that may not be the last word: they are told when that turn is over. */
  const waitingFor = (to: string): readonly End[] => untoldTo(to).filter((end) => {
    const session = sessionOf(end.session);
    return !session || end.book !== end.session || !mayGoOn(session, end);
  });

  /** Who has to hear of an end now. The `to` written on it is who had to then: it may have been taken over since, and the one that took it over deleted. */
  const hearsOf = (end: End, all: readonly Session[]): string => {
    const session = all.find(s => s.id === end.session);
    // The person's own turn; one that wakes and names no work is of a mag up to 0.4.
    if (!end.message) return (!end.wake && session && leadOf(session, all)) || end.to;
    const taker = workTakerOf({ session: end.session, message: end.message }, all);
    if (taker || !deps.isDeleted(end.to)) return taker ?? end.to;
    const work = journal.of(end.session).messages.find(m => m.id === end.message);
    return (work && given.giverOf(work)) ?? end.to;
  };

  /** The ends a session has to hear of, or did. One that was told to the one before it, or with a later one, is told. */
  const endsFor = (to: string): readonly End[] => {
    const all = list();
    const known = journal.ends();
    const own = known.filter(e => hearsOf(e, all) === to);
    const waited = new Set([...new Set(own.map(e => e.to))].flatMap(first => waitingIn(known.filter(e => e.to === first))));
    return own.filter(e => e.given || waited.has(e));
  };

  const untoldTo = (to: string): readonly End[] => {
    const onTheirWay = new Set(telling.get(to)?.flatMap(t => t.ends));
    // What a deleted session had not told went over; its own journal only waits for the Trash, and takes no line any more.
    const isLeftover = (e: End): boolean => e.book === e.session && !sessionOf(e.session) && deps.isDeleted(e.session);
    return waitingIn(endsFor(to).filter(e => !isLeftover(e)))
      .filter((end) => {
        const session = sessionOf(end.session);
        const isGone = end.book !== end.session || !session;
        return !onTheirWay.has(endName(end)) && (!isGone || end.name !== undefined);
      })
      .sort((a, b) => a.at.localeCompare(b.at));
  };

  /** As many as can be told at once: first those of work that was given. */
  const some = (ends: readonly End[], count: number): readonly End[] => {
    const chosen = new Set([...ends].sort((a, b) => Number(b.wake) - Number(a.wake)).slice(0, Math.max(0, count)));
    return ends.filter(e => chosen.has(e));
  };

  /** Written down in each journal that has them: of a session that is deleted meanwhile, that is another one. */
  const give = (names: readonly string[], to: string, beside = "") => {
    const told = journal.ends().filter(e => names.includes(endName(e)) && !e.given);
    for (const book of new Set(told.map(e => e.book))) {
      journal.append(book, { k: "given", ids: told.filter(e => e.book === book).map(e => e.id), at: deps.now().toISOString(), to, ...(beside && { with: beside }) });
    }
  };

  /** The message that gave the work an end answers. None for the person's own turn, for an end of an older mag, and once its session was deleted. */
  const workOf = (end: End): Message | undefined => (end.message ? journal.of(end.session).messages.find(m => m.id === end.message) : undefined);
  /** Its first words; "" when there is none. */
  const askedOf = (end: End): string => {
    const work = workOf(end);
    return end.asked ?? (work ? firstWords(work) : "");
  };

  const asLines = (ends: readonly End[], to: Session): readonly EndLine[] =>
    ends.flatMap((end) => {
      const session = sessionOf(end.session);
      const topic = session?.topic ?? end.topic ?? to.topic;
      return [{ end, name: session?.name ?? end.name ?? "", place: topic === to.topic ? "" : deps.titleOf(topic), asked: askedOf(end) }];
    });

  /** How many turns only mag began since someone last wrote there. */
  const wakesInRow = (id: string): number => {
    const messages = journal.of(id).messages;
    const last = messages.reduce((at, m, i) => (m.by === "mag" ? at : i), -1);
    return messages.length - 1 - last;
  };

  /** Whether it can still be begun by mag at all: not when the person closed it, nor when it went on by itself for too long. */
  const listens = (to: Session | undefined): to is Session => to !== undefined && !to.hidden && wakesInRow(to.id) < WAKES_MAX;
  /** One the usage limit stopped would only be refused: what ended comes along with its next step. */
  const mayWake = (to: Session | undefined): to is Session =>
    listens(to) && !isBusy(to) && !deps.isWaitingForLimit(to) && !isRefusedAt(to, deps.now().getTime());
  /** Whoever said that it does not go on after the limit meant what had ended until then too: that comes with their message, or with a later end. */
  const wakes = (to: Session, end: End): boolean => end.wake && !(to.leftAtLimit === "stopped" && isRefusedAt(to, Date.parse(end.at)));

  /** Something changed at this session, or for it: when it is idle and work it gave has ended, it is woken a little later. */
  const look = (id: string) => {
    const idle = sessionOf(id);
    if (timers.has(id) || !mayWake(idle) || !waitingFor(id).some(e => wakes(idle, e))) return;
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        const to = sessionOf(id);
        const waiting = waitingFor(id);
        if (!mayWake(to) || !waiting.some(e => wakes(to, e))) return;
        const ends = some(waiting, ENDS_AT_ONCE);
        // Written down as told once the harness took it: it may not start, and then nobody was told.
        const text = wakeText(asLines(ends, to));
        deps.send(id, text);
        // After it: a process that ends to be started with this message takes along what the one before was on its way to hear.
        telling.set(id, [...(telling.get(id) ?? []), { text: sameWords(text), ends: ends.map(endName) }]);
      }, gather),
    );
  };

  /** The same for those that have still to hear of something this session did. */
  const lookAbove = (id: string) => {
    const all = list();
    for (const to of new Set(journal.of(id).ends.filter(e => !e.given).map(e => hearsOf(e, all)))) look(to);
  };

  /** One that no end in this journal has: `given` names them there by the id alone. */
  const newId = (book: string): string => {
    const id = `e${randomBytes(3).toString("hex")}`;
    return journal.of(book).ends.some(e => e.id === id) ? newId(book) : id;
  };

  type NoteMore = {
    readonly quiet?: boolean;
    readonly isGoing?: boolean;
    /** It was reported before, so nobody waits for it now. */
    readonly isReported?: boolean;
    readonly still?: string;
    /** The person began the turn: what it ended with is theirs to read, whoever else is told. */
    readonly isPersons?: boolean;
  };
  /**
   * Writes down that a turn came to its end; `work`: the given work it was for, null for the person's own. `quiet`:
   * somebody stopped it by hand. Whoever gave the work hears of it with their next step, unless that is waited for too.
   */
  const note = (session: Session, work: Message | null, text: string, failed: boolean, { quiet = false, isReported = false, isGoing = false, still = "", isPersons = false }: NoteMore = {}) => {
    const to = receiverOf(session, work);
    if (!to || (quiet && !work)) return;
    const wake = work !== null && !isReported && (!quiet || given.unfinished(to).length > 0);
    // What is written down of a deleted session goes with it, so this stands with the one it is for.
    journal.append(isGoing ? to : session.id, {
      ...(isGoing && { of: session.id }),
      k: "ended",
      id: newId(isGoing ? to : session.id),
      at: deps.now().toISOString(),
      to,
      wake,
      failed,
      text: text.slice(0, TEXT_MAX),
      ...(still && { still }),
      ...(work && { message: work.id }),
      ...(work && isGoing && { asked: firstWords(work) }),
      name: session.name,
      topic: session.topic,
    });
    if (wake && !isPersons && listens(sessionOf(to))) deps.onHandled(session.id);
    look(to);
  };

  const lastItem = (id: string): Extract<ChatItem, { readonly kind: "assistant" | "user" | "tool" }> | undefined =>
    deps.itemsOf(id).filter(i => i.kind === "assistant" || i.kind === "user" || i.kind === "tool").at(-1);

  /** Whether the end of its last turn is written down, told or not. */
  const isKnown = (id: string): boolean => {
    const last = lastItem(id);
    return last !== undefined && journal.of(id).ends.some(e => e.session === id && e.at >= itemAt(last));
  };

  /** Whether the giver has still to hear that this work is done; `still`: what is left running now. What it heard already with the same left is no news. */
  const isAwaited = (id: string, work: Message, still: string): boolean =>
    given.unfinished(id).some(m => m.id === work.id) || (given.promised(id).some(m => m.id === work.id) && lastStill(id, work) !== still);

  type Cut = { readonly work: Message | null; readonly still: string; readonly isReported?: true };

  /**
   * What ends with a session's process, whatever the session was at: the turn it was on, and work that waited for
   * something to come back, which nothing brings back now. Of work that was reported with only a command or a timer left it
   * is said beside that. Nothing when nobody is owed anything. This alone decides it: who calls says only what went.
   */
  const cutOff = (session: Session, status: Session["status"], { background = session.background ?? [], keeps, isDeleted = false }: Went = {}): readonly Cut[] => {
    const { id } = session;
    const isWaiting = deps.isWaitingForLimit(session);
    const isAtWork = isBusy({ ...session, status }) || (isDeleted && isWaiting);
    // When the limit is over, another process goes on with it.
    const goesOnLater = isWaiting && !isDeleted ? given.ofTurn(id).works : [];
    const queued = untaken(id).filter(m => !keeps?.includes(m.id));
    const isStopped = (work: Message): boolean => journal.of(id).ends.filter(e => e.message === work.id).at(-1)?.wake === false;
    // One that only starts may have been opened to look at, or not have got its message yet.
    const isOver = !isAtWork || status === "starting" || (isKnown(id) && !given.isInTurn(id));
    const turn = isOver ? [] : closeTurn(id).works;
    // Work that waits only for a session below still comes back to one that is idle, or starts again.
    const endsAll = isDeleted || (isAtWork && !keeps);
    const isLost = (work: Message): boolean => endsAll || comesBack(given.left({ ...session, background }, work));
    const waited = [...given.unfinished(id).filter(m => !isStopped(m) && !goesOnLater.some(l => l.id === m.id) && isLost(m)), ...queued.filter(given.isWork)];
    const cut = [...turn, ...waited.filter(m => !turn.some(t => t.id === m.id))];
    // The harness sets the timers that repeat again. What a session below left running goes on.
    const timers = keeps ? background.filter(t => t.repeats) : [];
    const stillFor = (work: Message): string => stillOf(session, work, given.left({ ...session, background: timers }, work));
    const reported = given.promised(id).filter(m => !cut.some(c => c.id === m.id) && lastStill(id, m) !== stillFor(m));
    const all = [...cut.map(work => ({ work })), ...reported.map(work => ({ work, isReported: true as const }))]
      .map(one => ({ ...one, still: keeps ? stillFor(one.work) : "" }));
    if (all.length > 0) return all;
    return isAtWork && (status !== "starting" || queued.length > 0) ? [{ work: null, still: "" }] : [];
  };
  const lastStill = (id: string, work: Message): string => journal.of(id).ends.filter(e => e.message === work.id).at(-1)?.still ?? "";

  /** The turn that is over, and whose it was: also that of the work it was told of ended parts of, for nothing else brings it back to that. */
  const closeTurn = (id: string, moment?: string): Whose => {
    const turn = given.ofTurn(id, moment);
    const told = given.worksOf(id, toldInTurn.get(id) ?? []);
    toldInTurn.delete(id);
    given.over(id);
    return { ...turn, works: [...turn.works, ...told.filter(m => !turn.works.some(w => w.id === m.id))] };
  };

  const goesOn = (session: Session): boolean => isBusy(session) || deps.isWaitingForLimit(session) || comesBack(session.background ?? []);

  /**
   * Who waits for whom, as it is now. A question goes from a session to the parts it gave, to what those that have them
   * gave in turn, and so on: each session and each piece is worked out once, however many of them lead to it. Whoever
   * writes something down asks anew after that.
   */
  const lookAround = () => {
    const all = list();
    const { ofTurn, isPartFor, left } = given.look();
    const untold = remembered((id: string) => untoldTo(id).filter(e => e.wake));
    const giversOf = remembered((id: string) => new Set(journal.of(id).messages.filter(given.isWork).map(given.giverOf)));

    /** What a session was given: what it is at `now`, what is not done and may bring it back `later`, and what waits there to be taken up. */
    const workIn = remembered((s: Session) => {
      const isToBegin = s.status === "starting" && !given.isInTurn(s.id);
      const now = (isBusy(s) && !isToBegin) || deps.isWaitingForLimit(s) ? ofTurn(s.id).works : [];
      const isElse = (m: Message): boolean => !now.some(n => n.id === m.id);
      return { isToBegin, now, later: given.unfinished(s.id).filter(isElse), queued: goesOn(s) ? untaken(s.id).filter(given.isWork).filter(isElse) : [] };
    }, s => s.id);
    const isBroughtBack = remembered(({ s, work }: { readonly s: Session; readonly work: Message }) => workIn(s).isToBegin || comesBack(left(s, work)), ({ work }) => nameOfWork(work));

    /** `seen`: the work this question came to before. It says nothing new, and in a ring it would wait for itself. */
    const goesOnWith = (s: Session, work: Message, seen: Set<string>): boolean => {
      if (seen.has(nameOfWork(work))) return false;
      seen.add(nameOfWork(work));
      return isBroughtBack({ s, work }) || stillWaits(s.id, work, seen);
    };

    /** What a session was given that is not done, of the work that `isAsked`: it is at it now, or something brings it back to it by itself. */
    const outIn = (s: Session, isAsked: (m: Message) => boolean = () => true, seen?: Set<string>): readonly Message[] => {
      const { now, later, queued } = workIn(s);
      return [...now.filter(isAsked), ...later.filter(m => isAsked(m) && goesOnWith(s, m, seen ?? new Set())), ...queued.filter(isAsked)];
    };

    /** It waits for a part of this work that it gave to another session: its turn is over, its work is not. */
    const stillWaits = (id: string, work: Message | null, seen = new Set<string>()): boolean =>
      untold(id).some(e => isPartFor(id, given.partOfEnd(id, e), work))
      || all.some(s => s.id !== id && giversOf(s.id).has(id) && outIn(s, m => given.giverOf(m) === id && isPartFor(id, m, work), seen).length > 0);

    return { giversOf, outIn, stillWaits };
  };

  const stillWaits = (id: string, work: Message | null): boolean => lookAround().stillWaits(id, work);

  /** What will be told of again: what the session left running itself, and a session it gave a part to that left something. */
  const stillOf = (session: Session, work: Message | null, left: readonly BackgroundTask[]): string => {
    const { isPartFor } = given.look();
    const below = list().filter(s => (s.background ?? []).length > 0 && given.promised(s.id).some(m => given.giverOf(m) === session.id && isPartFor(session.id, m, work)));
    return [...left.map(t => t.label), ...below.map(s => s.name)].map(label => label.replace(/"/g, "'")).join(", ").slice(0, STILL_MAX);
  };

  /** Who hears of this work once the session that took it over is deleted; nobody for work it gave itself, nor when that one is gone. */
  const heirOf = (work: Message, taker: string): string | undefined => {
    if (work.from === undefined || work.from === taker) return undefined;
    const heir = workTakerOf({ session: work.session, message: work.id }, list().filter(s => s.id !== taker)) ?? work.from;
    return sessionOf(heir) ? heir : undefined;
  };

  /** The sessions that wait for work they gave, and what for. */
  const waits = (): ReadonlyMap<string, readonly Awaited[]> => forAll(() => {
    const all = new Map<string, readonly Awaited[]>();
    const { outIn } = lookAround();
    for (const s of list()) {
      const works = outIn(s);
      for (const giver of new Set(works.flatMap(m => given.giverOf(m) ?? []))) {
        const backTo = works.filter(m => given.giverOf(m) === giver).flatMap(m => heirOf(m, giver) ?? [])[0];
        all.set(giver, [...(all.get(giver) ?? []), { id: s.id, name: s.name, ...(backTo && { backTo }) }]);
      }
    }
    return all;
  });

  /** The sessions each one gave work to, whatever came of it. */
  const gaveTo = (): ReadonlyMap<string, readonly string[]> => forAll(() => {
    const all = new Map<string, readonly string[]>();
    const { giversOf } = lookAround();
    for (const { id } of list()) {
      for (const giver of giversOf(id)) if (giver) all.set(giver, [...(all.get(giver) ?? []), id]);
    }
    return all;
  });

  /** The report a session was started from. What comes of that work after it is told as ever. */
  const reportAtStart = ({ tookWork = [] }: Pick<Session, "tookWork">): End | undefined => {
    const work = tookWork.find(w => w.report);
    return work && journal.ends().find(e => e.id === work.report && isEndOf(e, work));
  };
  const isEndOf = (end: End, work: WorkRef): boolean => end.session === work.session && end.message === work.message;

  /** The answer the end was written from: the one with its words, for two may be of the same moment; else the last one before it. */
  const answerAt = (end: End): string => {
    const before = deps.itemsOf(end.session).filter(i => i.kind === "assistant").filter(i => i.at <= end.at);
    return (before.filter(i => i.text.slice(0, TEXT_MAX) === end.text).at(-1) ?? before.at(-1))?.id ?? "";
  };

  return {
    look,
    waits,
    gaveTo,

    /** What a session gave to others: what is owed to it still, and the reports it was told, the newest first. */
    handedOut(id: string): { readonly work: readonly OwedWork[]; readonly reports: readonly ToldReport[] } {
      const isSame = (a: End, b: End): boolean => a.session === b.session && a.message === b.message;
      const isIn = (list: readonly OwedWork[], work: WorkRef): boolean => list.some(w => w.session === work.session && w.message === work.message);
      const givenOut = (state: OwedWork["state"], of: (session: string) => readonly Message[]): readonly OwedWork[] =>
        list().filter(s => s.id !== id).flatMap(s =>
          of(s.id).filter(m => given.giverOf(m) === id).map((m): OwedWork => ({ session: s.id, message: m.id, name: s.name, topic: s.topic, asked: firstWords(m), at: m.at, state })));
      const unfinished = givenOut("open", own => [...given.unfinished(own), ...untaken(own).filter(given.isWork)]);
      const waiting = untoldTo(id).flatMap((e): readonly OwedWork[] => {
        if (!e.wake || !e.message || isIn(unfinished, { session: e.session, message: e.message })) return [];
        const from = sessionOf(e.session);
        return [{ session: e.session, message: e.message, name: from?.name ?? e.name ?? "", topic: from?.topic ?? e.topic ?? "", asked: askedOf(e), at: workOf(e)?.at ?? e.at, state: "waits" }];
      });
      const more = givenOut("more", given.promised).filter(w => !isIn([...unfinished, ...waiting], w));
      const told = endsFor(id).filter(e => e.wake && e.message && e.given);
      const last = told.filter((e, i) => !told.slice(i + 1).some(later => isSame(e, later)));
      return {
        work: [...unfinished, ...waiting, ...more].sort((a, b) => b.at.localeCompare(a.at)),
        reports: last.sort((a, b) => b.at.localeCompare(a.at)).map((e): ToldReport => {
          const from = sessionOf(e.session);
          return { id: endName(e), session: from?.id ?? "", item: from ? answerAt(e) : "", name: from?.name ?? e.name ?? "", asked: askedOf(e), said: e.text, at: e.at };
        }),
      };
    },

    /**
     * A report nobody was told, with the session it is for; null when it was, by itself or with a later one, or stands
     * no more. One that has a later one behind it is still the one the person picked.
     */
    waitingReport(report: string): { readonly end: End; readonly to: string } | null {
      const known = journal.ends();
      const at = known.findIndex(e => endName(e) === report);
      const end = known[at];
      if (!end?.wake || !end.message || known.slice(at).some(e => e.given && e.session === end.session && e.message === end.message)) return null;
      return { end, to: hearsOf(end, list()) };
    },

    /** The person needs no word of this report: it counts as told. */
    dismiss(report: string) {
      give([report], "");
    },

    askedOf,
    answerAt,

    /** The reports that wait for sessions of the topic, or of one under it, that the person closed: nothing wakes those. Those of an older mag name no work, and stay as they were. */
    reports(topic: string): readonly Report[] {
      const closed = list().filter(s => s.hidden && isWithin(topic, s.topic));
      const all = list();
      const untold = new Set(journal.ends().filter(e => !e.given && e.wake && e.message).map(e => hearsOf(e, all)));
      return closed.filter(to => untold.has(to.id)).flatMap(to =>
        waitingFor(to.id).filter(e => e.wake && e.message).map((end): Report => {
          const from = sessionOf(end.session);
          return { id: endName(end), session: from?.id ?? "", item: from ? answerAt(end) : "", name: from?.name ?? end.name ?? "", to: to.id, toName: to.name, topic: to.topic, asked: askedOf(end), said: end.text, at: end.at };
        }));
    },

    reportAtStart,

    /** What the session took over counts from now on: the report it began with is told, and it hears of the rest. */
    tookOver(id: string) {
      const session = sessionOf(id);
      const report = session && reportAtStart(session);
      // It stood at the start of the conversation, beside the message that began it.
      if (report) give([endName(report)], id, journal.of(id).messages.find(m => m.by === "owner" && m.uuid !== undefined)?.id);
      look(id);
    },

    /** The harness says that a turn begins, and with what. */
    began(id: string, prompt: string) {
      given.began(id, prompt);
      // It may be at another piece of work now, and what it did before that was held until this was known.
      lookAbove(id);
    },

    /** Its process runs: it hears of what came while it was closed or started, and nothing of its own is held for that any more. */
    started(id: string) {
      look(id);
      lookAbove(id);
    },

    /** The harness took a message: when it was mag's about ended work, that work is told now. */
    taken(id: string, prompt: string) {
      const words = sameWords(prompt);
      const sent = telling.get(id) ?? [];
      const same = sent.filter(t => words.includes(t.text));
      // The harness may keep a long one a little differently.
      const got = same.length === 0 && prompt.includes(ENDS_MARK) ? sent.slice(0, 1) : same;
      const wakes = journal.of(id).messages.filter(m => m.by === "mag");
      for (const one of got) give(one.ends, id, wakes.filter(m => sameWords(m.text) === one.text).at(-1)?.id);
      telling.set(id, sent.filter(t => !got.includes(t)));
    },

    /** The session's process is gone: what it had not taken is not told, and comes with the next message. */
    lost(id: string) {
      telling.delete(id);
      toldInTurn.delete(id);
    },

    /**
     * A turn ended. For each piece of work it answered that is written down, unless something brings the session back to it
     * soon. `moment`: it is told only now of a turn that ended then, and what was written of its work since stands.
     */
    ended(id: string, text: string, failed: boolean, moment?: string) {
      const session = sessionOf(id);
      if (!session) return;
      const { works, isPersons } = closeTurn(id, moment);
      const isWritten = (work: Message): boolean => moment !== undefined && journal.of(id).ends.some(e => e.session === id && e.message === work.id && e.at >= moment);
      for (const work of works.length > 0 ? works : [null]) {
        if (work && isWritten(work)) continue;
        const left = given.left(session, work);
        if (comesBack(left)) {
          // Halfway: whoever gave the work tells of it in the end. What the person asked meanwhile is theirs to read.
          if (work && !isPersons && listens(sessionOf(receiverOf(session, work) ?? undefined))) deps.onHandled(id);
          continue;
        }
        if (!failed && stillWaits(id, work)) continue;
        const hasNews = failed || !isNothingNeeded(text);
        // It has nothing to tell the person, but somebody waits for what it was doing.
        const still = stillOf(session, work, left);
        if (!hasNews && !(work && isAwaited(id, work, still))) continue;
        note(session, work, hasNews || !work ? text : given.lastSaid(id, work), failed, { still, isPersons });
      }
    },

    /** Its process ended by itself. */
    died(id: string, status: Session["status"], went?: Went) {
      const session = sessionOf(id);
      if (!session) return;
      const cut = cutOff(session, status, went);
      given.over(id);
      for (const { work, isReported } of cut) note(session, work, "Its process ended before it was done. A message to it starts it again where it was.", true, { isReported });
    },

    /** The person interrupted its turn. What waits there to be taken up goes in after that. */
    interrupted(id: string) {
      const session = sessionOf(id);
      if (!session) return;
      const { works } = closeTurn(id);
      for (const work of works) note(session, work, "It was interrupted.", true, { quiet: true, still: stillOf(session, work, given.left(session, work)) });
    },

    /** Someone ended its process by hand: closed it, did not let it go on, or had it start again. */
    stopped(id: string, how: string, status: Session["status"], went?: Went) {
      const session = sessionOf(id);
      if (!session) return;
      const cut = cutOff(session, status, went);
      given.over(id);
      for (const { work, isReported, still } of cut) note(session, work, how, true, { quiet: true, isReported, still });
    },

    /** It is about to be deleted: who waits for it is told what it said last, or that nothing more comes. */
    removed(id: string, status: Session["status"], went?: Went) {
      const session = sessionOf(id);
      if (!session) return;
      const own = journal.of(id).ends.filter(e => e.session === id);
      const all = list();
      const givers = [...new Set(own.map(e => hearsOf(e, all)))].filter(to => sessionOf(to) || !deps.isDeleted(to));
      for (const { to, end } of givers.flatMap(to => waitingIn(endsFor(to).filter(e => own.includes(e))).map(end => ({ to, end })))) {
        const { session: _session, book: _book, given: _given, ...line } = end;
        const free = journal.of(to).ends.some(e => e.id === line.id) ? newId(to) : line.id;
        journal.append(to, { k: "ended", ...line, id: free, to, ...(end.message && { asked: askedOf(end) }), name: session.name, topic: session.topic, of: id });
      }
      for (const { work, isReported } of cutOff(session, status, { ...went, isDeleted: true })) note(session, work, "It was deleted before it was done.", true, { quiet: true, isReported, isGoing: true });
      for (const to of givers) look(to);
    },

    /** What a session that does something now is told along with it; "" for nothing. `beside`: the id of the message or the call it does it with. */
    along(id: string, room: number, beside: string): string {
      const to = sessionOf(id);
      // What there is no room for comes with the next step.
      const ends = to ? some(waitingFor(id), Math.min(ENDS_AT_ONCE, Math.floor(room / END_ROOM))) : [];
      if (!to || ends.length === 0) return "";
      give(ends.map(endName), id, beside);
      toldInTurn.set(id, [...(toldInTurn.get(id) ?? []), ...ends.filter(e => e.wake)]);
      return alongText(asLines(ends, to), room);
    },

    /**
     * Finds the ends nobody wrote down, because mag was closed or crashed. Only for work an agent gave: the person knows
     * where they left theirs.
     */
    rebuild() {
      const last = list()
        .filter(session => !isBusy(session) && !deps.isWaitingForLimit(session) && !session.hidden && !isKnown(session.id))
        .flatMap(session => given.ofTurn(session.id).works.filter(work => work.from && !work.sorted).map(work => ({ session, work })))
        // What was given last comes first: whoever gave it may have been waiting for it in turn.
        .sort((a, b) => b.work.at.localeCompare(a.work.at));
      for (const { session, work } of last) {
        const end = lastItem(session.id);
        if (!end || itemAt(end) < work.at) continue;
        if (end.kind !== "assistant") note(session, work, "It was cut off in the middle of its work when mag closed. A message to it goes on from there.", true);
        else if (!isNothingNeeded(end.text) && !stillWaits(session.id, work)) note(session, work, end.text, false, { still: stillOf(session, work, []) });
      }
      for (const session of list()) look(session.id);
    },

    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
};
