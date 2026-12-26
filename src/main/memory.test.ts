import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { handoverText } from '../shared/handover.ts'
import type { ChatItem } from '../shared/transcript.ts'
import type { Chat, HookEvent, Session } from '../shared/types.ts'
import { createMemory } from './memory.ts'
import { createTopic, ensureWorkspace, topicsDir } from './workspace.ts'

const at = (minute: number): string => new Date(Date.UTC(2030, 0, 1, 10, minute)).toISOString()
const user = (id: string, text: string, minute: number): ChatItem => ({ kind: 'user', id, text, images: 0, at: at(minute) })
const said = (id: string, text: string, minute: number): ChatItem => ({ kind: 'assistant', id, text, at: at(minute) })
const prompt = (text: string): HookEvent => ({ hook_event_name: 'UserPromptSubmit', session_id: 'x', prompt: text })

const session = (id: string, patch: Partial<Session> = {}): Session => ({
  id, topic: 'pay', name: `Session ${id}`, createdAt: at(0), lastActiveAt: at(0), status: 'your-turn', lastMessage: '', ...patch,
})

const setUp = (list: readonly Session[], earlier: Readonly<Record<string, readonly string[]>> = {}, renewed: readonly string[] = []) => {
  const root = mkdtempSync(join(tmpdir(), 'mag-memory-'))
  ensureWorkspace(root)
  createTopic(root, '', 'Pay')
  createTopic(root, 'pay', 'Refunds')
  const talks: Record<string, readonly ChatItem[]> = {}
  const live = { sessions: list }
  const clock = { now: new Date(at(0)) }
  const memory = createMemory({
    root,
    sessions: {
      list: () => live.sessions,
      where: (id: string) => ({ resumeId: id, cwd: root, earlier: earlier[id] ?? [], renewed: renewed.filter((own) => earlier[id]?.includes(own)) }),
      chatOf: (topic: string) => live.sessions.find((s) => s.chat && s.topic === topic) ?? null,
    } as never,
    readChat: (id): Chat => ({ stamp: `${id}:${talks[id]?.length ?? 0}`, items: talks[id] ?? [], tokens: 0, model: '' }),
    standing: (s) => s.status,
    now: () => clock.now,
  })
  clock.now = new Date(at(30))
  const file = (topic: string, name: string) => join(topicsDir(root), topic, name)
  const record = (by: string, decision: string, quote: string, more: object = {}) =>
    memory.decisions.record(by, { decision, reason: '', quote, topic: 'pay', kind: 'force', replaces: [], ...more })
  return { root, memory, talks, live, clock, file, record }
}

test('a message that is not sorted comes back with the next one, three times at most, and never the one just sent', () => {
  const { memory, talks } = setUp([session('a')])
  talks.a = [user('u1', 'Take Postgres', 1), said('a1', 'Done. Cents or euros?', 2), user('u2', 'cents', 3)]
  const first = memory.told('a', prompt('cents'))
  assert.match(first, /"Take Postgres"/)
  assert.doesNotMatch(first, /"cents"/)
  talks.a = [...talks.a, user('u3', 'go on', 4)]
  assert.match(memory.told('a', prompt('go on')), /"cents" — it answered: "Done\. Cents or euros\?"/)
  memory.told('a', prompt('go on'))
  assert.doesNotMatch(memory.told('a', prompt('go on')), /Take Postgres/)
  assert.equal(memory.told('a', { ...prompt('go on'), agent_id: 'sub' }), '')
  assert.equal(memory.told('a', prompt('/compact')), '')
})

test('nothing is brought up while a session plans, and all of it once the plan is accepted', () => {
  const { memory, talks } = setUp([session('a')])
  talks.a = [user('u1', 'Take Postgres', 1), user('u2', 'cents', 2)]
  for (const _ of [1, 2, 3, 4]) assert.equal(memory.told('a', { ...prompt('cents'), permission_mode: 'plan' }), '')
  assert.equal(memory.told('a', { hook_event_name: 'PostToolUse', session_id: 'x', tool_name: 'Read' }), '')
  const after = memory.told('a', { hook_event_name: 'PostToolUse', session_id: 'x', tool_name: 'ExitPlanMode' })
  assert.match(after, /"Take Postgres"/)
  assert.match(after, /"cents"/)
})

