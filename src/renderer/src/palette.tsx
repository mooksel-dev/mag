import React from 'react'
import { findTargets, type Target } from '../../shared/search.ts'
import { markOf } from '../../shared/status.ts'
import { api } from '../../preload/api.ts'
import type { Schedule, Session, Topic, TopicFile } from '../../shared/types.ts'
import { ClockIcon, ConnectorsIcon, Dot, FileIcon, TopicIcon } from './icons.tsx'

const SHOWN = 60

type PaletteProps = {
  readonly tree: Topic
  readonly sessions: readonly Session[]
  readonly schedules: readonly Schedule[]
  /** Only topics: where to move something. */
  readonly topicsOnly?: boolean
  readonly placeholder: string
  readonly onPick: (target: Target) => void
  readonly onClose: () => void
}

const keyOf = (target: Target): string => {
  if (target.kind === 'session') return target.session.id
  if (target.kind === 'topic') return `topic:${target.topic.path}`
  if (target.kind === 'file') return target.file.path
  return target.kind === 'schedule' ? `schedule:${target.schedule.id}` : target.kind
}

export const Palette: React.FC<PaletteProps> = (props) => {
  const [query, setQuery] = React.useState('')
  const [at, setAt] = React.useState(0)
  const [files, setFiles] = React.useState<readonly TopicFile[]>([])
  const list = React.useRef<HTMLDivElement>(null)
  const found = findTargets(props.tree, props.sessions, props.schedules, query, props.topicsOnly ? 'topic' : undefined, files).slice(0, SHOWN)

  React.useEffect(() => {
    if (!props.topicsOnly) void api().invoke('file:list').then(setFiles).catch(() => undefined)
  }, [props.topicsOnly])

  React.useEffect(() => {
    list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' })
  }, [at, query])

  const pick = (target: Target | undefined) => {
    if (!target) return
    props.onClose()
    props.onPick(target)
  }

  return (
    <>
      <div className="veil" onPointerDown={props.onClose} />
      <div className="palette" role="dialog" aria-label={props.placeholder}>
        <input
          autoFocus
          value={query}
          placeholder={props.placeholder}
          onChange={(e) => {
            setQuery(e.target.value)
            setAt(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
            if (step !== 0) {
              e.preventDefault()
              setAt((at + step + found.length) % Math.max(1, found.length))
            }
            if (e.key === 'Enter') pick(found[at])
            if (e.key === 'Escape') {
              e.stopPropagation()
              props.onClose()
            }
          }}
        />
        {found.length === 0 ? (
          <p>Nothing is called that.</p>
        ) : (
          <div className="list" ref={list}>
            {found.map((target, i) => (
              <button
                key={keyOf(target)}
                className={`mi ${i === at ? 'on' : ''}`}
                onPointerMove={() => setAt(i)}
                onClick={() => pick(target)}
              >
                {target.kind === 'session' ? (
                  <Dot mark={markOf(target.session)} />
                ) : (
                  <span className="tw">{target.kind === 'topic' ? <TopicIcon /> : target.kind === 'schedule' ? <ClockIcon /> : target.kind === 'file' ? <FileIcon /> : <ConnectorsIcon />}</span>
                )}
                <span className="n">{target.name}</span>
                <span className="k">{target.place}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
