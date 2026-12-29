import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { journalDir } from "./workspace.ts";

// Two mags can be open on one workspace. What one of them does by itself as it starts (telling a chat about work that
// ended while no mag looked) must not happen while the other one is running those very sessions.

/** When the process began; "" when there is none. The number alone is not enough: after a restart another program has it. */
const beganAt = (pid: number): string =>
  (spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).stdout ?? "").trim();

const noteOf = (root: string): string => join(journalDir(root), ".open");

/** The notes of the mags that run on the workspace, without this one's. */
const othersOn = (root: string, pid: number): readonly string[] => {
  const file = noteOf(root);
  return (existsSync(file) ? readFileSync(file, "utf8") : "").split("\n").filter((line) => {
    const [, other = "", began = ""] = /^(\d+) (.+)$/.exec(line) ?? [];
    return other !== "" && Number(other) !== pid && beganAt(Number(other)) === began;
  });
};

/** Whether another mag has the workspace open now. */
export const isOpenElsewhere = (root: string, pid: number = process.pid): boolean => othersOn(root, pid).length > 0;

/** Notes that this mag has the workspace open; says whether it is the only one. `gone` takes the note back. */
export const openedBy = (root: string, pid: number = process.pid): { readonly alone: boolean; gone(): void } => {
  const file = noteOf(root);
  mkdirSync(journalDir(root), { recursive: true });
  const others = (): readonly string[] => othersOn(root, pid);
  const write = (lines: readonly string[]) => writeFileSync(file, lines.map(line => `${line}\n`).join(""));
  const now = others();
  write([...now, `${pid} ${beganAt(pid)}`]);
  return {
    alone: now.length === 0,
    gone() {
      return write(others());
    },
  };
};
