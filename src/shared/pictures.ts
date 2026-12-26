// Pictures in a message of the person's. mag keeps each as a file and names it at the end of the message the way the
// harness names files ("@/path"): the harness then shows the model the picture itself, in the first message of a session
// as in any later one. The chat shows the picture in place of its name.

/** What the harness takes as a picture, and the ending its file gets. */
const ENDINGS: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

export const PICTURES_DIR = "pictures";

export const endingOf = (type: string): string | null => ENDINGS[type] ?? null;

export const typeOf = (path: string): string | null =>
  Object.entries(ENDINGS).find(([, ending]) => path.endsWith(`.${ending}`))?.[0] ?? null;

/** Only what mag kept itself: any other file the person names stays in their words. */
const NAMED = new RegExp(`(?:^|\\n)@"?(/[^"\\n]*/\\.mag/journal/${PICTURES_DIR}/[\\w-]+\\.(?:png|jpg|gif|webp))"?[ \\t]*(?=\\n|$)`, "g");

export const withPictures = (text: string, paths: readonly string[]): string =>
  [...(text ? [text] : []), ...paths.map(p => (/\s/.test(p) ? `@"${p}"` : `@${p}`))].join("\n");

export type Pictured = { readonly text: string; readonly pictures: readonly string[] };

/** The message as the person wrote it, and the pictures they put to it. */
export const picturesIn = (text: string): Pictured => {
  const pictures = [...text.matchAll(NAMED)].map(m => m[1] ?? "");
  return pictures.length === 0 ? { text, pictures } : { text: text.replace(NAMED, "").trim(), pictures };
};

/** The message in words alone, for a line in a list. */
export const inWords = (text: string): string => {
  const { text: words, pictures } = picturesIn(text);
  return words || (pictures.length === 0 ? text : pictures.length === 1 ? "A picture" : `${pictures.length} pictures`);
};
