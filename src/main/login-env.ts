import { spawn } from "node:child_process";
import { loginShell } from "./login-shell.ts";

// The environment of the person's own terminal. An app opened from Finder or the Dock has only the system's: no path to
// claude, and nothing of what their shell's files set, a gateway's address among them. Read once, as mag starts.

/** How long the shell may take to say it. */
const SHELL_MS = 8000;
// Markers around the values: the shell's files may print lines of their own.
const START = "__MAG_ENV_START__";
const END = "__MAG_ENV_END__";
/** The shell's own bookkeeping, which is about that one shell. */
const SHELLS_OWN: ReadonlySet<string> = new Set(["_", "PWD", "OLDPWD", "SHLVL", "TERM", "COLUMNS", "LINES"]);

/**
 * As a terminal starts it, with the files only an interactive shell reads (~/.zshrc); and without those, for when they
 * hang, ask something or end the shell.
 */
const WAYS = ["-ilc", "-lc"] as const;

type RunShell = (shell: string, args: readonly string[], env: Readonly<NodeJS.ProcessEnv>, timeoutMs: number) => Promise<string>;

/**
 * What the shell printed up to the end marker, or all of it. It has a session of its own: an interactive shell takes the
 * terminal mag was started from for itself, and one that hangs ignores a plain kill, as does what it waits for.
 */
const runShell: RunShell = (shell, args, env, timeoutMs) =>
  new Promise((resolve) => {
    const child = spawn(shell, args, { env, detached: true, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    const done = () => {
      clearTimeout(timer);
      child.stdout.destroy();
      child.unref();
      resolve(out);
    };
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // It ended a moment ago.
      }
      done();
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (data: string) => {
      out += data;
      if (out.includes(END)) done();
    });
    child.on("error", done);
    child.on("close", done);
  });

/** The variables between the markers; null without them. */
const valuesIn = (out: string): Readonly<Record<string, string>> | null => {
  const from = out.lastIndexOf(START);
  const to = out.lastIndexOf(END);
  if (from < 0 || to < from) return null;
  return Object.fromEntries(
    out
      .slice(from + START.length, to)
      .split("\0")
      .flatMap(pair => (pair.indexOf("=") > 0 ? [[pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)] as const] : [])),
  );
};

const folders = (path: string | undefined): readonly string[] => (path ?? "").split(":").filter(d => d.startsWith("/"));

/**
 * What the shell has and `current` lacks, and the two paths as one, the shell's first. Nothing that is set already
 * changes. Null when the shell did not say it either way.
 */
export const loginEnv = async (
  current: Readonly<NodeJS.ProcessEnv>,
  run: RunShell = runShell,
  timeoutMs = SHELL_MS,
): Promise<Readonly<Record<string, string>> | null> => {
  const ask = async ([way, ...others]: readonly string[]): Promise<Readonly<Record<string, string>> | null> => {
    if (!way) return null;
    const out = await run(loginShell(current), [way, `printf '%s' '${START}'; /usr/bin/env -0; printf '%s' '${END}'`], current, timeoutMs).catch(() => "");
    return valuesIn(out) ?? ask(others);
  };
  const theirs = await ask(WAYS);
  if (!theirs) return null;
  const path = [...new Set([...folders(theirs.PATH), ...folders(current.PATH)])].join(":");
  const missing = Object.entries(theirs).filter(([name]) => name !== "PATH" && !SHELLS_OWN.has(name) && current[name] === undefined);
  return { ...Object.fromEntries(missing), ...(path && { PATH: path }) };
};
