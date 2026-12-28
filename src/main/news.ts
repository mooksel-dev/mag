import { diffEntries, type Entry, type EntryDiff } from "../shared/decisions.ts";
import { diffLines, newsText, type News } from "../shared/news.ts";
import { parseContext } from "./frontmatter.ts";
import { chainOf, read, topicPaths } from "./workspace.ts";

// What each open session knows of the decisions it works by. It is given all of them as it starts; when a file changes
// after that, in its topic or above, it gets the difference with the next thing it does. Only a session that is open
// needs this: one that starts again reads the files anew.

type NewsDeps = {
  readonly root: string;
  entriesOf(file: string): readonly Entry[];
  titleOf(topic: string): string;
  /** The entry that took the place of one, when mag wrote it. */
  instead(file: string, entry: string): string | undefined;
};

type Known = {
  readonly entries: ReadonlyMap<string, readonly Entry[]>;
  /** What each topic says of itself. */
  readonly rules: ReadonlyMap<string, string>;
};

/** The rest of a file (advice, numbers, open questions) binds nobody. */
const binding = (entries: readonly Entry[]): readonly Entry[] => entries.filter(e => e.kind !== "other");
const isEmpty = (diff: EntryDiff): boolean => diff.added.length + diff.gone.length + diff.changed.length === 0;

const NO_DIFF: EntryDiff = { added: [], gone: [], changed: [] };

export const createNews = (deps: NewsDeps) => {
  const { root } = deps;
  const known = new Map<string, Known>();

  const placesOf = (topic: string) => chainOf(topic).map(t => ({ topic: t, paths: topicPaths(root, t) }));
  const rulesOf = (file: string): string => parseContext(read(file)).body.trim();
  const asNow = (topic: string): Known => {
    const places = placesOf(topic);
    return {
      entries: new Map(places.flatMap(p => p.paths.lists.map(file => [file, binding(deps.entriesOf(file))] as const))),
      rules: new Map(places.map(p => [p.paths.context, rulesOf(p.paths.context)])),
    };
  };

  return {
    /** The session was just told everything. */
    given(session: string, topic: string) {
      known.set(session, asNow(topic));
    },

    /** What changed since the session was last told; "" for nothing. */
    told(session: string, topic: string): string {
      const before = known.get(session);
      const now = asNow(topic);
      known.set(session, now);
      if (!before) return "";
      const news = placesOf(topic).flatMap(({ topic: t, paths }): readonly News[] => {
        const title = deps.titleOf(t);
        const lists = paths.lists.flatMap((file): readonly News[] => {
          const diff = diffEntries(before.entries.get(file) ?? [], now.entries.get(file) ?? []);
          const by = diff.gone.flatMap((e) => {
            const next = deps.instead(file, e.id);
            return next ? [[e.id, next] as const] : [];
          });
          return isEmpty(diff) ? [] : [{ title, file, diff, by: Object.fromEntries(by) }];
        });
        const rules = diffLines(before.rules.get(paths.context) ?? "", now.rules.get(paths.context) ?? "");
        const isOther = before.rules.has(paths.context) && rules.came.length + rules.gone.length > 0;
        return [...lists, ...(isOther ? [{ title, file: paths.context, diff: NO_DIFF, by: {}, rules }] : [])];
      });
      return news.length > 0 ? newsText(news) : "";
    },

    /** The session itself wrote this file: what it says now is no news to it. */
    own(session: string, topic: string, isOwn: (file: string) => boolean) {
      const before = known.get(session);
      if (!before) return;
      const now = asNow(topic);
      const kept = <T>(old: ReadonlyMap<string, T>, next: ReadonlyMap<string, T>): ReadonlyMap<string, T> =>
        new Map([...old].map(([file, held]) => [file, isOwn(file) ? next.get(file) ?? held : held]));
      known.set(session, { entries: kept(before.entries, now.entries), rules: kept(before.rules, now.rules) });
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
        entries.set(file, [...own.filter(e => !ids.has(e.id)), ...binding(deps.entriesOf(file)).filter(e => ids.has(e.id))]);
      }
      known.set(session, { ...before, entries });
    },

    /**
     * A topic was moved: its files are the same ones under another name, so they are no news. What the topics it is
     * under now say is: the sessions hear of it with their next step.
     */
    moved(fileNow: (file: string) => string) {
      const renamed = <T>(old: ReadonlyMap<string, T>): ReadonlyMap<string, T> => new Map([...old].map(([file, held]) => [fileNow(file), held]));
      for (const [session, before] of known) known.set(session, { entries: renamed(before.entries), rules: renamed(before.rules) });
    },

    /** Its process ended: it will be told everything again. */
    forget(session: string) {
      known.delete(session);
    },
  };
};
