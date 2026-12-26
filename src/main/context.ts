// What a session knows of its topic from the start: what the topic is, the rules and decisions above it, its own
// decisions, where the work stands. mag gives it when a session starts, and again after /clear and compaction, because
// the files are the topic's memory and the conversation is not. The harness takes at most 10,000 characters from one
// hook, so each part comes through a hook of its own; nothing is ever cut in the middle of an entry (shared/fit.ts).

import { fitDecisions, fitProse, inPages, shares } from '../shared/fit.ts'
import { tailPages, type Spoken } from '../shared/tail.ts'
import type { Schedule } from '../shared/types.ts'
import { whenLabel } from '../shared/when.ts'

/** One hook's worth. The harness counts 10,000; the rest is for the part's heading. */
export const PART_MAX = 9300

/** The parts, a hook each: what the topic is, how work goes here, and so on. A long list of decisions takes two; the last three go on with a chat (buildSaid). */
export const CONTEXT_PARTS = ['topic', 'ways', 'above', 'above-2', 'decisions', 'decisions-2', 'state', 'said', 'said-2', 'said-3'] as const
export type ContextName = (typeof CONTEXT_PARTS)[number]
export type Context = Readonly<Record<ContextName, string>>

/** A topic on the way down to this one. */
export type ContextTopic = {
  readonly title: string
  readonly dir: string
  readonly body: string
  readonly contextFile: string
  readonly decisions: string
  readonly decisionsFile: string
}

export type Neighbour = {
  readonly title: string
  readonly summary: string
  readonly dir: string
}

/** A message of the person nobody has looked at yet for a decision. */
export type Unsorted = {
  readonly id: string
  readonly text: string
  readonly answers: string
  /** The session it was sent in; "" for this one. */
  readonly where: string
}

export type ContextInput = {
  /** From the workspace down to the topic itself; the last one is the topic. */
  readonly chain: readonly ContextTopic[]
  /** The list in the repository the topic is about, there already or not; "" when it is about none. */
  readonly project: string
  readonly state: string
  readonly stateFile: string
  readonly backlog: string
  readonly backlogFile: string
  readonly children: readonly Neighbour[]
  readonly siblings: readonly Neighbour[]
  /** The topic's permanent chat, a session of work under it, or neither: a text to look at. */
  readonly role: 'chat' | 'work' | 'none'
  /** What this session is to the one it was started from. */
  readonly relation?: string
  /** The work under the topic as it stands now, a line each. */
  readonly work?: readonly string[]
  readonly unsorted?: readonly Unsorted[]
}

export type Relation = {
  readonly parent: string
  readonly fork: boolean
  /** The parent works in the same folder while its fork starts. */
  readonly busy: boolean
  /** Where the harness keeps the parent's conversation: several files when it went on in a new one. */
  readonly transcripts: readonly string[]
}

/** Tells a child session about its parent. A fork believes an unfinished command of the parent was interrupted. */
export const relationNote = (r: Relation): string =>
  r.fork
    ? [
        `This session is a fork of the session "${r.parent}": you have its conversation up to here, and the two go on separately in the same folder.`,
        ...(r.busy
          ? [
              'The original is still working right now. A command or an edit that looks interrupted at the end of your history was not: it goes on there. Do not run it again and do not redo what the original is doing.',
            ]
          : []),
      ].join(' ')
    : `This session was started from the session "${r.parent}" and starts clean: you do not have that conversation.${
        r.transcripts.length > 0
          ? ` When you need something from it, search its transcript, which can be long: ${r.transcripts.join(', then ')} (one JSON object per line, the newest last).`
          : ''
      }`

/** Tells a session that another one's agent started it, and that its first message is not the person's. */
export const startedByNote = (by: string): string =>
  `This session was started by the agent of the session "${by}", which wrote its first message; the person did not.`

export type RunBefore = { readonly at: string; readonly said: string; readonly transcript: string | null }

/** Tells a run what started it, where its recipe is, and what the runs before it came to. */
export const runNote = (schedule: Pick<Schedule, 'title' | 'when' | 'file'>, before: readonly RunBefore[]): string =>
  [
    `This session is a run of the schedule "${schedule.title}" (${whenLabel(schedule.when)}): mag started it with the schedule's recipe as the first message. The person may not be looking now, so do not wait for an answer you can do without. End with an answer whose first line is the outcome in a few words ("Nothing new" when that is it): that line is what the person sees in the list. The recipe is in ${schedule.file}.`,
    ...(before.length > 0
      ? [
          'The runs before this one, the newest first; do not tell the person again what they were told:',
          ...before.map((r) => `- ${r.at}: ${r.said || '(no answer)'}${r.transcript ? ` (transcript: ${r.transcript})` : ''}`),
        ]
      : ['It is the first run.']),
  ].join('\n')

