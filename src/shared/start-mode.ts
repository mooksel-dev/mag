import type { PermissionMode } from "./types.ts";

// The permission mode the person last picked for a new session, topic by topic: a topic's next session starts with it.
// "Never ask" is not kept, so no session gets it without being given it by hand.

export type StartModes = Readonly<Record<string, PermissionMode>>;

const KEPT: ReadonlySet<unknown> = new Set<PermissionMode>(["default", "acceptEdits", "plan", "auto"]);

export const modeIn = (modes: StartModes, topic: string): PermissionMode | undefined =>
  KEPT.has(modes[topic]) ? modes[topic] : undefined;

/** No mode is Claude Code's own default: the topic forgets its pick. */
export const withMode = (modes: StartModes, topic: string, mode: PermissionMode | undefined): StartModes => {
  if (mode !== undefined) return KEPT.has(mode) ? { ...modes, [topic]: mode } : modes;
  const { [topic]: _forgotten, ...others } = modes;
  return others;
};
