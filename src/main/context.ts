// What a session knows of its topic from the start: what the topic is, the rules and decisions above it, its own
// decisions, where the work stands. mag gives it when a session starts, and again after /clear and compaction, because
// the files are the topic's memory and the conversation is not. The harness takes at most 10,000 characters from one
// hook, so each part comes through a hook of its own; nothing is ever cut in the middle of an entry (shared/fit.ts).

import { fitDecisions, fitProse, inPages, shares, wholeInPages } from "../shared/fit.ts";
import { momentOf } from "../shared/time.ts";
import type { Schedule } from "../shared/types.ts";
import { whenLabel } from "../shared/when.ts";

/** One hook's worth. The harness counts 10,000; the rest is for the part's heading. */
export const PART_MAX = 9300;

/** The parts, a hook each: what the topic is, how work goes here, and so on. A long list of decisions takes two, and so does a long state; the last is for a session that was compacted. */
export const CONTEXT_PARTS = ["topic", "ways", "above", "above-2", "decisions", "decisions-2", "state", "state-2", "open", "said"] as const;
export type ContextName = (typeof CONTEXT_PARTS)[number];
export type Context = Readonly<Record<ContextName, string>>;

/** What a session that goes on from another one is given besides, in hooks of their own too: that one's words, and what it takes over. */
export const SOURCE_PARTS = ["source", "took-over"] as const;
export type SourcePart = (typeof SOURCE_PARTS)[number];

/** A topic on the way down to this one. */
export type ContextTopic = {
  readonly title: string;
  readonly dir: string;
  readonly body: string;
  readonly contextFile: string;
  readonly decisions: string;
  readonly decisionsFile: string;
  /** The lists the decisions are from, each as its file says. */
  readonly lists: readonly { readonly file: string; readonly text: string }[];
  /** The lists that cannot be read now. */
  readonly unreadable: readonly string[];
};

export type Neighbour = {
  readonly title: string;
  readonly summary: string;
  readonly dir: string;
};

/** A decision recorded from a message: its entry's id, "" when the person took it back, and its first words. */
type RecordedFrom = { readonly entry: string; readonly lead: string };

/** A message of the person nobody has looked through yet for decisions. */
export type Unsorted = {
  /** Unique in its session only. */
  readonly id: string;
  readonly session: string;
  /** What the session is to call it by. */
  readonly name: string;
  readonly text: string;
  readonly answers: string;
  /** What was recorded from it already, by a session that did not say that this was all. */
  readonly recorded: readonly RecordedFrom[];
  /** The session it was sent in; "" for this one. */
  readonly where: string;
  /** How many times a session was given it already. */
  readonly shown: number;
};

export type ContextInput = {
  /** From the workspace down to the topic itself; the last one is the topic. */
  readonly chain: readonly ContextTopic[];
  /** The list in the repository the topic is about, there already or not; "" when it is about none. */
  readonly project: string;
  readonly state: string;
  readonly stateFile: string;
  /** When the state was written and by whom, a line. */
  readonly stateWritten?: string;
  readonly backlog: string;
  readonly backlogFile: string;
  /** Whichever of the state and the backlog cannot be read now. */
  readonly unreadable: readonly string[];
  readonly children: readonly Neighbour[];
  readonly siblings: readonly Neighbour[];
  /** What this session is to the one it was started from. */
  readonly relation?: string;
  /** The work under the topic as it stands now, a line each. */
  readonly work?: readonly string[];
  /** The messages to sort, a line each. */
  readonly unsorted?: readonly string[];
};

type Relation = {
  readonly parent: string;
  readonly fork: boolean;
  /** A fork that starts right now: its conversation ends where the parent's copy does. Later it has more of its own. */
  readonly here?: boolean;
  /** When the fork was made, for a start after that one. */
  readonly since?: string;
  /** The parent works in the same folder while its fork starts. */
  readonly busy: boolean;
  /** The parent's id. */
  readonly session: string;
  /** Where the harness keeps the parent's conversation: several files when it went on in a new one. */
  readonly transcripts: readonly string[];
  /** The harness has deleted a part of it, or all. */
  readonly hasLost: boolean;
};

