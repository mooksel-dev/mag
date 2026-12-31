import { ASKED_MAX, ENDS_MARK, isWake, type End } from "../shared/ends.ts";
import { sameWords, type Message } from "../shared/journal.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { isAfterLimit, isGoOn } from "../shared/process-end.ts";
import { remembered } from "../shared/remembered.ts";
import { firstLine } from "../shared/status.ts";
import { AGENT_WROTE } from "../shared/tail.ts";
import { isTaskNotice, noticeCall, type ChatItem } from "../shared/transcript.ts";
import { itemAt } from "../shared/turns.ts";
import type { BackgroundTask, Session } from "../shared/types.ts";
import { isUnder, workTakerOf } from "../shared/whose.ts";
import type { JournalHub } from "./journal.ts";

// Whose a turn is. Work that another session gave can go on over many turns, with turns of the person in between, and
// what came into a turn says whose it is. That is read from the transcript, so it is the same when the turn ends, when
// it fails and when mag finds its end later. Only when the transcript is not up to that turn yet, the journal says it.

type Turn = {
  readonly items: readonly ChatItem[];
  /** What came into it: messages, commands, and what the harness ran and came back. */
  readonly brought: readonly ChatItem[];
  readonly first: ChatItem;
  /** When it began. */
  readonly at: string;
  /** It has what begins a turn; what stands before the first of these has not. */
  readonly isOpened: boolean;
};

export type Whose = {
  /** The given work the turn was for; none when it was the person's own. */
  readonly works: readonly Message[];
  /** The person began it: what it ends with is theirs to read. */
  readonly isPersons: boolean;
};

type GivenWorkDeps = {
  readonly journal: JournalHub;
  list(): readonly Session[];
  isDeleted(id: string): boolean;
  /** The whole conversation of a session: the same array as long as nothing was added to it, for what is read in it is kept by that. */
  itemsOf(id: string): readonly ChatItem[];
};

/** Whether an item begins a turn. A command the harness runs by itself is none. */
export const opens = (item: ChatItem): boolean =>
  (item.kind === "user" && !item.midTurn) || (item.kind === "command" && item.prompt === true) || (item.kind === "note" && item.task === true && !item.midTurn);

/** A conversation cut where its turns begin; what stands before the first of these is a piece of its own. */
export const turnsIn = (items: readonly ChatItem[]): readonly (readonly [ChatItem, ...ChatItem[]])[] => {
  const turns: [ChatItem, ...ChatItem[]][] = [];
  for (const item of items) {
    const now = turns.at(-1);
    if (!now || opens(item)) turns.push([item]);
    else now.push(item);
  }
  return turns;
};

const readTurn = (items: readonly [ChatItem, ...ChatItem[]]): Turn => ({
  items,
  brought: items.filter(item => isMessage(item) || (item.kind === "note" && item.task === true)),
  first: items[0],
  at: itemAt(items[0]),
  isOpened: opens(items[0]),
});

/** The harness names what a call left running in the call's result: "running in background with ID: b7". */
const turnOfTask = (turns: readonly Turn[], task: string): number => {
  const named = new RegExp(`id\\W{1,5}${task.replace(/[^\w-]/g, "\\$&")}\\b`, "i");
  return turns.findIndex(turn => turn.items.some(item => item.kind === "tool" && (item.agent?.id === task || named.test(item.result))));
};

/** A conversation as its turns, gone through once: `turnOf` has the place of the turn each item stands in, by the item's id. */
type Reading = { readonly turns: readonly Turn[]; readonly turnOf: ReadonlyMap<string, number>; turnOfTask(task: string): number };

const readingOf = (items: readonly ChatItem[]): Reading => {
  const turns = turnsIn(items).map(readTurn);
  const turnOf = new Map<string, number>();
  for (const [at, turn] of turns.entries()) for (const item of turn.items) if (!turnOf.has(item.id)) turnOf.set(item.id, at);
  return { turns, turnOf, turnOfTask: remembered((task: string) => turnOfTask(turns, task)) };
};

/** A conversation, and in which of its turns the session was told of parts of its work that ended. */
type Talk = Reading & {
  readonly id: string;
  readonly told: ReadonlyMap<number, readonly End[]>;
  /** What was worked out about its turns already, by the turn and the moment. */
  readonly works: Map<string, readonly Message[]>;
  /** The conversation of another session, for the same question. */
  other(id: string): Talk;
};

