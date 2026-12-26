import React from 'react'
import { api } from '../../preload/api.ts'
import { markOf } from '../../shared/status.ts'
import { isTopicChat, isWithin, titlesTo } from '../../shared/tree.ts'
import type { Ask, Schedule, Session, StartOptions, Topic, Workspace } from '../../shared/types.ts'
import type { Target } from './chat-view.tsx'
import { useAway } from './around.ts'
import { Composer } from './composer.tsx'
import { useCatalog } from './conversation.tsx'
import { Crumbs } from './crumbs.tsx'
import { focusComposer, setDraft } from './drafts.ts'
import { DotsIcon, Dot, PanelIcon, TopicIcon } from './icons.tsx'
import { StartBar } from './run-bar.tsx'
import { SessionView, type View } from './session-view.tsx'
import { useStartOptions } from './start-options.ts'
import type { Terminals } from './terminals.ts'
import { isWorthShowing, TopicSide, useTopicPage } from './topic-side.tsx'
import type { Doc } from './viewer.tsx'

// A topic is its one permanent chat with the topic's page beside it. The chat is a session like any other, and the
// first message starts it: until then there is only the box to write in. The page folds away on a narrow window, and
// is not there at all while the topic has nothing but its chat.

const CHARS_PER_TOKEN = 4
/** Narrower than this, the page lies over the chat instead of beside it. */
const ROOM_FOR_BOTH = 900
const FOLDED_KEY = 'mag.page-folded'

/** How wide an element is, as it changes. */
const useWidth = (ref: React.RefObject<HTMLElement | null>): number => {
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    setWidth(element.clientWidth)
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}

type TopicViewProps = {
  readonly topic: Topic
  readonly workspace: Workspace
  /** The topic's own chat, once there was a message. */
  readonly chat: Session | null
  readonly sessions: readonly Session[]
  readonly schedules: readonly Schedule[]
  readonly asks: readonly Ask[]
  readonly first: string | null
  readonly goTo: Target | null
  readonly view: View
  readonly terminals: Terminals
  /** The topic's name is being edited. */
  readonly naming: boolean
  readonly onNamed: (title: string) => void
  readonly onView: (view: View) => void
  readonly onTopic: (path: string) => void
  readonly onSession: (id: string, message?: string) => void
  readonly onSchedule: (id: string) => void
  readonly onMenu: (x: number, y: number) => void
  readonly onDoc: (doc: Doc) => void
  /** The first message to the topic. */
  readonly onStart: (text: string, options: StartOptions) => void
}

