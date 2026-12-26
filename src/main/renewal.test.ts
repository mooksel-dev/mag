import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { HANDOVER_MARK } from '../shared/handover.ts'
import type { ChatItem } from '../shared/transcript.ts'
import type { Chat, HookEvent, Session } from '../shared/types.ts'

// The whole way from a full session to a fresh one, with a stand-in for the harness that writes down every key it gets.
const home = mkdtempSync(join(tmpdir(), 'mag-renewal-'))
const stand = join(home, 'claude')
writeFileSync(stand, '#!/bin/sh\nstty raw -echo\necho "$@" > "keys-$MAG_SESSION.args"\nexec cat > "keys-$MAG_SESSION"\n')
chmodSync(stand, 0o755)
process.env.MAG_CLAUDE = stand
process.env.SHELL = '/bin/sh'
const { createSessions, fixSpawnHelper } = await import('./sessions.ts')
const { createMemory } = await import('./memory.ts')
const { createRenewal } = await import('./renewal.ts')
const { ensureWorkspace } = await import('./workspace.ts')
fixSpawnHelper()

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 80 && !ready(); i++) await wait(50)
}
const CLEAR = '/clear\r'

/** A topic's chat that has said one thing and answered it, as full as `tokens`. */
const setUp = async (tokens = 250_000) => {
  const root = mkdtempSync(join(tmpdir(), 'mag-renewal-ws-'))
  ensureWorkspace(root)
  const talks: Record<string, readonly ChatItem[]> = {}
  const used: Record<string, number> = {}
  const asked = new Set<string>()
  const shown: (readonly Session[])[] = []
  const sessions = createSessions({
    root, settings: '{}', tools: '{}', cwdOf: () => root, titleOf: () => 't', harnessTitle: () => '', onData: () => undefined,
    onChange: (list) => void shown.push(list),
    onSay: (session, text, by, from) => void memory.journal.said(session.id, { topic: '', by, text, answers: '', ...(from && { from }) }),
  })
  const memory = createMemory({
    root, sessions, standing: (s) => s.status,
    readChat: (id): Chat => ({ stamp: `${id}:${talks[id]?.length ?? 0}`, items: talks[id] ?? [], tokens: used[id] ?? 0, model: '' }),
  })
  // It is looked at by hand here.
  const renewal = createRenewal({ sessions, memory, isAsked: (id) => asked.has(id), quietMs: 0, lookMs: 1_000_000 })
  const { id } = sessions.start('', 'Which one?', {}, { name: 'Chat', chat: true })
  const file = join(root, `keys-${id}`)
  await until(() => existsSync(file))
  await wait(100)
  const typed = (): string => readFileSync(file, 'utf8')
  /** As index.ts passes an event on. */
  const hook = (name: string, more: Partial<HookEvent> = {}): string => {
    const event: HookEvent = { hook_event_name: name, session_id: sessions.where(id).resumeId, permission_mode: 'auto', effort: { level: 'high' }, ...more }
    sessions.hook(id, event)
    const told = memory.told(id, event, sessions.isHandingOver(id))
    renewal.passed(id, event)
    return told
  }
  const now = () => new Date().toISOString()
  const add = (...items: readonly ChatItem[]) => {
    const own = sessions.where(id).resumeId
    talks[own] = [...(talks[own] ?? []), ...items]
  }
  const takes = (text: string) => {
    add({ kind: 'user', id: `u-${text.slice(-20)}`, text, images: 0, at: now() })
    hook('UserPromptSubmit', { prompt: text })
  }
  const answers = (text: string, more: Partial<HookEvent> = {}) => {
    add({ kind: 'assistant', id: `a-${text}`, text, at: now() })
    hook('Stop', { last_assistant_message: text, ...more })
  }
  const settleAll = () => void memory.settle(memory.journal.of(id).messages.filter((m) => m.by === 'owner').map((m) => m.id))
  used[id] = tokens
  hook('SessionStart', { source: 'startup' })
  takes('Which one?')
  answers('I propose cents. Do it?')
  await wait(5)
  const me = (): Session => sessions.list().find((s) => s.id === id)!
  return {
    root, sessions, memory, renewal, id, talks, used, asked, shown, hook, typed, takes, answers, settleAll, me,
    /** It is asked to write down what it knows; returns the words it got. */
    asks: async (): Promise<string> => {
      const asked = () => typed().split(HANDOVER_MARK).length
      const before = asked()
      renewal.look()
      await until(() => asked() > before && typed().endsWith('\r'))
      return memory.journal.of(id).messages.at(-1)?.text ?? ''
    },
    end: () => {
      renewal.dispose()
      memory.dispose()
      sessions.dispose()
    },
  }
}

