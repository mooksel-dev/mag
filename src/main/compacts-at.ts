import { plainModel } from "../shared/session-info.ts";
import type { SessionInfo } from "../shared/types.ts";
import { settingsFor, withSettings, type Env } from "./claude-settings.ts";

// Where the harness sums a chat up by itself. It tells no hook, so mag works it out from what decides it, as Claude
// Code's documentation has it (model-config: "Context window and auto-compaction"): a window in the environment, else
// in the settings, else the one it takes for the model.

/** It begins this much before the window is full: 400K gives about 367K, 1M about 967K. */
const ROOM_FOR_SUMMARY = 33_000;
const WINDOW_MIN = 100_000;
/** The window for models that have 1M tokens of their own. */
const AUTO_WINDOW = 400_000;
const HAS_1M = /^claude-(?:fable-|sonnet-[5-9]|haiku-5-5|opus-(?:4-[7-9]|[5-9]))/;

const isOn = (value: string | undefined): boolean => value !== undefined && /^(?:1|true|yes|on)$/i.test(value.trim());

/** "400000", "400k", "1M" in tokens; 0 for what is no number. */
const tokensIn = (value: string | undefined): number => {
  const [, number = "", unit = ""] = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(value?.trim() ?? "") ?? [];
  return Number(number) * ({ k: 1000, m: 1_000_000 }[unit.toLowerCase()] ?? 1);
};

/** A window a settings file has for the model, or for all; undefined when it says none. */
const windowIn = (settings: Readonly<Record<string, unknown>>, model: string): unknown => {
  const models = settings.modelSettings as Readonly<Record<string, { readonly autoCompactWindow?: unknown } | undefined>> | undefined;
  return models?.[model]?.autoCompactWindow ?? settings.autoCompactWindow;
};

/** How many tokens a chat has when it is summed up; 0 when it is not, or when that is not known yet. */
export const compactsAt = ({ model, contextSize }: Pick<SessionInfo, "model" | "contextSize">, cwd: string, shell: Env, managed?: string): number => {
  if (contextSize === 0) return 0;
  const settings = settingsFor(cwd, shell, managed);
  const env = withSettings(shell, settings);
  if (isOn(env.DISABLE_AUTO_COMPACT)) return 0;
  if (settings.map(s => s.autoCompactEnabled).find(on => typeof on === "boolean") === false) return 0;
  const plain = plainModel(model);
  const said = tokensIn(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW) || settings.map(s => windowIn(s, plain)).find(w => w !== undefined);
  const window = typeof said === "number" ? Math.max(WINDOW_MIN, said) : HAS_1M.test(plain) ? AUTO_WINDOW : contextSize;
  return Math.min(window, contextSize) - ROOM_FOR_SUMMARY;
};