const neighbourLines = (label: string, list: readonly Neighbour[]): readonly string[] =>
  list.length === 0
    ? []
    : [`${label}:`, ...list.map((n) => `- ${n.title}${n.summary ? ` — ${n.summary}` : ''} (${n.dir})`)]

/** As long as write_context takes: what a topic says of itself is always given whole then. */
export const BRIEF_SHARE = 5000
/** As long as write_state takes: a state that came through it is always given whole. */
export const STATE_SHARE = 4800
const BACKLOG_SHARE = 1800
const WORK_SHARE = 1200
const UNSORTED_SHARE = 1200
const NEIGHBOURS_SHARE = 1600

const snip = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}
/** The end of a text: what a message answers is asked there. */
const snipEnd = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `…${line.slice(1 - max).trimStart()}` : line
}

/** The messages to sort, as the model is shown them. */
export const unsortedLines = (list: readonly Unsorted[], max = 8): readonly string[] => [
  ...list.slice(0, max).map((m) => {
    // The session itself still has the conversation; the topic's chat has not seen another one's.
    const room = m.where ? 600 : 220
    return `- ${m.id}${m.where ? ` (in the session "${m.where}")` : ''}: "${snip(m.text, room)}"${m.answers ? ` — it answered: "${snipEnd(m.answers, room)}"` : ''}`
  }),
  ...(list.length > max ? [`(and ${list.length - max} more, after these)`] : []),
]

/** What only the person may order, and what a session does by itself. */
const HOW_WORK_GOES = [
  '- A session is a piece of work the person will come back to and write in again ("the English version", "the payments page"). What only its result matters of, a search, a check, one small fix, a build to wait for, goes to an agent of your own (the Agent tool): it leaves nothing behind in the list of sessions.',
  '- Sessions are opened, closed and opened again by the person\'s word only: on their screen, or in a message of theirs, whose words you give to start_session or update_session as `quote`. One message may ask for several ("one for each language"), or for all of a project ("open sessions as you need them"); then you go on without asking again. Without such words the same call puts it before them as a proposal, with a button. Propose only what they would come back to.',
  '- When your turn ends and something waits for the person (an answer, a choice, a thing only they can do), needs_person says so: mag marks this session until it is settled. Call it again when that changes. What a message of theirs settled is taken off by you.',
].join('\n')

const HOW_THE_CHAT_WORKS =
  "- You are the one who coordinates: you talk with the person, give work out, look at what comes back against what was decided, and keep the topic's files true. Work that changes files or takes many steps goes to a session or to an agent, so that this conversation stays about the topic and does not fill up. A question you can answer, or a look at a file, stays here."
const HOW_A_PIECE_WORKS =
  '- You do this piece of work to its end, also what it has to wait for (a build, a deployment), and end with the result. mag passes your last message on to the session that gave you the work.'

const HOW_DECISIONS_ARE_KEPT = [
  '### How this topic remembers',
  'The files are the memory; a conversation is compacted and closed. The lists of decisions below are in force, each with its id after ^.',
  '- As soon as a message of the person settles something that will matter after today (a choice, a rule, a limit, something turned down, something they lean to), it is recorded with record_decision, one call for each thing, before the work goes on. A short "yes" to a proposal counts: what they agreed to is then in the question they answered. So does a question or a joke that made you drop a proposal: it is turned down.',
  '- The person decides, and their word always goes before yours. An important choice you had to make yourself, one a later session would otherwise undo or make another way, is recorded too, with `yours`: it carries your name in the list. Small choices, and what you only advised, are not recorded.',
  '- What binds a wider topic, or another one, is recorded there (`topic`), not here.',
  "- The person's newest word wins, and what stands in the lists is taken as true by every session: an entry of which nothing holds any more goes into `replaces`, one that loses only a clause goes into `amends`, also when it is about something else or stands in another topic. They see a receipt with Undo under their message, so recording needs no question and no mention in your answer.",
  '- A decision for this topic that goes against a rule from above names that rule in `replaces` too. It then holds only here; the person sees it and can widen it.',
  '- When two decisions cannot both hold and neither is simply their newer word (two topics, or a "yes" to a question of yours that rested on something untrue), ask_which_holds puts both before them.',
  '- mag lists messages that were not sorted yet. Those that settle nothing lasting go to no_decision, together with another call or when several wait.',
  '- In plan mode nothing is recorded. What the person settles meanwhile is kept and mag brings it up once the mode is over: do not ask them to leave the mode for it, and do not mention it.',
  '- context.md says what the topic is: its goal, for whom, its limits. It is the first thing a new session reads, so it has to be true from its first line to its last: when something in it stops being so, write_context rewrites the whole of it instead of adding a line at the end. Decisions, quotes and numbers that change have no place in it.',
  '- state.md says where the work stands: a few short lines on what is done, what is open, what is next. write_state rewrites it when that changes. How sessions and subtopics stand is not for it: mag shows that as it is.',
  '- When something here or above changes while you work, mag tells you the difference with a tool result or the next message.',
].join('\n')