/** When the last thing in a turn was over, in ms. */
const endOfTurn = (turn: Turn): number =>
  Math.max(...turn.items.map(item => (Date.parse(itemAt(item)) || 0) + (item.kind === "tool" ? item.tookMs : 0)));

const isMessage = (item: ChatItem | undefined): item is Extract<ChatItem, { readonly kind: "user" | "command" }> => item?.kind === "user" || item?.kind === "command";

/** Whether the turn has what the harness said it begins with. */
const has = (turn: Turn, prompt: string): boolean =>
  turn.brought.some(item => (isMessage(item) ? sameWords(item.text) === sameWords(prompt) : item.kind === "note" && item.task === true && isTaskNotice(prompt) && (item.call ?? "") === noticeCall(prompt)));

/** One name for a message among those of all sessions: its id is unique in its session only. */
export const nameOfWork = ({ session, id }: Message): string => `${session}|${id}`;

/** What a piece of work is known by, in the line about its end. */
export const firstWords = (work: Message): string => firstLine(work.text.replace(AGENT_WROTE, ""), ASKED_MAX).replace(/"/g, "'");

export type GivenWork = ReturnType<typeof createGivenWork>;

export const createGivenWork = (deps: GivenWorkDeps) => {
  const { journal, itemsOf } = deps;
  const sessionOf = (id: string): Session | undefined => deps.list().find(s => s.id === id);
  /** What the harness said the turn of each session began with. */
  const prompts = new Map<string, string>();
  /** The messages each session had when its last turn ended. */
  const before = new Map<string, ReadonlySet<string>>();

  const readings = new WeakMap<readonly ChatItem[], Reading>();
  const readingIn = (items: readonly ChatItem[]): Reading => {
    const reading = readings.get(items) ?? readingOf(items);
    readings.set(items, reading);
    return reading;
  };

  /** The session that took this work over from the one that gave it. */
  const takerOf = (m: Message): string | undefined => workTakerOf({ session: m.session, message: m.id }, deps.list());

  /** Whose the work is now; a mag up to 0.4 did not always write down who gave it, and then it is the one that began the session. */
  const giverOf = (m: Message): string | undefined => takerOf(m) ?? m.from ?? sessionOf(m.session)?.by;

  /** Written by a session under this one: a report, not work it was given. Else the two would wake each other in turn. */
  const isReport = (m: Message): boolean => {
    const from = m.by === "agent" ? sessionOf(m.from ?? "") : undefined;
    const to = sessionOf(m.session);
    return from !== undefined && to !== undefined && isUnder(from, to.id, deps.list());
  };

  const isWork = (m: Message): boolean => m.by === "agent" && !m.dropped && !m.joined && !isReport(m);

  /** Its giver is deleted, and nobody took it over. The turn is still not the person's, but nobody waits for it. */
  const isNobodys = (m: Message): boolean => {
    const giver = m.from === undefined ? undefined : giverOf(m);
    return giver !== undefined && !sessionOf(giver) && deps.isDeleted(giver);
  };

  /** A command the harness ran by itself ends no turn, so it would never be done. */
  const beginsNoTurn = (m: Message): boolean => {
    if (m.quiet !== true || m.uuid === undefined) return false;
    const { turns, turnOf } = readingIn(itemsOf(m.session));
    return turns[turnOf.get(m.uuid) ?? -1]?.brought.some(i => i.id === m.uuid && i.kind === "command" && !i.prompt) ?? false;
  };

  /** Taken, and with no end yet, in the order it was taken; `until`: only what was given by then. */
  const unfinished = (id: string, until = ""): readonly Message[] => {
    const { messages, open } = journal.of(id);
    if (open.size === 0) return [];
    const known = new Map(messages.map(m => [m.id, m]));
    return [...open].flatMap(own => known.get(own) ?? []).filter(m => isWork(m) && !isNobodys(m) && !beginsNoTurn(m) && (until === "" || m.at <= until));
  };

  const takenLast = (id: string, until?: string): readonly Message[] => unfinished(id, until).slice(-1);

  /** Work that was reported while something was left running, and has no end after that: its giver was promised to hear again. */
  const promised = (id: string): readonly Message[] => {
    const { messages, ends } = journal.of(id);
    const last = new Map(ends.filter(e => e.message && e.session === id).map(e => [e.message, e]));
    return messages.filter(m => last.get(m.id)?.still && isWork(m) && !isNobodys(m));
  };

  /** Something the harness ran came back, and nothing says which turn had started it. */
  const leftRunning = (id: string, until?: string): readonly Message[] => {
    const last = takenLast(id, until);
    return last.length > 0 ? last : promised(id).slice(-1);
  };

  const messagesOf = (id: string, item: Extract<ChatItem, { readonly kind: "user" | "command" }>): readonly Message[] => {
    const { messages } = journal.of(id);
    const own = messages.filter(m => m.uuid === item.id);
    return own.length > 0 ? own : messages.filter(m => sameWords(m.text) === sameWords(item.text)).slice(-1);
  };

  /**
   * The turn in which a session was told of an end: the one with the message or the call it stood beside. Only of an end
   * that a mag before wrote down as told is it the time that says it.
   */
  const turnOfTold = (id: string, { turns, turnOf }: Reading, { at, with: beside }: NonNullable<End["told"]>): number => {
    if (beside) {
      const own = journal.of(id).messages.find(m => m.id === beside)?.uuid ?? beside;
      return turnOf.get(own) ?? -1;
    }
    const during = turns.findIndex(turn => Date.parse(at) <= endOfTurn(turn));
    return during >= 0 ? during : turns.length - 1;
  };

  /** Not the one the end is `to`: that one may have been taken over before it was told. */
  const wasTold = ({ told, to }: End, id: string): boolean => told !== undefined && (told.to ?? to) === id;

  const talkOf = (id: string, other: (id: string) => Talk): Talk => {
    const reading = readingIn(itemsOf(id));
    const told = new Map<number, readonly End[]>();
    for (const end of journal.ends()) {
      if (!end.told || !end.wake || !wasTold(end, id)) continue;
      const at = turnOfTold(id, reading, end.told);
      told.set(at, [...(told.get(at) ?? []), end]);
    }
    return { ...reading, id, told, works: new Map(), other };
  };

  /** The conversations of sessions, for one question: each is taken up once. */
  const conversations = (): ((id: string) => Talk) => {
    const of = remembered((id: string): Talk => talkOf(id, of));
    return of;
  };

  /**
   * The given work a session was at, at a moment, by what had come into its turn then; none for the person's own turn,
   * null when nothing says it. `before`: only a turn that stands before this one is looked at.
   */
  const worksAt = (talk: Talk, moment: string, before = talk.turns.length): readonly Message[] | null => {
    const began = talk.turns.slice(0, before).map(turn => turn.isOpened && turn.at <= moment).lastIndexOf(true);
    if (began >= 0) return worksIn(talk, began, moment);
    const word = journal.of(talk.id).messages.filter(m => m.by !== "mag" && !m.dropped && !m.joined && !isReport(m) && m.at <= moment).at(-1);
    return word ? [word].filter(isWork) : null;
  };

  /** A part of the work of a session, given to another one: this message, or where an older mag named none, the last one by then that it gave or took over. */
  const partOf = (giver: string, session: string, message: string | undefined, until: string): Message | undefined =>
    journal.of(session).messages
      .filter(m => m.by === "agent" && !m.joined && (message ? m.id === message : (m.from === giver || takerOf(m) === giver) && m.at <= until))
      .at(-1);

  /** The person had the session take over a part that another one gave: it is for none of the work it was given itself. */
  const isTakenOver = (id: string, part: Message): boolean => part.from !== undefined && part.from !== id;

  /** The given work a part was for; none for the person's own turns, null when nothing says it. `before`: as in worksAt. */
  const worksOfPart = (talk: Talk, part: Message | undefined, before?: number): readonly Message[] | null => {
    if (!part) return null;
    return isTakenOver(talk.id, part) ? [] : worksAt(talk, part.at, before);
  };

  /** Nothing says what a part was given for: only when there is one piece of work it can be is it that, so that nobody hears of another's. */
  const onlyOne = (id: string): readonly Message[] => (unfinished(id).length === 1 ? unfinished(id) : []);

  /** The work a part was given for that came to this end, of which a session was told in the turn `at`. */
  const worksOfEnd = (talk: Talk, end: End, at = talk.turns.length): readonly Message[] => {
    const part = partOf(talk.id, end.session, end.message, end.at);
    const began = talk.turns[at]?.at ?? "";
    // What this very turn gave out is of what the turn is for already.
    return part && began !== "" && part.at >= began ? [] : worksOfPart(talk, part, at) ?? onlyOne(talk.id);
  };

  /** A report of a session below is of the parts that one was at as it wrote. */
  const worksOfReport = (talk: Talk, report: Message, at: number): readonly Message[] => {
    const from = report.from ?? "";
    const own = (worksAt(talk.other(from), report.at) ?? []).filter(m => m.from === talk.id || takerOf(m) === talk.id);
    const last = partOf(talk.id, from, undefined, report.at);
    return (own.length > 0 ? own : [last]).flatMap(part => worksOfPart(talk, part, at) ?? takenLast(talk.id, report.at));
  };

  /** `text` is a message of mag's that begins the turn `at`, or stands in it; `told`: the ends the session was told of then. */
  const worksOfWord = (talk: Talk, at: number, text: string, told: readonly End[], until: string): readonly Message[] => {
    if (text.includes(ENDS_MARK) && told.length > 0) return told.flatMap(end => worksOfEnd(talk, end, at));
    // Nothing came between that turn and this one: what it was for, this one is for.
    const before = isGoOn(text) && at > 0 ? worksIn(talk, at - 1) : [];
    const isOpen = (work: Message): boolean => unfinished(talk.id).some(m => m.id === work.id);
    if (isAfterLimit(text) && before.length > 0) return before;
    if (before.some(isOpen)) return before.filter(isOpen);
    const last = takenLast(talk.id, until);
    return last.length > 0 ? last : before;
  };

  const once = (works: readonly Message[]): readonly Message[] => works.filter((m, i) => works.findIndex(other => other.id === m.id) === i);

  /** The given work a turn is for; `moment`: by what had come into it then. */
  const worksIn = (talk: Talk, at: number, moment = ""): readonly Message[] => {
    const name = `${at}|${moment}`;
    const works = talk.works.get(name) ?? worksOfTurn(talk, at, moment);
    talk.works.set(name, works);
    return works;
  };

  const worksOfTurn = (talk: Talk, at: number, moment: string): readonly Message[] => {
    const { id, turns, turnOf } = talk;
    const hadCome = (time: string): boolean => moment === "" || time <= moment;
    const { first, at: until = "", brought = [] } = turns[at] ?? {};
    const told = (talk.told.get(at) ?? []).filter(end => hadCome(end.told?.at ?? ""));
    const works = brought.filter(item => hadCome(itemAt(item))).flatMap((item): readonly Message[] => {
      const isFirst = item === first;
      if (item.kind === "note" && item.task) {
        const began = turnOf.get(item.call ?? "") ?? -1;
        if (began === at) return [];
        if (began >= 0 && began < at) return worksIn(talk, began);
        return isFirst ? leftRunning(id, until) : [];
      }
      if (!isMessage(item) || (item.kind === "command" && !item.prompt)) return [];
      const said = messagesOf(id, item);
      const given = said.filter(isWork);
      if (given.length > 0) return given;
      const report = isFirst ? said.find(isReport) : undefined;
      if (report) return worksOfReport(talk, report, at);
      if (isWake(item.text)) return worksOfWord(talk, at, item.text, told, until);
      const isTimer = isFirst && item.kind === "user" && item.sent === true && said.length === 0;
      return isTimer ? leftRunning(id, until) : [];
    });
    return once([...works, ...told.flatMap(end => worksOfEnd(talk, end, at))]);
  };

  const isPersonsOwn = (m: Message): boolean => m.by === "owner" || m.by === "schedule";

  /** The messages that came since the last turn ended: those the harness took, and the one it said this turn begins with. */
  const since = (id: string, prompt: string | undefined): readonly Message[] => {
    const { messages, ends } = journal.of(id);
    const known = before.get(id);
    const endedAt = ends.filter(e => e.session === id).at(-1)?.at ?? "";
    const isKnown = (m: Message): boolean => (known ? known.has(m.id) : m.at <= endedAt);
    return messages.filter(m => !m.dropped && !isKnown(m) && (m.uuid !== undefined || (prompt !== undefined && sameWords(m.text) === sameWords(prompt))));
  };

  const fromJournal = (talk: Talk, prompt: string | undefined): Whose => {
    const { id, turns, turnOf } = talk;
    const said = since(id, prompt);
    const works = said.filter(isWork);
    if (prompt !== undefined && isTaskNotice(prompt)) {
      const began = turnOf.get(noticeCall(prompt)) ?? -1;
      return { works: [...works, ...(began >= 0 ? worksIn(talk, began) : leftRunning(id))], isPersons: false };
    }
    const first = prompt === undefined ? said[0] : [...said].reverse().find(m => sameWords(m.text) === sameWords(prompt));
    if (first && isReport(first)) return { works: once([...works, ...worksOfReport(talk, first, turns.length)]), isPersons: false };
    const isUnasked = prompt === undefined ? first === undefined : isWake(prompt);
    if (!isUnasked && first?.by !== "mag") return { works, isPersons: first === undefined || isPersonsOwn(first) };
    const told = journal.ends().filter(e => wasTold(e, id) && e.wake && first && e.told?.with === first.id);
    return { works: once([...works, ...worksOfWord(talk, turns.length, prompt ?? first?.text ?? "", told, "")]), isPersons: false };
  };

  /** One question to several conversations at one moment: whose each turn is, is worked out once in it. */
  const look = () => {
    const talkOf = conversations();
    const worksOf = remembered(({ giver, part }: { readonly giver: string; readonly part: Message }) => worksOfPart(talkOf(giver), part), ({ giver, part }) => `${giver}|${nameOfWork(part)}`);
    return {
      /** The turn the session is on, or was on last; `moment`: the one it was on then. */
      ofTurn(id: string, moment = ""): Whose {
        const talk = talkOf(id);
        const turns = moment ? talk.turns.filter(turn => turn.at <= moment) : talk.turns;
        const prompt = moment ? undefined : prompts.get(id);
        const last = turns.at(-1);
        if (!last?.isOpened || (prompt !== undefined && !has(last, prompt))) return fromJournal({ ...talk, turns }, prompt);
        const { first } = last;
        const isPersons = isMessage(first) && !isWake(first.text) && !(first.kind === "user" && first.sent) && messagesOf(id, first).every(isPersonsOwn);
        return { works: worksIn(talk, turns.length - 1), isPersons };
      },

      /** Whether a part a session waits for is for this work of it, or for the person's own turns; so too when nothing says it. */
      isPartFor(giver: string, part: Message | undefined, work: Message | null): boolean {
        const works = part ? worksOf({ giver, part }) : null;
        return works === null || (work ? works.some(m => m.id === work.id) : works.length === 0);
      },

      /** What still runs that this work left, or the person's own turns for null; also what nobody knows the beginning of. */
      left(session: Session, work: Message | null): readonly BackgroundTask[] {
        const running = session.background ?? [];
        if (running.length === 0) return running;
        const talk = talkOf(session.id);
        return running.filter((task) => {
          const began = talk.turnOfTask(task.id);
          if (began < 0) return true;
          const owners = worksIn(talk, began);
          return work ? owners.some(m => m.id === work.id) : owners.length === 0;
        });
      },
    };
  };

  return {
    look,
    isWork,
    isReport,
    giverOf,
    unfinished,
    promised,

    ofTurn(id: string, moment = ""): Whose {
      return look().ofTurn(id, moment);
    },

    left(session: Session, work: Message | null): readonly BackgroundTask[] {
      return look().left(session, work);
    },

    /** The part of its work that came to this end. */
    partOfEnd(giver: string, end: End): Message | undefined {
      return partOf(giver, end.session, end.message, end.at);
    },

    /** The work of a session that these ends of parts are for. */
    worksOf(id: string, ends: readonly End[]): readonly Message[] {
      const talk = conversations()(id);
      return once(ends.flatMap(end => worksOfEnd(talk, end)));
    },

    /** The harness says that a turn begins, and with what. */
    began(id: string, prompt: string) {
      prompts.set(id, prompt);
    },

    /** Whether the harness said that a turn begins, and it did not end yet. */
    isInTurn(id: string): boolean {
      return prompts.has(id);
    },

    /** The last thing said for this work that says something. */
    lastSaid(id: string, work: Message): string {
      const talk = conversations()(id);
      const isFor = (turn: Turn, at: number): boolean => !turn.isOpened || worksIn(talk, at).some(m => m.id === work.id);
      for (const [at, turn] of [...talk.turns.entries()].reverse()) {
        const said = turn.items.filter(i => i.kind === "assistant").filter(i => !isNothingNeeded(i.text)).at(-1);
        if (said && isFor(turn, at)) return said.text;
      }
      return "";
    },

    /** That turn is over: what comes from now on is of another one. */
    over(id: string) {
      before.set(id, new Set([...(before.get(id) ?? []), ...since(id, prompts.get(id)).map(m => m.id), ...journal.of(id).messages.filter(m => m.uuid).map(m => m.id)]));
      prompts.delete(id);
    },
  };
};