test('sorted messages are quiet, and an unsorted one stays on the page', () => {
  const { memory, talks } = setUp([session('a')])
  talks.a = [user('u1', 'Look at the logs', 1), user('u2', 'Take Postgres', 2)]
  memory.refresh('a')
  const [logs] = memory.journal.of('a').messages
  assert.equal(memory.settle([logs?.id ?? '']), 'Noted.')
  assert.deepEqual(memory.page('pay')?.waiting.map((w) => [w.text, w.item]), [['Take Postgres', 'u2']])
  assert.deepEqual(Object.keys(memory.chat('a')?.notes ?? {}), ['u2'])
})

test('the receipt keeps what was written then, and says what became of it', () => {
  const { memory, talks, file, record } = setUp([session('a')])
  talks.a = [user('u1', 'Take Postgres', 1), user('u2', 'no, SQLite', 2)]
  const first = record('a', 'Postgres for the ledger', 'Take Postgres')
  const stamp = memory.chat('a')?.stamp
  assert.equal(memory.chat('a', stamp), null)
  assert.deepEqual(memory.chat('a')?.notes?.u1?.receipts.map((r) => [r.title, r.lead, r.state]), [['Pay', 'Postgres for the ledger.', 'there']])
  record('a', 'SQLite for the ledger', 'no, SQLite', { replaces: [first.change.entry] })
  const notes = memory.chat('a', stamp)?.notes
  assert.equal(notes?.u1?.receipts[0]?.state, 'replaced')
  assert.deepEqual(notes?.u2?.receipts[0]?.replaced, ['Postgres for the ledger.'])
  const own = file('pay', 'decisions.md')
  writeFileSync(own, readFileSync(own, 'utf8').replace('SQLite for the ledger', 'SQLite for all of it'))
  assert.deepEqual(memory.chat('a')?.notes?.u2?.receipts.map((r) => [r.lead, r.now, r.state]), [['SQLite for the ledger.', 'SQLite for all of it.', 'edited']])
  writeFileSync(own, '# Decisions\n')
  assert.equal(memory.chat('a')?.notes?.u2?.receipts[0]?.state, 'gone')
})

