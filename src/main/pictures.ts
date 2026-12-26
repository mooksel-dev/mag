import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { endingOf, PICTURES_DIR, typeOf } from "../shared/pictures.ts";
import { journalDir } from "./workspace.ts";

// The pictures the person puts to their messages: beside the journal, which git ignores, for as long as the words.

const dirOf = (root: string): string => join(journalDir(root), PICTURES_DIR);

/** Keeps a picture and returns its path. */
export const keepPicture = (root: string, type: string, bytes: Uint8Array): string => {
  const ending = endingOf(type);
  if (!ending) throw new Error(`Not a picture Claude can see: ${type || "unknown type"}`);
  const dir = dirOf(root);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${randomUUID()}.${ending}`);
  writeFileSync(path, bytes);
  return path;
};

/** A kept picture for the window to show; "" when it is gone. Only the name counts, so no other file is ever read. */
export const readPicture = (root: string, path: string): string => {
  const file = join(dirOf(root), basename(path));
  const type = typeOf(file);
  return type && existsSync(file) ? `data:${type};base64,${readFileSync(file).toString("base64")}` : "";
};