export const TopicView: React.FC<TopicViewProps> = (props) => {
  const { topic, chat, workspace, sessions } = props
  const frame = React.useRef<HTMLDivElement>(null)
  const width = useWidth(frame)
  const wide = width >= ROOM_FOR_BOTH
  const page = useTopicPage(topic.path, workspace)
  const gone = useAway(chat)
  const [folded, setFolded] = React.useState(localStorage.getItem(FOLDED_KEY) === '1')
  /** What the person pressed here, over what would be by itself. */
  const [pressed, setPressed] = React.useState<{ readonly topic: string; readonly wide: boolean; readonly open: boolean } | null>(null)
  const worth = isWorthShowing(page, topic, sessions, props.schedules)
  const byItself = wide && !folded && worth
  const shown = page !== null && (pressed?.topic === topic.path && pressed.wide === wide ? pressed.open : byItself)

  const turn = (open: boolean) => {
    setPressed({ topic: topic.path, wide, open })
    if (!wide || !worth) return
    setFolded(!open)
    localStorage.setItem(FOLDED_KEY, open ? '0' : '1')
  }
  /** Where the page lies over the chat, going somewhere from it closes it. */
  const away = <A extends readonly unknown[]>(go: (...args: A) => void) => (...args: A) => {
    if (!wide) setPressed(null)
    go(...args)
  }

  React.useEffect(() => {
    if (!shown || wide) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      setPressed(null)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [shown, wide])

  const draftKey = chat ? `session:${chat.id}` : `topic:${topic.path}`
  const write = (text: string) => {
    setDraft(draftKey, text)
    focusComposer()
  }

  const waits = sessions.some((s) => s.id !== chat?.id && isWithin(topic.path, s.topic) && markOf(s) === 'needs')
  const crumbs = (
    <Crumbs
      tree={workspace.tree}
      topic={topic.path}
      onTopic={props.onTopic}
      naming={props.naming ? <TitleField name={topic.title} onDone={props.onNamed} /> : undefined}
    />
  )
  const tools = (
    <>
      <button
        className="iconbtn page-turn"
        aria-label="The topic’s page"
        title={shown ? 'Hide the topic’s page' : 'The topic’s page: state, decisions, work'}
        aria-expanded={shown}
        disabled={!page}
        onClick={() => turn(!shown)}
      >
        <PanelIcon />
        {waits && !shown ? <i /> : null}
      </button>
      <button
        className="iconbtn"
        title="Actions"
        aria-label="Actions"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          props.onMenu(box.right, box.bottom + 4)
        }}
      >
        <DotsIcon />
      </button>
    </>
  )
  const side =
    shown && page ? (
      <>
        {wide ? null : <div className="page-veil" onPointerDown={() => setPressed(null)} />}
        <TopicSide
          key={topic.path}
          page={page}
          away={gone}
          topic={topic}
          workspace={workspace}
          sessions={sessions}
          schedules={props.schedules}
          onTopic={away(props.onTopic)}
          onSession={away(props.onSession)}
          onSchedule={away(props.onSchedule)}
          onDoc={away(props.onDoc)}
          onWrite={away(write)}
        />
      </>
    ) : null

  return (
    <div className={`topic-view ${wide ? '' : 'narrow'}`} ref={frame}>
      {chat ? (
        <SessionView
          session={chat}
          parent={null}
          by={null}
          schedule={null}
          tree={workspace.tree}
          asks={props.asks}
          first={props.first}
          goTo={props.goTo}
          view={props.view}
          terminals={props.terminals}
          crumbs={crumbs}
          tools={tools}
          side={side}
          placeholder={`Message ${topic.title}…`}
          onView={props.onView}
          onTopic={props.onTopic}
          onSession={props.onSession}
          onSchedule={() => undefined}
          onFile={(path) => props.onDoc({ kind: 'file', path, session: chat.id })}
        />
      ) : (
        <>
          <header className="head">
            {crumbs}
            {tools}
          </header>
          <div className="beside">
            <div className="talk">
              <StartChat
                draftKey={draftKey}
                topic={topic}
                workspace={workspace}
                autoFocus={!props.naming}
                placeholder={`Message ${topic.title}…`}
                onStart={props.onStart}
                onDoc={props.onDoc}
              >
                <h1>
                  <TopicIcon size={22} />
                  {topic.title}
                </h1>
                <p>{sessions.some((s) => s.topic === topic.path && !isTopicChat(s, sessions)) ? 'Its own chat starts with your first message. The sessions it has stay as work under it.' : 'Its chat starts with your first message.'}</p>
                {topic.path === '' && topic.children.length === 0 && (
                  <p>A project or a piece of work gets a topic of its own: make one with + on the left, or ask for it here.</p>
                )}
              </StartChat>
            </div>
            {side}
          </div>
        </>
      )}
    </div>
  )
}

type StartChatProps = {
  readonly draftKey: string
  readonly topic: Topic
  readonly workspace: Workspace
  readonly autoFocus: boolean
  readonly placeholder: string
  readonly onStart: (text: string, options: StartOptions) => void
  readonly onDoc: (doc: Doc) => void
  /** What stands in the middle until there is a conversation. */
  readonly children: React.ReactNode
}