test('a full session writes down what it knows, unseen, and the chat goes on in a fresh conversation with what was sent meanwhile', async () => {
  const s = await setUp()
  s.takes('Why?')
  s.answers('Later words.')
  s.sessions.seen(s.id)
  await wait(5)
  const before = s.me()
  const words = await s.asks()
  assert.match(words, /m\w+: "Which one\?"/)
  assert.match(words, /write_state, the whole text anew, \d+ characters at most\./)
  s.takes(words)
  assert.equal(s.me().status, 'working')
  assert.equal(s.shown.at(-1)?.[0]?.status, 'your-turn')
  s.settleAll()
  s.answers('Nothing needed.')
  await until(() => s.typed().endsWith(CLEAR))
  assert.ok(s.typed().endsWith(CLEAR))
  // Sent while the harness opens the new conversation: it waits, and goes in once.
  s.sessions.send(s.id, 'Do it', 'owner')
  s.sessions.send(s.id, 'And mail me', 'owner')
  await wait(300)
  assert.ok(s.typed().endsWith(CLEAR))
  const old = s.sessions.where(s.id).resumeId
  s.hook('SessionEnd', { reason: 'clear' })
  s.hook('SessionStart', { session_id: 'fresh', source: 'clear', model: 'claude-haiku' })
  await until(() => s.typed().endsWith('mail me\r'))
  assert.ok(s.typed().endsWith(`${CLEAR}Do it\rAnd mail me\r`), s.typed().slice(-80))
  assert.deepEqual([s.sessions.where(s.id).resumeId, s.sessions.where(s.id).earlier, s.sessions.where(s.id).renewed], ['fresh', [old], [old]])
  // For the person nothing happened: no work, nothing new to read, the same place in the list, the same last words.
  const { status, unread, lastActiveAt, lastMessage } = s.me()
  assert.deepEqual([status, unread, lastActiveAt, lastMessage], ['your-turn', before.unread, before.lastActiveAt, before.lastMessage])
  assert.ok(!s.shown.some((l) => l[0]?.status === 'working' && l[0].lastActiveAt === before.lastActiveAt))
  assert.match(s.memory.context(s.id, 'said', () => '', 'fresh'), /nothing was said before them/)
  assert.match(s.memory.context(s.id, 'said-3', () => '', 'fresh'), /I propose cents\. Do it\?[\s\S]*Later words\./)
  assert.deepEqual(s.memory.chat(s.id)?.items.map((i) => ('text' in i ? i.text : '')), ['Which one?', 'I propose cents. Do it?', 'Why?', 'Later words.'])
  s.end()
  // After a restart it goes on as it was: the harness itself forgets how a conversation that began with /clear ran.
  s.sessions.send(s.id, 'Good morning', 'owner')
  const args = join(s.root, `keys-${s.id}.args`)
  await until(() => readFileSync(args, 'utf8').includes('Good morning'))
  assert.match(readFileSync(args, 'utf8'), /--resume fresh .*--model claude-haiku --effort high --permission-mode auto/)
  s.sessions.dispose()
})

