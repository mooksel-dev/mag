import React from 'react'
import { isWorthCompacting, type Fullness } from '../../shared/fullness.ts'
import { tokensLabel } from '../../shared/session-info.ts'

// Compacting a long chat by hand. The harness does it by itself too, but in the middle of a message, which then waits
// for that; so once a chat is long and nothing goes on in it, a line over the composer offers to do it now.

export const COMPACT = '/compact'
const LATER_KEY = 'mag.compact-later'
/** The answers for this many chats are kept, the latest ones. */
const KEPT = 50

/** How each chat stood when "Later" was said to the offer. */
type Laters = Readonly<Record<string, Fullness>>

const read = (): Laters => JSON.parse(localStorage.getItem(LATER_KEY) ?? '{}') as Laters

/** Whether to offer it in this chat, and "Later". */
export const useCompactOffer = (session: string, now: Fullness, contextSize: number): { readonly isWorth: boolean; readonly later: () => void } => {
  const [all, setAll] = React.useState(read)
  const later = () => {
    const others = Object.entries(read()).filter(([id]) => id !== session)
    const next = Object.fromEntries([...others.slice(1 - KEPT), [session, now]])
    localStorage.setItem(LATER_KEY, JSON.stringify(next))
    setAll(next)
  }
  return { isWorth: isWorthCompacting(now, contextSize, all[session]), later }
}

type CompactOfferProps = {
  readonly tokens: number
  readonly onCompact: () => void
  readonly onLater: () => void
}

export const CompactOffer: React.FC<CompactOfferProps> = (props) => (
  <div className="kin offer">
    <span>This chat is long, {tokensLabel(props.tokens)} tokens. Compact it now, or a later message will wait for it.</span>
    <div className="btns">
      <button className="btn" onClick={props.onCompact}>
        Compact
      </button>
      <button className="btn quiet" onClick={props.onLater}>
        Later
      </button>
    </div>
  </div>
)