/** A conversation not begun yet: what it will know, and the box to begin it. */
const StartChat: React.FC<StartChatProps> = (props) => {
  const { topic, workspace } = props
  const catalog = useCatalog('topic', topic.path)
  const [options, setOptions] = useStartOptions(workspace.root, topic.path)
  const [gets, setGets] = React.useState({ size: 0, cwd: '' })
  React.useEffect(() => {
    let alive = true
    void Promise.all([api().invoke('topic:gets', topic.path), api().invoke('topic:page', topic.path)]).then(
      ([text, page]) => alive && setGets({ size: text.length, cwd: page?.cwd ?? '' }),
    )
    return () => void (alive = false)
  }, [topic.path, workspace])
  const way = titlesTo(workspace.tree, topic.path).map((t) => t.title)
  return (
    <div className="chat">
      <div className="scroll">
        <div className="col">
          <div className="begin">{props.children}</div>
        </div>
      </div>
      <Composer
        draftKey={props.draftKey}
        autoFocus={props.autoFocus}
        rows={2}
        placeholder={props.placeholder}
        onSend={(text) => props.onStart(text, options)}
        commands={catalog.commands}
        foot={
          gets.cwd ? (
            <div className="gline">
              <button title="Show the text it starts with" onClick={() => props.onDoc({ kind: 'gets', topic: topic.path })}>
                Gets {way.join(' + ') || topic.title}, about {(gets.size / CHARS_PER_TOKEN / 1000).toFixed(1)}k tokens
              </button>
              <span title={gets.cwd}>Runs in {gets.cwd.replace(/^\/(?:Users|home)\/[^/]+/, '~')}</span>
            </div>
          ) : null
        }
      >
        <StartBar catalog={catalog} options={options} onChange={setOptions} />
      </Composer>
    </div>
  )
}

const TitleField: React.FC<{ readonly name: string; readonly onDone: (name: string) => void }> = (props) => {
  const [name, setName] = React.useState(props.name)
  const cancelled = React.useRef(false)
  return (
    <input
      autoFocus
      value={name}
      placeholder="Name the topic"
      aria-label="Topic name"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => props.onDone(cancelled.current ? '' : name.trim())}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key !== 'Enter' && e.key !== 'Escape') return
        // The key is spent here: the composer, which gets the focus next, must not see it.
        e.preventDefault()
        e.stopPropagation()
        cancelled.current = e.key === 'Escape'
        e.currentTarget.blur()
      }}
    />
  )
}

type NewSessionPageProps = {
  readonly topic: Topic
  readonly workspace: Workspace
  readonly onTopic: (path: string) => void
  readonly onStart: (text: string, options: StartOptions) => void
  readonly onDoc: (doc: Doc) => void
}

/** Work of its own under the topic, not begun yet. */
export const NewSessionPage: React.FC<NewSessionPageProps> = (props) => (
  <>
    <header className="head">
      <Crumbs tree={props.workspace.tree} topic={props.topic.path} current="New session" onTopic={props.onTopic} />
    </header>
    <StartChat
      draftKey={`new:${props.topic.path}`}
      topic={props.topic}
      workspace={props.workspace}
      autoFocus
      placeholder="What should it work on?"
      onStart={props.onStart}
      onDoc={props.onDoc}
    >
      <h1>New session</h1>
      <p>Separate work under {props.topic.title}. It knows what the topic knows, and does not see its chat.</p>
    </StartChat>
  </>
)

type NewTopicPageProps = {
  readonly parent: Topic
  readonly tree: Topic
  readonly onTopic: (path: string) => void
  /** The name, or "" when the person thought better of it. */
  readonly onDone: (name: string) => void
}

/** A topic that is not there yet: its folder is made, and named, when it gets its name. */
export const NewTopicPage: React.FC<NewTopicPageProps> = (props) => (
  <div className="chat on-topic">
    <header className="head">
      <Crumbs tree={props.tree} topic={props.parent.path} current="New topic" onTopic={props.onTopic} />
    </header>
    <div className="scroll">
      <div className="tpage">
        <h1>
          <TopicIcon size={22} />
          <TitleField name="" onDone={props.onDone} />
        </h1>
        <p className="brief">
          {props.parent.path === '' ? 'A place for work with its own context.' : `A place inside ${props.parent.title}: its sessions get what ${props.parent.title} knows, too.`}{' '}
          Press Enter to create it.
        </p>
      </div>
    </div>
  </div>
)
