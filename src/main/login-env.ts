import { execFile } from "node:child_process";

// The environment of the person's own terminal. An app opened from Finder or the Dock has only the system's: no path to
// claude, and nothing of what their shell's files set, a gateway's address among them. Read once, as mag starts.

/** How long the shell may take to say it. */
const SHELL_MS = 8000;
// Markers around the values: the shell's files may print lines of their own.
const START = "__MAG_ENV_START__";
const END = "__MAG_ENV_END__";
/** The shell's own bookkeeping, which is about that one shell. */
const SHELLS_OWN: ReadonlySet<string> = new Set(["_", "PWD", "OLDPWD", "SHLVL", "TERM", "COLUMNS", "LINES"]);

export type RunShell = (shell: string, script: string, timeoutMs: number) => Promise<string>;

const runShell: RunShell = (shell, script, timeout) =>
  new Promise((resolve, reject) => {
    const child = execFile(shell, ["-ilc", script], { encoding: "utf8", timeout, maxBuffer: 4_000_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
    child.stdin?.end();
  });

const folders = (path: string | undefined): readonly string[] => (path ?? "").split(":").filter(d => d.startsWith("/"));

/**
 * What the shell has and `current` lacks, and the two paths as one, the shell's first. Nothing that is set already
 * changes. Null when the shell did not say it in time.
 */
export const loginEnv = async (
  current: Readonly<NodeJS.ProcessEnv>,
  shell = current.SHELL || "/bin/zsh",
  run: RunShell = runShell,
): Promise<Readonly<Record<string, string>> | null> => {
  const out = await run(shell, `printf '%s' '${START}'; /usr/bin/env -0; printf '%s' '${END}'`, SHELL_MS).catch(() => "");
  const from = out.lastIndexOf(START);
  const to = out.lastIndexOf(END);
  if (from < 0 || to < from) return null;
  const theirs = Object.fromEntries(
    out
      .slice(from + START.length, to)
      .split("\0")
      .flatMap(pair => (pair.indexOf("=") > 0 ? [[pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)] as const] : [])),
  );
  const path = [...new Set([...folders(theirs.PATH), ...folders(current.PATH)])].join(":");
  const missing = Object.entries(theirs).filter(([name]) => name !== "PATH" && !SHELLS_OWN.has(name) && current[name] === undefined);
  return { ...Object.fromEntries(missing), ...(path && { PATH: path }) };
};
