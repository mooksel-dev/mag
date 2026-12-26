import { endsIn, isNothingNeeded } from './ends.ts'
import { cardOf } from './journal.ts'
import type { ChatItem } from './transcript.ts'

// The end of a conversation word for word, for the session that takes it over. The person's next message is often a
// short answer to what was just said ("yes, do it"), which no file and no retelling can stand for.

export type Spoken = {
  /** "person", "you" (the session's agent), or what else wrote there. */
  readonly who: string
  readonly at: string
  readonly text: string
}

const AGENT_WROTE = /^\[Written by the agent of the session "(.*?)", not by the person\]\s*/

const saidBy = (item: Extract<ChatItem, { readonly kind: 'user' }>): Spoken => {
  const ends = endsIn(item.text)
  if (ends) {
    const names = ends.map((e) => `"${e.name}" ${e.failed ? 'stopped before it was done' : 'finished'}`)
    return { who: 'mag', at: item.at, text: `(work under this chat ended: ${names.join(', ')})` }
  }
  const agent = AGENT_WROTE.exec(item.text)
  const who = agent ? `the agent of the session "${agent[1]}"` : item.sent ? 'a program' : 'person'
  const images = item.images > 0 ? ` (with ${item.images} image${item.images === 1 ? '' : 's'})` : ''
  return { who, at: item.at, text: `${agent ? item.text.slice(agent[0].length) : item.text}${images}` }
}

/** What was said: each message, and of each turn the last answer. What came before it in a turn was only on the way. */
export const spokenIn = (items: readonly ChatItem[]): readonly Spoken[] => {
  const spoken: Spoken[] = []
  let answer: Spoken | null = null
  const close = () => {
    if (answer) spoken.push(answer)
    answer = null
  }
  for (const item of items) {
    if (item.kind === 'assistant' && !isNothingNeeded(item.text)) answer = { who: 'you', at: item.at, text: item.text.trim() }
    // A task of its own that ended brought it back: what it said before that was the end of a turn.
    if (item.kind === 'note') close()
    if (item.kind === 'user') {
      close()
      spoken.push(saidBy(item))
    }
    const card = item.kind === 'tool' ? cardOf(item) : null
    if (item.kind === 'tool' && card) {
      close()
      spoken.push({ who: 'person', at: item.startedAt, text: `${card.text}\n(their answer to this form: ${card.answers})` })
    }
  }
  close()
  return spoken
}

/** How much of each goes in. The person's words count most, and the last exchanges more than the ones before them. */
const NEWEST = 4
const ROOM = { newest: { you: 8000, other: 8000 }, older: { you: 1500, other: 4000 } } as const

/** A long text with its middle left out: how it begins says what it is about, and at its end stands what was asked. */
const withoutMiddle = (text: string, max: number): string => {
  if (text.length <= max) return text
  const head = text.slice(0, Math.floor(max * 0.4)).replace(/\s+\S*$/, '')
  const end = text.slice(-Math.floor(max * 0.6)).replace(/^\S*\s+/, '')
  return `${head}\n[… ${text.length - head.length - end.length} characters left out …]\n${end}`
}

const lineOf = (s: Spoken, newest: boolean, page: number): string => {
  const room = ROOM[newest ? 'newest' : 'older'][s.who === 'you' ? 'you' : 'other']
  const when = s.at ? ` · ${s.at.slice(0, 16).replace('T', ' ')} UTC` : ''
  const head = `[${s.who === 'person' ? 'The person' : s.who === 'you' ? 'You' : s.who}${when}]\n`
  return `${head}${withoutMiddle(s.text, Math.min(room, page - head.length - 80))}`
}

export type Tail = {
  readonly pages: readonly string[]
  /** How many messages before them found no room. */
  readonly left: number
}

/** The last messages in pages of at most these many characters, the oldest first. Between two pages no message is cut. */
export const tailPages = (spoken: readonly Spoken[], rooms: readonly number[]): Tail => {
  const pages: string[] = []
  let next = spoken.length - 1
  // The last page is filled first, from the newest message on.
  for (const room of [...rooms].reverse()) {
    const lines: string[] = []
    for (let size = 0; next >= 0; next--) {
      const line = lineOf(spoken[next] as Spoken, next >= spoken.length - NEWEST, room)
      size += line.length + 2
      if (size > room) break
      lines.unshift(line)
    }
    pages.unshift(lines.join('\n\n'))
  }
  return { pages, left: next + 1 }
}

/** Around each place found. */
const FOUND_ROOM = 900
const FOUND_TOTAL = 18_000

/** The words of a query, each cut to a stem: in an inflected language the chat has them in other forms. */
const stems = (query: string): readonly string[] =>
  query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1)
    .map((w) => (w.length > 5 ? w.slice(0, Math.ceil(w.length * 0.7)) : w))

/** The part of a text around the place where most of the words stand. */
const around = (text: string, words: readonly string[]): string => {
  if (text.length <= FOUND_ROOM) return text
  const low = text.toLowerCase()
  const places = words.map((w) => low.indexOf(w)).filter((at) => at >= 0)
  const count = (from: number) => words.filter((w) => low.slice(from, from + FOUND_ROOM).includes(w)).length
  const starts = places.map((at) => Math.max(0, at - Math.floor(FOUND_ROOM / 4)))
  const from = starts.reduce((best, at) => (count(at) > count(best) ? at : best), starts[0] ?? 0)
  return `${from > 0 ? '…' : ''}${text.slice(from, from + FOUND_ROOM)}${from + FOUND_ROOM < text.length ? '…' : ''}`
}

/** The messages that hold the words, those with most of them first in line for a place; told in the order they were said. */
export const foundText = (spoken: readonly Spoken[], query: string, max: number): string => {
  const words = stems(query)
  const found = spoken
    .map((s, at) => ({ s, at, hits: words.filter((w) => s.text.toLowerCase().includes(w)).length }))
    .filter((f) => f.hits > 0)
  if (found.length === 0) return 'Nothing said there holds these words. Try others, or a stem.'
  const best = [...found].sort((a, b) => b.hits - a.hits || b.at - a.at).slice(0, max)
  const lines = best.sort((a, b) => a.at - b.at).map(({ s }) => {
    const who = s.who === 'person' ? 'The person' : s.who === 'you' ? 'The agent' : s.who
    return `[${who}${s.at ? ` · ${s.at.slice(0, 16).replace('T', ' ')} UTC` : ''}]\n${around(s.text, words)}`
  })
  const more = found.length > best.length ? [`(${found.length - best.length} more hold some of the words)`] : []
  return [...lines, ...more].join('\n\n').slice(0, FOUND_TOTAL)
}
