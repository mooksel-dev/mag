import { EFFORTS, PERMISSION_MODES, type HookEvent, type ModelChoice, type PermissionMode, type Picked, type Session, type SessionInfo } from "./types.ts";

// What a session runs with: its model, effort, permission mode and context window. The hooks say all of it with each
// event; a mode or effort switched between events (Shift+Tab, /effort) shows first in the terminal's footer, so the
// footer is read too.

export const EMPTY_INFO: SessionInfo = { model: "", effort: "", mode: "", contextSize: 0 };

const MODES: ReadonlySet<string> = new Set(PERMISSION_MODES);

export const isMode = (value: unknown): value is PermissionMode => typeof value === "string" && MODES.has(value);

/** The modes the person picks from. "Never ask" is none of them, so no session gets it without being given it by hand. */
export const OFFERED_MODES: readonly PermissionMode[] = ["default", "acceptEdits", "plan", "auto"];

export const isOffered = (value: unknown): value is PermissionMode => OFFERED_MODES.some(mode => mode === value);

/** What a session runs with, as far as it said so: what its next start, and a session started from it, can be given. */
export const runsWith = ({ model, effort, mode }: SessionInfo = EMPTY_INFO): Picked => ({
  ...(model && { model }),
  ...(EFFORTS.includes(effort) && { effort }),
  ...(mode && { mode }),
});

/**
 * The session's info after a hook event: what the event says, the rest as it was. `before`: the model it had until a
 * switch; the step that was under way then still names that one.
 */
export const infoFromHook = (info: SessionInfo, event: HookEvent, before = ""): SessionInfo => ({
  model: event.to_model || (event.model !== before && event.model) || info.model,
  effort: event.effort?.level || info.effort,
  mode: isMode(event.permission_mode) ? event.permission_mode : info.mode,
  contextSize: event.context_window?.context_window_size || info.contextSize,
});

// The footer's words for each mode, as Claude Code 2.1 draws them ("⏵⏵ auto mode on (shift+tab to cycle)").
const MODE_MARKERS: readonly (readonly [string, PermissionMode])[] = [
  ["manual mode on", "default"],
  ["accept edits on", "acceptEdits"],
  ["plan mode on", "plan"],
  ["auto mode on", "auto"],
  ["bypass permissions on", "bypassPermissions"],
];

const EFFORT_MARKER = new RegExp(`\\b(${EFFORTS.join("|")})\\s*·\\s*/effort`, "g");

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-B]|\x1b[=>]/g;

export const stripAnsi = (text: string): string => text.replace(ANSI, "");

/** The mode and effort the terminal shows last in this stretch of its output; nothing for what it does not show. */
export const footerInfo = (output: string): { readonly mode?: PermissionMode; readonly effort?: string } => {
  const text = stripAnsi(output);
  let mode: PermissionMode | undefined;
  let at = -1;
  for (const [marker, value] of MODE_MARKERS) {
    const index = text.lastIndexOf(marker);
    if (index > at) {
      at = index;
      mode = value;
    }
  }
  const efforts = [...text.matchAll(EFFORT_MARKER)];
  const effort = efforts.at(-1)?.[1];
  return { ...(mode && { mode }), ...(effort && { effort }) };
};

const MODE_LABELS: Readonly<Record<PermissionMode, string>> = {
  default: "Ask first",
  acceptEdits: "Accept edits",
  plan: "Plan",
  auto: "Auto",
  bypassPermissions: "Bypass",
};

export const modeLabel = (mode: PermissionMode): string => MODE_LABELS[mode];

/** A model's id without what says only which build or window of it. */
export const plainModel = (model: string): string => model.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");

/** Whether a model the harness names in full is the one that was asked for, by an alias ("opus") or an id. */
export const isSameModel = (model: string, asked: string): boolean => plainModel(model) === plainModel(asked) || model.startsWith(`claude-${asked}-`);

/** The one of these models that is meant: by its alias or its full name, also without the build or window it says. */
export const modelNamed = (models: readonly ModelChoice[], asked: string): ModelChoice | undefined =>
  models.find(m => m.value === asked || m.model === asked) ?? models.find(m => isSameModel(m.model, asked));

/** Why the session has its model and effort, in the words of the agent that picked them; "" once it runs with others. */
export const whyItRunsSo = ({ agentPick, info = EMPTY_INFO }: Pick<Session, "agentPick" | "info">): string =>
  agentPick && isSameModel(info.model, agentPick.model) && info.effort === agentPick.effort ? agentPick.why : "";

/** "93k", "1M": tokens, short. */
export const tokensLabel = (tokens: number): string =>
  tokens >= 1_000_000
    ? `${Number((tokens / 1_000_000).toFixed(1))}M`
    : tokens >= 1000
      ? `${Math.round(tokens / 1000)}k`
      : String(tokens);

/** "Opus 5.5" for "claude-opus-5-5"; the id as it is when it does not read that way. */
export const modelLabel = (model: string): string => {
  const match = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(model);
  if (!match) return model;
  const family = match[1] ?? "";
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${match[2]}.${match[3]}`;
};

export const modelToKeep = (next: string | undefined, event: HookEvent): string | undefined => {
  if (event.to_model) return event.to_model;
  const isAnswer = event.hook_event_name === "PostToolUse" || event.hook_event_name === "Stop";
  return next && isAnswer && event.model && isSameModel(event.model, next) ? undefined : next;
};
