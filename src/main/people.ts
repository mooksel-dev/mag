import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname } from "node:path";

// Whose decision it is, for a list that several people read: in a repository only one person commits to, nobody asks.

const HISTORY = 300;
const KEPT_MS = 10 * 60_000;
const NOT_PEOPLE = /\[bot\]|\bbot\b|^claude\b|github|dependabot|renovate/i;

const git = (cwd: string, ...args: readonly string[]): string => {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    // No git, no repository, or nothing committed yet.
    return "";
  }
};

/** The closest folder there is: the one the file will stand in may not be made yet. */
const standing = (dir: string): string => (existsSync(dir) || dirname(dir) === dir ? dir : standing(dirname(dir)));

const known = new Map<string, { readonly at: number; readonly name: string }>();

/** The person's name in the repository the file is in, when several people commit there; else "". */
export const nameIn = (file: string): string => {
  const dir = standing(dirname(file));
  const before = known.get(dir);
  if (before && Date.now() - before.at < KEPT_MS) return before.name;
  const authors = new Set(git(dir, "log", "-n", String(HISTORY), "--format=%an").split("\n").filter(n => n && !NOT_PEOPLE.test(n)));
  const me = authors.size > 0 ? git(dir, "config", "user.name") : "";
  // Brackets and commas are what an entry's mark is written with.
  const name = new Set([...authors, ...(me ? [me] : [])]).size > 1 ? me.replace(/[(),]/g, " ").replace(/\s+/g, " ").trim() : "";
  known.set(dir, { at: Date.now(), name });
  return name;
};
