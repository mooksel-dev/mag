import { app, clipboard, shell } from "electron";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { nearestThere, runsWhenOpened } from "./files.ts";

// What leaves mag for another app: a file opened in its own app, a file shown in Finder, a link opened in the browser, a
// path put on the clipboard. A path may come from an answer of Claude, so what would run when it is opened is never
// opened: Finder shows it. With MAG_OPENS set nothing leaves at all: each is a line in that file instead, for a check
// that must not open windows on somebody's screen or take what they copied.

const leave = (what: "open" | "show" | "copy" | "trash", path: string, go: () => void) => {
  const log = process.env.MAG_OPENS;
  if (log) appendFileSync(log, `${what} ${path}\n`);
  else go();
};

/** Puts it into the Trash; in a check, into a folder beside the file that says so. */
export const trash = async (path: string) => {
  const log = process.env.MAG_OPENS;
  if (!log) return shell.trashItem(path);
  appendFileSync(log, `trash ${path}\n`);
  mkdirSync(`${log}-trash`, { recursive: true });
  renameSync(path, join(`${log}-trash`, `${randomUUID()}-${basename(path)}`));
};

/** Shows it in Finder; of what is not there, the nearest folder that is. */
export const showInFinder = (path: string) => {
  const there = nearestThere(path);
  leave("show", there, () => (there === path ? shell.showItemInFolder(path) : void shell.openPath(there)));
};

/** The name of the app that opens it; "" when it would run, or no app here takes it. */
export const opensIn = async (path: string): Promise<string> => {
  if (runsWhenOpened(path)) return "";
  try {
    // Asked with the file's own address, macOS answers with the app for that file, not for the scheme.
    return (await app.getApplicationInfoForProtocol(pathToFileURL(path).href)).name;
  } catch {
    return "";
  }
};

/** Opens it in its app. What has none, macOS would ask the person about with a window of its own: Finder shows it. */
export const openInItsApp = async (path: string) => {
  if (await opensIn(path)) leave("open", path, () => void shell.openPath(path));
  else showInFinder(path);
};

/**
 * Puts a folder into the Trash, from where it can be put back by hand. Where there is no Trash (a disk of the network),
 * and in a check, it stays beside its place under another name: what matters is that it is not there any more.
 */
export const putAway = async (path: string) => {
  const aside = () => renameSync(path, `${path}.joined`);
  if (process.env.MAG_OPENS) {
    leave("trash", path, aside);
    return aside();
  }
  try {
    await shell.trashItem(path);
  } catch {
    aside();
  }
};

export const copyPath = (path: string) => leave("copy", path, () => clipboard.writeText(path));

/** A link of the web or to somebody's mail, in the app the person has for it; any other is not followed. */
export const openLink = (url: string) => {
  if (/^(https?|mailto):/.test(url)) leave("open", url, () => void shell.openExternal(url));
};
