import { atFile, inFolder } from "./at-files.ts";

// What the person puts to a message of theirs: pictures and files. Each is named at the end of the message the way the
// harness names files ("@/path"), in the first message of a session as in any later one. A picture mag keeps as a file
// of its own, and the harness shows the model the picture itself. Any other file or folder stays where it is and goes
// by its own path: the harness puts a text or a folder's list to the message, and of what it cannot read (an archive)
// the model still has the path. The chat shows the picture, or the file's name, in place of the path.

/** What the harness takes as a picture, and the ending its file gets. */
const ENDINGS: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

export const PICTURES_DIR = "pictures";

export const endingOf = (type: string): string | null => ENDINGS[type] ?? null;

export const typeOf = (path: string): string | null =>
  Object.entries(ENDINGS).find(([, ending]) => path.endsWith(`.${ending}`))?.[0] ?? null;

/** Only what mag kept itself is shown as a picture. */
const NAMED = new RegExp(`(?:^|\\n)@"?(/[^"\\n]*/\\.mag/journal/${PICTURES_DIR}/[\\w-]+\\.(?:png|jpg|gif|webp))"?[ \\t]*(?=\\n|$)`, "g");

/** A line that is nothing but a path from the root: a file put to the message. One named in a sentence stays in it. */
const FILE_LINE = /^@(?:"(\/[^"\n]+)"|(\/\S+))[ \t]*$/;

/** A message as it is written and read: its words, and the pictures and the files put to it. */
export type Put = { readonly text: string; readonly pictures: readonly string[]; readonly files: readonly string[] };

export const withPut = (text: string, pictures: readonly string[], files: readonly string[] = []): string =>
  [...(text ? [text] : []), ...pictures.map(atFile), ...files.map(atFile)].join("\n");

/** The message as the person wrote it, and what they put to it: the files are the lines of paths it ends with. */
export const putIn = (text: string): Put => {
  const pictures = [...text.matchAll(NAMED)].map(m => m[1] ?? "");
  const lines = (pictures.length === 0 ? text : text.replace(NAMED, "")).trimEnd().split("\n");
  const files: string[] = [];
  for (let named = FILE_LINE.exec(lines.at(-1) ?? ""); named; named = FILE_LINE.exec(lines.at(-1) ?? "")) {
    files.unshift(named[1] ?? named[2] ?? "");
    lines.pop();
  }
  return pictures.length + files.length === 0 ? { text, pictures, files } : { text: lines.join("\n").trim(), pictures, files };
};

/** A file's or a folder's own name. */
export const nameOf = (path: string): string => inFolder(path.replace(/\/+$/, "")).name;

/** The message in words alone, for a line in a list. */
export const inWords = (text: string): string => {
  const { text: words, pictures, files } = putIn(text);
  const count = pictures.length + files.length;
  if (words || count === 0) return words || text;
  if (files.length === 0) return count === 1 ? "A picture" : `${count} pictures`;
  return count === 1 ? nameOf(files[0] ?? "") : `${count} files`;
};

const UNITS = ["KB", "MB", "GB", "TB"] as const;

/** A file's size as Finder says it: in thousands, with a digit after the point while the number is small. */
export const sizeOf = (bytes: number): string => {
  if (bytes < 1000) return `${bytes} B`;
  let size = bytes / 1000;
  let unit = 0;
  while (size >= 999.5 && unit < UNITS.length - 1) {
    size /= 1000;
    unit++;
  }
  return `${size < 9.95 ? size.toFixed(1) : Math.round(size)} ${UNITS[unit] ?? ""}`;
};
