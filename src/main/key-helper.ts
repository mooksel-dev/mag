import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HelperCheck } from "../shared/types.ts";
import { placeOf } from "./login-shell.ts";

// Why a session's apiKeyHelper fails. Claude Code says only that it does; the reason is in what the script wrote to
// stderr, and often in the environment mag gave it: another node than the person's terminal has. So mag runs the script
// once more, as the session does, and shows what it complained of. It never authenticates with it: what the script
// prints is a key, which is read only to keep it out of the rest, and is neither returned nor written anywhere.

/** How long the script may take. */
const HELPER_MS = 30_000;
/** How much of its complaint is shown: the end, where the error is. */
const SHOWN = 2000;
const HIDDEN = "•••";
/** What looks like a key or token whatever the script is: a known prefix, a JWT, a word after Bearer, a long run. */
const KEYS: readonly RegExp[] = [/\bsk-[\w-]{8,}/g, /\beyJ[\w-]{8,}(?:\.[\w-]+){0,2}/g, /(?<=\b[Bb]earer\s+)\S+/g, /[\w-]{32,}/g];
/** A printed line shorter than this is no key, and hiding it would hide words. */
const KEY_MIN = 8;

/** The text without what the script printed and without what looks like a key. */
export const withoutKeys = (text: string, printed = ""): string => {
  const said = printed.split(/\s+/).filter(word => word.length >= KEY_MIN);
  const plain = said.reduce((rest, word) => rest.split(word).join(HIDDEN), text);
  return KEYS.reduce((rest, key) => rest.replace(key, HIDDEN), plain);
};

const helperIn = (file: string): string => {
  try {
    const { apiKeyHelper } = JSON.parse(readFileSync(file, "utf8")) as { readonly apiKeyHelper?: unknown };
    return typeof apiKeyHelper === "string" ? apiKeyHelper : "";
  } catch {
    return "";
  }
};

const MANAGED = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code";

/** The helper a session in this folder is given, by Claude Code's own order of its settings; "" for none. */
export const helperOf = (cwd: string, env: Readonly<Record<string, string | undefined>>, managed = MANAGED): string =>
  [
    join(managed, "managed-settings.json"),
    join(cwd, ".claude", "settings.local.json"),
    join(cwd, ".claude", "settings.json"),
    join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude"), "settings.json"),
  ].reduce((found, file) => found || helperIn(file), "");

/** Runs it as the session does: by a shell, in the session's folder, with its environment. */
export const checkHelper = (command: string, cwd: string, env: Readonly<Record<string, string>>, timeoutMs = HELPER_MS): Promise<HelperCheck> =>
  new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", command], { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let printed = "";
    let complained = "";
    const done = (code: number | null) => {
      clearTimeout(timer);
      resolve({
        command: withoutKeys(command),
        code,
        stderr: withoutKeys(complained.trim(), printed).slice(-SHOWN),
        empty: code === 0 && printed.trim() === "",
        node: placeOf("node", env.PATH),
      });
    };
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // It ended a moment ago.
      }
      done(null);
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (data: string) => (printed += data));
    child.stderr.setEncoding("utf8").on("data", (data: string) => (complained += data));
    child.on("error", (error) => {
      complained += error.message;
      done(null);
    });
    child.on("close", done);
  });
