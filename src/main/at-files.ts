import { execFile } from "node:child_process";

// The files of a folder, for "@" in the message box: what git keeps there and what it would take, without what it
// ignores. A folder that is no checkout has none: going through a disk by hand would find a home folder's worth of them.

/** The box asks at every key: one listing serves a name being typed, and a file made since is there soon after. */
const KEPT_MS = 10_000;
const FILES_MAX = 100_000;
const OUTPUT_MAX = 64 << 20;
const LIST_MS = 10_000;

type Kept = { readonly at: number; readonly files: Promise<readonly string[]> };

const KEPT = new Map<string, Kept>();

/** The names as git prints them with -z: as they are, where it would else put the ones with other letters in quotes. */
const namesIn = (out: string): readonly string[] => {
  const names = out.split("\0");
  // What stands after the last end is no name, or half of one when the output was cut. A folder is a checkout inside.
  return [...new Set(names.slice(0, -1).filter(name => name !== "" && !name.endsWith("/")))].slice(0, FILES_MAX);
};

const list = (dir: string): Promise<readonly string[]> =>
  new Promise((resolve) => {
    execFile(
      "git",
      ["-C", dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { encoding: "utf8", maxBuffer: OUTPUT_MAX, timeout: LIST_MS },
      // No git, no checkout, or no such folder: nothing. More names than fit: the ones that came.
      (error, out) => resolve(error && error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? [] : namesIn(out)),
    );
  });

/** The folder's files, each by its path from the folder. */
export const filesIn = (dir: string, now = Date.now()): Promise<readonly string[]> => {
  for (const [other, kept] of KEPT) if (now - kept.at >= KEPT_MS) KEPT.delete(other);
  const kept = KEPT.get(dir);
  if (kept) return kept.files;
  const files = list(dir);
  KEPT.set(dir, { at: now, files });
  return files;
};