/** How a session looks up what was said in another one, or in itself, without a transcript. */
const lookUp = (session: string): string => `read_session (session "${session}", \`find\`: a word or two of what you look for)`;

/** What of a fork's conversation is not its own. It reads as its own, so the fork goes on as if it were the parent. */
const FORK_COPY
  = "what was said, done, asked and promised there was the original's, though it reads as yours";

const FORK_KEEPS
  = "The original is still there and goes on from the same point separately, in the same folder: what it was in the middle of, what it asked the person and waits for, its background work and the sessions it started stay with it.";

/**
 * Tells a child session about its parent. A fork takes the parent's conversation for its own, and with it the parent's
 * open questions and unfinished work; and it believes an unfinished command of the parent was interrupted.
 */
export const relationNote = (r: Relation): string =>
  r.fork
    ? [
        r.here
          ? `This session is a fork of the session "${r.parent}", and it begins here. Everything above this point is a copy of that session's conversation: ${FORK_COPY}.`
          : `This session is a fork of the session "${r.parent}"${r.since ? `, made at ${r.since}` : ""}. What its conversation holds from before that is a copy of that session's: ${FORK_COPY}.`,
        FORK_KEEPS,
        ...(r.here ? ["What is this session's own begins with the next message."] : []),
        ...(r.busy
          ? [
              "The original is working right now. A command or an edit that looks interrupted at the end of your history was not: it goes on there. Do not run it again and do not redo what the original is doing.",
            ]
          : []),
      ].join(" ")
    : [
        `This session was started from the session "${r.parent}" and starts clean: you do not have that conversation.`,
        ...(r.transcripts.length > 0
          ? [`When you need something from it, search its transcript, which can be long: ${r.transcripts.join(", then ")} (one JSON object per line, the newest last).`]
          : []),
        ...(r.hasLost
          ? [r.transcripts.length > 0 ? `A part of it is in no transcript any more: look that up with ${lookUp(r.session)}.` : `When you need something from it, look it up with ${lookUp(r.session)}.`]
          : []),
      ].join(" ");

/** Tells a session that its chat was held in a conversation which the harness deleted: it must not act as if it knew that one. */
export const lostNote = (session: string): string =>
  `This chat was held before in another conversation, which Claude Code has deleted since: you do not have it, only the topic's files. mag may have kept what was said there. When the person refers to something from it that is not in the files, look it up with ${lookUp(session)}; when it is not there either, say that you do not have it.`;

/** Tells a session that another one's agent started it, and that its first message is not the person's. */
export const startedByNote = (by: string): string =>
  `This session was started by the agent of the session "${by}", which wrote its first message; the person did not.`;

const inQuotes = (text: string): string => `"${text.replace(/"/g, "'")}"`;

/** So much of what the source said goes in word for word. */
export const SOURCE_MAX = 8000;

/** The words of a source between what is said about them: as many as fit, up to SOURCE_MAX. */
const withWords = (before: string, said: string, after: string): string => {
  const [open, close, cut] = ["\n\n<said>\n", "\n</said>\n\n", " … (read_session has the rest)"];
  const room = Math.min(SOURCE_MAX, PART_MAX - before.length - after.length - open.length - close.length - cut.length);
  const text = said.length > room ? `${said.slice(0, room).replace(/\s+\S*$/, "")}${cut}` : said;
  return `${before}${open}${text}${close}${after}`;
};

const SOURCE_HEAD = "## What this session goes on from";

/** For a session whose source was deleted before it was told of it. */
export const SOURCE_GONE = `${SOURCE_HEAD}\nThe session this one was to go on from was deleted, and nothing of it is left to give you. When the person refers to it, say that you do not have it.`;

type SourceSession = {
  readonly session: string;
  readonly name: string;
  readonly said: string;
  readonly at: string;
  /** What was going when it was closed, in a sentence or two; "" for nothing. */
  readonly stopped?: string;
};

