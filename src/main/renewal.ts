import { FULL_AT, isNearlyFull } from '../shared/fullness.ts'
import type { HookEvent, Session } from '../shared/types.ts'
import type { MemoryHub } from './memory.ts'
import type { Sessions } from './sessions.ts'

// The chat of a topic is one for as long as the topic lives; the harness's conversation under it fills up. Left alone, the
// harness compacts it in the middle of some turn into a retelling of its own. Here mag gets ahead of that: at a quiet
// moment it has the session write down what only it knows, and goes on in a fresh conversation, which starts from the
// topic's files and the last messages word for word (memory.ts, context.ts). The person sees one chat and no turn.
//
// All of it happens only when the moment is clean, and stays clean to the end. When it is not, nothing happens, and the
// harness compacts as ever.

/** Whether it happens at all. README (When a chat fills up) says what decided it. */
export const RENEWS = false

/** Nothing was said for so long: the person is likely not in the middle of an exchange, and the prompt cache still holds. */
const QUIET_MS = 60_000
const LOOK_MS = 10_000
/** A turn in which a session writes down what it knows takes a minute or two. One that takes longer is given up. */
const GIVE_UP_MS = 6 * 60_000
/** Between the end of that turn and /clear: the harness is still waiting for the answer to its hook. */
const SETTLE_MS = 400

export type RenewalDeps = {
  readonly sessions: Pick<Sessions, 'list' | 'chatOf' | 'isAtRest' | 'handOver' | 'handedOver' | 'isHandingOver' | 'renew'>
  readonly memory: Pick<MemoryHub, 'tokens' | 'handover' | 'isAnswered' | 'isAccounted' | 'keep'>
  /** The person is asked something there. */
  readonly isAsked: (session: string) => boolean
  readonly fullAt?: number
  readonly quietMs?: number
  readonly lookMs?: number
}

export type Renewal = ReturnType<typeof createRenewal>

export const createRenewal = (deps: RenewalDeps) => {
  const { sessions, memory } = deps
  /** What the session's last activity was when it was last tried: once for each time it comes to rest. */
  const tried = new Map<string, string>()
  const begun = new Map<string, number>()

  const isChat = (s: Session): boolean => s.chat === true && sessions.chatOf(s.topic)?.id === s.id
  /** In plan mode nothing can be written down. */
  const isClean = (s: Session): boolean => sessions.isAtRest(s.id) && s.info?.mode !== 'plan' && !deps.isAsked(s.id)

  const look = () => {
    for (const [id, at] of begun) if (Date.now() - at > GIVE_UP_MS) end(id)
    for (const s of sessions.list()) {
      const isQuiet = Date.now() - Date.parse(s.lastActiveAt) >= (deps.quietMs ?? QUIET_MS)
      if (!isChat(s) || !isQuiet || tried.get(s.id) === s.lastActiveAt || !isClean(s)) continue
      if (!isNearlyFull(memory.tokens(s.id), s.info?.contextSize ?? 0, deps.fullAt ?? FULL_AT) || !memory.isAnswered(s.id)) continue
      tried.set(s.id, s.lastActiveAt)
      begun.set(s.id, Date.now())
      sessions.handOver(s.id, memory.handover(s.id))
    }
  }

  const end = (id: string) => {
    begun.delete(id)
    sessions.handedOver(id)
  }

  /** It wrote down what it knew: on to a fresh conversation, if nothing came in between and nothing was left out. */
  const goOn = (id: string) => {
    const session = sessions.list().find((s) => s.id === id)
    if (!session || !isClean(session) || !memory.isAccounted(id)) return
    memory.keep(id)
    sessions.renew(id)
  }

  const clock = setInterval(look, deps.lookMs ?? LOOK_MS)

  return {
    look,
    /** An event of a session, after everything else has taken note of it. */
    passed: (id: string, event: HookEvent) => {
      if (event.agent_id || !begun.has(id)) return
      const name = event.hook_event_name
      if (name !== 'Stop' && name !== 'StopFailure' && name !== 'Interrupt') return
      // The person wrote in the middle of it: the turn became theirs.
      const isMine = sessions.isHandingOver(id)
      end(id)
      if (isMine && name === 'Stop') setTimeout(() => goOn(id), SETTLE_MS)
    },
    dispose: () => clearInterval(clock),
  }
}
