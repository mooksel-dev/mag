import React from 'react'
import { api } from '../../preload/api.ts'
import { needWords } from '../../shared/needs.ts'
import { since } from '../../shared/time.ts'
import type { Need, Session } from '../../shared/types.ts'
import { CloseIcon, Dot } from './icons.tsx'
import { reasonOf } from './reason.ts'

// What the session waits for the person with, above the box they answer in: it stays there, wherever the conversation
// is scrolled to, until it is settled.

const SHOWN = 3

/** The buttons of mag's own questions: what is done, and what is not. */
const DOES: Readonly<Partial<Record<Need['kind'], readonly [string, string]>>> = {
  start: ['Create', 'Not now'],
  close: ['Close it', 'Keep it'],
  open: ['Open it', 'Not now'],
}

type NeedRowProps = {
  readonly need: Need
  readonly session: string
  /** Away from the session: what it is called, and the way to it. */
  readonly from?: string
  readonly onOpen?: () => void
}

/** One thing the person is waited for with, and the answers to pick from. */
export const NeedRow: React.FC<NeedRowProps> = (props) => {
  const { need } = props
  const [busy, setBusy] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  const [failure, setFailure] = React.useState('')
  const answer = async (option: string) => {
    setBusy(true)
    setFailure('')
    try {
      await api().invoke('need:answer', props.session, need.id, option)
    } catch (e) {
      setFailure(reasonOf(e))
    }
    setBusy(false)
  }
  const does = DOES[need.kind]
  return (
    <div className="need">
      <Dot mark="needs" />
      <div className="x">
        {props.onOpen ? (
          <button className="asked" title="Go to the session" onClick={props.onOpen}>
            {needWords(need)}
          </button>
        ) : (
          <span>{needWords(need)}</span>
        )}
        {need.about ? <small>{need.about}</small> : null}
        {props.from ? (
          <small>
            {props.from} · {since(need.at)}
          </small>
        ) : null}
        {need.start ? (
          <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide what it is told' : 'What it is told'}
          </button>
        ) : null}
        {need.start && open ? <pre>{need.start.message}</pre> : null}
        {failure ? <small className="bad">{failure}</small> : null}
        {need.options.length > 0 ? (
          <div className="btns">
            {need.options.map((o) => (
              <button key={o} className="btn" disabled={busy} onClick={() => void answer(o)}>
                {o}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {does ? (
        <>
          <button className="btn primary" disabled={busy} onClick={() => void answer(does[0])}>
            {does[0]}
          </button>
          <button className="btn quiet" disabled={busy} onClick={() => void answer('')}>
            {does[1]}
          </button>
        </>
      ) : (
        <button className="iconbtn" disabled={busy} title="Nothing to answer: take it off" aria-label="Take it off" onClick={() => void answer('')}>
          <CloseIcon size={12} />
        </button>
      )}
    </div>
  )
}

export const NeedsBar: React.FC<{ readonly session: Session }> = (props) => {
  const needs = props.session.needs ?? []
  const [all, setAll] = React.useState(false)
  if (needs.length === 0) return null
  const shown = all ? needs : needs.slice(0, SHOWN)
  return (
    <div className="needs-bar" aria-label="Waits for you">
      {shown.map((n) => (
        <NeedRow key={n.id} need={n} session={props.session.id} />
      ))}
      {needs.length > shown.length ? (
        <button className="link" onClick={() => setAll(true)}>
          {needs.length - shown.length} more
        </button>
      ) : null}
    </div>
  )
}