/** Tells a session of the closed one it goes on from. */
export const sourceNote = (s: SourceSession): string => {
  const rest = `You have nothing else of that conversation. Its rest is in ${lookUp(s.session)}: look there before you ask the person for something they may have said in it, and before you say that you do not know. ${s.stopped ? `${s.stopped} Nothing starts it again by itself: do so only when what the person asks for needs it.` : "Its agents and its commands ended with it."}`;
  const closed = `${SOURCE_HEAD}\nThe person closed the session ${inQuotes(s.name)} and goes on from it here, in this new one.`;
  if (!s.said.trim()) return `${closed} It had not said anything. ${rest}`;
  return withWords(`${closed} This is the last thing that session said, at ${momentOf(s.at)}, word for word:`, s.said, rest);
};

type SourceReport = SourceSession & {
  /** The topic it is in, when that is another one; and whether the session was deleted. */
  readonly place: string;
  readonly isDeleted: boolean;
  readonly asked: string;
  /** "finished its turn", as shared/ends.ts says it. */
  readonly how: string;
  /** Whom it was for. */
  readonly toName: string;
};

/** Tells a session of the report it goes on from. */
export const reportNote = (r: SourceReport): string => {
  const who = `The session ${inQuotes(r.name)} (session ${r.session}${r.place ? `, in ${inQuotes(r.place)}` : ""}${r.isDeleted ? ", deleted since" : ""})`;
  const before = `${SOURCE_HEAD}\nA report, from which the person goes on here, in this new session. ${who} wrote it for ${r.toName ? `the session ${inQuotes(r.toName)}, which the person had closed` : "a session that is gone"}. ${r.asked ? `It was asked ${inQuotes(r.asked)}. ` : ""}At ${momentOf(r.at)} it ${r.how}, and said, word for word:`;
  const rest = r.isDeleted ? "Nothing else is left of its conversation." : `When more comes of it, mag tells you here. The rest of its conversation is in ${lookUp(r.session)}.`;
  return withWords(before, r.said, `That work is this session's now. ${rest}`);
};

type TakenOver = {
  readonly name: string;
  readonly session: string;
  readonly children: readonly { readonly session: string; readonly name: string; readonly standing: string; readonly said: string }[];
  readonly work: readonly { readonly session: string; readonly name: string; readonly place: string; readonly asked: string; readonly standing: string }[];
  readonly reports: readonly { readonly session: string; readonly name: string; readonly asked: string; readonly at: string }[];
  /** Some of what is owed to that one was left with it. */
  readonly isPart: boolean;
};

const SECTION_MAX = 2600;
/** A part of a list, as many lines as there is room for. */
const listed = (title: string, lines: readonly string[]): readonly string[] => {
  if (lines.length === 0) return [];
  let room = SECTION_MAX;
  const fitting = lines.filter(line => (room -= line.length + 1) >= 0);
  const more = lines.length - fitting.length;
  return [[`### ${title}`, ...fitting, ...(more > 0 ? [`(and ${more} more: list_sessions has the sessions)`] : [])].join("\n")];
};

/** Tells a session whose place it takes, and what of that one's is its own from now on. */
export const tookOverNote = (t: TakenOver): string =>
  [
    `## What this session took over\nThe person had this session take the place of ${inQuotes(t.name)} (session ${t.session}), which they had closed: you coordinate what is listed here from now on.`,
    ...listed("Its child sessions, under this one now", t.children.map(c => `- ${inQuotes(c.name)} (session ${c.session}) · ${c.standing}${c.said ? ` · ${c.said}` : ""}`)),
    ...listed("Work it gave that is owed to this session now", t.work.map(w => `- ${inQuotes(w.name)} (session ${w.session}${w.place ? `, in ${inQuotes(w.place)}` : ""}), asked ${inQuotes(w.asked)} · ${w.standing}`)),
    ...listed("Reports it already got", t.reports.map(r => `- ${inQuotes(r.name)}${r.session ? ` (session ${r.session})` : " (deleted)"}, asked ${inQuotes(r.asked)}, ${momentOf(r.at)}`)),
    [
      ...(t.work.length > 0 ? ["Do not give that work out again: mag tells you here when it is done."] : []),
      ...(t.reports.length > 0 ? ["What the reports say is in their sessions: read_session with the id."] : []),
      ...(t.isPart ? [`Other work it gave still reports to ${inQuotes(t.name)}, as the person left it: it is not yours.`] : []),
    ].join(" "),
  ].filter(Boolean).join("\n\n");

