import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handoverText, isHandover, withoutHandovers } from './handover.ts'
import type { ChatItem } from './transcript.ts'

const user = (text: string): ChatItem => ({ kind: 'user', id: text.slice(0, 9), text, images: 0, at: '' })
const said = (text: string): ChatItem => ({ kind: 'assistant', id: text, text, at: '' })
const tool = (name: string): ChatItem => ({
  kind: 'tool', id: name, name, summary: '', input: '', path: '', startedAt: '', tookMs: 0, edit: null, result: '', failed: false, done: true,
})
const names = (items: readonly ChatItem[]) => items.map((i) => (i.kind === 'tool' ? i.name : i.text))

test('the turn in which a session writes down what it knows is not in the chat, but a question put there is', () => {
  const ask = handoverText(['- m1: "yes"'])
  assert.ok(isHandover(ask))
  assert.match(ask, /no_decision:\n {2}- m1: "yes"/)
  const items = [user('go'), said('Done.'), user(ask), tool('mcp__mag__write_state'), tool('mcp__mag__ask_which_holds'), said('Nothing needed.'), user('next'), said('Yes.')]
  assert.deepEqual(names(withoutHandovers(items)), ['go', 'Done.', 'mcp__mag__ask_which_holds', 'next', 'Yes.'])
  assert.deepEqual(names(withoutHandovers(items, true)).length, 6)
})

test('what the person wrote in the middle of it is answered in the chat', () => {
  const items = [user(handoverText([])), tool('mcp__mag__write_state'), user('wait'), said('I wait.')]
  assert.deepEqual(names(withoutHandovers(items)), ['wait', 'I wait.'])
})
