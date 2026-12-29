import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { FileAbout, FilePlace, FileView } from "../shared/types.ts";

// A file for the viewer: text up to a limit, or a picture; anything else is only named, to be opened in its own app.

const TEXT_LIMIT = 1_000_000;
const PICTURE_LIMIT = 20_000_000;
const SNIFF_BYTES = 8000;

/** What the window shows as a picture, by the file's ending. */
const PICTURES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

/** "src/a.ts:42" as a file, without the line an agent adds to it. */
const withoutLine = (path: string): string => path.replace(/:\d+(?:[-:]\d+)?$/, "");

/** The file a path somebody wrote names: in the first of the folders it may be named from that has it. */
export const fileNamed = (path: string, bases: readonly string[]): string => {
  const home = path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
  const named = isAbsolute(home) ? [home] : bases.map(base => resolve(base, home));
  return named.flatMap(n => [n, withoutLine(n)]).find(n => existsSync(n)) ?? withoutLine(named[0] ?? home);
};

type Stat = ReturnType<typeof statSync>;

const statOf = (file: string): Stat | undefined => statSync(file, { throwIfNoEntry: false });

/** Where a path leads, without the app it opens in. */
export const filePlace = (path: string, bases: readonly string[]): Omit<FilePlace, "opensIn"> => {
  const file = fileNamed(path, bases);
  const stat = statOf(file);
  return { path: file, name: basename(file), kind: stat?.isDirectory() ? "folder" : stat?.isFile() ? "file" : "missing" };
};

/** A file by the path somebody wrote, as the viewer shows it; the app it opens in and a page's address are not known here. */
export const readFileView = (path: string, bases: readonly string[]): Omit<FileView, "opensIn" | "page"> => {
  const file = fileNamed(path, bases);
  const stat = statOf(file);
  const view = { path: file, name: basename(file), size: stat?.isFile() ? Number(stat.size) : 0, changed: Number(stat?.mtimeMs ?? 0), text: "" };
  if (stat?.isDirectory()) {
    const inside = readdirSync(file, { withFileTypes: true }).filter(e => !e.name.startsWith("."));
    return { ...view, kind: "folder", text: inside.map(e => `${e.name}${e.isDirectory() ? "/" : ""}`).sort((a, b) => a.localeCompare(b)).join("\n") };
  }
  if (!stat?.isFile()) return { ...view, kind: "missing" };
  const type = PICTURES[extname(file).toLowerCase()];
  if (view.size > (type ? PICTURE_LIMIT : TEXT_LIMIT)) return { ...view, kind: "binary" };
  const bytes = readFileSync(file);
  const isText = view.size <= TEXT_LIMIT && !bytes.subarray(0, SNIFF_BYTES).includes(0);
  const text = isText ? bytes.toString("utf8") : "";
  if (type) return { ...view, kind: "picture", text, picture: `data:${type};base64,${bytes.toString("base64")}` };
  return isText ? { ...view, kind: "text", text } : { ...view, kind: "binary" };
};

/** What Finder can show of a path: the path itself, or the nearest folder above it that is there. */
export const nearestThere = (path: string): string => {
  let at = path;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return at;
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