type RunBefore = { readonly at: string; readonly said: string; readonly session: string; readonly transcript: string | null };

/** Tells a run what started it, where its recipe is, and what the runs before it came to. */
export const runNote = (schedule: Pick<Schedule, "title" | "when" | "file">, before: readonly RunBefore[]): string =>
  [
    `This session is a run of the schedule "${schedule.title}" (${whenLabel(schedule.when)}): mag started it with the schedule's recipe as the first message. The person may not be looking now, so do not wait for an answer you can do without. End with an answer whose first line is the outcome in a few words ("Nothing new" when that is it): that line is what the person sees in the list. The recipe is in ${schedule.file}.`,
    ...(before.length > 0
      ? [
          "The runs before this one, the newest first; do not tell the person again what they were told:",
          ...before.map(r => `- ${r.at}: ${r.said || "(no answer)"} (${r.transcript ? `transcript: ${r.transcript}` : `read_session has it, as session "${r.session}"`})`),
        ]
      : ["It is the first run."]),
  ].join("\n");

const neighbourLines = (label: string, list: readonly Neighbour[]): readonly string[] =>
  list.length === 0
    ? []
    : [`${label}:`, ...list.map(n => `- ${n.title}${n.summary ? ` — ${n.summary}` : ""} (${n.dir})`)];

/** As long as write_context takes: what a topic says of itself is always given whole then. */
export const BRIEF_SHARE = 5000;
/** A longer state is given whole too, as far as its pages go; whoever makes it so hears what that costs. */
export const STATE_SHORT = 4800;
const STATE_PAGES = 2;
/** Whether a session that starts gets all of such a state. */
export const isGivenWhole = (state: string): boolean => wholeInPages(PART_MAX, STATE_PAGES, state) !== null;
const BACKLOG_SHARE = 1800;
const WORK_SHARE = 1200;
export const UNSORTED_SHARE = 1200;
const NEIGHBOURS_SHARE = 1600;

/** Both ends of a text: a message may quote at length what it answers, and end with the answer. */
const snip = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, " ").trim();
  const half = Math.floor((max - 3) / 2);
  return line.length > max ? `${line.slice(0, half).trimEnd()} … ${line.slice(-half).trimStart()}` : line;
};
/** The end of a text: what a message answers is asked there. */
const snipEnd = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `…${line.slice(1 - max).trimStart()}` : line;
};

/** How many messages are listed at once, and how much of each: the session's own it has in its conversation. */
const UNSORTED_MAX = 8;
const UNSORTED_OWN = 220;
const UNSORTED_OTHER = 600;
/** What a line takes besides the texts and the name of the session. */
const LINE_FRAME = 120;
const WHERE_MAX = 60;
/** Room for the line that says how many are left. */
const MORE_MAX = 40;
/** A message, what it answered and what was recorded from it, together: any one line fits in UNSORTED_SHARE, so none is too long to be shown. */
const UNSORTED_TEXTS = UNSORTED_SHARE - LINE_FRAME - WHERE_MAX - MORE_MAX;

/** Of each decision so much at least. */
const LEAD_MIN = 12;
const recordedEntry = (r: RecordedFrom, max: number): string =>
  r.entry ? `^${r.entry} "${snip(r.lead, max)}"` : `"${snip(r.lead, max)}" (the person took it back)`;

