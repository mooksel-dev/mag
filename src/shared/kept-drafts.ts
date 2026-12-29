// What is typed and not sent, as the window keeps it between two runs of the app: one text for all places.

/** A message not sent yet: its words, and the pictures and the files put to it. */
export type Written = { readonly text: string; readonly pictures: readonly string[]; readonly files: readonly string[] };

/** Sessions come and go; the places written at last are the ones that matter. */
const KEPT_MAX = 200;

const arePaths = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every(p => typeof p === "string");

/** A draft as it was kept; one kept before files could be put to a message has none. */
const writtenOf = (value: unknown): Written | null => {
  if (typeof value !== "object" || value === null) return null;
  const { text, pictures, files = [] } = value as { readonly text?: unknown; readonly pictures?: unknown; readonly files?: unknown };
  return typeof text === "string" && arePaths(pictures) && arePaths(files) ? { text, pictures, files } : null;
};

/** The drafts in a kept text, by place, the one written last at the end; none when it is not such a text. */
export const readKept = (raw: string | null): ReadonlyMap<string, Written> => {
  try {
    const kept: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(kept)) return new Map();
    return new Map(kept.flatMap((entry: unknown): readonly (readonly [string, Written])[] => {
      if (!Array.isArray(entry)) return [];
      const [place, kept]: readonly unknown[] = entry;
      const written = writtenOf(kept);
      return typeof place === "string" && written ? [[place, written]] : [];
    }));
  } catch {
    return new Map();
  }
};

/** The text to keep: only places with something written, and of those the last ones. */
export const keptText = (drafts: ReadonlyMap<string, Written>): string =>
  JSON.stringify([...drafts].filter(([, w]) => w.text.trim() !== "" || w.pictures.length + w.files.length > 0).slice(-KEPT_MAX));
