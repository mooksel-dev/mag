import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// Files of a topic are open to everyone at once: the person's editor, a session's Edit tool, another mag. A change is
// worked out from what the file says, and goes in only while it still says that; otherwise it is worked out again.

const TRIES = 8;

const read = (file: string): string => (existsSync(file) ? readFileSync(file, "utf8") : "");

type How = {
  /** The file, the one it is written through and the folders made for it can be read by the person's own account only. */
  readonly isPrivate?: boolean;
  /** For tests: runs after the change is worked out. */
  between?(): void;
};

/**
 * Changes a file by what it says now; a missing one says "". The change returns the new text, or null to leave the file
 * alone. Returns the text the file has after it.
 */
export const changeFile = (path: string, change: (text: string) => string | null, { isPrivate = false, between }: How = {}): string => {
  // A link is followed: the file it points at is changed, and stays a link.
  const file = existsSync(path) ? realpathSync(path) : path;
  for (let n = 0; n < TRIES; n++) {
    const before = read(file);
    const after = change(before);
    if (after === null || after === before) return before;
    between?.();
    mkdirSync(dirname(file), { recursive: true, ...(isPrivate && { mode: 0o700 }) });
    const draft = `${file}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
    writeFileSync(draft, after, isPrivate ? { mode: 0o600 } : {});
    if (!isPrivate && existsSync(file)) chmodSync(draft, statSync(file).mode & 0o777);
    // The last look right before the rename: only what was read is ever replaced.
    if (read(file) !== before) {
      rmSync(draft, { force: true });
      continue;
    }
    renameSync(draft, file);
    return after;
  }
  throw new Error(`${path} keeps changing while mag writes to it: nothing was written`);
};
