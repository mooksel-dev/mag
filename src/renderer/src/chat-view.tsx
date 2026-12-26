import React from 'react'
import { api } from '../../preload/api.ts'
import { titlesTo } from '../../shared/tree.ts'
import { tokensLabel } from '../../shared/session-info.ts'
import { clock, took } from '../../shared/time.ts'
import { comesBack, isTimer } from '../../shared/status.ts'
import { compactionsIn, type ChatItem } from '../../shared/transcript.ts'
import { endedWords } from '../../shared/ended.ts'
import { sameWords } from '../../shared/journal.ts'
import { rowsOf } from '../../shared/turns.ts'
import type { Ask, AskAnswer, Chat, Session, StartOptions, Topic } from '../../shared/types.ts'
import { AskCard } from './ask-card.tsx'
import { COMPACT, CompactOffer, useCompactOffer } from './compact.tsx'
import { Composer } from './composer.tsx'
import { useAway } from './around.ts'
import { Conversation, PAGE, useCatalog, useChat, type Marks } from './conversation.tsx'
import { DeafNote, EndedCard } from './ended.tsx'
import { Dot } from './icons.tsx'
import { NeedsBar } from './needs-bar.tsx'
import { Sent } from './pictures.tsx'
import { readAgain } from './read-again.ts'
import { RunBar, StartBar } from './run-bar.tsx'
import { ScreenCard, useScreenAsk } from './screen-card.tsx'
import { useStartOptions } from './start-options.ts'
import type { Terminals } from './terminals.ts'

// The session as a chat, drawn from the transcript the harness writes. The session itself keeps running in its
// terminal: what is typed here goes into its prompt; what it asks (a permission, a question, a plan) comes as a card
// through its PermissionRequest hook; what it asks only in its terminal (whether to trust a folder) comes as a card read
// off its screen; what the chat cannot show (the harness's own menus) is answered in the terminal.

const NEAR_BOTTOM_PX = 120

/** How long after a turn its last words may still come: the harness writes them a moment after it says it ended. */
const LAST_WORDS_MS = 1500
/** What is left free above the place a chat opens at. */
const ABOVE_PX = 14

/** Where the answer at the end of the chat begins. */
const answerIn = (scroller: HTMLElement): Element | null => {
  let first = [...scroller.querySelectorAll('.col > .msg-ai')].at(-1) ?? null
  while (first?.previousElementSibling?.classList.contains('msg-ai')) first = first.previousElementSibling
  return first
}

type Stick = {
  /** Another chat, or the same one after the person was away: it opens anew. */
  readonly opened: string
  /** The session's turn is over. */
  readonly over: boolean
  /** The last thing said. */
  readonly last: string
}

/**
 * Keeps a scroller at its end while the person is there; lets go when they scroll up, and then says when something new
 * came below. What is longer than the window is shown from where it begins: what is new when the chat is opened, and
 * the answer when a turn ends.
 */
