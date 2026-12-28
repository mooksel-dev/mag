// What is typed and not sent, as the window keeps it between two runs of the app: one text for all places.

/** A message not sent yet: its words and the pictures put to it. */
export type Written = { readonly text: string; readonly pictures: readonly string[] };

/** Sessions come and go; the places written at last are the ones that matter. */
const KEPT_MAX = 200;

const isWritten = (value: unknown): value is Written => {
  if (typeof value !== "object" || value === null) return false;
  const { text, pictures } = value as { readonly text?: unknown; readonly pictures?: unknown };
  return typeof text === "string" && Array.isArray(pictures) && pictures.every(p => typeof p === "string");
};

/** The drafts in a kept text, by place, the one written last at the end; none when it is not such a text. */
export const readKept = (raw: string | null): ReadonlyMap<string, Written> => {
  try {
    const kept: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(kept)) return new Map();
    return new Map(kept.flatMap((entry: unknown): readonly (readonly [string, Written])[] => {
      if (!Array.isArray(entry)) return [];
      const [place, written]: readonly unknown[] = entry;
      return typeof place === "string" && isWritten(written) ? [[place, written]] : [];
    }));
  } catch {
    return new Map();
  }
};

/** The text to keep: only places with something written, and of those the last ones. */
export const keptText = (drafts: ReadonlyMap<string, Written>): string =>
  JSON.stringify([...drafts].filter(([, w]) => w.text.trim() !== "" || w.pictures.length > 0).slice(-KEPT_MAX));
