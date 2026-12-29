import React from "react";
import type { FileFrom, FilePlace, FileView } from "../../shared/types.ts";
import type { MenuItem } from "./context-menu.tsx";

// What can be done with a file, the same wherever it stands: a path Claude names in an answer, a file or a picture put
// to a message, a file of a topic, the one the viewer shows. A click opens it in the viewer, beside what is read. ⌘ and
// a click open it in its app at once. The other button of the mouse gives the menu.

/** How a file was asked for; without one: by a plain click. */
export type FileHow =
  | { readonly out: true }
  /** `here`: asked in the viewer that shows the file already. */
  | { readonly menu: { readonly x: number; readonly y: number }; readonly here?: true };

export type FileActs = {
  /** A click on what stands for a file. */
  ask(path: string, from?: FileFrom, how?: FileHow): void;
  /** In its app; Finder shows what would run or what no app takes. */
  open(path: string): void;
  show(path: string): void;
  copy(path: string): void;
};

const nothing = () => undefined;

export const FileActsContext = React.createContext<FileActs>({ ask: nothing, open: nothing, show: nothing, copy: nothing });

/** How the pointer asked: for `onClick` and `onContextMenu` of what stands for a file. */
export const howOf = (e: React.MouseEvent): FileHow | undefined =>
  e.type === "contextmenu" ? { menu: { x: e.clientX, y: e.clientY } } : e.metaKey ? { out: true } : undefined;

export const SHOW_WORDS = "Show in Finder";
export const COPY_WORDS = "Copy path";

/** A file as a place, or as the viewer has it: both say whether it is there, whether it is a folder, and what opens it. */
type Named = { readonly kind: FilePlace["kind"] | FileView["kind"]; readonly opensIn: string };

/** The words on what opens a file in its app, which they name; "" when nothing opens it. */
export const openWords = (file: Named): string =>
  file.kind === "missing" || !file.opensIn ? "" : `Open in ${file.opensIn}`;

/** Finder shows a file in its folder. A folder it opens, which "Open in Finder" says already. */
export const showWords = (file: Named): string =>
  file.kind === "missing" ? "Show its folder in Finder" : file.kind === "folder" && file.opensIn ? "" : SHOW_WORDS;

/** The menu of a file. `beside`: opens it in the viewer, where it is not shown there already. */
export const fileItems = (file: FilePlace, acts: Omit<FileActs, "ask">, beside?: () => void): readonly MenuItem[] => {
  const open = openWords(file);
  const show = showWords(file);
  const item = (label: string, onPick: () => void): MenuItem => ({ label, onPick });
  return [
    ...(beside ? [item("Open in mag", beside)] : []),
    ...(open ? [item(open, () => acts.open(file.path))] : []),
    ...(show ? [item(show, () => acts.show(file.path))] : []),
    "line",
    item(COPY_WORDS, () => acts.copy(file.path)),
  ];
};
