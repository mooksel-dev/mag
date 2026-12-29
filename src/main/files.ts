import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import type { FileAbout, FileView } from "../shared/types.ts";

// A file for the viewer: text up to a limit; anything else is only named, to be opened in its own app.

const TEXT_LIMIT = 1_000_000;
const SNIFF_BYTES = 8000;

/** "src/a.ts:42" as a file, without the line an agent adds to it. */
const withoutLine = (path: string): string => path.replace(/:\d+(?:[-:]\d+)?$/, "");

/** A file by the path somebody wrote: the first of the folders it may be named from that has it. */
export const readFileView = (path: string, bases: readonly string[]): FileView => {
  const home = path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
  const named = isAbsolute(home) ? [home] : bases.map(base => resolve(base, home));
  const file = named.flatMap(n => [n, withoutLine(n)]).find(n => existsSync(n)) ?? withoutLine(named[0] ?? home);
  const view = { path: file, name: basename(file) };
  if (existsSync(file) && statSync(file).isDirectory()) {
    const inside = readdirSync(file, { withFileTypes: true }).filter(e => !e.name.startsWith("."));
    return { ...view, kind: "folder", text: inside.map(e => `${e.name}${e.isDirectory() ? "/" : ""}`).sort((a, b) => a.localeCompare(b)).join("\n") };
  }
  if (!existsSync(file) || !statSync(file).isFile()) return { ...view, kind: "missing", text: "" };
  if (statSync(file).size > TEXT_LIMIT) return { ...view, kind: "binary", text: "" };
  const bytes = readFileSync(file);
  if (bytes.subarray(0, SNIFF_BYTES).includes(0)) return { ...view, kind: "binary", text: "" };
  return { ...view, kind: "text", text: bytes.toString("utf8") };
};

/** A file or a folder that was put to a message, as it is now; null when it is not there. */
export const aboutFile = (path: string): FileAbout | null => {
  try {
    const stat = statSync(path);
    return { size: stat.size, folder: stat.isDirectory() };
  } catch {
    return null;
  }
};

/** What macOS runs, mounts or sends elsewhere when it is opened, by its name. */
const RUNS: ReadonlySet<string> = new Set([
  ".app",
  ".command",
  ".tool",
  ".terminal",
  ".workflow",
  ".action",
  ".scpt",
  ".scptd",
  ".applescript",
  ".pkg",
  ".mpkg",
  ".dmg",
  ".jar",
  ".webloc",
  ".inetloc",
  ".fileloc",
  ".url",
]);

/** Whether opening the path would run something: by its name, or a program without one (the Terminal runs those). */
export const runsWhenOpened = (path: string): boolean => {
  const kind = extname(path.replace(/\/+$/, "")).toLowerCase();
  if (RUNS.has(kind)) return true;
  try {
    const stat = statSync(path);
    return kind === "" && stat.isFile() && (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
};
