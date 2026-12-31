import { runsWith } from "./session-info.ts";
import { pathsTo } from "./tree.ts";
import type { PermissionMode, Picked, Session } from "./types.ts";

// What the person last picked in a topic's box for a new session: its model, effort and permission mode. The topic's
// next session starts with them. What was never picked in a topic is as in the nearest topic above that has it, up to
// the workspace itself; what none of them has is the harness's own default.
// "Never ask" is not kept, so no session gets it without being given it by hand.

/** By the topic's path. Up to 0.4.0 a topic kept only its mode, as a word. */
export type StartPicks = Readonly<Record<string, Picked | PermissionMode>>;

/** What a topic's next session has where nothing is picked in the topic itself, and the topic each of these is from. */
export type PicksAbove = { readonly picks: Picked; readonly from: Readonly<Partial<Record<keyof Picked, string>>> };

const KEPT: ReadonlySet<unknown> = new Set<PermissionMode>(["default", "acceptEdits", "plan", "auto"]);

const word = (value: unknown): string => (typeof value === "string" ? value : "");

/** What was picked in the topic itself. */
export const picksIn = (picks: StartPicks, topic: string): Picked => {
  const kept: unknown = picks[topic];
  const { model, effort, mode } = (typeof kept === "string" ? { mode: kept } : kept ?? {}) as Readonly<Record<keyof Picked, unknown>>;
  return {
    ...(word(model) && { model: word(model) }),
    ...(word(effort) && { effort: word(effort) }),
    ...(KEPT.has(mode) && { mode: mode as PermissionMode }),
  };
};

/** The topics above, the nearest first; the last is the workspace itself. */
const above = (topic: string): readonly string[] => (topic === "" ? [] : [...pathsTo(topic).slice(0, -1).reverse(), ""]);

/** What the topics above have picked: of each setting the nearest pick. */
export const picksAbove = (picks: StartPicks, topic: string): PicksAbove =>
  above(topic).reduce<PicksAbove>((found, path) => {
    const own = picksIn(picks, path);
    const news = (Object.keys(own) as readonly (keyof Picked)[]).filter(key => !(key in found.picks));
    return { picks: { ...own, ...found.picks }, from: { ...found.from, ...Object.fromEntries(news.map(key => [key, path])) } };
  }, { picks: {}, from: {} });

/**
 * What a session that goes on from another one starts with, before the person picks anything: as that one ran, but never
 * "never ask", whether that one is open or closed. Then it is as the topic's next session would be (`topics`).
 */
export const picksFrom = (source: Session, topics: Picked): Picked => {
  const { mode, ...runs } = runsWith(source.info);
  const given = mode === "bypassPermissions" ? topics.mode : mode;
  return { ...runs, ...(given && { mode: given }) };
};

/** The picks once the topic's box says this: what is not picked there any more, the topic forgets. */
export const withPicks = (picks: StartPicks, topic: string, own: Picked): StartPicks => {
  const { [topic]: _before, ...others } = picks;
  const kept = picksIn({ [topic]: own }, topic);
  return Object.keys(kept).length > 0 ? { ...others, [topic]: kept } : others;
};
