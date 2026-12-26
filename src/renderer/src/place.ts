import type { Session } from '../../shared/types.ts'

/** What the main sheet shows. */
export type Place =
  /** A topic: its own chat, with its page beside it. */
  | { readonly kind: 'topic'; readonly path: string }
  | { readonly kind: 'new-topic'; readonly parent: string }
  | { readonly kind: 'session'; readonly id: string }
  /** Work under a topic, not started yet. */
  | { readonly kind: 'new-session'; readonly topic: string }
  /** A child session not started yet. */
  | { readonly kind: 'child'; readonly parent: string; readonly fork: boolean }
  | { readonly kind: 'schedule'; readonly id: string }
  /** A schedule not saved yet. */
  | { readonly kind: 'new-schedule'; readonly topic: string }
  | { readonly kind: 'connectors' }

/** The topic the place is in; "" (the workspace) for a session that is gone. */
export const topicOf = (place: Place, sessions: readonly Session[]): string => {
  if (place.kind === 'topic') return place.path
  if (place.kind === 'new-topic') return place.parent
  if (place.kind === 'new-schedule' || place.kind === 'new-session') return place.topic
  // "payments/schedules/digest.md" is in "payments".
  if (place.kind === 'schedule') return place.id.split('/').slice(0, -2).join('/')
  if (place.kind === 'connectors') return ''
  const id = place.kind === 'session' ? place.id : place.parent
  return sessions.find((s) => s.id === id)?.topic ?? ''
}
