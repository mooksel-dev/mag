import { alike, closestTo, diffEntries, readEntries, saysTheSame, type Entry, type EntryDiff } from "../shared/decisions.ts";
import { givenIn, type Given } from "../shared/fit.ts";
import { closestLine, closestText, diffLines, isUnderSame, newsText, type News } from "../shared/news.ts";
import type { ContextInput } from "./context.ts";
import { parseContext } from "./frontmatter.ts";
import { cannotBeRead, chainOf, read, topicPaths } from "./workspace.ts";

// What each open session was told of the decisions it works by: how much of each stood in the parts of its start, and
// what it heard since. When a file changes after that, in its topic or above, it gets the difference with the next thing
// it does. Only a session that is open needs this: one that starts again reads the files anew.

type NewsDeps = {
  readonly root: string;
  entriesOf(file: string): readonly Entry[];
  titleOf(topic: string): string;
  /** The entry that took the place of one, when mag wrote it. */
  instead(file: string, entry: string): string | undefined;
};

/** A decision as its file had it when the session was last told, and how much of it the session has. */
type Held = { readonly entry: Entry; readonly given: Given };

type Known = {
  readonly entries: ReadonlyMap<string, readonly Held[]>;
  /** What each topic says of itself. */
  readonly rules: ReadonlyMap<string, string>;
  /** The files it was told cannot be read; what it has of them stays as it was. */
  readonly unreadable: ReadonlySet<string>;
};

/** What a topic says of itself, before the session was told that and since. */
type Rewritten = { readonly file: string; readonly before: string; readonly after: string };

/** The rest of a file (advice, numbers, open questions) binds nobody. */
const binding = (entries: readonly Entry[]): readonly Entry[] => entries.filter(e => e.kind !== "other");
const isEmpty = (diff: EntryDiff): boolean => diff.added.length + diff.gone.length + diff.changed.length === 0;
const entriesIn = (held: readonly Held[] = []): readonly Entry[] => held.map(h => h.entry);
/** The headings an entry stands under are a part of what it says: "Sandbox only" above it is news too. */
const diffOf = (held: readonly Held[], now: readonly Entry[]): EntryDiff =>
  diffEntries(entriesIn(held), now, (a, b) => saysTheSame(a, b) && isUnderSame(a, b));

const unreadableLine = (title: string, file: string): string =>
  `mag: ${file}, a file of the topic "${title}", cannot be read now. Nothing in it was taken back by that: what you have from it stays, and mag tells you what changed once it can be read again.`;

const NOTHING_SAID = { text: "", given: "left out", rulesWhole: new Set<string>() } as const;
/** How many decisions are looked at for a message, the closest first, and how much of them it brings. */
const CLOSEST = 12;
const CLOSEST_ROOM = 1500;

const NO_DIFF: EntryDiff = { added: [], gone: [], changed: [] };

/** The entries as the file has them now: of those that came or changed the session has so much, of the others what it had. */
const heldNow = (before: readonly Held[], now: readonly Entry[], diff: EntryDiff, given: Given): readonly Held[] => {
  const told = new Set([...diff.added, ...diff.changed.map(c => c.after)]);
  const had = (entry: Entry): Given =>
    (before.find(h => h.entry.id === entry.id) ?? before.find(h => h.entry.text === entry.text))?.given ?? "left out";
  return now.map(entry => ({ entry, given: told.has(entry) ? given : had(entry) }));
};

