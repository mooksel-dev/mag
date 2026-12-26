import assert from 'node:assert/strict'
import { test } from 'node:test'
import { foundText, spokenIn, tailPages } from './tail.ts'
import type { ChatItem, ChatTool } from './transcript.ts'

const user = (text: string, more: object = {}): ChatItem => ({ kind: 'user', id: text, text, images: 0, at: '2026-12-24T10:00:00Z', ...more })
const said = (text: string): ChatItem => ({ kind: 'assistant', id: text, text, at: '2026-12-24T10:01:00Z' })
const tool = (patch: Partial<ChatTool>): ChatItem => ({
  kind: 'tool', id: 't', name: 'Bash', summary: '', input: '', path: '', startedAt: '', tookMs: 0, edit: null, result: '', failed: false, done: true, ...patch,
})

test('what was said: each message, the last answer of each turn, and what was picked in a form', () => {
  const spoken = spokenIn([
    user('fix it'), said('I look.'), tool({}), said('Fixed. Deploy?'),
    user('[Written by the agent of the session "Mail", not by the person]\n\nIt is red', { images: 1 }), said('Which one?'),
    tool({ name: 'AskUserQuestion', input: 'Red or blue?', result: 'User has answered: "Which?"="Blue". ' }), said('Blue then.'), said('Nothing needed.'),
  ])
  assert.deepEqual(
    spoken.map((s) => [s.who, s.text]),
    [
      ['person', 'fix it'], ['you', 'Fixed. Deploy?'],
      ['the agent of the session "Mail"', 'It is red (with 1 image)'], ['you', 'Which one?'],
      ['person', 'Blue\n(their answer to this form: Red or blue?)'], ['you', 'Blue then.'],
    ],
  )
})

test('the newest messages fill the last page; none is cut between two pages, and no page is over its size', () => {
  const spoken = spokenIn(Array.from({ length: 40 }, (_, i) => [user(`question ${i} ${'слово '.repeat(60)}`), said(`answer ${i} ${'слово '.repeat(400)}`)]).flat())
  const { pages, left } = tailPages(spoken, [3000, 9000, 9000])
  assert.equal(pages.length, 3)
  pages.forEach((p, i) => assert.ok(p.length > 0 && p.length <= [3000, 9000, 9000][i]!, `${i}: ${p.length}`))
  assert.match(pages[2] ?? '', /answer 39 (слово )+слово$/)
  const shown = [...pages.join('\n').matchAll(/(?:question|answer) (\d+) /g)].map((m) => Number(m[1]))
  assert.deepEqual(shown, [...shown].sort((a, b) => a - b))
  assert.equal(left + shown.length, 80)
  assert.match(pages.join('\n'), /characters left out/)
})

test('a message longer than a page is still there, with its middle left out, and a short talk has empty first pages', () => {
  const { pages, left } = tailPages(spokenIn([user(`begin ${'x '.repeat(9000)} end`)]), [1000, 2000])
  assert.deepEqual([pages[0], left], ['', 0])
  assert.ok((pages[1] ?? '').length <= 2000)
  assert.match(pages[1] ?? '', /begin[\s\S]*left out[\s\S]*end$/)
})

test('what was said is found by stems, those messages first that hold most of the words, and told in order with who said it when', () => {
  const spoken = spokenIn([user('Гроші беремо за місяць'), said('Записав.'), user('А ціна для підписок яка?'), said(`${'слово '.repeat(400)}Ціна підписки 4 долари.${' слово'.repeat(400)}`), user('добре')])
  const text = foundText(spoken, 'ціни підписка', 2)
  assert.match(text, /^\[The person · 2026-12-24 10:00 UTC\]\nА ціна для підписок яка\?\n\n\[The agent · .*\]\n….*4 долари/)
  assert.ok(text.length < 1300)
  assert.match(foundText(spoken, 'ціна гроші підписки', 1), /4 долари[\s\S]*2 more/)
  assert.match(foundText(spoken, 'вода', 5), /^Nothing/)
})
