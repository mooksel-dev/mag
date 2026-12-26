// When a chat is long enough to do something about it.

/** This much is nearly full: the harness compacts at about 367k tokens by itself, and one turn can take 100k. */
export const FULL_AT = 200_000
/** The same for a model with a small window. */
const FULL_SHARE = 0.6

export const isNearlyFull = (tokens: number, contextSize: number, at = FULL_AT): boolean =>
  tokens >= (contextSize > 0 ? Math.min(at, contextSize * FULL_SHARE) : at)

/** After "Later" the offer to compact stays away until the chat took this much more. */
const AGAIN_AFTER = 100_000

/** What a chat holds, and how many times it was compacted. */
export type Fullness = { readonly tokens: number; readonly compactions: number }

/** Whether to offer a compaction. `later`: how the chat stood when the person last put the offer off. */
export const isWorthCompacting = (now: Fullness, contextSize: number, later?: Fullness): boolean =>
  isNearlyFull(now.tokens, contextSize) && !(later && later.compactions === now.compactions && now.tokens < later.tokens + AGAIN_AFTER)
