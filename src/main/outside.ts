import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diffEntries, readEntries, takenFrom, withEntryAs, withoutEntry, withTaken, type EntryDiff } from "../shared/decisions.ts";
import { changeFile } from "./safe-write.ts";
import { cannotBeRead, journalDir, read, topicPaths } from "./workspace.ts";

// Decisions that changed in a topic's file without mag: in an editor, by another app, by a session's own edit. What the
// file says stands; mag only shows what became different since the person last looked, and can put it back. For that it
// keeps the file as the person last knew it, and follows it with every change mag itself makes.

type Known = { readonly file: string; readonly at: string; readonly text: string };

type Outside = EntryDiff & { readonly since: string };

/** Where a workspace keeps what the person last knew of a file. */
export const knownDir = (root: string): string => join(journalDir(root), ".known");

/** The place of one file in it: by the file's path, so a file that moves has another one. */
export const knownPlace = (root: string, file: string): string =>
  join(knownDir(root), `${createHash("sha1").update(file).digest("hex").slice(0, 16)}.json`);

export const createOutside = (root: string, now: () => Date = () => new Date()) => {
  const dir = knownDir(root);
  mkdirSync(dir, { recursive: true });
  const cache = new Map<string, { readonly stamp: string; readonly known: Known }>();
  const placeOf = (file: string): string => knownPlace(root, file);

  const parse = (text: string): Known | null => {
    try {
      return JSON.parse(text) as Known;
    } catch {
      return null;
    }
  };
  const stampOf = (place: string): string => {
    const info = statSync(place, { throwIfNoEntry: false });
    return info ? `${info.size}:${info.mtimeMs}` : "";
  };
  const knownOf = (file: string): Known | null => {
    const place = placeOf(file);
    // Another mag open here writes to it as well: read again whenever it is not as it was.
    const stamp = stampOf(place);
    const held = cache.get(file);
    if (held?.stamp === stamp) return held.known;
    const found = stamp ? parse(readFileSync(place, "utf8")) : null;
    if (found) cache.set(file, { stamp, known: found });
    return found;
  };
  const keep = (file: string, text: string, at = now().toISOString()) => {
    const known = { file, at, text };
    const place = placeOf(file);
    writeFileSync(place, JSON.stringify(known));
    cache.set(file, { stamp: stampOf(place), known });
  };

  /** The lists of a topic, without those that cannot be read now: nobody knows whether anything in them is different. */
  const filesOf = (topic: string): readonly string[] => {
    const paths = topicPaths(root, topic);
    return paths.lists.filter(file => !cannotBeRead(paths, file));
  };

  /** What a file says otherwise than the person last knew; null for nothing. */
  const inFile = (file: string): Outside | null => {
    const text = read(file);
    const known = knownOf(file);
    if (!known) {
      // Seen for the first time: that is how it is, also when there is nothing yet.
      keep(file, text);
      return null;
    }
    if (known.text === text) return null;
    const diff = diffEntries(readEntries(known.text), readEntries(text));
    if (diff.added.length + diff.gone.length + diff.changed.length > 0) return { ...diff, since: known.at };
    keep(file, text);
    return null;
  };

  /** The same for all the lists of a topic. */
  const of = (topic: string): Outside | null => {
    const found = filesOf(topic).flatMap(file => inFile(file) ?? []);
    const [first, ...rest] = found;
    if (!first) return null;
    return rest.reduce(
      (all, next) => ({
        added: [...all.added, ...next.added],
        gone: [...all.gone, ...next.gone],
        changed: [...all.changed, ...next.changed],
        since: all.since < next.since ? all.since : next.since,
      }),
      first,
    );
  };

  return {
    of,

    /** mag wrote to the file: the person sees that where it was done. What was different before stays different. */
    wrote(file: string, before: string, after: string) {
      const known = knownOf(file);
      if (before === after) return;
      if (!known) {
        // An entry of mag's own makes the file: the person knows it.
        keep(file, after);
        return;
      }
      if (known.text === before) {
        keep(file, after, known.at);
        return;
      }
      const { added, gone, changed } = diffEntries(readEntries(before), readEntries(after));
      const next = [
        ...gone.map(e => (text: string) => withoutEntry(text, e.id)),
        ...changed.map(({ before: old, after: e }) => (text: string) => withEntryAs(text, old.id, takenFrom(after, e.id))),
        ...added.map(e => (text: string) => {
          const taken = takenFrom(after, e.id);
          return taken && !readEntries(text).some(k => k.id === e.id) ? withTaken(text, taken) : text;
        }),
      ].reduce((text, change) => change(text), known.text);
      keep(file, next, known.at);
    },

    /** A topic was moved: what the person last knew of its lists is known of them where they are now. */
    moved(fileNow: (file: string) => string) {
      for (const name of readdirSync(dir).filter(n => n.endsWith(".json"))) {
        const known = parse(readFileSync(join(dir, name), "utf8"));
        if (!known || typeof known.file !== "string" || fileNow(known.file) === known.file) continue;
        keep(fileNow(known.file), known.text, known.at);
        rmSync(join(dir, name), { force: true });
        cache.delete(known.file);
      }
    },

    /** A topic was deleted: nothing is kept of the lists that stood in its folder. */
    gone(isGone: (file: string) => boolean) {
      for (const name of readdirSync(dir).filter(n => n.endsWith(".json"))) {
        const known = parse(readFileSync(join(dir, name), "utf8"));
        if (!known || typeof known.file !== "string" || !isGone(known.file)) continue;
        rmSync(join(dir, name), { force: true });
        cache.delete(known.file);
      }
    },

    /** The person has seen it. */
    accept(topic: string) {
      return filesOf(topic).forEach(file => keep(file, read(file)));
    },

    /** Puts one entry back as it was: one that went comes back, one that came goes, other words give way to the old ones. */
    putBack(topic: string, entry: string) {
      const has = (change: Outside | null): boolean => change !== null && [...change.added, ...change.gone, ...change.changed.map(c => c.after)].some(e => e.id === entry);
      const file = filesOf(topic).find(f => has(inFile(f)));
      const known = file && knownOf(file);
      const change = file && inFile(file);
      if (!file || !known || !change) return;
      const other = change.changed.find(c => c.after.id === entry);
      const old = takenFrom(known.text, other?.before.id ?? entry);
      changeFile(file, (text) => {
        // Two that are only alike may be two decisions: the old one comes back, and the new one stays beside it.
        if (other?.alike) return old && !readEntries(text).some(e => e.id === old.id) ? withTaken(text, old) : null;
        if (other) return withEntryAs(text, entry, old);
        if (change.added.some(e => e.id === entry)) return withoutEntry(text, entry);
        return old && !readEntries(text).some(e => e.id === entry) ? withTaken(text, old) : null;
      });
    },
  };
};
