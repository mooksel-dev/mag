import { putIn } from "./pictures.ts";
import { picksIn } from "./start-picks.ts";
import { movedPath } from "./tree.ts";
import type { Picked, SourceRef } from "./types.ts";

// What is typed and not sent, as the window keeps it between two runs of the app: one text for all places.

/** What is picked beside a message for the one session it starts, and for no other. */
export type PickedForOne = {
  readonly options?: Picked;
  /** Where it runs; null for the topic's own folder. */
  readonly folder?: string | null;
  /** The work of a closed coordinator that it is not to take over. */
  readonly unticked?: readonly string[];
};

/** A message not sent yet: its words, and the pictures and the files put to it. */
export type Written = { readonly text: string; readonly pictures: readonly string[]; readonly files: readonly string[]; readonly picked?: PickedForOne };

/** The place of the box on a topic's page. Two workspaces may each have a topic at the same path. */
export const topicDraft = (root: string, topic: string): string => `topic:${root}\n${topic}`;

/** The place of that box while it goes on from something: what is written there is about that, wherever its topic goes. */
export const sourceDraft = (from: SourceRef): string => `from:${from.kind}:${from.kind === "report" ? from.report : from.session}`;

/** The place once the topic `from` became `to`. */
export const movedDraft = (place: string, root: string, from: string, to: string): string => {
  const start = topicDraft(root, "");
  return place.startsWith(start) ? topicDraft(root, movedPath(place.slice(start.length), from, to)) : place;
};

/** What is written, with a message that did not go over it: its pictures and files are put to it again, not lines of its text. */
export const withGivenBack = (now: Written, message: string): Written => {
  const { text, pictures, files } = putIn(message);
  return {
    ...now,
    text: [text, now.text].filter(part => part.trim()).join("\n"),
    pictures: [...pictures, ...now.pictures],
    files: [...new Set([...files, ...now.files])],
  };
};

/** Sessions come and go; the places written at last are the ones that matter. */
const KEPT_MAX = 200;

const areStrings = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every(p => typeof p === "string");

/** The options are kept as a topic keeps its own: without "never ask". */
const pickedOf = (value: unknown): PickedForOne => {
  const { options, folder, unticked } = (value ?? {}) as Readonly<Record<keyof PickedForOne, unknown>>;
  const kept = picksIn({ one: options as Picked }, "one");
  return {
    ...(Object.keys(kept).length > 0 && { options: kept }),
    ...((typeof folder === "string" || folder === null) && { folder }),
    ...(areStrings(unticked) && { unticked }),
  };
};

/** A draft as it was kept; one kept before files could be put to a message, or before what is picked was kept, has none. */
const writtenOf = (value: unknown): Written | null => {
  if (typeof value !== "object" || value === null) return null;
  const { text, pictures, files = [], picked } = value as Readonly<Partial<Record<keyof Written, unknown>>>;
  if (typeof text !== "string" || !areStrings(pictures) || !areStrings(files)) return null;
  const forOne = pickedOf(picked);
  return { text, pictures, files, ...(Object.keys(forOne).length > 0 && { picked: forOne }) };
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

/** Whether there is a message: what is picked for one alone is none. */
export const isWritten = ({ text, pictures, files }: Written): boolean => text.trim() !== "" || pictures.length + files.length > 0;

/** The text to keep: only places with something written, and of those the last ones. */
export const keptText = (drafts: ReadonlyMap<string, Written>): string =>
  JSON.stringify([...drafts].filter(([, written]) => isWritten(written)).slice(-KEPT_MAX));