/** The decisions in so much room: their words are shortened before one of them is left out, and then it says how many are. */
const recordedText = (list: readonly RecordedFrom[], room: number): string => {
  const whole = list.map(r => recordedEntry(r, r.lead.length)).join(", ");
  if (whole.length <= room) return whole;
  const frameOf = (r: RecordedFrom): number => recordedEntry({ ...r, lead: "" }, 0).length + ", ".length;
  const fitting: RecordedFrom[] = [];
  let least = MORE_MAX;
  for (const r of list) {
    least += frameOf(r) + Math.min(r.lead.length, LEAD_MIN);
    if (least > room) break;
    fitting.push(r);
  }
  const words = shares(fitting.map(r => r.lead.length), fitting.reduce((left, r) => left - frameOf(r), room - MORE_MAX));
  const more = list.length - fitting.length;
  return `${fitting.map((r, i) => recordedEntry(r, words[i] ?? 0)).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
};
const recordedSize = (m: Unsorted): number => Math.min(recordedText(m.recorded, Number.MAX_SAFE_INTEGER).length, UNSORTED_OTHER);

const unsortedLine = (m: Unsorted, text: number, answers: number, recorded: number): string =>
  `- ${m.name}${m.where ? ` (in the session "${snip(m.where, WHERE_MAX)}")` : ""}: "${snip(m.text, text)}"${m.answers ? ` — it answered: "${snipEnd(m.answers, answers)}"` : ""}${m.recorded.length > 0 ? ` — recorded from it already: ${recordedText(m.recorded, recorded)}` : ""}`;

/** The messages to sort, as the model is shown them: the least shown get the room, and keep the order of the list. */
export const fitUnsorted = (list: readonly Unsorted[], room: number): { readonly lines: readonly string[]; readonly fitting: readonly Unsorted[] } => {
  const lineOf = new Map<Unsorted, string>();
  let left = room - MORE_MAX;
  for (const m of [...list].sort((a, b) => a.shown - b.shown).slice(0, UNSORTED_MAX)) {
    const most = m.where ? UNSORTED_OTHER : UNSORTED_OWN;
    const [text = 0, answers = 0, recorded = 0] = shares([Math.min(m.text.length, most), Math.min(m.answers.length, most), recordedSize(m)], UNSORTED_TEXTS);
    const line = unsortedLine(m, text, answers, recorded);
    if (line.length + 1 > left) break;
    lineOf.set(m, line);
    left -= line.length + 1;
  }
  const fitting = list.filter(m => lineOf.has(m));
  const more = list.length - fitting.length;
  return {
    lines: fitting.length === 0 ? [] : [...fitting.map(m => lineOf.get(m) ?? ""), ...(more > 0 ? [`(and ${more} more, after these)`] : [])],
    fitting,
  };
};

/** What a session does by itself, and what only the person may order. */
const HOW_WORK_GOES = [
  "- You do the work you were given to its end, also what it has to wait for (a build, a deployment), and end with the result. When another session gave it to you, mag passes your last message on to that one.",
  "- Whoever gives work out coordinates it. When that is you, you look at what comes back against what was decided and against the rest of it, and keep the topic's files true; what changes files or takes many steps goes to those sessions and to agents, so that this conversation does not fill up.",
  "- A session is a piece of work the person will come back to and write in again (\"the English version\", \"the payments page\"). What only its result matters of, a search, a check, one small fix, a build to wait for, goes to an agent of your own (the Agent tool): it leaves nothing behind in the list of sessions.",
  "- Sessions are opened, closed and opened again by the person's word only: on their screen, or in a message of theirs, whose words you give to start_session or update_session as `quote`. One message may ask for several (\"one for each language\"), or for all of a project (\"open sessions as you need them\"); then you go on without asking again. Without such words the same call puts it before them as a proposal, with a button. Propose only what they would come back to.",
].join("\n");

const HOW_DECISIONS_ARE_KEPT = [
  "### How this topic remembers",
  "The files are the memory; a conversation is compacted and closed. The lists of decisions below are in force, each with its id after ^.",
  "- As soon as a message of the person settles something that will matter after today (a choice, a rule, a limit, something turned down, something they lean to), it is recorded with record_decision, one call for each thing, before the work goes on; the only or the last one of a message carries `last`. A short \"yes\" to a proposal counts: what they agreed to is then in the question they answered. So does a question or a joke that made you drop a proposal: it is turned down.",
  "- A complaint is no decision about how to build. What the person says is wrong, missing or unclear tells what troubles them, not what has to be there: find out first what is behind it. What is recorded is what they want to be so in the end, and a way to it only when they named that way themselves. A way you worked out from their complaint is your proposal, and a decision once they take it up.",
  "- The person decides, and their word always goes before yours. An important choice you had to make yourself, one a later session would otherwise undo or make another way, is recorded too, with `yours`: it carries your name in the list. Small choices, and what you only advised, are not recorded.",
  "- What binds a wider topic, or another one, is recorded there (`topic`), not here.",
  "- The person's newest word wins, and what stands in the lists is taken as true by every session: an entry of which nothing holds any more goes into `replaces`, one that loses only a clause goes into `amends`, also when it is about something else or stands in another topic. They see a receipt with Undo under their message, so recording needs no question and no mention in your answer.",
  "- A decision for this topic that goes against a rule from above names that rule in `replaces` too. It then holds only here; the person sees it and can widen it.",
  "- When two decisions cannot both hold and neither is simply their newer word (two topics, or a \"yes\" to a question of yours that rested on something untrue), ask_which_holds puts both before them.",
  "- mag lists messages that were not sorted yet. What was recorded from one already is named with it: only the rest is added. Those that settle nothing lasting, or nothing more than that, go to no_decision, together with another call or when several wait.",
  "- In plan mode nothing is recorded. What the person settles meanwhile is kept and mag brings it up once the mode is over: do not ask them to leave the mode for it, and do not mention it.",
  "- context.md says what the topic is. Its first paragraph, which the person also reads on the topic's page, says what it is for, for whom, and what it must not be or look like: as much of that as they said or the project shows, never a guess. A sentence that would fit any other topic (\"develop it and keep it up to date\") is left out; what is aimed at just now stands in state.md. It is the first thing a new session reads, so it has to be true from its first line to its last: when something in it stops being so, write_context rewrites the whole of it instead of adding a line at the end. Decisions, quotes and numbers that change have no place in it.",
  "- state.md says where the work stands: a few short lines on what is done, what is open, what is next. write_state rewrites it when that changes. How sessions and subtopics stand is not for it: mag shows that as it is.",
  "- When something here or above changes while you work, mag tells you the difference with a tool result or the next message.",
].join("\n");

/** For a topic that is about a repository: two lists, and what goes into which. */
const howPlaced = (project: string): string =>
  `- A decision is kept where it is needed. What somebody has to know who opens the repository without mag (what the product does, how it is built, what it must not do) has the place "project": it goes into ${project}, and whoever does that work commits the file with it; mag commits nothing. Everyone who can read the repository reads it, so nothing private goes there. How the person works here (when to ask them, what to open, what they do themself) has the place "mag".`;

const UNREADABLE = "cannot be read now";
/** In the place of what a file says: that it is not known is another thing than that nothing is there. */
const unreadableLine = (file: string): string => `${UNREADABLE[0]?.toUpperCase()}${UNREADABLE.slice(1)}: ${file}. What stands there is not given here.`;

const opening = (input: ContextInput, topic: ContextTopic): string => {
  const path = input.chain.map(p => p.title).join(" › ");
  const hasLists = topic.decisions.trim() !== "";
  const standing = input.unreadable.includes(input.stateFile) ? `; ${UNREADABLE}` : input.state.trim() ? "" : "; not written yet";
  const files = [
    `${topic.contextFile} (what it is)`,
    `${input.stateFile} (where the work stands${standing})`,
    ...(hasLists || topic.unreadable.length === 0 ? [`${topic.decisionsFile} (what was decided${hasLists ? "" : "; nothing yet"})`] : []),
    ...topic.unreadable.map(file => `${file} (what was decided; ${UNREADABLE})`),
    ...(input.backlog.trim() ? [`${input.backlogFile} (open tasks; ticked off and added to as the work goes)`] : []),
    ...(input.unreadable.includes(input.backlogFile) ? [`${input.backlogFile} (open tasks; ${UNREADABLE})`] : []),
  ];
  return `You are in the topic "${path}" of a mag workspace. Its files: ${files.join(", ")}.`;
};

/** What stands right over the words of a topic: over its own, and over those of one above it. */
export const WHAT_IT_IS = "### What it is";
export const aboveHeading = (topic: Pick<ContextTopic, "title">): string => `## ${topic.title}`;

/** Rules and decisions of the topics above, the closest one with the most room. */
const aboveText = (above: readonly ContextTopic[], room: number): string => {
  const parts = above
    .map(t => ({ t, body: t.body.trim(), decisions: t.decisions.trim(), unreadable: t.unreadable.map(unreadableLine) }))
    .filter(p => p.body !== "" || p.decisions !== "" || p.unreadable.length > 0);
  const sizes = parts.flatMap(p => [p.body.length, p.decisions === "" ? 0 : fitDecisions(p.decisions, Number.MAX_SAFE_INTEGER, "").length]);
  const given = shares(sizes, room - parts.length * 80 - parts.flatMap(p => p.unreadable).join("\n").length);
  return parts
    .map((p, i) =>
      [
        aboveHeading(p.t),
        ...(p.body ? [fitProse(p.body, given[i * 2] ?? 0, p.t.contextFile)] : []),
        ...(p.decisions || p.unreadable.length > 0 ? ["### Decisions", ...p.unreadable] : []),
        ...(p.decisions ? [fitDecisions(p.decisions, given[i * 2 + 1] ?? 0, p.t.decisionsFile)] : []),
      ].join("\n"))
    .join("\n\n");
};

const pageTitle = (title: string, page: number, pages: number): string => (pages > 1 ? `${title} (${page} of ${pages})` : title);

const topicOf = (input: ContextInput): ContextTopic => input.chain[input.chain.length - 1];

/** The parts "state": where the topic's work stands, as somebody wrote it down. */
const statePart = (input: ContextInput, page: number): string => {
  const { state, stateFile } = input;
  const pages = input.unreadable.includes(stateFile) ? [unreadableLine(stateFile)] : inPages(PART_MAX, STATE_PAGES, room => fitProse(state, room, stateFile), wholeInPages);
  if (!pages[page]) return "";
  const written = page === 0 && input.stateWritten ? `${input.stateWritten}\n\n` : "";
  return `## The topic "${topicOf(input).title}" now\n\n${pageTitle("### Where the work stands", page + 1, pages.length)}\n${written}${pages[page]}`;
};

/** The part "open": what is to be done in the topic, who works in it and what waits to be sorted. */
export const buildOpen = (input: ContextInput): string => {
  const backlog = input.unreadable.includes(input.backlogFile) ? unreadableLine(input.backlogFile) : input.backlog.trim();
  const open = [
    backlog ? `### Open tasks\n${fitProse(backlog, BACKLOG_SHARE, input.backlogFile)}` : "",
    input.work?.length ? `### Other sessions in it now (list_sessions and read_session have more)\n${fitProse(input.work.join("\n"), WORK_SHARE, "list_sessions")}` : "",
    input.unsorted?.length ? `### Messages of the person not sorted yet\n${input.unsorted.join("\n")}` : "",
  ].filter(Boolean);
  return open.length > 0 ? [`## Open in the topic "${topicOf(input).title}" now`, ...open].join("\n\n") : "";
};

export const buildContext = (input: ContextInput): Context => {
  const topic = topicOf(input);
  const name = topic.title;
  const neighbours = [...neighbourLines("Subtopics", input.children), ...neighbourLines("Beside it", input.siblings)].join("\n");

  const first = [
    opening(input, topic),
    input.relation ?? "",
    topic.body.trim() ? `${WHAT_IT_IS}\n${fitProse(topic.body, BRIEF_SHARE, topic.contextFile)}` : "",
    neighbours ? `### Nearby topics (their files have the rest)\n${fitProse(neighbours, NEIGHBOURS_SHARE, `${topic.dir} and beside it`)}` : "",
  ];
  const above = inPages(PART_MAX, 2, room => aboveText(input.chain.slice(0, -1), room));
  const missing = topic.unreadable.map(unreadableLine).join("\n");
  const listed = topic.decisions.trim() ? inPages(PART_MAX, 2, room => fitDecisions(topic.decisions, room, topic.decisionsFile)) : [];
  const own = missing ? [[missing, listed[0]].filter(Boolean).join("\n\n"), ...listed.slice(1)] : listed;

  const ownPart = (page: number): string =>
    own[page] ? `${pageTitle(`## Decisions of the topic "${name}"`, page + 1, own.length)}\n${own[page]}` : "";
  const abovePart = (page: number): string =>
    above[page] ? `${pageTitle(`Above the topic "${name}": what its parent topics say, which holds here too`, page + 1, above.length)}\n\n${above[page]}` : "";
  return {
    topic: first.filter(Boolean).join("\n\n"),
    ways: `## How it works in mag\n\n### How work goes here\n${HOW_WORK_GOES}\n\n${HOW_DECISIONS_ARE_KEPT}${input.project ? `\n${howPlaced(input.project)}` : ""}`,
    above: abovePart(0),
    "above-2": abovePart(1),
    decisions: ownPart(0),
    "decisions-2": ownPart(1),
    state: statePart(input, 0),
    "state-2": statePart(input, 1),
    open: buildOpen(input),
    said: "",
  };
};

/**
 * What the summary of a compacted conversation has to keep: what mag's files do not have. The harness writes it in the
 * background long before it is needed, and asks the hook for this when it begins.
 */
export const WHAT_TO_KEEP
  = "Besides what the summary has anyway, keep what stands in no file, all of it under one heading, \"In no file\": why something was chosen when there was a choice; what was tried and dropped, and why; what you promised and have not done yet; what the person said in passing about how they want things done. One short line for each, none left out.";

/** Asked once after each compaction: a summary is no file, and the next one may lose it. */
export const PUT_AWAY
  = "Your summary has a part \"In no file\", unless there was nothing for it. Put it away now, or in plan mode as soon as that is over, for the next compaction may not keep it: why something was chosen, with record_decision; what was tried and dropped, and why, in a file that the state names; what you promised and have not done yet, with write_state; what the person said in passing about how they want things done, with record_decision when it holds after today. What stands in a file already needs nothing.";

/** Of a message, what it answered and what was recorded from it, so much at least together. */
const UNSORTED_LEAST = 180;

/** The messages a compacted session gets back: whole, as long as they fit, else as much of each as there is room for, else their number. */
const fitCompacted = (unsorted: readonly Unsorted[], room: number): readonly string[] => {
  const whole = unsorted.map(m => unsortedLine(m, Number.MAX_SAFE_INTEGER, UNSORTED_OTHER, UNSORTED_OTHER));
  const least = whole.map(line => Math.min(line.length, LINE_FRAME + UNSORTED_LEAST) + 1);
  let left = room;
  const fitting = whole.filter((_, i) => (left -= least[i] ?? 0) >= 0);
  const given = shares(fitting.map(line => line.length), room - fitting.length);
  const lines = fitting.map((line, i) => {
    const m = unsorted[i];
    if (!m || given[i] === line.length) return line;
    const [text = 0, answers = 0, recorded = 0] = shares([m.text.length, Math.min(m.answers.length, UNSORTED_OTHER), recordedSize(m)], (given[i] ?? 0) - LINE_FRAME);
    return unsortedLine(m, text, answers, recorded);
  });
  const more = unsorted.length - fitting.length;
  return more > 0 ? [...lines, `(and ${more} more, after these)`] : lines;
};

/**
 * For a session the harness compacted: its summary holds only a part of what was said. It does not look by itself: it
 * says that it does not know, though the whole talk is a tool call away. All its messages that are not sorted yet come
 * back, for it has their words nowhere else now.
 */
export const buildCompacted = (session: string, unsorted: readonly Unsorted[]): string => {
  const head = [
    `## What was said before\nThis conversation was compacted: the summary holds only a part of what was said. The rest is not lost. Look it up with ${lookUp(session)} before you ask the person for something they may have said, and before you say that you do not know.`,
    `### What stands in no file\n${PUT_AWAY}`,
  ].join("\n\n");
  if (unsorted.length === 0) return head;
  const title = "### Messages of the person from before it, not sorted yet";
  return [`${head}\n\n${title}`, ...fitCompacted(unsorted, PART_MAX - head.length - title.length - MORE_MAX)].join("\n");
};

/** All of it as one text, to read. */
export const contextText = (context: Context): string =>
  CONTEXT_PARTS.map(name => context[name]).filter(Boolean).join("\n\n");