/** For a topic that is about a repository: two lists, and what goes into which. */
const howPlaced = (project: string): string =>
  `- A decision is kept where it is needed. What somebody has to know who opens the repository without mag (what the product does, how it is built, what it must not do) has the place "project": it goes into ${project}, and whoever does that work commits the file with it; mag commits nothing. Everyone who can read the repository reads it, so nothing private goes there. How the person works here (when to ask them, what to open, what they do themself) has the place "mag".`

const opening = (input: ContextInput, topic: ContextTopic): string => {
  const path = input.chain.map((p) => p.title).join(' › ')
  const role =
    input.role === 'chat'
      ? " This session is the topic's own permanent chat: here the person talks to the topic as a whole, and its other sessions are work under it."
      : input.role === 'work'
        ? " This session is work under the topic; the topic's permanent chat is another session."
        : ''
  const files = [
    `${topic.contextFile} (what it is)`,
    `${input.stateFile} (where the work stands${input.state.trim() ? '' : '; not written yet'})`,
    `${topic.decisionsFile} (what was decided${topic.decisions.trim() ? '' : '; nothing yet'})`,
    ...(input.backlog.trim() ? [`${input.backlogFile} (open tasks; ticked off and added to as the work goes)`] : []),
  ]
  return `You are in the topic "${path}" of a mag workspace.${role} Its files: ${files.join(', ')}.`
}

/** Rules and decisions of the topics above, the closest one with the most room. */
const aboveText = (above: readonly ContextTopic[], room: number): string => {
  const parts = above
    .map((t) => ({ t, body: t.body.trim(), decisions: t.decisions.trim() }))
    .filter((p) => p.body !== '' || p.decisions !== '')
  const sizes = parts.flatMap((p) => [p.body.length, p.decisions === '' ? 0 : fitDecisions(p.decisions, Number.MAX_SAFE_INTEGER, '').length])
  const given = shares(sizes, room - parts.length * 80)
  return parts
    .map((p, i) =>
      [
        `## ${p.t.title}`,
        ...(p.body ? [fitProse(p.body, given[i * 2] ?? 0, p.t.contextFile)] : []),
        ...(p.decisions ? ['### Decisions', fitDecisions(p.decisions, given[i * 2 + 1] ?? 0, p.t.decisionsFile)] : []),
      ].join('\n'),
    )
    .join('\n\n')
}

const pageTitle = (title: string, page: number, pages: number): string => (pages > 1 ? `${title} (${page} of ${pages})` : title)

export const buildContext = (input: ContextInput): Context => {
  const topic = input.chain[input.chain.length - 1]
  const name = topic.title
  const neighbours = [...neighbourLines('Subtopics', input.children), ...neighbourLines('Beside it', input.siblings)].join('\n')

  const first = [
    opening(input, topic),
    input.relation ?? '',
    topic.body.trim() ? `### What it is\n${fitProse(topic.body, BRIEF_SHARE, topic.contextFile)}` : '',
    neighbours ? `### Nearby topics (their files have the rest)\n${fitProse(neighbours, NEIGHBOURS_SHARE, `${topic.dir} and beside it`)}` : '',
  ]
  const work = [
    '### How work goes here',
    ...(input.role === 'chat' ? [HOW_THE_CHAT_WORKS] : input.role === 'work' ? [HOW_A_PIECE_WORKS] : []),
    HOW_WORK_GOES,
  ].join('\n')
  const above = inPages(PART_MAX, 2, (room) => aboveText(input.chain.slice(0, -1), room))
  const own = topic.decisions.trim() ? inPages(PART_MAX, 2, (room) => fitDecisions(topic.decisions, room, topic.decisionsFile)) : []
  const open = input.backlog.trim()
  const waiting = unsortedLines(input.unsorted ?? [])
  const state = [
    input.state.trim() ? `### Where the work stands\n${fitProse(input.state, STATE_SHARE, input.stateFile)}` : '',
    open ? `### Open tasks\n${fitProse(open, BACKLOG_SHARE, input.backlogFile)}` : '',
    input.work?.length ? `### Other sessions in it now (list_sessions and read_session have more)\n${fitProse(input.work.join('\n'), WORK_SHARE, 'list_sessions')}` : '',
    waiting.length > 0 ? `### Messages of the person not sorted yet\n${fitProse(waiting.join('\n'), UNSORTED_SHARE, 'the next message')}` : '',
  ].filter(Boolean)

  const ownPart = (page: number): string =>
    own[page] ? `${pageTitle(`## Decisions of the topic "${name}"`, page + 1, own.length)}\n${own[page]}` : ''
  const abovePart = (page: number): string =>
    above[page] ? `${pageTitle(`Above the topic "${name}": what its parent topics say, which holds here too`, page + 1, above.length)}\n\n${above[page]}` : ''
  return {
    topic: first.filter(Boolean).join('\n\n'),
    ways: `## How it works in mag\n\n${work}\n\n${HOW_DECISIONS_ARE_KEPT}${input.project ? `\n${howPlaced(input.project)}` : ''}`,
    above: abovePart(0),
    'above-2': abovePart(1),
    decisions: ownPart(0),
    'decisions-2': ownPart(1),
    state: state.length > 0 ? [`## The topic "${name}" now`, ...state].join('\n\n') : '',
    said: '',
    'said-2': '',
    'said-3': '',
  }
}

