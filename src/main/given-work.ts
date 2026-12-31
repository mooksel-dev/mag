import { ASKED_MAX, ENDS_MARK, isWake, type End } from "../shared/ends.ts";
import { sameWords, type Message } from "../shared/journal.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { isAfterLimit, isGoOn } from "../shared/process-end.ts";
import { firstLine } from "../shared/status.ts";
import { AGENT_WROTE } from "../shared/tail.ts";
import { isTaskNotice, noticeCall, type ChatItem } from "../shared/transcript.ts";
import { isUnder } from "../shared/tree.ts";
import { itemAt } from "../shared/turns.ts";
import type { BackgroundTask, Session } from "../shared/types.ts";
import type { JournalHub } from "./journal.ts";

// Whose a turn is. Work that another session gave can go on over many turns, with turns of the person in between, and
// what came into a turn says whose it is. That is read from the transcript, so it is the same when the turn ends, when
// it fails and when mag finds its end later. Only when the transcript is not up to that turn yet, the journal says it.

type Turn = readonly ChatItem[];

export type Whose = {
  /** The given work the turn was for; none when it was the person's own. */
  readonly works: readonly Message[];
  /** The person began it: what it ends with is theirs to read. */
  readonly isPersons: boolean;
};

type GivenWorkDeps = {
  readonly journal: JournalHub;
  sessionOf(id: string): Session | undefined;
  isDeleted(id: string): boolean;
  /** The whole conversation of a session. */
  itemsOf(id: string): readonly ChatItem[];
};

/** Whether an item begins a turn. A command the harness runs by itself is none. */
export const opens = (item: ChatItem): boolean =>
  (item.kind === "user" && !item.midTurn) || (item.kind === "command" && item.prompt === true) || (item.kind === "note" && item.task === true && !item.midTurn);

const turnsIn = (items: readonly ChatItem[]): readonly Turn[] => {
  const turns: ChatItem[][] = [];
  for (const item of items) {
    const now = turns.at(-1);
    if (!now || opens(item)) turns.push([item]);
    else now.push(item);
  }
  return turns;
};

/** A conversation, and in which of its turns the session was told of parts of its work that ended. */
type Talk = { readonly id: string; readonly turns: readonly Turn[]; readonly told: ReadonlyMap<number, readonly End[]> };

/** When the last thing in a turn was over, in ms. */
const endOfTurn = (turn: Turn): number =>
  Math.max(...turn.map(item => (Date.parse(itemAt(item)) || 0) + (item.kind === "tool" ? item.tookMs : 0)));

const isMessage = (item: ChatItem | undefined): item is Extract<ChatItem, { readonly kind: "user" | "command" }> => item?.kind === "user" || item?.kind === "command";

/** Whether the turn has what the harness said it begins with. */
const has = (turn: Turn, prompt: string): boolean =>
  turn.some(item => (isMessage(item) ? sameWords(item.text) === sameWords(prompt) : item.kind === "note" && item.task === true && isTaskNotice(prompt) && (item.call ?? "") === noticeCall(prompt)));

const turnOfCall = (turns: readonly Turn[], call: string): number => turns.findIndex(turn => turn.some(item => item.kind === "tool" && item.id === call));

/** The harness names what a call left running in the call's result: "running in background with ID: b7". */
const turnOfTask = (turns: readonly Turn[], task: string): number => {
  const named = new RegExp(`id\\W{1,5}${task.replace(/[^\w-]/g, "\\$&")}\\b`, "i");
  return turns.findIndex(turn => turn.some(item => item.kind === "tool" && (item.agent?.id === task || named.test(item.result))));
};