export const createNews = (deps: NewsDeps) => {
  const { root } = deps;
  const known = new Map<string, Known>();

  const placesOf = (topic: string) => chainOf(topic).map(t => ({ topic: t, paths: topicPaths(root, t) }));
  const rulesOf = (file: string): string => parseContext(read(file)).body.trim();
  const bindingNow = (file: string): readonly Entry[] => binding(deps.entriesOf(file));

  return {
    /** The session begins anew, with the files as they were read for it: it has nothing of them until a part is handed over. */
    began(session: string, { chain, unreadable }: Pick<ContextInput, "chain" | "unreadable">) {
      known.set(session, {
        unreadable: new Set([...unreadable, ...chain.flatMap(t => t.unreadable)]),
        entries: new Map(chain.flatMap(t => t.lists.map(({ file, text }) => [file, binding(readEntries(text)).map(entry => ({ entry, given: "left out" as const }))] as const))),
        rules: new Map(chain.map(t => [t.contextFile, t.body.trim()])),
      });
    },

    /** It got this part: of each decision it has what stands there. */
    handed(session: string, part: string, chain: ContextInput["chain"]) {
      const before = known.get(session);
      if (!before) return;
      const entries = new Map(before.entries);
      for (const { file, text } of chain.flatMap(t => t.lists)) {
        const given = givenIn(part, text);
        entries.set(file, (entries.get(file) ?? []).map(h => ({ ...h, given: given.get(h.entry.id) ?? h.given })));
      }
      known.set(session, { ...before, entries });
    },

    /**
     * What changed since the session was last told, in so much room, "" for nothing; and which descriptions it has in
     * their new words with that. What there is no room for stays to be told.
     */
    told(session: string, topic: string, room: number): { readonly text: string; readonly rewritten: readonly Rewritten[] } {
      const before = known.get(session);
      const places = placesOf(topic);
      const own = places.at(-1);
      const missing = places.flatMap(({ topic: t, paths }) =>
        [...paths.lists, ...(t === own?.topic ? [paths.state, paths.backlog] : [])].filter(file => cannotBeRead(paths, file)).map(file => ({ topic: t, file })));
      const unreadable = new Set(missing.map(m => m.file));
      const missed = missing.filter(m => !before?.unreadable.has(m.file)).map(m => unreadableLine(deps.titleOf(m.topic), m.file)).join("\n");
      const changes = places.flatMap(({ topic: t, paths }) =>
        paths.lists.map((file) => {
          const held = before?.entries.get(file) ?? [];
          const entries = unreadable.has(file) ? entriesIn(held) : bindingNow(file);
          return { topic: t, file, held, entries, diff: diffOf(held, entries) };
        }));
      const rules = new Map(places.map(p => [p.paths.context, rulesOf(p.paths.context)]));
      const lines = (file: string) => diffLines(before?.rules.get(file) ?? "", rules.get(file) ?? "");
      const news = places.flatMap(({ topic: t, paths }): readonly News[] => {
        const title = deps.titleOf(t);
        const lists = changes.filter(c => c.topic === t && !isEmpty(c.diff)).map(({ file, diff }): News => {
          const by = diff.gone.flatMap((e) => {
            const next = deps.instead(file, e.id);
            return next ? [[e.id, next] as const] : [];
          });
          return { title, file, diff, by: Object.fromEntries(by) };
        });
        const other = lines(paths.context);
        const isOther = before?.rules.has(paths.context) && other.came.length + other.gone.length > 0;
        return [...lists, ...(isOther ? [{ title, file: paths.context, diff: NO_DIFF, by: {}, rules: other }] : [])];
      });
      const said = news.length > 0 ? newsText(news, room - missed.length) : NOTHING_SAID;
      if (before && (!said || missed.length > room)) return { text: "", rewritten: [] };
      const { text, given, rulesWhole } = said ?? NOTHING_SAID;
      known.set(session, {
        entries: new Map(changes.map(c => [c.file, heldNow(c.held, c.entries, c.diff, before ? given : "left out")])),
        rules,
        unreadable,
      });
      if (!before) return { text: "", rewritten: [] };
      const rewritten = news.flatMap(n => (n.rules && rulesWhole.has(n.file) ? [{ file: n.file, before: before.rules.get(n.file) ?? "", after: rules.get(n.file) ?? "" }] : []));
      return { text: [text, missed].filter(Boolean).join("\n\n"), rewritten };
    },

    /**
     * The decisions closest to a message, of those the session does not have whole: each in all its words, and so only
     * once; "" for none. One that is too long for the room is left where it stands.
     */
    closest(session: string, message: string, room: number): string {
      const before = known.get(session);
      if (!before) return "";
      const all = [...before.entries].filter(([file]) => !before.unreadable.has(file)).flatMap(([, held]) => held);
      if (all.every(h => h.given === "whole")) return "";
      let left = Math.min(CLOSEST_ROOM, room - closestText([]).length);
      const got = new Set(
        closestTo(message, all, h => h.entry.text)
          .slice(0, CLOSEST)
          .filter(h => h.given !== "whole" && alike(h.entry.text, message) > 0)
          .filter((h) => {
            const size = closestLine(h.entry).length + 1;
            if (size > left) return false;
            left -= size;
            return true;
          }),
      );
      if (got.size === 0) return "";
      const heldSince = (held: readonly Held[]) => held.map(h => (got.has(h) ? { ...h, given: "whole" as const } : h));
      known.set(session, { ...before, entries: new Map([...before.entries].map(([file, held]) => [file, heldSince(held)])) });
      return closestText([...got].map(h => closestLine(h.entry)));
    },

    /** The session itself wrote this file: what it says now is no news to it. */
    own(session: string, isOwn: (file: string) => boolean) {
      const before = known.get(session);
      if (!before) return;
      const entries = new Map([...before.entries].map(([file, held]) => {
        if (!isOwn(file) || cannotBeRead({ named: [file] }, file)) return [file, held] as const;
        const next = bindingNow(file);
        return [file, heldNow(held, next, diffOf(held, next), "whole")] as const;
      }));
      known.set(session, { ...before, entries, rules: new Map([...before.rules].map(([file, text]) => [file, isOwn(file) ? rulesOf(file) : text])) });
    },

    /** The session itself wrote these entries, or took them out: that is no news to it. */
    wrote(session: string, changed: readonly { readonly file: string; readonly entry: string }[]) {
      const before = known.get(session);
      if (!before) return;
      const entries = new Map(before.entries);
      for (const file of new Set(changed.map(c => c.file))) {
        const own = entries.get(file);
        if (!own) continue;
        const ids = new Set(changed.filter(c => c.file === file).map(c => c.entry));
        const written = bindingNow(file).filter(e => ids.has(e.id)).map(entry => ({ entry, given: "whole" as const }));
        entries.set(file, [...own.filter(h => !ids.has(h.entry.id)), ...written]);
      }
      known.set(session, { ...before, entries });
    },

    /**
     * A topic was moved: its files are the same ones under another name, so they are no news. What the topics it is
     * under now say is: the sessions hear of it with their next step.
     */
    moved(fileNow: (file: string) => string) {
      const renamed = <T>(old: ReadonlyMap<string, T>): ReadonlyMap<string, T> => new Map([...old].map(([file, held]) => [fileNow(file), held]));
      for (const [session, before] of known) {
        known.set(session, { entries: renamed(before.entries), rules: renamed(before.rules), unreadable: new Set([...before.unreadable].map(fileNow)) });
      }
    },

    /** Its process ended: it will be told everything again. */
    forget(session: string) {
      known.delete(session);
    },
  };
};