/** Work this chat gave to another session. */
export type Given = {
  readonly name: string
  readonly session: string
  readonly standing: string
  /** The words it was given with. */
  readonly words: string
}

export type SaidInput = {
  /** mag's id of the session, for its tools. */
  readonly session: string
  readonly spoken: readonly Spoken[]
  readonly given: readonly Given[]
  /** Questions about two statements that the person has not answered yet. */
  readonly questions: readonly string[]
  /** Files written in this chat, the latest first. */
  readonly files: readonly string[]
}

const GIVEN_MAX = 8
const GIVEN_WORDS = 300
const FILES_MAX = 15
const SAID_PAGES = 3

/** A session does not look by itself: it says that it does not know, though the whole talk is a tool call away. */
const lookUp = (session: string): string =>
  `Look it up with read_session (session "${session}", \`find\`: a word or two of what you look for) before you ask the person for something they may have said, and before you say that you do not know.`

/** For a session the harness compacted: its summary holds only a part of what was said. */
export const buildCompacted = (session: string): string =>
  `## What was said before\nThis conversation was compacted: the summary holds only a part of what was said. The rest is not lost. ${lookUp(session)}`

/**
 * What a fresh session needs to go on with a chat whose session before it was full: the last messages word for word,
 * and what that session had begun. All else it knows is in the topic's files.
 */
export const buildSaid = (input: SaidInput): Pick<Context, 'said' | 'said-2' | 'said-3'> => {
  const headOf = (isAll: boolean): string => [
    '## This chat goes on',
    `You take over a chat that has been going on: the session before this one was full, wrote what it knew into the files you were given, and you go on in its place. The person sees one chat and notices nothing, so do not greet, sum up or mention it. What "You" said below is yours: its promises and its proposals are too. A short answer of the person ("yes", "do it") is to the last message below.`,
    isAll
      ? 'These messages are the whole chat so far: nothing was said before them.'
      : `What was said before these messages stands in no list here. ${lookUp(input.session)}`,
    ...(input.given.length > 0
      ? [
          'Work this chat gave to other sessions; mag tells you here when one ends:',
          ...input.given.slice(0, GIVEN_MAX).map((g) => `- "${g.name}" (session ${g.session}) · ${g.standing} · it was told: "${snip(g.words, GIVEN_WORDS)}"`),
        ]
      : []),
    ...(input.questions.length > 0 ? ['Put before the person and not answered yet; do not ask it again:', ...input.questions.map((q) => `- ${snip(q, GIVEN_WORDS)}`)] : []),
    ...(input.files.length > 0 ? [`Files written in this chat, the latest first: ${input.files.slice(0, FILES_MAX).join(', ')}`] : []),
  ].join('\n')
  const title = '### The last messages, word for word'
  const over = title.length + 20
  const rooms = Array.from({ length: SAID_PAGES }, (_, i) => PART_MAX - over - (i === 0 ? headOf(false).length : 0))
  const { pages, left } = tailPages(input.spoken, rooms)
  const head = headOf(left === 0)
  const from = pages.findIndex((p) => p !== '')
  const part = (i: number): string => (pages[i] ? `${pageTitle(title, i - from + 1, SAID_PAGES - from)}\n${pages[i]}` : '')
  return { said: [head, part(0)].filter(Boolean).join('\n\n'), 'said-2': part(1), 'said-3': part(2) }
}

/** All of it as one text, to read. */
export const contextText = (context: Context): string =>
  CONTEXT_PARTS.map((name) => context[name]).filter(Boolean).join('\n\n')