/** What a piece of work is known by, in the line about its end. */
export const firstWords = (work: Message): string => firstLine(work.text.replace(AGENT_WROTE, ""), ASKED_MAX).replace(/"/g, "'");

export type GivenWork = ReturnType<typeof createGivenWork>;

export const createGivenWork = (deps: GivenWorkDeps) => {
  const { journal, sessionOf, itemsOf } = deps;
  /** What the harness said the turn of each session began with. */
  const prompts = new Map<string, string>();
  /** The messages each session had when its last turn ended. */
  const before = new Map<string, ReadonlySet<string>>();

  /** Written by a session under this one: a report, not work it was given. Else the two would wake each other in turn. */
  const isReport = (m: Message): boolean => {
    const from = m.by === "agent" ? sessionOf(m.from ?? "") : undefined;
    const to = sessionOf(m.session);
    return from !== undefined && to !== undefined && isUnder(from, to);
  };

  const isWork = (m: Message): boolean => m.by === "agent" && !m.dropped && !m.joined && !isReport(m);

  /** Its giver is deleted. The turn is still not the person's, but nobody waits for it. */
  const isNobodys = (m: Message): boolean => m.from !== undefined && !sessionOf(m.from) && deps.isDeleted(m.from);

  /** A command the harness ran by itself ends no turn, so it would never be done. */
  const beginsNoTurn = (m: Message): boolean => m.quiet === true && itemsOf(m.session).some(i => i.id === m.uuid && i.kind === "command" && !i.prompt);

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
  const turnOfTold = (id: string, turns: readonly Turn[], { at, with: beside }: NonNullable<End["told"]>): number => {
    if (beside) {
      const own = journal.of(id).messages.find(m => m.id === beside)?.uuid ?? beside;
      return turns.findIndex(turn => turn.some(item => item.id === own));
    }
    const during = turns.findIndex(turn => Date.parse(at) <= endOfTurn(turn));
    return during >= 0 ? during : turns.length - 1;
  };

  const talkOf = (id: string): Talk => {
    const turns = turnsIn(itemsOf(id));
    const told = new Map<number, readonly End[]>();
    for (const end of journal.ends()) {
      if (end.to !== id || !end.wake || !end.told) continue;
      const at = turnOfTold(id, turns, end.told);
      told.set(at, [...(told.get(at) ?? []), end]);
    }
    return { id, turns, told };
  };

  /**
   * The given work a session was at, at a moment, by what had come into its turn then; none for the person's own turn,
   * null when nothing says it. `before`: only a turn that stands before this one is looked at.
   */
  const worksAt = (talk: Talk, moment: string, before = talk.turns.length): readonly Message[] | null => {
    const began = talk.turns.slice(0, before).map(turn => turn[0] !== undefined && opens(turn[0]) && itemAt(turn[0]) <= moment).lastIndexOf(true);
    if (began >= 0) return worksIn(talk, began, moment);
    const word = journal.of(talk.id).messages.filter(m => m.by !== "mag" && !m.dropped && !m.joined && !isReport(m) && m.at <= moment).at(-1);
    return word ? [word].filter(isWork) : null;
  };

  /** The part of its work that a session gave to another one: this message, or the last one by then where an older mag named none. */
  const partOf = (giver: string, session: string, message: string | undefined, until: string): Message | undefined =>
    journal.of(session).messages.filter(m => m.by === "agent" && m.from === giver && !m.joined && (message ? m.id === message : m.at <= until)).at(-1);

  /** Nothing says what a part was given for: only when there is one piece of work it can be is it that, so that nobody hears of another's. */
  const onlyOne = (id: string): readonly Message[] => (unfinished(id).length === 1 ? unfinished(id) : []);

  /** The work a part was given for that came to this end, of which a session was told in the turn `at`. */
  const worksOfEnd = (talk: Talk, end: End, at = talk.turns.length): readonly Message[] => {
    const part = partOf(talk.id, end.session, end.message, end.at);
    if (!part) return onlyOne(talk.id);
    const began = itemAt(talk.turns[at]?.[0]);
    // What this very turn gave out is of what the turn is for already.
    return began !== "" && part.at >= began ? [] : worksAt(talk, part.at, at) ?? onlyOne(talk.id);
  };

  /** A report of a session below is of the parts that one was at as it wrote. */
  const worksOfReport = (talk: Talk, report: Message, at: number): readonly Message[] => {
    const from = report.from ?? "";
    const own = (worksAt(talkOf(from), report.at) ?? []).filter(m => m.from === talk.id);
    const last = partOf(talk.id, from, undefined, report.at);
    const parts = own.length > 0 || !last ? own : [last];
    return parts.length > 0 ? parts.flatMap(part => worksAt(talk, part.at, at) ?? takenLast(talk.id, report.at)) : takenLast(talk.id, report.at);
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
    const { id, turns } = talk;
    const hadCome = (time: string): boolean => moment === "" || time <= moment;
    const until = itemAt(turns[at]?.[0]);
    const told = (talk.told.get(at) ?? []).filter(end => hadCome(end.told?.at ?? ""));
    const works = (turns[at] ?? []).filter(item => hadCome(itemAt(item))).flatMap((item, i): readonly Message[] => {
      if (item.kind === "note" && item.task) {
        const began = item.call ? turnOfCall(turns.slice(0, at + 1), item.call) : -1;
        if (began === at) return [];
        if (began >= 0) return worksIn(talk, began);
        return i === 0 ? leftRunning(id, until) : [];
      }
      if (!isMessage(item) || (item.kind === "command" && !item.prompt)) return [];
      const said = messagesOf(id, item);
      const given = said.filter(isWork);
      if (given.length > 0) return given;
      const report = i === 0 ? said.find(isReport) : undefined;
      if (report) return worksOfReport(talk, report, at);
      if (isWake(item.text)) return worksOfWord(talk, at, item.text, told, until);
      const isTimer = i === 0 && item.kind === "user" && item.sent === true && said.length === 0;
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
    const { id, turns } = talk;
    const said = since(id, prompt);
    const works = said.filter(isWork);
    if (prompt !== undefined && isTaskNotice(prompt)) {
      const began = turnOfCall(turns, noticeCall(prompt));
      return { works: [...works, ...(began >= 0 ? worksIn(talk, began) : leftRunning(id))], isPersons: false };
    }
    const first = prompt === undefined ? said[0] : [...said].reverse().find(m => sameWords(m.text) === sameWords(prompt));
    if (first && isReport(first)) return { works: once([...works, ...worksOfReport(talk, first, turns.length)]), isPersons: false };
    const isUnasked = prompt === undefined ? first === undefined : isWake(prompt);
    if (!isUnasked && first?.by !== "mag") return { works, isPersons: first === undefined || isPersonsOwn(first) };
    const told = journal.ends().filter(e => e.to === id && e.wake && first && e.told?.with === first.id);
    return { works: once([...works, ...worksOfWord(talk, turns.length, prompt ?? first?.text ?? "", told, "")]), isPersons: false };
  };

  return {
    isWork,
    isReport,
    unfinished,
    promised,

    /** The given work a session was at, at a moment; none for the person's own turn, null when nothing says it. */
    worksAt(id: string, moment: string): readonly Message[] | null {
      return worksAt(talkOf(id), moment);
    },

    /** When a session gave the part that came to this end; "" when nothing says it. */
    givenAt(end: End): string {
      return partOf(end.to, end.session, end.message, end.at)?.at ?? "";
    },

    /** The work of a session that these ends of parts are for. */
    worksOf(id: string, ends: readonly End[]): readonly Message[] {
      const talk = talkOf(id);
      return once(ends.flatMap(end => worksOfEnd(talk, end)));
    },

    /** The harness says that a turn begins, and with what. */
    began(id: string, prompt: string) {
      prompts.set(id, prompt);
    },

    /** The turn the session is on, or was on last; `moment`: the one it was on then. */
    ofTurn(id: string, moment = ""): Whose {
      const talk = talkOf(id);
      const turns = moment ? talk.turns.filter(turn => itemAt(turn[0]) <= moment) : talk.turns;
      const prompt = moment ? undefined : prompts.get(id);
      const last = turns.at(-1);
      const first = last?.[0];
      if (!last || !first || !opens(first) || (prompt !== undefined && !has(last, prompt))) return fromJournal({ ...talk, turns }, prompt);
      const isPersons = isMessage(first) && !isWake(first.text) && !(first.kind === "user" && first.sent) && messagesOf(id, first).every(isPersonsOwn);
      return { works: worksIn(talk, turns.length - 1), isPersons };
    },

    /** Whether the harness said that a turn begins, and it did not end yet. */
    isInTurn(id: string): boolean {
      return prompts.has(id);
    },

    /** The last thing said for this work that says something. */
    lastSaid(id: string, work: Message): string {
      const talk = talkOf(id);
      const isFor = (turn: Turn, at: number): boolean => (turn[0] !== undefined && !opens(turn[0])) || worksIn(talk, at).some(m => m.id === work.id);
      for (const [at, turn] of [...talk.turns.entries()].reverse()) {
        const said = turn.filter(i => i.kind === "assistant").filter(i => !isNothingNeeded(i.text)).at(-1);
        if (said && isFor(turn, at)) return said.text;
      }
      return "";
    },

    /** That turn is over: what comes from now on is of another one. */
    over(id: string) {
      before.set(id, new Set([...(before.get(id) ?? []), ...since(id, prompts.get(id)).map(m => m.id), ...journal.of(id).messages.filter(m => m.uuid).map(m => m.id)]));
      prompts.delete(id);
    },

    /** What still runs that this work left, or the person's own turns for null; also what nobody knows the beginning of. */
    left(session: Session, work: Message | null): readonly BackgroundTask[] {
      const running = session.background ?? [];
      if (running.length === 0) return running;
      const talk = talkOf(session.id);
      return running.filter((task) => {
        const began = turnOfTask(talk.turns, task.id);
        if (began < 0) return true;
        const owners = worksIn(talk, began);
        return work ? owners.some(m => m.id === work.id) : owners.length === 0;
      });
    },
  };
};
