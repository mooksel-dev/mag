import { ASKED_MAX, isWake, toldIn, type End } from "../shared/ends.ts";
import { sameWords, type Message } from "../shared/journal.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { isAfterLimit, isGoOn } from "../shared/process-end.ts";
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

type Turn = readonly ChatItem[];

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
  const { journal, itemsOf } = deps;
  const sessionOf = (id: string): Session | undefined => deps.list().find(s => s.id === id);
  /** What the harness said the turn of each session began with. */
  const prompts = new Map<string, string>();
  /** The messages each session had when its last turn ended. */
  const before = new Map<string, ReadonlySet<string>>();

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
   * The given work a session was at, at a moment; none for the person's own turn, null when nothing says it. `turns`:
   * what of its conversation is looked at.
   */
  const worksAt = (id: string, turns: readonly Turn[], moment: string): readonly Message[] | null => {
    const began = turns.filter(turn => turn[0] && opens(turn[0]) && itemAt(turn[0]) <= moment).at(-1);
    if (began) {
      // What came into that turn later was not known yet.
      const soFar = began.filter(item => itemAt(item) <= moment).map(item => (item.told ? { ...item, told: item.told.filter(t => t.at <= moment) } : item));
      const at = turns.indexOf(began);
      return worksIn(id, [...turns.slice(0, at), soFar], at);
    }
    const word = journal.of(id).messages.filter(m => m.by !== "mag" && !m.dropped && !m.joined && !isReport(m) && m.at <= moment).at(-1);
    return word ? [word].filter(isWork) : null;
  };

  /** The part of its work that a session gave to another one, or took over; `which`: the last one when this names none. */
  const partOf = (giver: string, session: string, which: { readonly message?: string; readonly asked?: string }, until: string): Message | undefined => {
    const parts = journal.of(session).messages.filter(m => m.by === "agent" && (m.from === giver || takerOf(m) === giver) && !m.joined && m.at <= until);
    const named = parts.filter(m => (which.message ? m.id === which.message : which.asked ? firstWords(m) === which.asked : true));
    return named.at(-1);
  };

  /** The person had the session take over a part that another one gave: it is for none of the work it was given itself. */
  const isTakenOver = (id: string, part: Message): boolean => part.from !== undefined && part.from !== id;

  /** The given work a part was for; none for the person's own turns, null when nothing says it. */
  const worksOfPart = (id: string, turns: readonly Turn[], part: Message | undefined): readonly Message[] | null => {
    if (!part) return null;
    return isTakenOver(id, part) ? [] : worksAt(id, turns, part.at);
  };

  /** What mag, or a report, says of parts that ended is for the work they were given for. */
  const worksOfParts = (id: string, turns: readonly Turn[], parts: readonly (Message | undefined)[], until?: string): readonly Message[] =>
    parts.flatMap(part => worksOfPart(id, turns, part) ?? takenLast(id, until));

  /** `text` is a message of mag, or of a session below: `said` is what the journal has of it. */
  const worksOfWord = (id: string, turns: readonly Turn[], text: string, said: readonly Message[], until: string): readonly Message[] => {
    const report = said.find(isReport);
    if (report) return worksOfParts(id, turns, [partOf(id, report.from ?? "", {}, report.at)], until);
    const told = toldIn(text).filter(t => !t.isPersons);
    if (told.length > 0) return worksOfParts(id, turns, told.map(t => partOf(id, t.session, t, until || "~")), until);
    // Nothing came between that turn and this one: what it was for, this one is for.
    const before = isGoOn(text) && turns.length > 0 ? worksIn(id, turns, turns.length - 1) : [];
    const isOpen = (work: Message): boolean => unfinished(id).some(m => m.id === work.id);
    if (isAfterLimit(text) && before.length > 0) return before;
    if (before.some(isOpen)) return before.filter(isOpen);
    const last = takenLast(id, until);
    return last.length > 0 ? last : before;
  };

  /** Nothing says what a part was given for: only when there is one piece of work it can be is it that, so that nobody hears of another's. */
  const onlyOne = (id: string): readonly Message[] => (unfinished(id).length === 1 ? unfinished(id) : []);

  /** The work a turn was told of ended parts of, beside what it was at. */
  const worksOfTold = (id: string, turns: readonly Turn[], at: number): readonly Message[] => {
    const turn = turns[at] ?? [];
    const began = itemAt(turn[0]);
    return turn.flatMap(item => item.told ?? []).filter(t => !t.isPersons).flatMap((t) => {
      const part = partOf(id, t.session, t, t.at);
      if (!part) return onlyOne(id);
      const isStopped = journal.of(t.session).ends.filter(e => e.message === part.id && e.at <= t.at).at(-1)?.wake === false;
      // What this very turn gave out is of what the turn is for already.
      return isStopped || (began !== "" && part.at >= began) ? [] : worksOfPart(id, turns.slice(0, at), part) ?? onlyOne(id);
    });
  };

  const once = (works: readonly Message[]): readonly Message[] => works.filter((m, i) => works.findIndex(other => other.id === m.id) === i);

  const worksIn = (id: string, turns: readonly Turn[], at: number): readonly Message[] => {
    const turn = turns[at] ?? [];
    const until = itemAt(turn[0]);
    const works = turn.flatMap((item, i): readonly Message[] => {
      if (item.kind === "note" && item.task) {
        const began = item.call ? turnOfCall(turns.slice(0, at + 1), item.call) : -1;
        if (began === at) return [];
        if (began >= 0) return worksIn(id, turns, began);
        return i === 0 ? leftRunning(id, until) : [];
      }
      if (!isMessage(item) || (item.kind === "command" && !item.prompt)) return [];
      const said = messagesOf(id, item);
      const given = said.filter(isWork);
      if (given.length > 0) return given;
      if (isWake(item.text) || (i === 0 && said.some(isReport))) return worksOfWord(id, turns.slice(0, at), item.text, said, until);
      const isTimer = i === 0 && item.kind === "user" && item.sent === true && said.length === 0;
      return isTimer ? leftRunning(id, until) : [];
    });
    return once([...works, ...worksOfTold(id, turns, at)]);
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

  const fromJournal = (id: string, turns: readonly Turn[], prompt: string | undefined): Whose => {
    const said = since(id, prompt);
    const works = said.filter(isWork);
    if (prompt !== undefined && isTaskNotice(prompt)) {
      const began = turnOfCall(turns, noticeCall(prompt));
      return { works: [...works, ...(began >= 0 ? worksIn(id, turns, began) : leftRunning(id))], isPersons: false };
    }
    const first = prompt === undefined ? said[0] : [...said].reverse().find(m => sameWords(m.text) === sameWords(prompt));
    const isUnasked = prompt === undefined ? first === undefined : isWake(prompt);
    if (prompt !== undefined && (isUnasked || first?.by === "mag" || (first && isReport(first)))) return { works: once([...works, ...worksOfWord(id, turns, prompt, first ? [first] : [], "")]), isPersons: false };
    if (isUnasked || first?.by === "mag" || (first && isReport(first))) return { works: once([...works, ...worksOfWord(id, turns, first?.text ?? "", first ? [first] : [], "")]), isPersons: false };
    return { works, isPersons: first === undefined || isPersonsOwn(first) };
  };

  return {
    isWork,
    isReport,
    giverOf,
    unfinished,
    promised,

    /** The part of its work that came to this end. */
    partOfEnd(giver: string, end: End): Message | undefined {
      return partOf(giver, end.session, end, end.at);
    },

    /** Whether a part a session waits for is for this work of it, or for the person's own turns; so too when nothing says it. */
    isPartFor(giver: string, part: Message | undefined, work: Message | null): boolean {
      const works = worksOfPart(giver, turnsIn(itemsOf(giver)), part);
      return works === null || (work ? works.some(m => m.id === work.id) : works.length === 0);
    },

    /** The work of a session that these ends of parts are for. */
    worksOf(id: string, ends: readonly End[]): readonly Message[] {
      const turns = turnsIn(itemsOf(id));
      return once(ends.flatMap((e) => {
        return worksOfPart(id, turns, partOf(id, e.session, e, e.at)) ?? onlyOne(id);
      }));
    },

    /** The harness says that a turn begins, and with what. */
    began(id: string, prompt: string) {
      prompts.set(id, prompt);
    },

    /** The turn the session is on, or was on last; `moment`: the one it was on then. */
    ofTurn(id: string, moment = ""): Whose {
      const all = turnsIn(itemsOf(id));
      const turns = moment ? all.filter(turn => itemAt(turn[0]) <= moment) : all;
      const prompt = moment ? undefined : prompts.get(id);
      const last = turns.at(-1);
      const first = last?.[0];
      if (!last || !first || !opens(first) || (prompt !== undefined && !has(last, prompt))) return fromJournal(id, turns, prompt);
      const isPersons = isMessage(first) && !isWake(first.text) && !(first.kind === "user" && first.sent) && messagesOf(id, first).every(isPersonsOwn);
      return { works: worksIn(id, turns, turns.length - 1), isPersons };
    },

    /** Whether the harness said that a turn begins, and it did not end yet. */
    isInTurn(id: string): boolean {
      return prompts.has(id);
    },

    /** The last thing said for this work that says something. */
    lastSaid(id: string, work: Message): string {
      const turns = turnsIn(itemsOf(id));
      const isFor = (turn: Turn, at: number): boolean => (turn[0] !== undefined && !opens(turn[0])) || worksIn(id, turns, at).some(m => m.id === work.id);
      for (const [at, turn] of [...turns.entries()].reverse()) {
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
      const turns = turnsIn(itemsOf(session.id));
      return running.filter((task) => {
        const began = turnOfTask(turns, task.id);
        if (began < 0) return true;
        const owners = worksIn(session.id, turns, began);
        return work ? owners.some(m => m.id === work.id) : owners.length === 0;
      });
    },
  };
};
