import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import { withLost } from "../shared/conversation-copy.ts";
import { alike, closestTo, plain, spoken, type Entry } from "../shared/decisions.ts";
import { isQuoted, putAt, sameWords, wordCount, type Brief, type Message, type Choice, type Question, type Recorded, type Side, type StateWrite } from "../shared/journal.ts";
import { diffLines, underHeading } from "../shared/news.ts";
import { isOpen, needWords, openNeeds, ownWords } from "../shared/needs.ts";
import { inWords } from "../shared/pictures.ts";
import { isSentAgents } from "../shared/status.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { onlyYouIn } from "../shared/topic-files.ts";
import { flatten, isWithin, movedPath } from "../shared/tree.ts";
import type { BriefNote, Chat, Disagreement, DisagreementSide, HookEvent, MessageNote, Need, Origin, Receipt, Session, TopicPage, Waiting } from "../shared/types.ts";
import { afterLimit, limitUntil, refusalIn, refusedAt, type GoesOn, type LeftAtLimit } from "../shared/usage-limit.ts";
import { AGENT_WROTE, spokenIn } from "../shared/tail.ts";
import { isWake } from "../shared/ends.ts";
import { promptsFrom } from "../shared/go-back.ts";
import { isFromHarness, NOT_WRITTEN, takenBackAt, USAGE_LIMIT, type ChatItem } from "../shared/transcript.ts";
import { itemAt } from "../shared/turns.ts";
import { aboveOf, isUnder } from "../shared/whose.ts";
import { aboveHeading, BRIEF_SHARE, buildCompacted, buildContext, buildOpen, contextText, fitUnsorted, isGivenWhole, STATE_SHORT, UNSORTED_SHARE, WHAT_IT_IS, type Context, type ContextInput, type ContextName, type ContextTopic, type Unsorted } from "./context.ts";
import { createCopies, type Copy } from "./copies.ts";
import { createDecisions, type RecordArgs } from "./decisions.ts";
import { createEnds, type Went } from "./ends.ts";
import { parseContext, withBody, withKey } from "./frontmatter.ts";
import { authorOf, createJournal, isCommand, isOwnCommand, nameFor, type MessageRef } from "./journal.ts";
import { hasSkillOrCommand } from "./folder.ts";
import { ANSWER_MAX } from "./mcp.ts";
import { createNews } from "./news.ts";
import { createOutside } from "./outside.ts";
import { changeFile } from "./safe-write.ts";
import { createSeen } from "./seen.ts";
import { createStateLength } from "./state-length.ts";
import type { Sessions } from "./sessions.ts";
import { findTranscript, readWhole, transcriptPath, type Shown, type Transcript } from "./transcript.ts";
import { cannotBeRead, chainOf, CONTEXT_FILE, filesOf, filesOnOffer, historyOf, inTopicDir, movedFile, mustBeWritable, read, readContextInput, resolveCwd, scanTopic, STATE_FILE, topicPaths, writtenAt } from "./workspace.ts";

// The topic's memory: its files, the journal of the person's words, and what every session is told of them. Any
// session under a topic can end or be replaced; what matters is here and not in it.

type MemoryDeps = {
  readonly root: string;
  readonly sessions: Pick<Sessions, "list" | "where" | "quietSince" | "running" | "carries" | "isDeleted" | "startedFrom">;
  /** A conversation by the harness's id. */
  readChat(resumeId: string, cwd: string): Transcript;
  /** How many tokens the session's chat has when the harness sums it up; 0 when it does not, or that is not known. */
  compactsAt?(id: string): number;
  /** Whether mag copies every conversation, or only what the runs of schedules said; every one when nobody says. */
  keepsAll?(): boolean;
  /** How a session stands, in words. */
  standing(session: Session): string;
  now?(): Date;
  /** Types a message of mag into a session, resuming it when it is closed. */
  tell?(session: string, text: string): void;
  /** For a run of a schedule: what the last run came to, as it is told that; "" for any other session, and for the first run. */
  lastRun?(session: string): string;
  /** The session was asked to write what the topic made of it is. */
  askedToDescribe?(session: string): void;
  /** Sends what the person picked, as their own words. */
  say?(session: string, text: string): void;
  /** The end of this session's turn will be told by another one: it is nothing to read by itself. */
  onHandled?(session: string): void;
  /** What the session took over counts from now on: the list looks different. */
  onTookOver?(session: string): void;
  /** Changes what a session proposed to the person. */
  needs?(session: string, next: (needs: readonly Need[]) => readonly Need[]): void;
  /** The usage limit broke off the session's turn: writes down what becomes of it. Says whether it goes on by itself. */
  atLimit?(session: string, then: Pick<GoesOn, "at" | "after"> | LeftAtLimit, until: string): boolean;
  /** Something is wrong that nobody waits to hear of: it goes to the errors log. */
  failed?(error: unknown): void;
  readonly gatherMs?: number;
};

type AskWhich = {
  readonly entry: string;
  readonly other?: string;
  /** Something found to be so, when the other is no entry. */
  readonly found?: string;
  readonly source?: string;
  readonly date?: string;
  readonly why: string;
  readonly proposal: string;
};

/** How many times a message left unsorted goes back to a session. After that it only stays visible on the page. */
const SHOWN_MAX = 3;
/** The hooks of one start come one after another: they read the files once. */
const SAME_START_MS = 4000;
/** A file is shown in the answer of a tool up to this length; the rest is for the words around it. */
const IN_ANSWER_MAX = ANSWER_MAX - 1000;
/** An older mag wrote its line about a state down so long after the file, at most. */
const STATE_LINE_MS = 1000;
/** The first message of a process is written down a moment before the process is there. */
const EARLY_MS = 1000;
/** In place of a message, where a refused decision names none. */
const WHOLE_TURN = "";
/** Between two transcripts read at the start, so that the window stays quick. */
const CATCH_UP_GAP_MS = 30;
/** In a turn that goes on, a conversation is copied this often at most: mag may be cut off before the turn ends. */
const COPY_EVERY_MS = 10 * 60_000;
/** The harness may write the line of a refusal a moment after its hook: how often it is looked for, and how long between. */
const LIMIT_LOOKS = 6;
const LIMIT_LOOK_MS = 400;
/** How many entries a new decision is held against at once, how many of them from topics beside, and how much of each. */
const CLOSEST = 10;
const CLOSEST_BESIDE = 2;
/** The same for each entry it took the place of. */
const CLOSEST_TO_REPLACED = 4;
const CLOSEST_CHARS = 500;
/** The same of what the topic says of itself and of where its work stands, a line each, and from what length a line says something. */
const CLOSEST_LINES = 7;
/** A text of so few lines is given whole: what is untrue in it may share no word with the decision. */
const FEW_LINES = 10;
const LINE_MIN = 15;
const SUMMARY_MAX = 200;
/** How many of the decisions a description does not know are named. */
const BEHIND_SHOWN = 4;
/** A quote of fewer words than this ("yes", "do it") says something only as the answer to what was just asked. */
const WORDS_BY_THEMSELVES = 3;
/** What one hook may tell a session; the harness cuts off what is over 10 000. */
const TOLD_MAX = 9700;

/** Where a chat begins anew because the harness deleted what was said before. */
const LOST = "Claude Code no longer has the conversation from before this. The chat began again from the files of the topic.";

/** Where a conversation is read from mag's copy, for its transcript is gone; and where there is nothing to read any more. */
const FROM_COPY = "From mag's copy: steps without what they did, no drawings";
const NOTHING_LEFT = "Nothing is left of what was said here";

/** One conversation of a session, as it is read. */
type Talk = {
  readonly own: string;
  readonly chat: Chat;
  /** The harness has nothing of it any more. */
  readonly isCopy: boolean;
  /** What is wrong with mag's copy; "" for nothing. */
  readonly trouble: string;
};

/** What a long state costs, for the session that made it so. */
const longStateNote = (file: string, state: string): string => {
  const reads = isGivenWhole(state) ? "every session that starts here reads all of it" : "a session that starts here is given only the beginning of it, as much as two parts of its context hold";
  return `${file} is ${state.trim().length} characters long now, and ${reads}. Move the details and what is finished to a file of their own, and name that file in the state.`;
};

const hash = (text: string): string => createHash("sha1").update(text).digest("hex");

const STATE_PARTS = ["state", "state-2"] as const;

/** What a session is given as it starts. All of it is about the topic it was in then, as the files said then. */
type Start = {
  readonly at: number;
  readonly conversation: string;
  readonly isCompacted: boolean;
  /** As the topic is called now; null once it is deleted. */
  readonly topic: string | null;
  /** A compaction began: what the session is given next is another start, however soon it comes. */
  readonly isLast?: true;
  readonly input: ContextInput;
  readonly context: Context;
  /** The parts as they were handed over: only what stands in them does the session have. */
  readonly handed: Partial<Context>;
};

export type MemoryHub = ReturnType<typeof createMemory>;

