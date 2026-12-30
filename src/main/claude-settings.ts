import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The settings files Claude Code reads for a session, for what mag shows of them. It never writes to them.

const MANAGED = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code";

export type Env = Readonly<Record<string, string | undefined>>;
type Settings = Readonly<Record<string, unknown>>;

/** {} for a file that is not there or cannot be read. */
export const jsonIn = (file: string): Settings => {
  try {
    const read = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return typeof read === "object" && read !== null ? (read as Settings) : {};
  } catch {
    return {};
  }
};

const envIn = (settings: Settings): Env => Object.fromEntries(Object.entries((settings.env ?? {}) as Settings).map(([name, value]) => [name, String(value)]));

/** The environment a session has: what the settings put into it goes before what the shell gave. */
export const withSettings = (shell: Env, settings: readonly Settings[]): Env => settings.reduceRight<Env>((env, s) => ({ ...env, ...envIn(s) }), shell);

/** What each of them says for a session in this folder, in Claude Code's own order: the first that says something counts. */
export const settingsFor = (cwd: string, env: Env, managed = MANAGED): readonly Settings[] =>
  [
    join(managed, "managed-settings.json"),
    join(cwd, ".claude", "settings.local.json"),
    join(cwd, ".claude", "settings.json"),
    join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude"), "settings.json"),
  ].map(jsonIn);
