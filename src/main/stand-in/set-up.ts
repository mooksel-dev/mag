import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "../../shared/types.ts";
import type { Sessions } from "../sessions.ts";
import { createTranscripts } from "../transcript.ts";

// What the tests that run the stand-in in a real terminal have in common.

/** Has every session started from now on run the stand-in. Before `sessions.ts` is loaded: it reads this once. */
export const useStandIn = (name: string): { readonly home: string; readonly bin: string; readonly program: string; readonly config: string } => {
  const home = mkdtempSync(join(tmpdir(), name));
  const [bin, config, program] = [join(home, "bin"), join(home, "claude"), "mag-stand-in"];
  mkdirSync(bin);
  writeFileSync(join(bin, program), `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dirname, "claude.mjs")}' "$@"\n`);
  chmodSync(join(bin, program), 0o755);
  Object.assign(process.env, { MAG_CLAUDE: program, PATH: `${bin}:${process.env.PATH}`, SHELL: "/bin/sh", CLAUDE_CONFIG_DIR: config });
  return { home, bin, program, config };
};

export const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
export const until = async (what: string, ready: () => boolean) => {
  for (let i = 0; i < 300 && !ready(); i++) await wait(50);
  assert.ok(ready(), what);
};

type Mag = { readonly root: string; readonly sessions: Pick<Sessions, "list"> };

export const now = (mag: Mag, id: string): Session => mag.sessions.list().find(s => s.id === id) as Session;
export const settled = (mag: Mag, id: string, status: Session["status"] = "your-turn") => until(`${status}, not ${now(mag, id).status}`, () => now(mag, id).status === status);
/** The answer is in the conversation: the harness writes it a moment after it has told that the turn is over. */
export const wrote = (mag: { readonly sessions: Pick<Sessions, "where"> }, id: string, answer: string) => until(`"${answer}" is written`, () => {
  const at = mag.sessions.where(id);
  return createTranscripts().read(at.resumeId, at.cwd).items.some(i => i.kind === "assistant" && i.text === answer);
});

/** How the stand-in was started in the workspace, each time. A line it is still writing has no end yet. */
export const starts = (mag: Mag): readonly { readonly args: readonly string[]; readonly prompt: string; readonly cwd: string; readonly columns: number; readonly pid: number }[] =>
  existsSync(join(mag.root, "starts")) ? readFileSync(join(mag.root, "starts"), "utf8").split("\n").slice(0, -1).map(l => JSON.parse(l)) : [];

/**
 * Does it while the stand-in that was started last stands still for so long, as Claude Code on a busy computer: it reads
 * what was typed meanwhile in one go. `draw` shows something in its terminal, as what it drew before may come late.
 */
export const standingStill = async (mag: Mag, ms: number, act: (draw: (text: string) => void) => unknown) => {
  const pid = starts(mag).at(-1)?.pid;
  assert.ok(pid);
  const terminal = `/dev/${execFileSync("ps", ["-o", "tty=", "-p", String(pid)], { encoding: "utf8" }).trim()}`;
  process.kill(pid, "SIGSTOP");
  await act(text => writeFileSync(terminal, text));
  await wait(ms);
  process.kill(pid, "SIGCONT");
};