test('nothing happens while the session is not full, or the moment is not clean', async () => {
  const s = await setUp(150_000)
  const stays = async (why: string) => {
    s.renewal.look()
    await wait(60)
    assert.ok(!s.typed().includes(HANDOVER_MARK), why)
  }
  await stays('it is not full')
  s.used[s.id] = 250_000
  s.answers('I wait for the tests.', { background_tasks: [{ id: 'b', type: 'shell', command: 'pnpm test' }] })
  await stays('something runs in the background')
  s.answers('In the morning.', { session_crons: [{ id: 't', prompt: 'look' }], background_tasks: [] })
  await stays('a timer is set')
  s.answers('Done.', { background_tasks: [], session_crons: [] })
  s.sessions.write(s.id, 'not sent yet')
  await stays('a draft lies in the terminal')
  s.sessions.write(s.id, '\x15')
  s.asked.add(s.id)
  await stays('the person is asked something')
  s.asked.clear()
  s.hook('Notification', { notification_type: 'permission_prompt' })
  await stays('the terminal asks something')
  s.answers('A plan.', { permission_mode: 'plan' })
  await stays('it plans')
  s.hook('StopFailure', { permission_mode: 'auto' })
  await stays('its last turn broke off')
  s.takes('go on')
  await stays('it works')
  s.answers('All is done.')
  await s.asks()
  assert.ok(s.typed().includes(HANDOVER_MARK))
  s.end()
})

test('a message in the middle of that turn makes it the person\'s: the session stays, and is asked again later', async () => {
  const s = await setUp()
  s.takes(await s.asks())
  s.settleAll()
  s.sessions.send(s.id, 'Wait, one more thing', 'owner')
  assert.equal(s.shown.at(-1)?.[0]?.status, 'working')
  await until(() => s.typed().endsWith('thing\r'))
  // The harness says at once that it has the message, ends the turn it was in, and only then goes on with it.
  s.hook('UserPromptSubmit', { prompt: 'Wait, one more thing' })
  const before = s.me().lastMessage
  s.answers('Nothing needed.')
  assert.deepEqual([s.me().status, s.me().lastMessage, s.me().unread], ['working', before, false])
  s.takes('Wait, one more thing')
  s.answers('Of course.')
  await wait(600)
  assert.ok(!s.typed().includes(CLEAR))
  assert.equal(s.me().lastMessage, 'Of course.')
  assert.equal((await s.asks()).includes('one more thing'), true)
  s.end()
})

test('a message sent in the very moment mag asks for the notes goes in as a message of its own', async () => {
  const s = await setUp()
  s.takes('Which one?')
  s.answers('I propose cents. Do it?')
  await wait(5)
  s.renewal.look()
  s.sessions.send(s.id, 'Yes', 'owner')
  await until(() => s.typed().endsWith('Yes\r'))
  assert.match(s.typed(), /\x1b\[201~\r+Yes\r$/)
  s.end()
})

test('the session stays when it left a message out, when its turn broke off, and when the person wrote just after it', async () => {
  const s = await setUp()
  s.takes(await s.asks())
  s.answers('Nothing needed.')
  await wait(600)
  assert.ok(!s.typed().includes(CLEAR), 'a message is not sorted')
  // Once for each time it comes to rest: it is not asked over and over.
  const length = s.typed().length
  s.renewal.look()
  await wait(200)
  assert.equal(s.typed().length, length)

  s.takes('next')
  s.answers('Yes.')
  await wait(5)
  s.takes(await s.asks())
  s.settleAll()
  s.hook('StopFailure')
  await wait(600)
  assert.ok(!s.typed().includes(CLEAR), 'the turn broke off')
  assert.equal(s.me().failed, false)

  s.takes('and next')
  s.answers('Yes, yes.')
  await wait(5)
  s.takes(await s.asks())
  s.settleAll()
  s.answers('Nothing needed.')
  s.sessions.send(s.id, 'quick', 'owner')
  await until(() => s.typed().endsWith('quick\r'))
  await wait(600)
  assert.ok(s.typed().endsWith('quick\r'), 'a message was just sent')
  s.end()
})

test('the chat\'s own /clear by the person begins anew, and what they left stays marked in the chat', async () => {
  const s = await setUp()
  const old = s.sessions.where(s.id).resumeId
  s.hook('SessionStart', { session_id: 'mine', source: 'clear' })
  assert.deepEqual([s.sessions.where(s.id).earlier, s.sessions.where(s.id).renewed], [[old], []])
  assert.equal(s.memory.context(s.id, 'said-3', () => '', 'mine'), '')
  s.end()
})