export const createMemory = (deps: MemoryDeps) => {
  const { root, sessions } = deps;
  const now = deps.now ?? (() => new Date());
  const journal = createJournal(root, now);

  const sessionOf = (id: string): Session | undefined => sessions.list().find(s => s.id === id);

  const copies = createCopies(root, deps.failed);

  /** The message of a session that was stopped before its answer began, until another one follows; `given`: its words are in the chat's box again. */
  const back = new Map<string, { readonly item: string; readonly text: string; readonly own: boolean; readonly given?: true }>();

  /** The first message each session's conversation went back to before, until its transcript shows that with the next one. */
  const wentBack = new Map<string, string>();

  /** Each session's conversation as it was read last, and what it was read from: it is good for as long as all of that is the same. */
  const conversations = new Map<string, { readonly from: readonly unknown[]; readonly chat: Chat }>();

  /** The session's whole conversation: also what stood before each /clear. */
  const conversation = (id: string): Chat => {
    const at = sessions.where(id);
    const onDisk = [...at.earlier, at.resumeId].map((own): OnDisk => ({ own, shown: deps.readChat(own, at.cwd), copy: copies.read(id, own) }));
    // Of an empty one the journal says whether something was said there.
    const said = onDisk.some(({ shown }) => shown.items.length === 0) ? journal.stamp(id) : "";
    const from = [said, at.lost, wentBack.get(id), back.get(id), ...onDisk.flatMap(({ own, shown, copy }) => [own, shown.stamp, shown.items, copy.stamp, copy.trouble])];
    const known = conversations.get(id);
    if (known?.from.length === from.length && known.from.every((part, i) => part === from[i])) return known.chat;
    const chat = readConversation(id, onDisk, at.lost);
    conversations.set(id, { from, chat });
    return chat;
  };

  const readConversation = (id: string, onDisk: readonly OnDisk[], lost: string): Chat => {
    const all = wholeOf(id, onDisk, lost);
    const to = wentBack.get(id);
    const from = to ? all.items.findIndex(i => i.id === to) : -1;
    const whole = from < 0 ? all : { ...all, stamp: `${all.stamp}:<${to}`, items: all.items.slice(0, from) };
    const stopped = back.get(id);
    return stopped?.given ? { ...whole, stamp: `${whole.stamp}:-${stopped.item}`, items: whole.items.filter(i => i.id !== stopped.item) } : whole;
  };

  /** What stands on the disk of a conversation. */
  type OnDisk = { readonly own: string; readonly shown: Transcript; readonly copy: Copy };

  /** One conversation as it is read: its transcript with what that lost put in from mag's copy, or the copy alone. */
  const readTalk = ({ own, shown: { holds, cameBack, ...shown }, copy }: OnDisk): Talk => {
    const items = withLost(shown.items, copy.items, { holds, cameBack });
    return {
      own,
      chat: { ...shown, stamp: [shown.stamp, items === shown.items ? "" : copy.stamp, copy.trouble].join("~"), items },
      isCopy: shown.items.length === 0 && items.length > 0,
      trouble: copy.trouble,
    };
  };

  /** Whether the journal has a message from the time of this conversation, which is empty, that stands in no other one. */
  const isGone = (id: string, talks: readonly Talk[], at: number): boolean => {
    const timesIn = (some: readonly Talk[]): readonly string[] => some.flatMap(t => t.chat.items.map(itemAt)).filter(Boolean);
    const before = talks[at - 1];
    // Of several in a row nobody knows which of them it was said in: it is told once.
    if (talks[at]?.chat.items.length !== 0 || talks[at].trouble || (before && before.chat.items.length === 0)) return false;
    const since = timesIn(talks.slice(0, at)).at(-1) ?? "";
    const until = timesIn(talks.slice(at + 1))[0];
    const shown = new Set(talks.flatMap(t => t.chat.items.flatMap(i => (i.kind === "left" ? i.items : [i]))).map(i => i.id));
    return journal.of(id).messages.some(m => m.uuid !== undefined && !m.dropped && !shown.has(m.uuid) && m.at > since && (until === undefined || m.at < until));
  };

  const wholeOf = (id: string, onDisk: readonly OnDisk[], lost: string): Chat => {
    const talks = onDisk.map(readTalk);
    const items = talks.flatMap(({ own, chat, isCopy, trouble }, i): readonly ChatItem[] => {
      const isCurrent = i === talks.length - 1;
      const gone = isGone(id, talks, i);
      // Nothing was said in it: the person went back from it to the one before.
      if (!isCurrent && !gone && !trouble && chat.items.every(item => item.kind === "command" && item.text === "/clear")) return [];
      return [
        ...(lost === own && chat.items.length > 0 ? [{ kind: "note" as const, id: "lost", text: LOST }] : []),
        ...(isCopy ? [{ kind: "note" as const, id: `copy-${own}`, text: FROM_COPY, source: "copy" as const }] : []),
        ...(gone ? [{ kind: "note" as const, id: `gone-${own}`, text: NOTHING_LEFT, source: "nothing" as const }] : []),
        ...chat.items,
        ...(trouble ? [{ kind: "note" as const, id: `trouble-${own}`, text: trouble, source: "trouble" as const }] : []),
        ...(isCurrent ? [] : [{ kind: "note" as const, id: `cleared-${own}`, text: "Cleared", cut: true as const }]),
      ];
    });
    const { chat, isCopy } = talks[talks.length - 1] as Talk;
    const noTranscript = isCopy || isGone(id, talks, talks.length - 1);
    return { ...chat, stamp: talks.map(t => t.chat.stamp).join(), items, ...(noTranscript && { noTranscript }) };
  };

  const talk = (id: string): readonly ChatItem[] => conversation(id).items;

  /**
   * Whether the harness took the message a session was started with. While nobody knows that, no later one says it. Only
   * once that one was dropped the next stands for it, and that is never a command to the harness itself.
   */
  const tookFirst = (id: string): boolean => {
    const own = journal.of(id).messages.filter((m, i) => m.by === "owner" && (i === 0 || !m.quiet));
    const first = own.find(m => m.uuid !== undefined || !m.dropped);
    return first?.uuid !== undefined;
  };

  /** Brings the session's journal up to its transcript. */
  const refresh = (id: string) => {
    const session = sessionOf(id);
    if (!session) return;
    const first = session.schedule ? "schedule" : session.by ? "agent" : undefined;
    journal.reconcile(id, {
      topic: session.topic,
      items: talk(id),
      ...(session.fork && { since: session.createdAt }),
      ...(first && { first }),
    });
    begin(id);
  };

  /** The sessions that took something over and whose first message was seen to be taken. */
  const begun = new Set<string>();
  /** It is to take something over, and nothing says yet that its first message was taken. */
  const isToBegin = (id: string): boolean => {
    if (begun.has(id) || !sessionOf(id)) return false;
    const { tookOver, tookWork } = sessions.startedFrom(id);
    return tookOver !== undefined || tookWork !== undefined;
  };
  const begin = (id: string) => {
    const session = sessionOf(id);
    if (begun.has(id) || !(session?.tookOver || session?.tookWork)) return;
    begun.add(id);
    ends.tookOver(id);
    deps.onTookOver?.(id);
  };

  const outside = createOutside(root, now);
  const decisions = createDecisions({ root, journal, now, refresh, onWrite: outside.wrote });
  const news = createNews({
    root,
    entriesOf: decisions.entriesOf,
    titleOf: decisions.titleOf,
    instead(file, entry) {
      return journal.changes().find(c => !c.undone && c.replaced.some(r => r.id === entry && r.file === file))?.entry;
    },
  });
  const ends = createEnds({
    journal,
    now,
    list: sessions.list,
    isDeleted(id) {
      return sessions.isDeleted(id);
    },
    titleOf: decisions.titleOf,
    itemsOf: talk,
    isWaitingForLimit(session) {
      return session.goesOn !== undefined || limitLooks.has(session.id);
    },
    send(session, text) {
      return deps.tell?.(session, text);
    },
    onHandled(session) {
      return deps.onHandled?.(session);
    },
    ...(deps.gatherMs !== undefined && { gatherMs: deps.gatherMs }),
  });

  /** The sessions whose turn broke off on the usage limit and whose transcript has no line of it yet: what the hook said, and the next look. */
  const limitLooks = new Map<string, { readonly said: string; readonly timer: NodeJS.Timeout }>();

  const seen = createSeen();
  const stateLength = createStateLength(STATE_SHORT, longStateNote);
  const shown = new Map<string, number>();
  /** The last decision of a topic that some session was told its description does not know, so that it is told once. */
  const staleTold = new Map<string, string>();
  /** What a session, or the next one of a topic ("topic:pay"), is to hear with its next step, and which wakes nobody. */
  const asides = new Map<string, readonly string[]>();
  const starts = new Map<string, Start>();
  /**
   * The messages a session was refused a decision about in the turn it is on, by key; WHOLE_TURN for one that says of no
   * message what it is about. `last` does not sort these: only the session knows whether that decision came in after all.
   */
  const refused = new Map<string, ReadonlySet<string>>();

  const keyOf = (m: MessageRef): string => `${m.session}|${m.id}`;
  const isWaiting = (m: Message): boolean => m.by === "owner" && !m.sorted && m.uuid !== undefined;
  const isBusy = (s: Session): boolean => s.status === "working" || s.status === "starting" || s.status === "needs-you";

  /** The messages of these sessions nobody has sorted. The one a session works on right now is in good hands. */
  const waitingIn = (list: readonly Session[]): readonly Message[] =>
    list
      .flatMap((s) => {
        const all = journal.of(s.id).messages.filter(m => m.by === "owner" && m.uuid !== undefined);
        const last = isBusy(s) ? all.at(-1)?.id : undefined;
        return all.filter(m => isWaiting(m) && m.id !== last);
      })
      .sort((a, b) => a.at.localeCompare(b.at));

  const inTopic = (topic: string): readonly Session[] => sessions.list().filter(s => s.topic === topic);

  /**
   * The topic a session goes by, for all it reads and records: the one it last started in, also when it stands in another
   * one since. Without a process it is the one it stands in, for it starts there. Null when that topic was deleted, or its
   * folder is gone past mag.
   */
  const goesBy = (session: Session): string | null => {
    const topic = starts.get(session.id)?.topic;
    if (topic === undefined || topic === session.topic) return session.topic;
    return topic !== null && existsSync(topicPaths(root, topic).dir) ? topic : null;
  };
  const goingBy = (topic: string): readonly Session[] => sessions.list().filter(s => goesBy(s) === topic);
  /** The state of the topic a session goes by. */
  const stateFor = (session: Session): string | null => {
    const topic = goesBy(session);
    return topic === null ? null : topicPaths(root, topic).state;
  };

  /** The decisions recorded from a message, or from a part of it, for the one who looks through the rest. */
  const recordedFrom = (m: Message): Unsorted["recorded"] => {
    const { messages, changes } = journal.of(m.session);
    const same = new Set(messages.filter(o => o.uuid === m.uuid).map(o => o.id));
    return changes
      .filter(c => !c.by && same.has(c.message))
      .map(c => ({ entry: c.undone ? "" : c.entry, lead: decisions.leadIn(c.text) }));
  };

  const asUnsorted = (m: Message, reader: Session): Unsorted => ({
    id: m.id,
    session: m.session,
    name: nameFor(reader.id, m),
    text: m.text,
    answers: m.answers,
    recorded: recordedFrom(m),
    where: m.session === reader.id ? "" : (sessionOf(m.session)?.name ?? "another session"),
    shown: shown.get(keyOf(m)) ?? 0,
  });
  const hasShowsLeft = (m: Unsorted): boolean => m.shown < SHOWN_MAX;

  /** What waits in the session itself, however often it was brought up. */
  const waitingOf = (session: Session, prompt = ""): readonly Unsorted[] => {
    const text = sameWords(prompt);
    const own = journal.of(session.id).messages.filter(isWaiting);
    const current = [...own].reverse().find(m => sameWords(m.text) === text);
    return own.filter(m => m !== current).map(m => asUnsorted(m, session));
  };
  const unsortedOf = (session: Session, prompt = ""): readonly Unsorted[] => waitingOf(session, prompt).filter(hasShowsLeft);

  /** What waits in the other sessions of its topic that do nothing now: nobody goes on there, so one that starts looks at it. */
  const unsortedBeside = (session: Session): readonly Unsorted[] =>
    waitingIn(goingBy(session.topic).filter(s => s.id !== session.id && !isBusy(s)))
      .map(m => asUnsorted(m, session))
      .filter(hasShowsLeft);

  /** The sessions whose plan was accepted, until a hook says that they plan again: the result of that very call may still name the old mode. */
  const planAccepted = new Set<string>();
  /** Nothing is written while a session plans, so what waits is not brought up then: it would be shown its few times in vain. */
  const isPlanning = (session: Session, event?: HookEvent): boolean => (event?.permission_mode ?? session.info?.mode) === "plan";

  /**
   * What changed, what ended and what is not sorted, as much as one hook may say. The rest comes with the next one.
   * `beside`: the id of the message or the call it is told with. `asked`: what that message wants, when it wants something.
   */
  const toldNow = (session: Session, unsorted: readonly Unsorted[], beside: string, asked = ""): string => {
    const topic = goesBy(session);
    const addressed = [session.id, ...(topic === null ? [] : [`topic:${topic}`])];
    const along = addressed.flatMap(to => asides.get(to) ?? []).map(text => `mag: ${text}`).join("\n");
    const changed = topic === null ? { text: "", rewritten: [] } : news.told(session.id, topic, TOLD_MAX - along.length - "\n\n".length);
    for (const { file, before, after } of changed.rewritten) if (seen.has(session.id, file, before)) seen.got(session.id, file, after);
    const parts = [along, changed.text];
    for (const to of addressed) asides.delete(to);
    const room = () => TOLD_MAX - parts.join("\n\n").length;
    if (asked && topic !== null) parts.push(news.closest(session.id, asked, room()));
    parts.push(ends.along(session.id, room(), beside));
    const head = "mag: earlier messages of the person that are not sorted yet. What one of them settles for good belongs in record_decision (with its id as `message`), without what was recorded from it already; the ids of those with nothing, or nothing more, go to no_decision, all in one call.";
    const { lines, fitting } = fitUnsorted(unsorted, room() - head.length);
    if (lines.length > 0) parts.push([head, ...lines].join("\n"));
    countShown(fitting);
    return parts.filter(Boolean).join("\n\n");
  };

  /**
   * The person wrote in the session instead of pressing the button of what it proposed there. The talk went on, so the
   * proposal is gone; the agent hears of it with its next step.
   */
  const wroteOn = (id: string, text: string) => {
    const session = sessionOf(id);
    if (!session || isCommand(text)) return;
    // What it proposes in the turn it is on they have not seen yet. A question kept by a mag of before goes too.
    const passed = openNeeds(session);
    deps.needs?.(id, needs => needs.filter(n => isOpen(n) && !passed.some(p => p.id === n.id)));
    if (passed.length === 0) return;
    tellAlong(
      id,
      `you proposed to the person: ${passed.map(n => `"${needWords(n)}"`).join("; ")}. They wrote on instead of pressing the button, so it is no longer before them. Propose it again only when it is still wanted.`,
    );
  };

  /** A prompt the person typed past mag, in the session's terminal. */
  const isTypedThere = (id: string, prompt: string): boolean =>
    !isFromHarness(prompt) && authorOf(prompt) === "owner" && !journal.of(id).messages.some(m => sameWords(m.text) === sameWords(prompt));

  /**
   * The words of a message that wants something of the session: the person's, or another session's that gives it work.
   * What it quotes is not its own. "" for one of mag or of the harness, and for a report of a session under this one.
   */
  const askedIn = (session: Session, prompt: string, message: Message | undefined): string => {
    const from = sessionOf(message?.from ?? "");
    if (isFromHarness(prompt) || (message?.by ?? authorOf(prompt)) === "mag" || (from && isUnder(from, session.id, sessions.list()))) return "";
    return ownWords(inWords((message?.text ?? prompt).replace(AGENT_WROTE, ""))).trim();
  };

  /**
   * The person's message with these words, for what only they may order: in this session, in one it comes from, or in one
   * that took it over. When they said them more than once, the newest message decides what they mean, and of two at one
   * time the nearest. A schedule's recipe is their order to its runs; what they took back is none.
   */
  const personSaid = (id: string, quote: string): Message | null => {
    refresh(id);
    const line = (own: string, seen: readonly string[] = []): readonly string[] => {
      const session = seen.includes(own) ? undefined : sessionOf(own);
      if (!session) return seen;
      return aboveOf(session, sessions.list()).reduce<readonly string[]>((known, next) => line(next, known), [...seen, own]);
    };
    // The nearest session comes last, so that its message is the last of those from one time.
    const theirs = [...line(id)]
      .reverse()
      .flatMap(own => journal.of(own).messages.filter(m => !m.dropped && (m.by === "owner" || (m.by === "schedule" && own === id))))
      .sort((a, b) => a.at.localeCompare(b.at));
    const holds = (m: Message) => isQuoted(quote, ownWords(m.text));
    if (wordCount(quote) >= WORDS_BY_THEMSELVES) return theirs.filter(holds).at(-1) ?? null;
    const last = theirs.filter(m => m.session === id && !isCommand(m.text)).at(-1);
    return last && holds(last) ? last : null;
  };

  /** When a session's conversation was last copied, in ms. */
  const copiedAt = new Map<string, number>();

  /** What mag copies of a session's conversations. The one place that decides it. */
  const whatToCopy = (session: Session): "all" | "said" | "nothing" => (deps.keepsAll?.() ?? true ? "all" : session.schedule ? "said" : "nothing");

  /** Brings mag's copy of a conversation of the session up to its transcript. */
  const copy = (id: string, own: string, shown: Shown) => {
    const session = sessionOf(id);
    const what = session ? whatToCopy(session) : "nothing";
    if (what !== "nothing") copies.keep(id, own, what === "all" ? shown : { ...shown, items: shown.items.filter(i => i.kind === "user" || i.kind === "assistant") });
  };

  /** The same for the one the session is on now. */
  const copyNow = (id: string) => {
    if (!sessionOf(id)) return;
    const at = sessions.where(id);
    copiedAt.set(id, now().getTime());
    copy(id, at.resumeId, deps.readChat(at.resumeId, at.cwd));
  };

  /** The usage limit broke off the session's last turn: its transcript says until when. Whoever gave that work hears of an end only when it does not go on. */
  const atLimit = (id: string, said: string, looks = LIMIT_LOOKS) => {
    // Only the conversation it is on: a turn from before a /clear is not the beginning of this one.
    const at = sessions.where(id);
    const { items } = deps.readChat(at.resumeId, at.cwd);
    const then = afterLimit(items, now());
    if (then === null && looks > 0) {
      limitLooks.set(id, { said, timer: setTimeout(() => lookAgain(id, looks - 1), LIMIT_LOOK_MS) });
      return;
    }
    if (!deps.atLimit?.(id, then ?? "no-time", limitUntil(items, now()))) ends.ended(id, said, true);
    ends.look(id);
  };

  /** Looks for the line of the refusal once more; with no looks left it is settled now. Nothing when it is known already. */
  const lookAgain = (id: string, looks: number) => {
    const look = limitLooks.get(id);
    clearTimeout(look?.timer);
    limitLooks.delete(id);
    if (look && sessionOf(id)) atLimit(id, look.said, looks);
  };

  /** The workspace is closed: what is still being read is not written to it any more. */
  let isDisposed = false;

  /** What the topic says of itself. */
  const bodyOf = (file: string): string => parseContext(read(file)).body;
  /** What a session is given of a file it may write anew: of a context.md without its front matter. */
  const textOf = (file: string): string => (basename(file) === CONTEXT_FILE ? bodyOf(file) : read(file));

  /** The file a call of the harness's own tools wrote to. A command says of none that it wrote there: it may only read it. */
  const writes = (event: HookEvent) => (file: string): boolean =>
    ["Edit", "Write", "MultiEdit"].includes(event.tool_name ?? "") && event.tool_input?.file_path === file;

  /** The person's own message came as a paste: its marks say otherwise to the model. */
  const pasteNote = (id: string, prompt: string): string => {
    if (!prompt.includes("<pasted_content")) return "";
    const sent = journal.of(id).messages.filter(m => sameWords(m.text) === sameWords(prompt)).at(-1);
    return sent?.by === "owner"
      ? "mag: the person wrote this message themself, in mag. The pasted_content marks only come from how it was handed over: all of it is their own words to you."
      : "";
  };

  /** The lines a text is made of, without its headings. */
  const linesOf = (text: string): readonly string[] =>
    text.split("\n").map(l => plain(l.replace(/^\s*(?:[-*+]|\d+[.)]|>)\s+/, ""))).filter(l => l.length >= LINE_MIN && !l.startsWith("#"));

  /** What the topic says of itself and of its work that is closest to a decision: the files nobody else holds against it. */
  const linesCloseTo = (text: string, topic: string): readonly string[] => {
    const paths = topicPaths(root, topic);
    const all = [
      ...linesOf(bodyOf(paths.context)).map(line => ({ line, where: "the description" })),
      ...linesOf(read(paths.state)).map(line => ({ line, where: "the state" })),
    ];
    return closestTo(text, all, l => l.line)
      .filter(l => all.length <= FEW_LINES || alike(l.line, text) > 0)
      .slice(0, CLOSEST_LINES)
      .map(l => `- ${l.where}: "${l.line.length > CLOSEST_CHARS ? `${l.line.slice(0, CLOSEST_CHARS)}…` : l.line}"`);
  };

  const noteOf = (b: Brief): BriefNote => ({
    change: b.change,
    what: "description",
    topic: b.topic,
    title: decisions.titleOf(b.topic),
    file: b.file,
    ...diffLines(parseContext(b.before).body, parseContext(b.after).body),
    state: b.undone ? "undone" : read(b.file) === b.after ? "there" : "changed",
  });

  const isAsWritten = (write: StateWrite, text: string): boolean => write.wrote === hash(text);
  /**
   * What a session wrote as the state: what the file says now, or what one that wrote there later found, when that is
   * still the very text; null when nobody has it any more. `all`: every state that was written, in any session.
   */
  const stateAfter = (write: StateWrite, all: readonly StateWrite[]): string | null =>
    [read(write.file), ...all.filter(s => s.file === write.file).map(s => s.before)].find(text => isAsWritten(write, text)) ?? null;
  const stateNotes = (states: readonly StateWrite[]): readonly (BriefNote & Pick<StateWrite, "message">)[] => {
    if (states.length === 0) return [];
    const all = journal.states();
    const titles = new Map([...new Set(states.map(s => s.topic))].map(topic => [topic, decisions.titleOf(topic)]));
    return states.map((write) => {
      const after = stateAfter(write, all);
      return {
        change: write.change,
        message: write.message,
        what: "state",
        topic: write.topic,
        title: titles.get(write.topic) ?? "",
        file: write.file,
        ...(after === null ? { came: [], gone: [] } : diffLines(write.before, after)),
        state: write.undone ? "undone" : isAsWritten(write, read(write.file)) ? "there" : "changed",
      };
    });
  };

  const tellAlong = (to: string, text: string) => void asides.set(to, [...(asides.get(to) ?? []), text]);

  const countShown = (list: readonly Unsorted[]) => {
    for (const m of list) shown.set(keyOf(m), m.shown + 1);
  };

  /** The other open sessions in the topic and below it, as they stand: what one said last or proposed would read here like something settled. */
  const workIn = (session: Session): readonly string[] =>
    sessions
      .list()
      .filter(s => !s.hidden && s.id !== session.id && isWithin(session.topic, s.topic))
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      .map((s) => {
        const place = s.topic === session.topic ? "" : ` in "${decisions.titleOf(s.topic)}"`;
        return `- "${s.name}"${place} · ${deps.standing({ ...s, needs: [] })}`;
      });

  /** A state a session wrote through mag, as it says it now; null once it was written past mag, or taken back. */
  const lastWrite = (file: string): StateWrite | null => {
    const last = journal.states().filter(s => s.file === file).reduce<StateWrite | null>((a, b) => (a && a.at > b.at ? a : b), null);
    if (!last || last.undone || (last.wrote !== undefined && !isAsWritten(last, read(file)))) return null;
    const late = Date.parse(last.at) - Date.parse(writtenAt(file));
    return late >= 0 && late < STATE_LINE_MS ? last : null;
  };

  /** When a state was written, by whom, and whether its topic's sessions did something since: it may be behind them. */
  const writtenLine = (topic: string, { state, stateFile }: Pick<ContextInput, "state" | "stateFile">, reader = ""): string => {
    if (state.trim() === "") return "";
    const at = writtenAt(stateFile);
    const by = lastWrite(stateFile);
    const author = by?.session === reader ? "this session" : `the session "${sessionOf(by?.session ?? "")?.name ?? "another one"}"`;
    // The turn it was written in ended after it too, and that says nothing.
    const isItsTurn = (s: Session): boolean => s.id === by?.session && (s.began ?? "") <= at;
    const since = goingBy(topic).filter(s => (s.saidAt ?? "") > at && !isItsTurn(s)).length;
    return [
      `Written ${at.slice(0, 16).replace("T", " ")} UTC${by ? ` by ${author}` : ""}.`,
      ...(since > 0 ? [`Since then ${since === 1 ? "a session of the topic" : `${since} sessions of the topic`} ended a turn: what came of it may not stand here.`] : []),
    ].join(" ");
  };

  const readStart = (session: Session, relation: string): Pick<Session, "topic"> & Pick<Start, "input" | "context"> => {
    const { topic } = session;
    const files = readContextInput(root, topic);
    const lastRun = deps.lastRun?.(session.id);
    const input = { ...files, stateWritten: writtenLine(topic, files, session.id), ...(lastRun && { lastRun }), ...(relation && { relation }), ...(session.describes && { describes: true }) };
    return { topic, input, context: buildContext(input) };
  };

  /** What stands in a part that was handed over, the session has from now on; what was cut or left out it has not. */
  const noteHanded = (id: string, name: ContextName, text: string, { input, context, handed }: Start) => {
    if (text === "") return;
    const { chain, state, stateFile } = input;
    const own = chain.slice(-1);
    const above = chain.slice(0, -1);
    const gotBodies = (topics: readonly ContextTopic[], headingOf: (t: ContextTopic) => string) => {
      for (const t of topics) if (t.body !== "" && text.includes(`${headingOf(t)}\n${t.body}`)) seen.got(id, t.contextFile, t.body);
    };
    switch (name) {
      case "topic":
        return gotBodies(own, () => WHAT_IT_IS);
      case "above":
      case "above-2":
        gotBodies(above, aboveHeading);
        return news.handed(id, text, above);
      case "decisions":
      case "decisions-2":
        return news.handed(id, text, own);
      case "state":
      case "state-2":
        if (isGivenWhole(state) && STATE_PARTS.every(part => context[part] === "" || handed[part] !== undefined)) seen.got(id, stateFile, state);
    }
  };

  /** Why a session's text was not written, with what the file says now: from then on it has that, when it was given all of it. */
  const refusalWith = (session: string, file: string, text: string, why: string): string => {
    if (text.length > IN_ANSWER_MAX) return `${NOT_WRITTEN} ${why}. It is ${text.length} characters long, too much to be shown here: read all of ${file}, and write it with your own Write tool`;
    seen.got(session, file, text);
    return `${NOT_WRITTEN} ${why}. It says now:\n\n${text.trim()}\n\nCall again with the text that takes this into account.`;
  };

  /** The session wrote a description or a state with a tool of the harness: it has it, unless somebody else wrote there too. */
  const noteWritten = (session: Session, event: HookEvent) => {
    const { file_path: file, ...input } = event.tool_input ?? {};
    if (typeof file !== "string" || !writes(event)(file)) return;
    const isKept = file === stateFor(session) || inTopicDir(root, "")(file);
    if (isKept && input.content === read(file)) seen.got(session.id, file, textOf(file));
    else seen.edited(session.id, file, input, () => textOf(file));
  };

  /** The part "open", for a session that is given it now: what stands in it counts as shown. */
  const giveOpen = (reader: Session, { topic, input, isCompacted }: Start): string => {
    if (topic === null) return "";
    const session = { ...reader, topic };
    const unsorted = isPlanning(session) ? [] : [...(isCompacted ? [] : unsortedOf(session)), ...unsortedBeside(session)];
    const { lines, fitting } = fitUnsorted(unsorted, UNSORTED_SHARE);
    countShown(fitting);
    return buildOpen({ ...input, work: workIn(session), unsorted: lines });
  };

  /** What there is to say of a state that is long since this call of a harness's tool. */
  const lengthNotes = (session: Session, event: HookEvent): readonly string[] => {
    const own = stateFor(session);
    const isByCommand = own !== null && stateLength.grew(session.id, own) && event.tool_name === "Bash";
    const { file_path: named } = event.tool_input ?? {};
    const isState = (file: string): boolean => file === own || (basename(file) === STATE_FILE && inTopicDir(root, "")(file));
    const file = isByCommand ? own : typeof named === "string" && writes(event)(named) && isState(named) ? named : "";
    return file ? [stateLength.noteFor(session.id, file, read(file))].filter(Boolean) : [];
  };

  const receiptOf = (change: Recorded): Receipt => {
    const { state, entry } = decisions.standingOf(change);
    return {
      change: change.change,
      topic: change.topic,
      title: decisions.titleOf(change.topic),
      kind: change.kind,
      // What was written then: a later change does not say that it was said so.
      text: change.text,
      lead: decisions.leadIn(change.text),
      words: entry?.row ? entry.text : spoken(entry?.text ?? change.text),
      now: entry && state !== "there" ? entry.lead : "",
      mine: change.by === "claude",
      file: change.file,
      replaced: change.replaced.map(r => r.lead),
      amended: (change.amended ?? []).map(a => ({
        title: decisions.titleOf(a.topic),
        topic: a.topic,
        lead: decisions.leadIn(a.text),
        before: decisions.wordsIn(a.raw),
        now: spoken(a.text),
      })),
      against: (change.against ?? []).map(a => ({ title: decisions.titleOf(a.topic), lead: a.lead })),
      choice: state === "there" && !change.kept && decisions.ruleOf(change) !== null,
      state,
    };
  };

  const disagreementOf = (q: Question): Disagreement => {
    const entries = q.sides.map(s => (s.file && s.entry ? decisions.entriesOf(s.file).find(e => e.id === s.entry) : undefined));
    const missing = q.sides.some((s, i) => s.entry !== undefined && !entries[i]);
    const side = (i: 0 | 1): DisagreementSide => {
      const { text, date, source, file } = q.sides[i];
      return { text: spoken(entries[i]?.text ?? text), date, source, file: file ?? "" };
    };
    return { id: q.id, session: q.session, at: q.at, sides: [side(0), side(1)], why: q.why, proposal: q.proposal, state: q.pick ?? (missing ? "gone" : "open") };
  };
  /** The open questions one of whose statements stands in the topic, or which were asked there. */
  const openQuestions = (topic: string): readonly Disagreement[] =>
    journal
      .questions()
      .filter(q => !q.pick && (q.topic === topic || q.sides.some(s => s.topic === topic)))
      .map(disagreementOf)
      .filter(q => q.state === "open");

  const isUntaken = (m: Message): boolean => !m.uuid && !m.dropped && !isOwnCommand(m.text, name => hasSkillOrCommand(sessions.where(m.session).cwd, name));

  const lastBegan = (id: string): number => {
    const session = sessionOf(id);
    return Date.parse(session?.began ?? session?.createdAt ?? "");
  };

  const untaken = (id: string): readonly Message[] => {
    refresh(id);
    return journal.of(id).messages.filter(m => m.by !== "mag" && isUntaken(m) && Date.parse(putAt(m)) >= lastBegan(id) - EARLY_MS);
  };

  /**
   * What was said to the session, by the person or another session, and is not in its conversation: all of it once the
   * process is gone. While one runs, what was not sent to this one, and what was typed into it and did not become a
   * message.
   */
  const unsentIn = (id: string): readonly Message[] => {
    const isClosed = sessionOf(id)?.status === "closed";
    const since = isClosed ? "" : sessions.quietSince(id);
    const isDue = (m: Message): boolean => isClosed || isLeftBehind(m) || Date.parse(putAt(m)) >= Date.parse(since) - EARLY_MS;
    const missing = (): readonly Message[] => journal.of(id).messages.filter(m => m.by !== "mag" && isUntaken(m) && isDue(m));
    if (missing().length === 0) return [];
    // The transcript has the last word.
    refresh(id);
    return missing();
  };

  /** Whether it was sent before the process that runs, and is not on its way to that one. */
  const isLeftBehind = ({ id, session }: Message): boolean => sessions.running(session) && !sessions.carries(session, id);

  /** Claude may have begun on it before its process was gone. */
  const isUnclear = (m: Message): boolean => m.put?.k !== "held" && (sessionOf(m.session)?.status === "closed" || isLeftBehind(m));

  const chat = (id: string, stamp?: string): Chat | null => {
    // Its transcript may say only now that the first message was taken.
    if (isToBegin(id)) refresh(id);
    const unsent = unsentIn(id);
    const said = conversation(id);
    const { messages, changes, questions, briefs, states } = journal.of(id);
    const session = sessionOf(id);
    const closed = session?.status === "closed";
    const rules = changes.flatMap(c => (c.against ?? []).flatMap(a => topicPaths(root, a.topic).lists));
    const asked = questions.flatMap(q => q.sides.flatMap(s => (s.file ? [s.file] : [])));
    const files = [...new Set([...changes.map(c => c.file), ...rules, ...asked])].map(decisions.stampOf);
    const told = [...new Set([...briefs, ...states].map(b => b.file))].map(writtenAt);
    const compactsAt = deps.compactsAt?.(id) ?? 0;
    const startedHere = sessions.list().filter(s => s.asked?.session === id);
    const next = [said.stamp, journal.stamp(id), closed ? "closed" : "", String(compactsAt), unsent.map(m => m.id).join(), startedHere.map(s => s.id).join(), ...files, ...told].join("|");
    if (stamp === next) return null;
    const notes = new Map<string, MessageNote>();
    const statesWritten = stateNotes(states);
    for (const m of messages) {
      const receipts = changes.filter(c => c.message === m.id).map(receiptOf);
      const written = [...briefs.filter(b => b.message === m.id).map(noteOf), ...statesWritten.filter(s => s.message === m.id)];
      // What was recorded from the parts of a message stands under the whole, which was written down after them.
      const parts = notes.get(m.uuid ?? "");
      const started = startedHere.filter(s => s.asked?.message === m.id).map(s => s.id);
      const isPlain = !parts && receipts.length + written.length + started.length === 0 && m.by === "owner";
      if (!m.uuid || isPlain) continue;
      notes.set(m.uuid, {
        message: m.id,
        by: m.by,
        receipts: [...(parts?.receipts ?? []), ...receipts],
        briefs: [...(parts?.briefs ?? []), ...written],
        started: [...(parts?.started ?? []), ...started],
      });
    }
    return {
      ...said,
      stamp: next,
      compactsAt,
      notes: Object.fromEntries(notes),
      questions: Object.fromEntries(questions.map(q => [q.id, disagreementOf(q)])),
      unsent: unsent.map(m => ({ id: m.id, text: m.text, at: m.at, ...(isUnclear(m) && { unclear: true as const }) })),
    };
  };

  const page = (topic: string, stamp?: string): TopicPage | null => {
    const paths = topicPaths(root, topic);
    const above = chainOf(topic)
      .slice(0, -1)
      .map(t => ({ topic: t, paths: topicPaths(root, t) }));
    const here = inTopic(topic);
    const mark = (file: string): string => (existsSync(file) ? `${statSync(file).size}:${statSync(file).mtimeMs}` : "-");
    const elsewhere = outside.of(topic);
    const questions = openQuestions(topic);
    const files = filesOf(root, topic);
    const reports = ends.reports(topic);
    const backlogs = flatten(scanTopic(root, topic)).map(t => ({ topic: t.path, file: topicPaths(root, t.path).backlog }));
    const unreadable = [...paths.lists, paths.state, paths.backlog].filter(file => cannotBeRead(paths, file));
    const next = [
      ...[paths, ...above.map(a => a.paths)].flatMap(p => [p.context, p.state, ...p.lists]).map(mark),
      ...backlogs.map(b => mark(b.file)),
      ...here.map(s => `${journal.stamp(s.id)}${isBusy(s) ? "!" : ""}`),
      ...questions.map(q => `${q.id}:${q.sides.map(s => s.text.length).join()}`),
      files.map(f => `${f.path}:${f.at}`).join(),
      reports.map(r => `${r.id}:${r.topic}:${r.session}:${r.name}:${r.toName}`).join(),
      unreadable.join(),
      elsewhere ? `${elsewhere.since}:${[...elsewhere.added, ...elsewhere.gone, ...elsewhere.changed.map(c => c.after)].map(e => e.id).join()}` : "",
    ].join("|");
    if (stamp === next) return null;
    const own = decisions.own(topic);
    const ids = new Set(own.map(e => e.id));
    const origins = journal.changes().flatMap((c): readonly (readonly [string, Origin])[] => {
      if (c.undone || c.topic !== topic || !ids.has(c.entry)) return [];
      const message = journal.of(c.session).messages.find(m => m.id === c.message);
      return [[c.entry, { quote: c.quote, session: sessionOf(c.session) ? c.session : "", item: message?.uuid ?? "", at: message?.at ?? c.at }]];
    });
    return {
      stamp: next,
      dir: paths.dir,
      brief: bodyOf(paths.context),
      briefFile: paths.context,
      state: read(paths.state).trim(),
      stateFile: paths.state,
      stateAt: writtenAt(paths.state),
      onlyYou: backlogs.flatMap(b => onlyYouIn(read(b.file)).map(text => ({ topic: b.topic, text }))),
      decisions: own,
      decisionsFiles: paths.lists.filter(file => read(file).trim() !== ""),
      origins: Object.fromEntries(origins),
      historyFiles: paths.lists.map(historyOf).filter(file => existsSync(file)),
      above: above
        .map(a => ({
          topic: a.topic,
          title: decisions.titleOf(a.topic),
          rules: bodyOf(a.paths.context),
          rulesFile: a.paths.context,
          decisions: decisions.own(a.topic),
          decisionsFile: a.paths.decisions,
        }))
        .filter(a => a.rules !== "" || a.decisions.length > 0),
      waiting: waitingIn(here).map((m): Waiting => ({ id: m.id, session: m.session, item: m.uuid ?? "", text: m.text, at: m.at })),
      offers: filesOnOffer(root, topic),
      questions,
      reports,
      elsewhere,
      unreadable,
      files,
      cwd: resolveCwd(root, topic),
    };
  };

  /** An entry with all its words: what a new decision makes untrue is often not in the first ones. */
  const line = (topic: string, here: string, e: Entry): string => {
    const words = spoken(e.text).replace(/\s+/g, " ");
    const where = [topic === here ? "" : `in "${decisions.titleOf(topic)}"`, e.kind === "force" ? underHeading(e) : ""].filter(Boolean).join(", ");
    return `- ^${e.id}${where && ` (${where})`}${e.kind === "leaning" ? " (leaning)" : e.kind === "dropped" ? " (turned down)" : ""} ${words.length > CLOSEST_CHARS ? `${words.slice(0, CLOSEST_CHARS)}…` : words}`;
  };

  /**
   * The entries of any topic that a decision is most likely to touch; not many from the topics that are only beside.
   * First those like the ones it took the place of: what rested on an old decision may go with it, in quite other words
   * than the new one has.
   */
  const closeTo = (text: string, replaced: readonly string[], topic: string, not: ReadonlySet<string>) => {
    const all = decisions.acrossTopics(topic).filter(f => !not.has(f.entry.id));
    const nearest = (to: string, max: number) => {
      let beside = 0;
      return closestTo(to, all, f => f.entry.text)
        .filter(f => isWithin(f.topic, topic) || isWithin(topic, f.topic) || ++beside <= CLOSEST_BESIDE)
        .slice(0, max);
    };
    return [...new Set([...replaced.flatMap(old => nearest(old, CLOSEST_TO_REPLACED)), ...nearest(text, CLOSEST)])];
  };

  /**
   * Sorts the message of a decision when that was the last one in it, else says what still waits. Calls made side by side
   * can have the last one go through and one before it refused, and a call can name another message than its quote is from.
   */
  const sortedWith = (session: string, change: Recorded, isLast: boolean, name?: string): string => {
    const message = journal.of(change.session).messages.find(m => m.id === change.message);
    const named = name ? journal.named(session, name) : null;
    if (!message) return "";
    const called = nameFor(session, message);
    if (named && keyOf(named) !== keyOf(message)) {
      const waiting = [message, named].filter(m => !m.sorted).map(m => nameFor(session, m));
      return `Its words are in message ${called}, not in ${nameFor(session, named)}.${waiting.length > 0 ? ` Not sorted yet: ${waiting.join(", ")}. Record what is left in ${waiting.length > 1 ? "them" : "it"}, or give the id to no_decision when nothing is.` : ""}`;
    }
    if (message.sorted) return "";
    if (!isLast) return `Its message ${called} still waits for the rest: record what is left, or give the id to no_decision when nothing is.`;
    const notes = refused.get(session);
    if (notes?.has(keyOf(message)) || notes?.has(WHOLE_TURN)) {
      return `A call before this one was refused, so \`last\` did not sort its message ${called}: when everything in it is recorded, give its id to no_decision.`;
    }
    journal.sort([message]);
    return "";
  };

  return {
    journal,
    decisions,
    refresh,
    tookFirst,
    chat,

    /** The topic the session reads and records by; null when that one was deleted since it started there. */
    goesBy(id: string): string | null {
      const session = sessionOf(id);
      return session ? goesBy(session) : null;
    },

    /** The sessions that asked which of two statements holds and have no pick yet. */
    asksWhich(): ReadonlySet<string> {
      return new Set(journal.questions().filter(q => !q.pick && disagreementOf(q).state === "open").map(q => q.session));
    },
    /**
     * Whether something that was said there did not reach Claude, or may have: it waits for the person, with Send and Drop.
     * Nothing waits in a session they closed; and one whose process ended or did not start says that instead of what
     * was lost with it.
     */
    missed(id: string): NonNullable<Session["missed"]> | "" {
      const session = sessionOf(id);
      if (!session || session.hidden) return "";
      const unsent = unsentIn(id);
      if (session.status === "closed" && session.ended && !unsent.some(isUnclear)) return "";
      return unsent.some(isUnclear) ? "unclear" : unsent.length > 0 ? "lost" : "";
    },
    /** When the person last wrote in a session: a command to Claude Code, and a message they took back, are no writing. */
    lastWrote(id: string): string | undefined {
      return journal.of(id).messages.filter(m => m.by === "owner" && !m.quiet && !m.dropped).map(m => m.at).sort().at(-1);
    },
    /** The files that chat is read from: the conversation and the journal. */
    chatFiles(id: string): readonly string[] {
      const at = sessions.where(id);
      return [transcriptPath(at.resumeId, at.cwd) ?? [], journal.fileOf(id)].flat();
    },
    page,

    /**
     * Every session's journal up to its transcript, for what was said while mag was closed or as it crashed; and then
     * the work that ended meanwhile. `alone`: no other mag runs these sessions right now.
     */
    catchUp(alone = true) {
      // From now on a change in a file is seen, whoever makes it.
      for (const topic of flatten(scanTopic(root))) outside.of(topic.path);
      for (const s of sessions.list()) begin(s.id);
      const behind = sessions.list().filter((s) => {
        // One that never ran here is another program's.
        if (!s.info) return false;
        const at = sessions.where(s.id);
        const file = findTranscript(at.resumeId, at.cwd);
        const own = journal.fileOf(s.id);
        return file !== null && !(existsSync(own) && statSync(own).mtimeMs >= statSync(file).mtimeMs);
      });
      const next = (i: number) => {
        const session = behind[i];
        if (!session) {
          if (alone) ends.rebuild();
          return;
        }
        try {
          refresh(session.id);
        } catch (e) {
          // eslint-disable-next-line no-console -- nobody waits for this, and the next look tries again
          console.error(`The journal of "${session.name}" was not brought up to date:`, e);
        }
        setTimeout(() => next(i + 1), CATCH_UP_GAP_MS);
      };
      next(0);
    },

    /**
     * Copies what the harness still has of every session, the one silent longest first: its transcripts are the next to
     * be deleted. They are read in pieces and kept nowhere, so that the window stays quick.
     */
    async copyAll() {
      for (const { id } of [...sessions.list()].sort((a, b) => a.lastActiveAt.localeCompare(b.lastActiveAt))) {
        // Deleted while the others were read.
        const at = sessionOf(id) ? sessions.where(id) : { earlier: [], resumeId: "", cwd: "" };
        for (const own of [...at.earlier, at.resumeId]) {
          const file = own ? findTranscript(own, at.cwd) : null;
          if (!file) continue;
          try {
            const shown = await readWhole(file);
            if (isDisposed) return;
            copy(id, own, shown);
          } catch (e) {
            // eslint-disable-next-line no-console -- nobody waits for this, and the next look tries again
            if (existsSync(file)) console.error("A conversation could not be read for its copy:", e);
          }
        }
      }
    },

    /** Whether the session is in plan mode now: nothing is written for it then. */
    plans(id: string): boolean {
      const session = sessionOf(id);
      return session !== undefined && isPlanning(session) && !planAccepted.has(id);
    },

    /** A part of what a session is told as it starts, or as the harness compacted it. */
    context(id: string, name: ContextName, relation: () => string, conversation = "", isCompacted = false): string {
      const session = sessionOf(id);
      if (!session) return "";
      const known = starts.get(id);
      const isSame = known !== undefined && !known.isLast && known.conversation === conversation && known.isCompacted === isCompacted && now().getTime() - known.at < SAME_START_MS;
      const start: Start = isSame ? known : { at: now().getTime(), conversation, isCompacted, handed: {}, ...readStart(session, relation()) };
      if (start !== known) {
        seen.forget(id);
        news.began(id, start.input);
        stateLength.began(id, start.input.stateFile);
      }
      const given = start.handed[name];
      if (given !== undefined) return given;
      // Not with the other parts: sessions that start side by side would each be given the same last show of a message.
      const text = name === "open" ? giveOpen(session, start) : name === "said" && isCompacted ? buildCompacted(id, waitingOf(session)) : start.context[name];
      const next = { ...start, handed: { ...start.handed, [name]: text } };
      starts.set(id, next);
      noteHanded(id, name, text, next);
      if (name === "topic" && start.input.describes) deps.askedToDescribe?.(id);
      return text;
    },

    /** The same as one text, for the person or an agent to read. */
    startsWith(topic: string): string {
      const files = readContextInput(root, topic);
      return contextText(buildContext({ ...files, stateWritten: writtenLine(topic, files) }));
    },

    /** When the usage limit refused the turn the conversation still ends with, by that line; "" when a turn came after it, whoever ran it. */
    refusedAt(id: string, line: string): string {
      const at = sessions.where(id);
      return refusedAt(deps.readChat(at.resumeId, at.cwd).items, line);
    },

    /** It was to go on by itself after the usage limit, and does not: the end of that turn, held back until now, is written down. */
    goesOnNoMore(id: string, line: string) {
      const refusal = refusalIn(talk(id), line);
      ends.ended(id, refusal?.text ?? "It stopped at the usage limit before it was done.", true, refusal?.at);
      // Work it gave out may have ended while it waited: nothing holds that back any more.
      ends.look(id);
    },

    /** What was sent to the session since it began its last turn and is not in its conversation: not mag's own. */
    untaken,

    unsent: unsentIn,

    /** Whether the conversation has anything of the session's last turn. */
    hasBegun(id: string): boolean {
      return talk(id).some(i => Date.parse(itemAt(i)) >= lastBegan(id));
    },

    /** The last thing the session's agent said to someone. */
    lastSaid(id: string): string {
      return [...spokenIn(talk(id))].reverse().find(s => s.who === "you")?.text ?? "";
    },

    /** A turn was stopped at this time: the text of its message when no answer had begun, "" when one had. */
    takenBack(id: string, at: number): string {
      const item = takenBackAt(talk(id), at);
      if (!item) return "";
      refresh(id);
      const messages = journal.of(id).messages.filter(m => m.uuid === item.id);
      // Sent again it is a message of its own; left out, the person did not say it.
      for (const message of messages) journal.drop(id, message.id);
      const isTheirs = messages.length === 0 || messages.some(m => m.by === "owner");
      back.set(id, { item: item.id, text: item.text, own: !item.sent && isTheirs });
      return item.text;
    },

    /** Takes the message that was stopped out of the chat, and gives its words for the box there; "" when none of them are the person's. */
    giveBack(id: string): string {
      const stopped = back.get(id);
      if (!stopped?.own) return "";
      back.set(id, { ...stopped, given: true });
      return stopped.text;
    },

    promptsFrom(id: string, message: string): readonly string[] {
      const at = sessions.where(id);
      // What stands in the chat from mag's copy only, the harness cannot go back to.
      return deps.readChat(at.resumeId, at.cwd).holds(message) ? promptsFrom(talk(id), message) : [];
    },

    /** The conversation went back to before this message: it and what came after it is no longer said. */
    wentBack(id: string, message: string) {
      refresh(id);
      const items = talk(id);
      const gone = new Set(items.slice(Math.max(0, items.findIndex(i => i.id === message))).map(i => i.id));
      for (const m of journal.of(id).messages) if (m.uuid && gone.has(m.uuid) && !m.dropped) journal.drop(id, m.id);
      wentBack.set(id, message);
    },

    /** mag's copies of conversations: the search reads them too. */
    copies,

    /** What a session is told with an event of its own; "" for nothing. */
    told(id: string, event: HookEvent): string {
      const session = sessionOf(id);
      if (!session || isSentAgents(event)) return "";
      const name = event.hook_event_name;
      if (event.permission_mode === "plan") planAccepted.delete(id);
      const start = starts.get(id);
      if (name === "PreCompact" && start) starts.set(id, { ...start, isLast: true });
      if (name === "SessionStart") ends.started(id);
      if (name === "UserPromptSubmit") {
        lookAgain(id, 0);
        ends.began(id, event.prompt ?? "");
      }
      if (name === "Stop" || name === "StopFailure" || name === "Interrupt") {
        // Whose the turn was stands in the transcript, however it ended.
        refresh(id);
        refused.delete(id);
        copyNow(id);
      }
      // The harness writes the last words of a turn right after it has told of its end, and a question stands while the
      // turn goes on: both are in the transcript once it tells that it waits for the person.
      if (name === "Notification") copyNow(id);
      if (name === "StopFailure" && event.error === USAGE_LIMIT) {
        atLimit(id, event.last_assistant_message ?? "");
        return "";
      }
      if (name === "Stop" || name === "StopFailure") ends.ended(id, event.last_assistant_message ?? "", name === "StopFailure");
      if (name === "Interrupt") ends.interrupted(id);
      if (name === "Stop" || name === "StopFailure" || name === "Interrupt") ends.look(id);
      // With a tool's result while it works, else with the next message: nobody is woken for news.
      if (name === "PostToolUse") {
        // The plan was accepted: what the person said while it was made can be written now.
        const planned = event.tool_name === "ExitPlanMode";
        if (planned) planAccepted.add(id);
        if (now().getTime() - (copiedAt.get(id) ?? 0) >= COPY_EVERY_MS) copyNow(id);
        noteWritten(session, event);
        for (const note of lengthNotes(session, event)) tellAlong(id, note);
        news.own(id, writes(event));
        if (planned || isToBegin(id)) refresh(id);
        return toldNow(session, planned ? unsortedOf(session) : [], event.tool_use_id ?? "");
      }
      if (name !== "UserPromptSubmit" || isCommand(event.prompt ?? "")) return "";
      const state = stateFor(session);
      if (state !== null) stateLength.look(id, state);
      ends.taken(id, event.prompt ?? "");
      const isWoken = isWake(event.prompt ?? "");
      if (!isWoken && isTypedThere(id, event.prompt ?? "")) wroteOn(id, event.prompt ?? "");
      refresh(id);
      const message = journal.of(id).messages.filter(m => sameWords(m.text) === sameWords(event.prompt ?? "")).at(-1);
      const unsorted = isPlanning(session, event) ? [] : unsortedOf(session, event.prompt);
      const told = toldNow(session, unsorted, message?.id ?? "", isWoken ? "" : askedIn(session, event.prompt ?? "", message));
      if (isWoken) return told;
      return [pasteNote(id, event.prompt ?? ""), told].filter(Boolean).join("\n\n");
    },

    /** The person's message that has these words; null when they said no such thing. */
    personSaid,

    wroteOn,

    /** Something the session is to know that is no reason to wake it: it comes with its next step. */
    tellAlong,
    /** The same for a topic: the first of its sessions that does something, or a new one, hears it. */
    tellTopic(topic: string, text: string) {
      return tellAlong(`topic:${topic}`, text);
    },

    /**
     * The topic `from` is `to` now, with the topics in it; its folder is moved already. All that is kept by a topic's
     * path or by a file in its folder is kept by what they are called now: the journal, what the person last knew of
     * its lists, and what each open session was told.
     */
    moved(from: string, to: string) {
      const topicNow = (path: string): string => movedPath(path, from, to);
      const fileNow = movedFile(root, from, to);
      journal.moved({ topic: topicNow, file: fileNow });
      outside.moved(fileNow);
      news.moved(fileNow);
      seen.moved(fileNow);
      stateLength.moved(fileNow);
      const renamed = <T>(kept: Map<string, T>, keyNow: (key: string) => string) => {
        const all = [...kept];
        kept.clear();
        for (const [key, value] of all) kept.set(keyNow(key), value);
      };
      for (const [id, start] of starts) if (start.topic !== null) starts.set(id, { ...start, topic: topicNow(start.topic) });
      renamed(staleTold, topicNow);
      renamed(asides, key => (key.startsWith("topic:") ? `topic:${topicNow(key.slice("topic:".length))}` : key));
    },

    /** The topic is deleted, with the topics in it; its folder is gone already. Nothing is kept for them any more. */
    gone(topic: string) {
      outside.gone(inTopicDir(root, topic));
      for (const [id, start] of starts) if (start.topic !== null && isWithin(topic, start.topic)) starts.set(id, { ...start, topic: null });
      for (const key of [...asides.keys()]) if (key.startsWith("topic:") && isWithin(topic, key.slice("topic:".length))) asides.delete(key);
      for (const key of [...staleTold.keys()]) if (isWithin(topic, key)) staleTold.delete(key);
    },

    /** The sessions that wait for work they gave to others. */
    waits: ends.waits,
    gaveTo: ends.gaveTo,
    /** What came to its end, and who has to hear of it. */
    ends,
    standing: deps.standing,
    /** The last answer in a session's conversation that says something; `until`: of those that were there then. */
    lastAnswer(id: string, until = "~"): { readonly item: string; readonly text: string; readonly at: string } | null {
      const answer = talk(id).filter(i => i.kind === "assistant").filter(i => !isNothingNeeded(i.text) && i.at <= until).at(-1);
      return answer ? { item: answer.id, text: answer.text, at: answer.at } : null;
    },

    /** The session's process ended by itself; `status`: what it was at. */
    died(id: string, status: Session["status"] = "working", went?: Went) {
      return ends.died(id, status, went);
    },

    /** Its process was ended by hand; `status`: what it was at. */
    stopped(id: string, how: string, status: Session["status"], went?: Went) {
      return ends.stopped(id, how, status, went);
    },

    /** It is about to be deleted: what somebody waits for from it is told without it. */
    removed(id: string, status: Session["status"], went?: Went) {
      lookAgain(id, 0);
      return ends.removed(id, status, went);
    },

    /** Its process is gone, however it went. */
    closed(id: string) {
      refused.delete(id);
      // Opened again it is given everything anew, however soon.
      starts.delete(id);
      planAccepted.delete(id);
      news.forget(id);
      seen.forget(id);
      stateLength.forget(id);
      ends.lost(id);
      copyNow(id);
    },

    /** The session is deleted, here or by another mag: nothing of it is held in memory. */
    deleted(id: string) {
      copies.forget(id);
      for (const kept of [starts, back, wentBack, conversations, copiedAt, refused] as readonly Map<string, unknown>[]) kept.delete(id);
      // What it had taken over is another one's again.
      if (begun.delete(id)) for (const s of sessions.list()) ends.look(s.id);
    },

    /** What mag itself has written down of a session's conversations: its copies and its journal. */
    ownFiles(id: string): readonly string[] {
      return [copies.folderOf(id), journal.fileOf(id)].filter(file => file !== null).filter(file => existsSync(file));
    },

    dispose() {
      // What a look would still find is written down now.
      for (const id of [...limitLooks.keys()]) lookAgain(id, 0);
      isDisposed = true;
      return ends.dispose();
    },

    /** A decision against a rule above takes the rule's place. */
    everywhere(change: string) {
      decisions.everywhere(change);
    },

    putBack: outside.putBack,
    accept: outside.accept,

    /** Puts two statements before the person that cannot both hold. */
    askWhich(session: string, topic: string, args: AskWhich): string {
      const sideOf = (id: string): Side => {
        const found = decisions.find(id.replace(/^\^/, ""), topic);
        if (!found) throw new Error(`There is no decision "${id}". The ids stand after ^ in the lists of decisions`);
        return { text: found.entry.text, date: found.entry.date, source: decisions.titleOf(found.topic), topic: found.topic, file: found.file, entry: found.entry.id };
      };
      const first = sideOf(args.entry);
      const second: Side = args.other ? sideOf(args.other) : { text: args.found ?? "", date: args.date ?? "", source: args.source ?? "" };
      if (!second.text.trim()) throw new Error("Name the other one: `other` for a decision, or `found` with `source` for something you found to be so");
      if (second.entry === first.entry) throw new Error("Those are the same decision");
      const pair = (sides: readonly Side[]): string => sides.map(s => s.entry ?? s.text).sort().join("|");
      const before = journal.questions().find(q => pair(q.sides) === pair([first, second]));
      if (before) return before.pick === "both" ? "The person was asked about these two before and said that both hold." : "The person is asked about these two already.";
      const id = `q${createHash("sha1").update(pair([first, second])).digest("hex").slice(0, 6)}`;
      journal.append(session, { k: "question", id, at: now().toISOString(), topic, sides: [first, second], why: args.why, proposal: args.proposal });
      return `The person sees both, as ${id}. Their pick changes the files and comes here as a message. Go on with what does not depend on it, and do not ask it again in your answer.`;
    },

    /** What the person picked: the other statement goes, and the session that asked goes on with it. */
    answer(id: string, pick: Choice) {
      const question = journal.questions().find(q => q.id === id);
      if (!question || disagreementOf(question).state !== "open") throw new Error("There is nothing left to pick here");
      const [first, second] = question.sides;
      const words = (side: Side): string => decisions.leadIn(spoken(side.text));
      if (pick !== "both") {
        const [stays, goes] = pick === "first" ? [first, second] : [second, first];
        if (goes.entry && goes.topic !== undefined) decisions.setAside(goes.topic, goes.entry, { ...(stays.entry && { id: stays.entry }), lead: words(stays) });
      }
      journal.append(question.session, { k: "answered", id, at: now().toISOString(), pick });
      const session = sessionOf(question.session);
      if (!session) return;
      const text = pick === "both" ? `Both hold: “${words(first)}” and “${words(second)}”` : `This holds: “${words(pick === "first" ? first : second)}”`;
      deps.say?.(session.id, text);
      // What it settled is in the files already.
      journal.sort(journal.of(session.id).messages.filter(m => m.text === text));
    },

    /**
     * Records a decision for a session's agent; says what came of it, and what else is in force. `isLast`: nothing more
     * of its message is left to record.
     */
    record(session: string, args: RecordArgs, isLast = false): string {
      const done = decisions.record(session, args);
      const { entry } = done.change;
      const unsorted = args.by === "claude" ? "" : sortedWith(session, done.change, isLast, args.message);
      news.wrote(session, [
        { file: done.change.file, entry },
        ...[...done.change.replaced, ...done.amended].map(r => ({ file: r.file, entry: r.id })),
        ...done.amended.flatMap(a => (a.was ? [{ file: a.file, entry: a.was }] : [])),
      ]);
      if (done.already) return `It is there already, as ^${entry} in "${decisions.titleOf(done.topic)}". Nothing was written.${unsorted && `\n${unsorted}`}`;
      const old = [...done.change.replaced, ...done.amended].map(r => decisions.wordsIn(r.raw));
      const near = closeTo(`${args.decision} ${args.reason}`, old, done.topic, new Set([entry, ...done.amended.map(a => a.id)]));
      const lines = linesCloseTo([args.decision, args.reason, ...old].join(" "), done.topic);
      const leaning = args.kind === "leaning" ? [] : near.filter(f => f.entry.kind === "leaning");
      return [
        `Recorded in "${decisions.titleOf(done.topic)}" as ^${entry}: ${done.lead}`,
        ...(unsorted ? [unsorted] : []),
        ...(done.replaced.length > 0 ? [`It took the place of: ${done.replaced.join(" / ")}`] : []),
        ...done.amended.map(a => `^${a.id}${a.was ? ` (^${a.was} before)` : ""} reads now: ${spoken(a.text)}`),
        ...(done.against.length > 0 ? [`It holds only there; for the other topics this stays: ${done.against.map(a => a.lead).join(" / ")}`] : []),
        ...(near.length > 0
          ? [
              `Hold it against each of these, clause by clause: they are read as true from now on. Is there one that somebody who works by it would now do wrong? Then call again with entry "${entry}": in \`amends\` when a part of it still holds, in \`replaces\` when nothing does.`,
              ...near.map(f => line(f.topic, done.topic, f.entry)),
            ]
          : []),
        ...(lines.length > 0
          ? ["What the topic says of itself and of its work, the lines closest to this. One that is not true any more you mend now, with write_context or write_state:", ...lines]
          : []),
        ...(leaning.length > 0
          ? [`${leaning.map(f => `^${f.entry.id}`).join(" and ")} ${leaning.length > 1 ? "were" : "was"} only leaned to. When the person settled that now, or took something else, it goes into \`replaces\` as well.`]
          : []),
      ].join("\n");
    },

    /** Writes what a topic is, unless the file says something the session has not seen. */
    writeContext(session: string, topic: string, text: string, summary?: string): string {
      const file = topicPaths(root, topic).context;
      const next = parseContext(text).body;
      if (!next) throw new Error("It is empty: the whole new text goes in");
      if (next.length > BRIEF_SHARE) throw new Error(`It is ${next.length} characters long, ${BRIEF_SHARE} is the most a new session is given of it. Decisions, quotes and what is done stand in other files`);
      if (summary && summary.length > SUMMARY_MAX) throw new Error(`The summary is one line, ${SUMMARY_MAX} characters at most`);
      let before = "";
      const after = changeFile(file, (current) => {
        const body = parseContext(current).body;
        if (body !== "" && !seen.has(session, file, body)) {
          throw new Error(refusalWith(session, file, body, "this session has not seen all it says, or it changed since"));
        }
        before = current;
        const written = withBody(current, next);
        return summary ? withKey(written, "summary", summary.replace(/\s+/g, " ").trim()) : written;
      });
      seen.got(session, file, next);
      news.own(session, f => f === file);
      if (after === before) return "It says that already.";
      refresh(session);
      const message = journal.of(session).messages.filter(m => !m.dropped && m.uuid !== undefined).at(-1)?.id ?? "";
      journal.append(session, { k: "brief", change: `b${hash(`${session}${now().getTime()}${next}`).slice(0, 8)}`, message, at: now().toISOString(), topic, file, before, after });
      return `Written: ${file}. The person sees what changed, with Undo.`;
    },

    /** The person takes back a description or a state a session wrote. */
    undoContext(change: string) {
      const state = journal.states().find(s => s.change === change);
      const written = state ? { ...state, after: stateAfter(state, journal.states()) } : journal.briefs().find(b => b.change === change);
      if (!written || written.undone) throw new Error("mag has no record of that");
      changeFile(written.file, (current) => {
        if (current !== written.after) throw new Error("It was changed again since: mend it in the file");
        return written.before;
      });
      journal.append(written.session, { k: "undone", change, at: now().toISOString() });
    },

    /**
     * What a topic's description cannot know: decisions made since it was last written. For the session that is about to
     * start another one, which reads the description first. "" when there are none, or this was said already.
     */
    behind(topic: string): string {
      const written = writtenAt(topicPaths(root, topic).context);
      const since = journal
        .changes()
        .filter(c => c.topic === topic && !c.undone && c.at > written && c.kind !== "leaning" && decisions.standingOf(c).state !== "unreadable")
        .sort((a, b) => a.at.localeCompare(b.at));
      const last = since.at(-1);
      if (!last || staleTold.get(topic) === last.change) return "";
      staleTold.set(topic, last.change);
      const leads = since.slice(-BEHIND_SHOWN).map(c => `"${decisions.leadIn(c.text)}"`);
      return `The description of "${decisions.titleOf(topic)}" was written before ${since.length === 1 ? "this decision" : `${since.length} decisions, the last of them`}: ${leads.join(", ")}. A new session reads the description first: when something in it is not so any more, write_context mends it now.`;
    },

    /** Where the name a topic had still stands, for the one who keeps its files. */
    renamed(topic: string, before: string): string {
      const now = decisions.titleOf(topic);
      const old = before.trim().toLowerCase();
      if (old.length < 3 || now.toLowerCase().includes(old)) return "";
      const paths = topicPaths(root, topic);
      const has = (text: string): boolean => text.toLowerCase().includes(old);
      const doc = parseContext(read(paths.context));
      const entries = decisions.own(topic).filter(e => e.kind !== "other" && has(e.text));
      const places = [
        has(doc.body) ? "the description" : "",
        has(doc.meta.summary ?? "") ? "its summary" : "",
        has(read(paths.state)) ? "the state" : "",
        entries.length > 0 ? `${entries.length} decision${entries.length === 1 ? "" : "s"} (${entries.map(e => `^${e.id}`).join(", ")})` : "",
      ].filter(Boolean);
      return places.length === 0
        ? ""
        : `The old name "${before}" still stands in ${places.join(", ")}. Mend what is said of today: write_context, write_state, record_decision with \`entry\` or \`amends\`. What tells of the past keeps it.`;
    },

    /** A call to record a decision of the person came to nothing: what there is to add to the reason. */
    refuse(session: string, call: Pick<RecordArgs, "quote" | "message" | "entry">): string {
      const about = decisions.about(session, call);
      const waiting = about.filter(m => !m.sorted);
      const [closed] = about;
      if (closed && waiting.length === 0) return `Its message ${nameFor(session, closed)} is sorted already, so mag will not bring this up: record it again when it is right.`;
      refused.set(session, new Set([...(refused.get(session) ?? []), ...(closed ? waiting.map(keyOf) : [WHOLE_TURN])]));
      return "";
    },

    /** Nothing in these messages lasts, or nothing more than was recorded from them, says a session; by the names it was given. */
    settle(session: string, names: readonly string[]): string {
      const found = names.map(name => ({ name, message: journal.named(session, name) }));
      const messages = found.flatMap(f => (f.message ? [f.message] : []));
      journal.sort(messages);
      const over = new Set([WHOLE_TURN, ...messages.map(keyOf)]);
      if (messages.length > 0) refused.set(session, new Set([...(refused.get(session) ?? [])].filter(key => !over.has(key))));
      const unknown = found.filter(f => !f.message).map(f => f.name);
      return unknown.length > 0
        ? `There is no message ${unknown.join(", ")} in this session; the others are noted. One of another session has the id mag listed, with what stands after @.`
        : "Noted.";
    },

    /** Writes where the work stands, unless the file says something the session has not seen. */
    writeState(session: string, topic: string, text: string): string {
      const paths = topicPaths(root, topic);
      const file = paths.state;
      mustBeWritable(paths, file);
      const next = `${text.trim()}\n`;
      let before = "";
      changeFile(file, (current) => {
        if (current.trim() !== "" && !seen.has(session, file, current)) {
          throw new Error(refusalWith(session, file, current, "it changed since this session last saw it"));
        }
        before = current;
        return next;
      });
      seen.got(session, file, next);
      if (next === before) return "It says that already.";
      refresh(session);
      journal.append(session, { k: "state", at: writtenAt(file), topic, file, before, wrote: hash(next) });
      return [`Written: ${file}. The person sees what changed, with Undo.`, stateLength.noteFor(session, file, next)].filter(Boolean).join("\n");
    },
  };
};