const useStick = ({ opened, over, last }: Stick, ...changes: readonly unknown[]) => {
  const scroller = React.useRef<HTMLDivElement>(null)
  const stick = React.useRef(true)
  const opening = React.useRef(true)
  const overAt = React.useRef(0)
  const [below, setBelow] = React.useState(false)
  const known = React.useRef(last)

  React.useLayoutEffect(() => {
    stick.current = true
    opening.current = true
    overAt.current = 0
    setBelow(false)
  }, [opened])
  React.useLayoutEffect(() => {
    if (over) overAt.current = Date.now()
  }, [over])
  React.useLayoutEffect(() => {
    const element = scroller.current
    const isNew = known.current !== last
    known.current = last
    if (!element) return
    if (!stick.current) {
      if (isNew && !opening.current) setBelow(true)
      return
    }
    const hasText = element.querySelector('.col > *') !== null
    const from = opening.current ? element.querySelector('.since') : Date.now() - overAt.current < LAST_WORDS_MS ? answerIn(element) : null
    if (last !== '' && hasText) opening.current = false
    const top = from ? from.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop - ABOVE_PX : 0
    if (from && element.scrollHeight - top > element.clientHeight) {
      element.scrollTop = top
      stick.current = false
    } else element.scrollTop = element.scrollHeight
  }, [opened, over, last, ...changes])
  // A drawing says how tall it is only once it has loaded.
  React.useEffect(() => {
    const element = scroller.current
    const content = element?.firstElementChild
    if (!element || !content) return
    const observer = new ResizeObserver(() => {
      if (stick.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [])
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
    if (stick.current) setBelow(false)
  }
  const toEnd = () => {
    stick.current = true
    setBelow(false)
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }
  return { scroller, stick, onScroll, below, toEnd }
}

const SessionLink: React.FC<{ readonly session: Session; readonly onSession: (id: string) => void }> = (props) => (
  <span className="link" onClick={() => props.onSession(props.session.id)}>
    {props.session.name}
  </span>
)

/** A message to bring into sight; a new object asks again for the same one. */
export type Target = { readonly id: string }

type ChatViewProps = {
  readonly session: Session
  readonly parent: Session | null
  /** The session whose agent started it. */
  readonly by: Session | null
  readonly chat: Chat
  readonly tree: Topic
  /** What its box says while the session does nothing. */
  readonly placeholder?: string
  readonly asks: readonly Ask[]
  /** The message the session was started with, until the transcript has it. */
  readonly first: string | null
  readonly target: Target | null
  readonly terminals: Terminals
  readonly onTerminal: () => void
  readonly onFile: (path: string) => void
  readonly onSession: (id: string) => void
}

type Pending = { readonly session: string; readonly text: string; readonly after: number }

/** A turn shorter than this needs no clock. */
const WORTH_SAYING_MS = 10_000

/** How long a compaction may take to begin after its button was pressed. */
const BEGINS_MS = 5000

/** Since when the session works on what it was last told: the last message it took, also one from the middle of a turn. */
const turnStart = (items: readonly ChatItem[]): string =>
  items.reduce((at, item) => (item.kind === 'user' || item.kind === 'command' || (item.kind === 'note' && item.task) ? item.at || at : at), '')

/** The last thing the agent said, or why it could not. */
const lastSaid = (items: readonly ChatItem[]): string => items.reduce((id, item) => (item.kind === 'assistant' || (item.kind === 'note' && item.failed) ? item.id : id), '')

/** "Working… 3m 12s": a long answer writes nothing to the transcript until it is whole, and time says it isn't stuck. */
const WorkingFor: React.FC<{ readonly since: string; readonly compacting?: boolean }> = (props) => {
  const [now, setNow] = React.useState(Date.now())
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const ms = now - Date.parse(props.since)
  return (
    <span>
      {props.compacting ? 'Compacting the chat…' : 'Working…'} {ms >= WORTH_SAYING_MS ? <span className="num">{took(ms)}</span> : null}
    </span>
  )
}

/** What will bring the session back by itself, and what it left running: its turn is over, but it is not all done. */
const GoesOn: React.FC<{ readonly session: Session; readonly onSession: (id: string) => void }> = (props) => {
  const background = props.session.background ?? []
  const waits = props.session.waits ?? []
  const runs = background.filter((t) => !isTimer(t))
  const timers = background.filter(isTimer)
  if (background.length + waits.length === 0) return null
  return (
    <div className="note goes-on">
      <Dot mark={runs.length > 0 ? 'working' : 'timer'} />
      <span>
        {waits.length > 0 ? (
          <>
            Goes on by itself after{' '}
            {waits.map((w, i) => (
              <React.Fragment key={w.id}>
                {i > 0 ? ', ' : ''}
                <button className="link" onClick={() => props.onSession(w.id)}>
                  {w.name}
                </button>
              </React.Fragment>
            ))}
            .{' '}
          </>
        ) : null}
        {runs.length > 0 ? `${comesBack(runs) ? 'Goes on by itself after' : 'Still runs'} ${runs.map((t) => t.label).join(', ')}. ` : ''}
        {timers.map((t) => `${t.next ? `At ${clock(t.next)}` : 'Later'}: ${t.label}`).join('. ')}
      </span>
    </div>
  )
}

/** Whether the transcript has the message; once the turn is over, any later word of the person's stands for it. */
const hasArrived = (sent: Pending, items: readonly ChatItem[], turnOver: boolean): boolean => {
  const later = items.slice(sent.after).filter((i) => i.kind === 'user' || i.kind === 'command')
  return later.some((i) => sameWords(i.text) === sameWords(sent.text)) || (turnOver && later.length > 0)
}

export const ChatView: React.FC<ChatViewProps> = (props) => {
  const { session, chat, asks } = props
  const id = session.id
  const items = chat.items
  const catalog = useCatalog('session', id)
  const [limit, setLimit] = React.useState(PAGE)
  /** What was sent and is not in the transcript yet: shown at once, as the harness writes it only when it takes it. */
  const [sent, setSent] = React.useState<readonly Pending[]>([])
  const closed = session.status === 'closed'
  // What a closed session never took is in the journal: `chat.unsent` has it.
  const pending = closed ? [] : sent.filter((p) => p.session === id && !hasArrived(p, items, session.status === 'your-turn'))
  const unsent = chat.unsent ?? []
  const unsaid = props.first !== null && !items.some((i) => i.kind === 'user' && i.at >= session.createdAt) ? props.first : null
  const first = closed ? null : unsaid
  const screen = useScreenAsk(session, asks.length === 0, props.terminals)
  const working = (session.status === 'working' || session.status === 'starting' || screen.goesOn) && !screen.ask

  const compactions = React.useMemo(() => compactionsIn(items), [items])
  const offer = useCompactOffer(id, { tokens: chat.tokens, compactions }, session.info?.contextSize ?? 0)
  // Pressed, and the harness has not said yet that it began: a second press would ask for another one.
  const [compacted, setCompacted] = React.useState(false)
  React.useEffect(() => {
    if (!compacted) return
    const timer = setTimeout(() => setCompacted(false), BEGINS_MS)
    return () => clearTimeout(timer)
  }, [compacted])
  React.useEffect(() => setCompacted(false), [id, session.status])
  // A closed one is opened for it, as for a message.
  const isFree = (session.status === 'your-turn' || closed) && !compacted
  const isCalm = isFree && !session.failed && !comesBack(session.background ?? []) && asks.length === 0 && !screen.ask && pending.length + unsent.length === 0
  const isOffered = isCalm && offer.isWorth
  const away = useAway(session)
  const live = session.status === 'working' || session.status === 'needs-you'
  const at = { opened: `${id}|${away.until}`, over: session.status === 'your-turn', last: lastSaid(items) }
  const { scroller, stick, onScroll, below, toEnd } = useStick(at, items, chat.notes, unsent.length, pending.length, first, asks.length, session.status, session.ended?.why, screen.ask?.title, isOffered)

  React.useEffect(() => setLimit(PAGE), [id])

  // The harness quit before it took them: they stand at the end, to be sent again or dropped.
  React.useEffect(() => {
    if (closed) setSent([])
  }, [id, closed])

  const marks = React.useMemo((): Marks | undefined => {
    const last = live ? items.reduce((found, item) => (item.kind === 'user' ? item.id : found), '') : ''
    return chat.notes ? { notes: chat.notes, questions: chat.questions ?? {}, topic: session.topic, tree: props.tree, current: last } : undefined
  }, [chat.notes, chat.questions, items, session.topic, session.status, props.tree])

  // To a message from the session's index: all rows up to it are drawn first.
  React.useEffect(() => {
    const target = props.target
    if (!target) return
    stick.current = false
    setLimit((now) => Math.max(now, rowsOf(items).length))
    const frame = requestAnimationFrame(() => {
      const message = scroller.current?.querySelector(`[data-item="${CSS.escape(target.id)}"]`)
      if (!message) return
      const tall = message.clientHeight > (scroller.current?.clientHeight ?? 0) * 0.8
      message.scrollIntoView({ block: tall ? 'start' : 'center' })
      message.classList.remove('found')
      requestAnimationFrame(() => message.classList.add('found'))
    })
    return () => cancelAnimationFrame(frame)
  }, [props.target])

  const send = (text: string) => {
    stick.current = true
    setSent([...pending, { session: id, text, after: items.length }])
    void api().invoke('session:send', id, text)
  }
  const resend = (message: { readonly id: string; readonly text: string }) => {
    stick.current = true
    setSent([{ session: id, text: message.text, after: items.length }])
    void api().invoke('message:resend', message.id)
  }
  const command = (text: string) => {
    stick.current = true
    void api().invoke('session:send', id, text)
  }
  const compact = () => {
    setCompacted(true)
    command(COMPACT)
  }
  const answer = (ask: Ask, value: AskAnswer) => {
    stick.current = true
    void api().invoke('ask:answer', ask.id, value)
    if (value.kind === 'terminal') props.onTerminal()
  }

  const from = props.parent ?? props.by
  const origin = from ? (
    <span>
      {!props.parent ? 'Started by the agent of ' : session.fork ? 'Forked from ' : 'Child of '}
      <SessionLink session={from} onSession={props.onSession} />
      {props.parent && props.by ? ', started by its agent' : ''}
    </span>
  ) : null

  return (
    <div className="chat">
      <div className="scroll" ref={scroller} onScroll={onScroll}>
        <div className="col">
          <Conversation
            session={id}
            items={items}
            limit={limit}
            live={live}
            away={away}
            found={props.target?.id}
            marks={marks}
            onEarlier={() => {
              stick.current = false
              setLimit(limit + PAGE)
            }}
            onFile={props.onFile}
            onSession={props.onSession}
            from={session.fork ? session.createdAt : undefined}
            origin={origin}
          />
          {items.length === 0 && pending.length + unsent.length === 0 && !first && !working && !screen.ask ? <p className="blank">Nothing was said in this session yet.</p> : null}
          {first ? <div className="msg-user pending"><Sent text={first} /></div> : null}
          {session.deaf ? <DeafNote /> : null}
          {unsent.map((m) => (
            <div key={m.id} className="msg-user unsent">
              <Sent text={m.text} />
              <small>
                Did not reach Claude
                <button className="link" onClick={() => resend(m)}>
                  Send
                </button>
                <button className="link" onClick={() => void api().invoke('message:drop', m.id).then(readAgain)}>
                  Drop
                </button>
              </small>
            </div>
          ))}
          {session.ended ? (
            <EndedCard
              ended={session.ended}
              action={endedWords(session.ended).goOn && unsent.length === 0 ? { label: 'Have it go on', run: () => void api().invoke('session:go-on', id) } : undefined}
            />
          ) : null}
          {pending.map((p, i) => (
            <div key={i} className="msg-user pending">
              <Sent text={p.text} />
              {session.status === 'needs-you' ? <small>Goes in once you answer</small> : session.status === 'working' ? <small>In the queue: Claude takes it after the step it is on</small> : null}
            </div>
          ))}
          {working ? (
            <div className="note">
              <Dot mark="working" />
              {session.status !== 'working' ? 'Starting Claude Code…' : <WorkingFor since={session.compacting ?? turnStart(items)} compacting={session.compacting !== undefined} />}
            </div>
          ) : null}
          {session.status === 'your-turn' && !working && pending.length === 0 ? <GoesOn session={session} onSession={props.onSession} /> : null}
          {asks.map((a) => (
            <AskCard key={a.id} ask={a} onAnswer={(value) => answer(a, value)} onTerminal={() => answer(a, { kind: 'terminal' })} />
          ))}
          {screen.ask ? <ScreenCard ask={screen.ask} busy={screen.busy} onPick={screen.pick} onTerminal={props.onTerminal} /> : null}
        </div>
      </div>
      {below ? (
        <div className="below">
          <button onClick={toEnd}>New answer below</button>
        </div>
      ) : null}
      {session.status === 'needs-you' && asks.length === 0 && screen.read && !screen.ask && !screen.goesOn ? (
        <div className="waiting">
          <Dot mark="needs" />
          <span>
            {items.length === 0 || first
              ? 'Claude Code has not started yet. It may ask something in its terminal, such as whether to trust this folder.'
              : 'Claude Code asks something only its terminal can show.'}
          </span>
          <button className="btn primary" onClick={props.onTerminal}>
            Look in the terminal
          </button>
        </div>
      ) : null}
      {working || session.status === 'needs-you' ? null : <NeedsBar session={session} />}
      <Composer
        draftKey={`session:${id}`}
        autoFocus
        placeholder={session.status === 'working' ? 'Queue a follow-up…' : props.placeholder ?? 'Message Claude…'}
        onSend={send}
        commands={catalog.commands}
        top={isOffered ? <CompactOffer tokens={chat.tokens} onCompact={compact} onLater={offer.later} /> : undefined}
        onInterrupt={session.status === 'working' ? () => void api().invoke('session:interrupt', id) : undefined}
      >
        <RunBar
          session={session}
          catalog={catalog}
          tokens={chat.tokens}
          model={chat.model}
          onCommand={command}
          onMode={(mode) => void api().invoke('session:mode', id, mode)}
          onCompact={isFree ? compact : null}
        />
      </Composer>
    </div>
  )
}

type ChildViewProps = {
  readonly parent: Session
  readonly fork: boolean
  /** The workspace's folder. */
  readonly root: string
  readonly tree: Topic
  readonly onFork: (fork: boolean) => void
  readonly onStart: (text: string, options: StartOptions) => void
  readonly onFile: (path: string) => void
}

/** A child session not started yet: clean, or a fork of its parent's conversation. */
export const ChildView: React.FC<ChildViewProps> = (props) => {
  const { parent, fork } = props
  const chat = useChat(parent.id, parent.status !== 'closed', parent.status)
  const catalog = useCatalog('session', parent.id)
  const [limit, setLimit] = React.useState(PAGE)
  const [options, setOptions] = useStartOptions(props.root, parent.topic)
  const { scroller, onScroll } = useStick({ opened: `${parent.id}:${fork}`, over: false, last: '' }, chat.items)
  const size = parent.info?.contextSize ?? 0
  const share = size > 0 && chat.tokens > 0 ? ` · ${Math.min(100, Math.round((chat.tokens / size) * 100))}%` : ''
  const topics = titlesTo(props.tree, parent.topic).map((t) => t.title)
  return (
    <div className="chat">
      <div className="scroll" ref={scroller} onScroll={onScroll}>
        <div className="col">
          {fork ? (
            <>
              <div className="past">
                <Conversation session={parent.id} items={chat.items} limit={limit} onEarlier={() => setLimit(limit + PAGE)} onFile={props.onFile} />
              </div>
              <div className="fromline">The fork goes on from here</div>
            </>
          ) : (
            <div className="blank">
              <b>Starts clean</b>
              It gets the topic&apos;s context and knows where to find the conversation of “{parent.name}”, but doesn&apos;t
              load it.
            </div>
          )}
        </div>
      </div>
      <Composer
        draftKey={`child:${parent.id}`}
        autoFocus
        rows={2}
        placeholder={fork ? 'Try something else from here…' : 'What should the child session do?'}
        onSend={(text) => props.onStart(text, options)}
        commands={catalog.commands}
        top={
          <div className="kin">
            <span>
              Child of <b>{parent.name}</b>
            </span>
            <div className="seg big">
              <button className={fork ? '' : 'on'} onClick={() => props.onFork(false)}>
                Clean
              </button>
              <button
                className={fork ? 'on' : ''}
                title="Starts with a copy of the whole conversation"
                onClick={() => props.onFork(true)}
              >
                Fork<span>{share}</span>
              </button>
            </div>
          </div>
        }
        foot={
          <div className="gline">
            <span>
              {fork
                ? `Gets the whole conversation${chat.tokens > 0 ? `, ${tokensLabel(chat.tokens)} tokens` : ''}`
                : `Gets ${topics.join(' + ') || props.tree.title}, and where to find the parent`}
            </span>
            <span>Runs in the parent&apos;s folder</span>
          </div>
        }
      >
        <StartBar catalog={catalog} options={options} onChange={setOptions} />
      </Composer>
    </div>
  )
}
