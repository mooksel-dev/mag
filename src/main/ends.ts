import { randomBytes } from "node:crypto";
import { alongText, ASKED_MAX, END_ROOM, ENDS_AT_ONCE, ENDS_MARK, waitingIn, wakeText, WOKEN_MAX, type End, type EndLine } from "../shared/ends.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { sameWords, type Message } from "../shared/journal.ts";
import { comesBack, firstLine } from "../shared/status.ts";
import { itemAt } from "../shared/turns.ts";
import { AGENT_WROTE } from "../shared/tail.ts";
import type { ChatItem } from "../shared/transcript.ts";
import type { BackgroundTask, Report, Session } from "../shared/types.ts";
import { createGivenWork, type Whose } from "./given-work.ts";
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
  const telling = new Map<string, readonly { readonly text: string; readonly ends: readonly string[] }[]>();
  /** The sessions that were told, in the turn they are on, of ended work they had given. */
  const toldInTurn = new Set<string>();

  const sessionOf = (id: string | undefined): Session | undefined => (id ? deps.list().find(s => s.id === id) : undefined);

  const given = createGivenWork({ journal, sessionOf, isDeleted: deps.isDeleted, itemsOf: deps.itemsOf });

  /** What was sent to it after the last message the harness took: not taken up yet. An end that names one was told already. */
  const untaken = (id: string): readonly Message[] => {
    const { messages, ends } = journal.of(id);
    const after = messages.reduce((last, m, i) => (m.uuid ? i : last), -1) + 1;
    return messages.slice(after).filter(m => m.by !== "mag" && !m.dropped && !given.isReport(m) && !ends.some(e => e.message === m.id));
  };

  /** What the session was given and is not done, also what still waits to be taken up. */
  const pendingIn = (id: string): readonly Message[] => [...given.unfinished(id), ...untaken(id).filter(given.isWork)];
  const giverOf = (work: Message, session: Session): string | undefined => work.from ?? session.by;

  /**
   * The one that gave the work, also when it is not in the list at the moment; nobody when the person deleted it. The one
   * that began the session also hears, without being woken, of what the person asks for there later.
   */
  const receiverOf = (session: Session, work: Message | null): string | null => {
    const to = work ? giverOf(work, session) : session.by;
    return to && to !== session.id && (sessionOf(to) || !deps.isDeleted(to)) ? to : null;
  };

  /**
   * Whether the turn a session is on may still belong to this end: until it is known to be for another piece of given
   * work. What the person says there now may change what the end said.
   */
  const mayGoOn = (session: Session, end: End): boolean => {
    if (!isBusy(session)) return false;
    if (!end.wake || end.still) return true;
    const { works, isPersons } = given.ofTurn(session.id);
    return isPersons || works.length === 0 || works.some(m => m.id === end.message);
  };

  /** The ends this session was not told yet, but for those that may not be the last word: they are told when that turn is over. */
  const waitingFor = (to: string): readonly End[] => {
    const onTheirWay = new Set(telling.get(to)?.flatMap(t => t.ends));
    // What a deleted session had not told went over; its own journal only waits for the Trash, and takes no line any more.
    const isLeftover = (e: End): boolean => e.book === e.session && !sessionOf(e.session) && deps.isDeleted(e.session);
    return waitingIn(journal.ends().filter(e => e.to === to && !isLeftover(e)))
      .filter((end) => {
        const session = sessionOf(end.session);
        const isGone = end.book !== end.session || !session;
        return !onTheirWay.has(end.id) && (isGone ? end.name !== undefined : !mayGoOn(session, end));
      })
      .sort((a, b) => a.at.localeCompare(b.at));
  };

  /** As many as can be told at once: first those of work that was given. */
  const some = (ends: readonly End[], count: number): readonly End[] => {
    const chosen = new Set([...ends].sort((a, b) => Number(b.wake) - Number(a.wake)).slice(0, Math.max(0, count)));
    return ends.filter(e => chosen.has(e));
  };

  /** Written down in each journal that has them: of a session that is deleted meanwhile, that is another one. */
  const give = (ids: readonly string[]) => {
    const told = journal.ends().filter(e => ids.includes(e.id) && !e.given);
    for (const book of new Set(told.map(e => e.book))) {
      journal.append(book, { k: "given", ids: told.filter(e => e.book === book).map(e => e.id), at: deps.now().toISOString() });
    }
  };

  const firstWords = (work: Message): string => firstLine(work.text.replace(AGENT_WROTE, ""), ASKED_MAX);

  /** The first words of the work an end answers; "" for the person's own turn, and for an end of an older mag. */
  const askedOf = (end: End): string => {
    const work = end.message ? journal.of(end.session).messages.find(m => m.id === end.message) : undefined;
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
        const text = wakeText(asLines(ends, to));
        telling.set(id, [...(telling.get(id) ?? []), { text: sameWords(text), ends: ends.map(e => e.id) }]);
        deps.send(id, text);
      }, gather),
    );
  };

  /**
   * Whether the session that began this one has still to hear what came of its work there: that ended for good, maybe
   * with a question to the person, who answers it in this session. The first turn after it that ends well tells that.
   */
  const owesAnswer = (session: Session): boolean => {
    const last = journal.of(session.id).ends.filter(e => e.session === session.id && e.to === session.by && e.wake && (e.by === "owner" || (e.message !== undefined && !e.still))).at(-1);
    return last?.message !== undefined;
  };

  type NoteMore = {
    readonly quiet?: boolean;
    readonly isGoing?: boolean;
    readonly still?: string;
    /** The person began the turn: what it ended with is theirs to read, whoever else is told. */
    readonly isPersons?: boolean;
  };
  /**
   * Writes down that a turn came to its end; `work`: the given work it was for, null for the person's own. `quiet`:
   * somebody stopped it by hand. Whoever gave the work hears of it with their next step, unless that is waited for too.
   */
  const note = (session: Session, work: Message | null, text: string, failed: boolean, { quiet = false, isGoing = false, still = "", isPersons = false }: NoteMore = {}) => {
    const to = receiverOf(session, work);
    if (!to || (quiet && !work)) return;
    const wake = work ? !quiet || given.unfinished(to).length > 0 : !failed && owesAnswer(session);
    // What is written down of a deleted session goes with it, so this stands with the one it is for.
    journal.append(isGoing ? to : session.id, {
      ...(isGoing && { of: session.id }),
      k: "ended",
      id: `e${randomBytes(3).toString("hex")}`,
      at: deps.now().toISOString(),
      to,
      wake,
      failed,
      text: text.slice(0, TEXT_MAX),
      ...(still && { still }),
      ...(work ? { message: work.id } : { by: "owner" as const }),
      ...(work && isGoing && { asked: firstWords(work) }),
      name: session.name,
      topic: session.topic,
    });
    if (wake && work && !isPersons && listens(sessionOf(to))) deps.onHandled(session.id);
    look(to);
  };

  const lastItem = (id: string): Extract<ChatItem, { readonly kind: "assistant" | "user" | "tool" }> | undefined =>
    deps.itemsOf(id).filter(i => i.kind === "assistant" || i.kind === "user" || i.kind === "tool").at(-1);

  /** Whether the end of its last turn is written down, told or not. */
  const isKnown = (id: string): boolean => {
    const last = lastItem(id);
    return last !== undefined && journal.of(id).ends.some(e => e.session === id && e.at >= itemAt(last));
  };

  /** What a session was at when its process went: the turn it was on, and all it was given and is not done, which nothing brings back now. */
  const cutOff = (id: string, status: Session["status"]): readonly (Message | null)[] => {
    const pending = pendingIn(id);
    // One that only starts may have been opened to look at, or not have got its message yet.
    if (status === "starting") return pending.length > 0 ? pending : untaken(id).length > 0 ? [null] : [];
    const turn = isKnown(id) && !given.isInTurn(id) ? [] : given.ofTurn(id).works;
    const works = [...pending, ...turn.filter(m => !pending.some(p => p.id === m.id))];
    return works.length > 0 ? works : [null];
  };

  /**
   * The turn that is over, and whose it was. A turn of the person's that was told of ended work is also that of the work
   * the session had given it for: nothing else would bring it back to that.
   */
  const closeTurn = (id: string): Whose => {
    const turn = given.ofTurn(id);
    const wasTold = toldInTurn.delete(id);
    given.over(id);
    return turn.works.length === 0 && wasTold ? { ...turn, works: given.unfinished(id).slice(-1) } : turn;
  };

  const goesOn = (session: Session): boolean => isBusy(session) || comesBack(session.background ?? []);

  /** Whether a session has unfinished work that this one gave it for `work`: what was given before that is for something else. */
  const isAtItFor = (s: Session, giver: string, work: Message | null): boolean =>
    pendingIn(s.id).some(m => giverOf(m, s) === giver && (!work || m.at >= work.at));

  /** When the work that came to this end was given. */
  const givenAt = (end: End): string => journal.of(end.session).messages.find(m => m.id === end.message)?.at ?? end.at;

  /** It waits for work it gave itself: its turn is over, its work is not. */
  const stillWaits = (id: string, work: Message | null): boolean =>
    waitingFor(id).some(e => e.wake && (!work || givenAt(e) >= work.at)) || deps.list().some(s => goesOn(s) && isAtItFor(s, id, work));

  /** What brings the session back to this work: what it left running itself, and a session it gave a part to that left something. */
  const stillOf = (session: Session, work: Message | null, left: readonly BackgroundTask[]): string => {
    const below = deps.list().filter(s => (s.background ?? []).length > 0 && isAtItFor(s, session.id, work));
    return [...left.map(t => t.label), ...below.map(s => s.name)].map(label => label.replace(/"/g, "'")).join(", ").slice(0, STILL_MAX);
  };

  /** The sessions that wait for work they gave, and what for. */
  const waits = (): ReadonlyMap<string, readonly { readonly id: string; readonly name: string }[]> => {
    const all = new Map<string, readonly { readonly id: string; readonly name: string }[]>();
    for (const s of deps.list()) {
      const pending = goesOn(s) ? pendingIn(s.id) : [];
      for (const giver of new Set(pending.flatMap(m => giverOf(m, s) ?? []))) all.set(giver, [...(all.get(giver) ?? []), { id: s.id, name: s.name }]);
    }
    return all;
  };

  /** The answer the end was written from, or the last one before it. */
  const answerAt = (end: End): string => deps.itemsOf(end.session).filter(i => i.kind === "assistant" && i.at <= end.at).at(-1)?.id ?? "";

  return {
    look,
    waits,

    /** The reports that wait for a session of the topic the person closed: nothing wakes that one. Those of an older mag name no work, and stay as they were. */
    reports(topic: string): readonly Report[] {
      const closed = deps.list().filter(s => s.hidden && s.topic === topic);
      const untold = new Set(journal.ends().filter(e => !e.given && e.wake && e.message).map(e => e.to));
      return closed.filter(to => untold.has(to.id)).flatMap(to =>
        waitingFor(to.id).filter(e => e.wake && e.message).map((end): Report => {
          const from = sessionOf(end.session);
          return { id: end.id, session: from?.id ?? "", item: from ? answerAt(end) : "", name: from?.name ?? end.name ?? "", to: to.id, toName: to.name, asked: askedOf(end), said: end.text, at: end.at };
        }));
    },

    /** The harness says that a turn begins, and with what. */
    began(id: string, prompt: string) {
      given.began(id, prompt);
      // It may be at another piece of work now, and what it did before that was held until this was known.
      for (const to of new Set(journal.of(id).ends.filter(e => !e.given).map(e => e.to))) look(to);
    },

    /** The harness took a message: when it was mag's about ended work, that work is told now. */
    taken(id: string, prompt: string) {
      const words = sameWords(prompt);
      const sent = telling.get(id) ?? [];
      const same = sent.filter(t => words.includes(t.text));
      // The harness may keep a long one a little differently.
      const got = same.length === 0 && prompt.includes(ENDS_MARK) ? sent.slice(0, 1) : same;
      give(got.flatMap(t => t.ends));
      telling.set(id, sent.filter(t => !got.includes(t)));
    },

    /** The session's process is gone: what it had not taken is not told, and comes with the next message. */
    lost(id: string) {
      telling.delete(id);
      toldInTurn.delete(id);
    },

    /** A turn ended. For each piece of work it answered that is written down, unless something brings the session back to it soon. */
    ended(id: string, text: string, failed: boolean) {
      const session = sessionOf(id);
      if (!session) return;
      const { works, isPersons } = closeTurn(id);
      for (const work of works.length > 0 ? works : [null]) {
        const left = given.left(session, work);
        if (comesBack(left)) {
          // Halfway: whoever gave the work tells of it in the end. What the person asked meanwhile is theirs to read.
          if (work && !isPersons && listens(sessionOf(receiverOf(session, work) ?? undefined))) deps.onHandled(id);
          continue;
        }
        if (!failed && stillWaits(id, work)) continue;
        const hasNews = failed || !isNothingNeeded(text);
        // It has nothing to tell the person, but somebody waits for what it was doing.
        if (!hasNews && !given.unfinished(id).some(m => m.id === work?.id)) continue;
        note(session, work, hasNews || !work ? text : given.lastSaid(id, work), failed, { still: stillOf(session, work, left), isPersons });
      }
    },

    /** Its process ended by itself while it had something to do. */
    died(id: string, status: Session["status"]) {
      const session = sessionOf(id);
      if (!session) return;
      const works = cutOff(id, status);
      given.over(id);
      for (const work of works) note(session, work, "Its process ended before it was done. A message to it starts it again where it was.", true);
    },

    /** The person interrupted its turn. What waits there to be taken up goes in after that. */
    interrupted(id: string) {
      const session = sessionOf(id);
      if (!session) return;
      const { works } = given.ofTurn(id);
      closeTurn(id);
      for (const work of works) note(session, work, "It was interrupted.", true, { quiet: true, still: stillOf(session, work, given.left(session, work)) });
    },

    /** Someone stopped all of it by hand: closed it, or did not let it go on. */
    stopped(id: string, how: string, status: Session["status"]) {
      const session = sessionOf(id);
      if (!session) return;
      const works = cutOff(id, status);
      given.over(id);
      for (const work of works) note(session, work, how, true, { quiet: true });
    },

    /** It is about to be deleted: who waits for it is told what it said last, or that nothing more comes. */
    removed(id: string, status: Session["status"]) {
      const session = sessionOf(id);
      if (!session) return;
      const own = journal.of(id).ends.filter(e => e.session === id);
      const givers = [...new Set(own.map(e => e.to))].filter(to => sessionOf(to) || !deps.isDeleted(to));
      for (const end of givers.flatMap(to => waitingIn(own.filter(e => e.to === to)))) {
        const { session: _session, book: _book, given: _given, ...line } = end;
        journal.append(end.to, { k: "ended", ...line, ...(end.message && { asked: askedOf(end) }), name: session.name, topic: session.topic, of: id });
      }
      const isAtWork = status === "working" || status === "starting" || status === "needs-you";
      for (const work of isAtWork ? cutOff(id, status) : []) note(session, work, "It was deleted before it was done.", true, { quiet: true, isGoing: true });
      for (const to of givers) look(to);
    },

    /** What a session that does something now is told along with it; "" for nothing. */
    along(id: string, room: number): string {
      const to = sessionOf(id);
      // What there is no room for comes with the next step.
      const ends = to ? some(waitingFor(id), Math.min(ENDS_AT_ONCE, Math.floor(room / END_ROOM))) : [];
      if (!to || ends.length === 0) return "";
      give(ends.map(e => e.id));
      if (ends.some(e => e.wake)) toldInTurn.add(id);
      return alongText(asLines(ends, to), room);
    },

    /**
     * Finds the ends nobody wrote down, because mag was closed or crashed. Only for work an agent gave: the person knows
     * where they left theirs.
     */
    rebuild() {
      const last = deps
        .list()
        .filter(session => !isBusy(session) && !session.hidden && !isKnown(session.id))
        .flatMap(session => given.ofTurn(session.id).works.filter(work => work.from && !work.sorted).map(work => ({ session, work })))
        // What was given last comes first: whoever gave it may have been waiting for it in turn.
        .sort((a, b) => b.work.at.localeCompare(a.work.at));
      for (const { session, work } of last) {
        const end = lastItem(session.id);
        if (!end || itemAt(end) < work.at) continue;
        if (end.kind !== "assistant") note(session, work, "It was cut off in the middle of its work when mag closed. A message to it goes on from there.", true);
        else if (!isNothingNeeded(end.text) && !stillWaits(session.id, work)) note(session, work, end.text, false, { still: stillOf(session, work, []) });
      }
      for (const session of deps.list()) look(session.id);
    },

    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
};