test('what a topic is: written whole by a session that has seen it, shown with what changed, and taken back', () => {
  const { memory, talks, file, record } = setUp([session('a'), session('b')])
  const about = file('pay', 'context.md')
  writeFileSync(about, '---\ntitle: Pay\ncwd: repo\n---\nThe goal: get it live.\n\nFor one shop.\n')
  talks.a = [user('u1', 'It is live now', 1)]
  memory.refresh('a')
  memory.context('a', 'topic', () => '')
  assert.match(memory.writeContext('a', 'pay', 'The goal: keep it running.\n\nFor one shop.', 'Payments of the shop'), /^Written/)
  assert.equal(readFileSync(about, 'utf8'), '---\ntitle: Pay\ncwd: repo\nsummary: Payments of the shop\n---\n\nThe goal: keep it running.\n\nFor one shop.\n')
  const note = () => memory.chat('a')?.notes?.u1?.briefs[0]
  assert.deepEqual([note()?.came, note()?.gone, note()?.state], [['The goal: keep it running.'], ['The goal: get it live.'], 'there'])
  // Another session did not read it yet.
  assert.throws(() => memory.writeContext('b', 'pay', 'Something else entirely.'), /has not seen all it says[\s\S]*keep it running/)
  assert.throws(() => memory.writeContext('a', 'pay', 'слово '.repeat(1000)), /5000 is the most/)
  memory.undoContext(note()?.change ?? '')
  assert.match(readFileSync(about, 'utf8'), /get it live/)
  assert.equal(note()?.state, 'undone')
  // A decision is held against its lines too, and a new session is not sent off with an old one.
  const told = memory.record('a', { decision: 'The shop is live, so nothing is got live any more', reason: '', quote: 'live now', topic: 'pay', kind: 'force', replaces: [] })
  assert.match(told, /- the description: "The goal: get it live\."/)
  assert.match(memory.behind('pay'), /written before this decision: "The shop is live/)
  assert.equal(memory.behind('pay'), '')
  record('a', 'Two shops', 'live now')
  assert.match(memory.behind('pay'), /2 decisions, the last of them/)
})

test('a topic with another name: where the old one still stands is told', () => {
  const { memory, talks, file, record } = setUp([session('a')])
  writeFileSync(file('pay', 'context.md'), '---\ntitle: Letters\n---\nTeapot is a shop.\n')
  talks.a = [user('u1', 'Teapot is in Polish too', 1)]
  const { change } = record('a', 'Teapot has a Polish version', 'in Polish too')
  assert.equal(memory.renamed('pay', 'Teapot'), `The old name "Teapot" still stands in the description, 1 decision (^${change.entry}). Mend what is said of today: write_context, write_state, record_decision with \`entry\` or \`amends\`. What tells of the past keeps it.`)
  assert.equal(memory.renamed('pay', 'Lett'), '')
})

test('a decision on the page has the words it rests on and the way to them', () => {
  const { memory, talks, record } = setUp([session('a')])
  talks.a = [user('u1', 'Take Postgres', 1)]
  const { change } = record('a', 'Postgres', 'Take Postgres')
  assert.deepEqual(memory.page('pay')?.origins, { [change.entry]: { quote: 'Take Postgres', session: 'a', item: 'u1', at: at(1) } })
})

test('a long message of the person that came as a paste is said to be their own', () => {
  const { memory } = setUp([session('a')])
  memory.journal.said('a', { topic: 'pay', by: 'owner', text: 'Line one\nline two' })
  assert.match(memory.told('a', prompt('<pasted_content id="1">\nLine one\nline two\n</pasted_content>')), /the person wrote this message themself/)
  memory.journal.said('a', { topic: 'pay', by: 'agent', text: 'Other\nwords' })
  assert.doesNotMatch(memory.told('a', prompt('<pasted_content id="1">\nOther\nwords\n</pasted_content>')), /themself/)
})

test('what was said before /clear stays in the chat', () => {
  const { memory, talks } = setUp([session('a')], { a: ['old'] })
  talks.old = [user('u1', 'first', 1)]
  talks.a = [user('u2', 'second', 2)]
  assert.deepEqual(memory.chat('a')?.items.map((i) => ('text' in i ? i.text : '')), ['first', 'Cleared', 'second'])
})

const CHAT = session('a', { topic: 'pay', chat: true, name: 'Pay' })
const cleared: ChatItem = { kind: 'command', id: 'c', text: '/clear', at: at(5) }

test('where mag itself went on in a fresh conversation the chat shows no seam, also when the harness deleted the old one', () => {
  const { memory, talks } = setUp([CHAT], { a: ['old'] }, ['old'])
  const old = [user('u1', 'first', 1), said('a1', 'one', 2), user('h', handoverText([]), 3), said('a2', 'Nothing needed.', 4)]
  talks.old = old
  talks.a = [cleared, user('u2', 'second', 6)]
  const texts = () => memory.chat('a')?.items.map((i) => ('text' in i ? i.text : ''))
  assert.deepEqual(texts(), ['first', 'one', 'second'])
  assert.equal(memory.lastSaid('a'), 'one')
  talks.old = []
  assert.deepEqual(texts(), ['second'])
  // What mag keeps as it leaves a conversation.
  talks.old = old
  const before = setUp([CHAT])
  before.talks.a = old
  before.memory.keep('a')
  const again = JSON.parse(readFileSync(before.memory.keptFile('a') ?? '', 'utf8')) as readonly ChatItem[]
  assert.deepEqual(again, old)
})

test('a copy stands in for a transcript that is gone', () => {
  const later: Record<string, readonly string[]> = {}
  const { memory, talks } = setUp([CHAT], later, ['a'])
  talks.a = [user('u1', 'first', 1)]
  memory.keep('a')
  later.a = ['a']
  talks.a = []
  // The fake session's id is its conversation's: the one left and the one it is on are the same here.
  assert.deepEqual(memory.chat('a')?.items.map((i) => ('text' in i ? i.text : ''))[0], 'first')
})

test('a fresh conversation starts with the last messages word for word, a person\'s own /clear does not', () => {
  const talk = [user('u1', 'Which one?', 1), said('a1', 'I propose cents. Do it?', 2), user('h', handoverText([]), 3), said('a2', 'Nothing needed.', 4)]
  const parts = (renewed: readonly string[], now: readonly ChatItem[] = [cleared]) => {
    const { memory, talks } = setUp([CHAT, session('b', { by: 'a', name: 'Webhooks', status: 'working' })], { a: ['old'] }, renewed)
    memory.journal.said('b', { topic: 'pay', by: 'agent', from: 'a', text: 'Fix the webhooks' })
    talks.old = talk
    talks.a = now
    return (['said', 'said-2', 'said-3'] as const).map((p) => memory.context('a', p, () => '', 'a')).join('\n')
  }
  const fresh = parts(['old'])
  assert.match(fresh, /\[You · .*\]\nI propose cents\. Do it\?/)
  assert.match(fresh, /\[The person · .*\]\nWhich one\?/)
  assert.match(fresh, /nothing was said before them/)
  assert.match(fresh, /"Webhooks" \(session b\) · working · it was told: "Fix the webhooks"/)
  assert.doesNotMatch(fresh, /Nothing needed|nearly full/)
  assert.equal(parts([]).trim(), '')
  // When not all of it finds room, it is told where the rest is.
  talk.unshift(...Array.from({ length: 12 }, (_, i) => user(`long${i}`, 'word '.repeat(900), 0)))
  assert.match(parts(['old']), /read_session \(session "a", `find`/)
  // Once something is said in it, it has a conversation of its own: resumed or compacted, it needs no more.
  assert.equal(parts(['old'], [cleared, user('u2', 'do it', 5)]).trim(), '')
})

test('a conversation in which nothing was said leaves no line in the chat: the person went back from it', () => {
  const { memory, talks } = setUp([CHAT], { a: ['fresh'] })
  talks.fresh = [cleared]
  talks.a = [user('u1', 'Which one?', 1), said('a1', 'Cents?', 2)]
  assert.deepEqual(memory.chat('a')?.items.map((i) => ('text' in i ? i.text : '')), ['Which one?', 'Cents?'])
})

test('a session the harness compacted is told that what was said is a look away', () => {
  const { memory, talks } = setUp([CHAT])
  talks.a = [user('u1', 'Which one?', 1), said('a1', 'Cents?', 2)]
  assert.equal(memory.context('a', 'said', () => '', 'a'), '')
  const later = setUp([CHAT])
  assert.match(later.memory.context('a', 'said', () => '', 'a', true), /was compacted[\s\S]*read_session \(session "a", `find`/)
})

test('the parts of one start are told apart from those of the next, however soon it comes', () => {
  const earlier: Record<string, readonly string[]> = {}
  const { memory, talks } = setUp([CHAT], earlier, ['old'])
  talks.old = [user('u1', 'Which one?', 1), said('a1', 'Cents?', 2)]
  assert.equal(memory.context('a', 'said-3', () => '', 'old'), '')
  earlier.a = ['old']
  assert.match(memory.context('a', 'said-3', () => '', 'new'), /Cents\?/)
})

test('a decision made before the seam keeps its receipt and its Undo after it', () => {
  const earlier: Record<string, readonly string[]> = {}
  const { memory, talks, record, file } = setUp([CHAT], earlier, ['old'])
  talks.a = [user('u1', 'Take Postgres', 1), said('a1', 'Done.', 2)]
  memory.refresh('a')
  record('a', 'Postgres', 'Take Postgres')
  talks.old = talks.a
  talks.a = [cleared, user('u2', 'go on', 6)]
  earlier.a = ['old']
  const receipt = memory.chat('a')?.notes?.u1?.receipts[0]
  assert.equal(receipt?.state, 'there')
  memory.decisions.undo(receipt?.change ?? '')
  assert.doesNotMatch(readFileSync(file('pay', 'decisions.md'), 'utf8'), /Postgres/)
  assert.equal(memory.chat('a')?.notes?.u1?.receipts[0]?.state, 'undone')
})

test('a session is accounted for once each message was taken and sorted; the turn it did that in says nothing to anyone', () => {
  const { memory, talks } = setUp([CHAT])
  talks.a = [user('u1', 'Take Postgres', 1), said('a1', 'Done.', 2)]
  assert.equal(memory.isAccounted('a'), false)
  const asked = memory.handover('a')
  const id = /- (m\w+): "Take Postgres"/.exec(asked)?.[1] ?? ''
  assert.equal(memory.told('a', prompt(asked)), '')
  memory.journal.said('a', { topic: 'pay', by: 'mag', text: asked })
  talks.a = [...talks.a, user('h', asked, 3), said('a2', 'Nothing needed.', 4)]
  assert.equal(memory.isAnswered('a'), true)
  assert.equal(memory.isAccounted('a'), false)
  memory.settle([id])
  assert.equal(memory.isAccounted('a'), true)
  assert.equal(memory.journal.of('a').messages.find((m) => m.by === 'mag')?.uuid, 'h')
  // Taken after the Stop of the turn it came into: the hooks do not say so, the transcript does.
  talks.a = [...talks.a, user('u2', 'one more', 5)]
  assert.equal(memory.isAnswered('a'), false)
  talks.a = [...talks.a, said('a3', 'Yes.', 6)]
  assert.deepEqual([memory.isAnswered('a'), memory.isAccounted('a')], [true, false])
  memory.journal.said('a', { topic: 'pay', by: 'owner', text: 'on its way' })
  assert.equal(memory.isAnswered('a'), false)
})

test('a message the harness never got is offered again once the session is closed', () => {
  const { memory, live } = setUp([session('a')])
  const id = memory.journal.said('a', { topic: 'pay', by: 'owner', text: 'lost words' })
  memory.journal.said('a', { topic: 'pay', by: 'owner', text: '/compact' })
  assert.deepEqual(memory.chat('a')?.unsent, [])
  live.sessions = [session('a', { status: 'closed' })]
  assert.deepEqual(memory.chat('a')?.unsent?.map((m) => m.text), ['lost words'])
  memory.journal.drop(id)
  assert.deepEqual(memory.chat('a')?.unsent, [])
})

test('the state is not written over what the session has not seen', () => {
  const { memory, file } = setUp([session('a')])
  assert.match(memory.writeState('a', 'pay', 'Ledger done.'), /^Written/)
  writeFileSync(file('pay', 'state.md'), 'By hand.\n')
  assert.throws(() => memory.writeState('a', 'pay', 'Ledger done, refunds next.'), /It says now:\n\nBy hand\./)
  memory.writeState('a', 'pay', 'By hand. Refunds next.')
  assert.equal(readFileSync(file('pay', 'state.md'), 'utf8'), 'By hand. Refunds next.\n')
  assert.throws(() => memory.writeState('a', 'pay', 'x'.repeat(5000)), /a few short lines/)
})

test('a session starts with the rules above, what is in force, and the other sessions of its topic', () => {
  const { memory, talks, file, record } = setUp([session('a'), session('chat', { chat: true, name: 'Pay' }), session('kid', { topic: 'pay/refunds', lastMessage: 'Half done' })])
  writeFileSync(file('', 'context.md'), '---\ntitle: Shop\n---\nEverything in English.\n')
  talks.a = [user('u1', 'Take Postgres', 1), user('u2', 'and think of retries', 2)]
  record('a', 'Postgres for the ledger', 'Take Postgres')
  const part = (id: string, name: 'topic' | 'above' | 'decisions' | 'state') => memory.context(id, name, () => '')
  assert.match(part('kid', 'above'), /Everything in English\.[\s\S]*Postgres for the ledger/)
  assert.doesNotMatch(part('kid', 'state'), /Other sessions/)
  assert.match(part('a', 'state'), /"Session kid" in "Refunds" · your-turn · Half done/)
  assert.match(part('chat', 'decisions'), /Postgres for the ledger/)
  assert.match(part('chat', 'state'), /"Session a" · your-turn[\s\S]*"Session kid" in "Refunds" · your-turn · Half done|"Session kid" in "Refunds" · your-turn · Half done[\s\S]*"Session a" · your-turn/)
  assert.match(part('chat', 'state'), /in the session "Session a"\): "and think of retries"/)
})

test('a new decision is shown next to what was turned down before: it may take it up again', () => {
  const { memory, talks, record } = setUp([session('a')])
  talks.a = [user('u1', 'No tabs on the main screen', 1), user('u2', 'Three tabs after all', 2)]
  const turned = record('a', 'Tabs on the main screen', 'No tabs on the main screen', { kind: 'dropped' })
  const told = memory.record('a', { decision: 'Three tabs on the main screen', reason: '', quote: 'Three tabs after all', topic: 'pay', kind: 'force', replaces: [] })
  assert.ok(told.includes(`^${turned.change.entry} (turned down) Tabs on the main screen.`), told)
})

test('a new decision is held against whole entries, of the topics beside too, and against what was only leaned to', () => {
  const { root, memory, talks, record } = setUp([session('a')])
  createTopic(root, '', 'Mail')
  talks.a = [user('u1', 'yes', 1), user('u2', 'pull the list down', 2)]
  const mail = record('a', 'The person starts the sync', 'yes', { topic: 'mail', reason: 'With the button, for nothing runs in the background' })
  const lean = record('a', 'Pull the list for a sync', 'yes', { kind: 'leaning' })
  const told = memory.record('a', { decision: 'The sync starts when the list is pulled down', reason: '', quote: 'pull the list down', topic: 'pay', kind: 'force', replaces: [] })
  assert.ok(told.includes(`- ^${mail.change.entry} (in "Mail") The person starts the sync. With the button, for nothing runs in the background.`), told)
  assert.match(told, new RegExp(`\\^${lean.change.entry} was only leaned to\\.`))
})

test('what is like a replaced entry is shown too, though it shares no word with the new decision', () => {
  const { memory, talks, record } = setUp([session('a')])
  talks.a = [user('u1', 'yes', 1), user('u2', 'I cannot stand it', 2)]
  const old = record('a', 'The look follows the prototype "Letters"', 'yes')
  const rest = record('a', 'Muted text as in the prototype "Letters"', 'yes')
  for (let n = 0; n < 20; n++) record('a', `Another design rule${' again'.repeat(n + 1)} number${n}`, 'yes')
  const told = memory.record('a', { decision: 'Another design', reason: '', quote: 'cannot stand it', topic: 'pay', kind: 'force', replaces: [old.change.entry] })
  assert.ok(told.includes(`- ^${rest.change.entry} Muted text`), told)
  assert.equal(told.split(`^${rest.change.entry}`).length, 2)
})

test('the receipt says which older entries read otherwise since, and how they read before', () => {
  const { memory, talks, record } = setUp([session('a')])
  talks.a = [user('u1', 'with a button', 1), user('u2', 'no, a pull', 2)]
  const first = record('a', 'Sync with a button', 'with a button', { reason: 'Nothing runs by itself' })
  const told = memory.record('a', {
    decision: 'No buttons for a sync', reason: '', quote: 'no, a pull', topic: 'pay', kind: 'force', replaces: [],
    amends: [{ entry: first.change.entry, now: 'Sync with a pull. Nothing runs by itself.' }],
  })
  assert.match(told, /\^\w{4} reads now: Sync with a pull\. Nothing runs by itself\./)
  assert.doesNotMatch(told, /Hold it against/)
  const notes = memory.chat('a')?.notes
  assert.equal(notes?.u1?.receipts[0]?.state, 'amended')
  assert.deepEqual(notes?.u2?.receipts[0]?.amended, [
    { title: 'Pay', topic: 'pay', lead: 'Sync with a pull.', before: 'Sync with a button. Nothing runs by itself.', now: 'Sync with a pull. Nothing runs by itself.' },
  ])
})
