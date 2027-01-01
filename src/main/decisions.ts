import { randomInt } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import {
  asItem,
  ended,
  entryText,
  isMarked,
  plain,
  readEntries,
  respoken,
  spoken,
  takenFrom,
  todayOf,
  withEntry,
  withEntryAs,
  withoutEntry,
  withTaken,
  withWords,
  type Entry,
  type NewEntry,
  type Taken,
} from "../shared/decisions.ts";
import { isQuoted, type Against, type Amended, type Message, type Recorded, type RecordedLine, type Replaced } from "../shared/journal.ts";
import { ownWords } from "../shared/needs.ts";
import { flatten } from "../shared/tree.ts";
import type { Topic } from "../shared/types.ts";
import type { JournalHub } from "./journal.ts";
import { changeFile } from "./safe-write.ts";
import { nameIn } from "./people.ts";
import { cannotBeRead, chainOf, historyOf, mustBeWritable, nameProjectList, projectList, scanTopic, topicPaths } from "./workspace.ts";

// Records the person's decisions in the files of the topics they bind. The model says what was decided and what it
// takes the place of; this checks that the person really wrote the words it rests on, writes the entry, keeps what was
// replaced, and can take all of it back. What a hand changed since is never written over.

export type RecordArgs = {
  readonly decision: string;
  readonly reason: string;
  /** The person's words; "" for one Claude made itself. */
  readonly quote: string;
  readonly topic: string;
  readonly by?: "claude";
  /** project: whoever opens the repository has to know it. mag: how the person works here. Left out: where the topic keeps its list. */
  readonly place?: "project" | "mag";
  readonly kind: "force" | "dropped" | "leaning";
  readonly replaces: readonly string[];
  /** Entries only a part of which is no longer true, each as it reads from now on. */
  readonly amends?: readonly { readonly entry: string; readonly now: string }[];
  readonly section?: string;
  readonly message?: string;
  /** An entry recorded before, to mend. */
  readonly entry?: string;
};

type Outcome = {
  readonly change: Recorded;
  readonly topic: string;
  readonly lead: string;
  readonly replaced: readonly string[];
  readonly amended: readonly Amended[];
  readonly against: readonly Against[];
  /** It was there already, word for word: nothing was written. */
  readonly already: boolean;
};

/** What became of a recorded decision, read from the files as they are now; "unreadable" while its file cannot be read. */
type Standing = "there" | "amended" | "edited" | "replaced" | "gone" | "undone" | "unreadable";

type DecisionsDeps = {
  readonly root: string;
  readonly journal: JournalHub;
  now?(): Date;
  /** Brings the session's journal up to its transcript, for words typed past mag. */
  refresh?(session: string): void;
  /** mag changed a file of decisions. */
  onWrite?(file: string, before: string, after: string): void;
};

const DECISION_MAX = 600;
const REASON_MAX = 1200;
const HISTORY_TITLE = "# Replaced decisions";
/** Whose mark a decision has that Claude made itself. */
const CLAUDE = "Claude";
const LETTERS = "abcdefghijkmnpqrstuvwxyz";
const SIGNS = `${LETTERS}23456789`;

/** Two statements in one: each may change without the other, and then half of an entry is untrue. */
const isSeveral = (decision: string): boolean => /;\s/.test(decision.replace(/`[^`]*`/g, ""));

/** What `record` adds to a decision that goes against a rule above. */
const onlyHere = (rule: Against): string => `Only here: "${rule.lead.replace(/[.]$/, "")}" (^${rule.id}) holds elsewhere.`;

const squeeze = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Four signs with a letter first: never one of the ids made from an entry's words. */
const freeId = (taken: ReadonlySet<string>): string => {
  for (;;) {
    const id = `${LETTERS[randomInt(LETTERS.length)]}${Array.from({ length: 3 }, () => SIGNS[randomInt(SIGNS.length)]).join("")}`;
    if (!taken.has(id)) return id;
  }
};

export const createDecisions = (deps: DecisionsDeps) => {
  const { root, journal } = deps;
  const now = deps.now ?? (() => new Date());

  type Read = { readonly stamp: string; readonly entries: readonly Entry[] };
  const cache = new Map<string, Read>();

  const read = (file: string): Read => {
    // One that cannot be read says nothing here; whoever tells of the file asks cannotBeRead.
    if (cannotBeRead({ named: [file] }, file)) return { stamp: "", entries: [] };
    const info = statSync(file);
    const stamp = `${info.size}:${info.mtimeMs}`;
    const known = cache.get(file);
    if (known?.stamp === stamp) return known;
    const next = { stamp, entries: readEntries(readFileSync(file, "utf8"), todayOf(now())) };
    cache.set(file, next);
    return next;
  };
  const entriesOf = (file: string): readonly Entry[] => read(file).entries;

  const topics = (): readonly Topic[] => flatten(scanTopic(root));
  const titleOf = (topic: string): string => topics().find(t => t.path === topic)?.title ?? (topic || basename(root));

  /** Every topic with its file, the topic itself and those above it first: where an id is looked for. */
  const places = (topic: string): readonly { readonly topic: string; readonly file: string }[] => {
    const near = [...chainOf(topic)].reverse();
    const all = [...near, ...topics().map(t => t.path).filter(p => !near.includes(p))];
    const seen = new Set<string>();
    return all.flatMap(t =>
      topicPaths(root, t).lists.flatMap((file) => {
        if (seen.has(file)) return [];
        seen.add(file);
        return [{ topic: t, file }];
      }));
  };
  /** The list of the topic that has the entry. */
  const listWith = (topic: string, entry: string): string | undefined =>
    topicPaths(root, topic).lists.find(file => entriesOf(file).some(e => e.id === entry));

  /**
   * The person's message the quote is from: the one it is said to be from; else this session's latest one with these
   * words, else the latest anywhere. A name that is wrong leads to no message of another session than it names.
   */
  const sourceOf = (session: string, quote: string, name?: string, earlier?: Recorded): Message | undefined => {
    const all = journal.messages();
    const said = name ? journal.named(session, name) : all.find(m => m.id === earlier?.message && m.session === earlier.session);
    const isFrom = (m: Message): boolean => m.by === "owner" && isQuoted(quote, ownWords(m.text));
    if (said && isFrom(said)) return said;
    const found = all.filter(m => isFrom(m) && (!name || m.session === said?.session)).sort((a, b) => b.at.localeCompare(a.at));
    return found.find(m => m.session === session) ?? found[0];
  };

  const quoted = (session: string, quote: string, name?: string, earlier?: Recorded): Message => {
    deps.refresh?.(session);
    if (name && !journal.named(session, name)) throw new Error(`There is no message "${name}" in this session. One of another session has the id mag listed, with what stands after @. Or leave "message" out: the quote finds it`);
    const source = sourceOf(session, quote, name, earlier);
    if (source) return source;
    if (journal.messages().some(m => m.by !== "owner" && isQuoted(quote, m.text))) {
      throw new Error("Not recorded: those words are in a message that an agent or mag wrote, not the person");
    }
    const said = journal.of(session).messages.some(m => isQuoted(quote, m.answers));
    throw new Error(
      said
        ? "Not recorded: those are your own words, not the person's. Quote what they wrote (\"yes\" is enough when they agreed). When they decided nothing, record nothing"
        : "Not recorded: the person wrote nothing like that. Copy the quote from their message letter for letter, a few words that follow one another",
    );
  };

  const historyNote = (taken: Pick<Taken, "raw">, by: { readonly id: string; readonly lead: string }, date: string, how: "Replaced" | "Changed" = "Replaced"): string => {
    const entry = taken.raw.startsWith("|")
      ? `- ${taken.raw.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim()).join(" · ")}`
      : taken.raw.replace(/^(?![-*+]\s|\d+[.)]\s)/, "- ");
    return `${entry}\n  ${how} ${date} by ^${by.id}: ${by.lead}`;
  };

  /** A change to a file of decisions, and who keeps an eye on such files is told that it is mag's own. */
  const write = (file: string, change: (text: string) => string | null): string => {
    let before = "";
    const after = changeFile(file, (text) => {
      before = text;
      return change(text);
    });
    deps.onWrite?.(file, before, after);
    return after;
  };

  const addToHistory = (file: string, note: string) =>
    changeFile(file, text => `${text.trim() === "" ? `${HISTORY_TITLE}\n` : text.trimEnd()}\n${note}\n`);

  const dropFromHistory = (file: string, note: string) => {
    if (existsSync(file)) changeFile(file, text => (text.includes(`${note}\n`) ? text.replace(`${note}\n`, () => "") : null));
  };

  const append = (session: string, line: RecordedLine): Recorded => {
    journal.append(session, line);
    const { k: _k, ...recorded } = line;
    return { ...recorded, session, undone: false };
  };

  const changeAt = (id: string): Recorded => {
    const change = journal.changes().find(c => c.change === id);
    if (!change) throw new Error("mag has no record of that decision");
    return change;
  };

  const standingOf = (change: Recorded): { readonly state: Standing; readonly entry: Entry | null } => {
    if (change.undone) return { state: "undone", entry: null };
    const entry = entriesOf(change.file).find(e => e.id === change.entry) ?? null;
    const others = () => journal.changes().filter(c => !c.undone && c.change !== change.change);
    if (entry) {
      if (squeeze(entry.text) === squeeze(change.text)) return { state: "there", entry };
      const amended = others().some(c => c.amended?.some(a => a.id === change.entry && a.file === change.file && squeeze(a.text) === squeeze(entry.text)));
      return { state: amended ? "amended" : "edited", entry };
    }
    const later = others().some(c => c.replaced.some(r => r.id === change.entry && r.file === change.file));
    if (later) return { state: "replaced", entry: null };
    return { state: cannotBeRead(topicPaths(root, change.topic), change.file) ? "unreadable" : "gone", entry: null };
  };

  /** An amended entry still reads as it was amended. */
  const asLeft = (a: Amended): boolean => entriesOf(a.file).some(e => e.id === a.id && squeeze(e.text) === squeeze(a.text));

  /** Takes a written entry out again and puts back what it had replaced. The entry has to be as mag wrote it. */
  const takeBack = (change: Recorded) => {
    const { state } = standingOf(change);
    if (state === "edited") throw new Error("The entry was changed by hand since: change it in the file");
    if (state === "amended") throw new Error("A later decision changed this entry: take that one back first");
    if (state !== "there") return;
    // First the ones that only read otherwise: they stand as long as nothing changed them again.
    for (const a of change.amended ?? []) {
      if (!asLeft(a)) continue;
      write(a.file, text => withEntryAs(text, a.id, { id: a.id, lead: "", raw: a.raw, path: [], after: "" }));
      dropFromHistory(historyOf(a.file), a.note);
    }
    write(change.file, (text) => {
      const without = withoutEntry(text, change.entry);
      return change.replaced.filter(r => r.file === change.file).reduce((t, r) => (hasEntry(t, r.id) ? t : withTaken(t, r)), without);
    });
    for (const r of change.replaced) {
      if (r.file !== change.file) write(r.file, text => (hasEntry(text, r.id) ? null : withTaken(text, r)));
      dropFromHistory(historyOf(r.file), r.note);
    }
  };

  const hasEntry = (text: string, id: string): boolean => readEntries(text).some(e => e.id === id);
  const leadIn = (text: string): string => readEntries(`- ${text}`)[0]?.lead ?? plain(text);

  /** What an entry says, by its lines in a file. */
  const wordsIn = (raw: string): string => spoken(readEntries(asItem(raw))[0]?.text ?? raw);

  const stillStands = (rule: Against): boolean => listWith(rule.topic, rule.id) !== undefined;

  /** The topic and the list a decision goes to. */
  const placeFor = (args: RecordArgs, earlier: Recorded | undefined): { readonly topic: string; readonly file: string } => {
    const paths = topicPaths(root, args.topic);
    if (args.place === "mag") return { topic: args.topic, file: paths.ownDecisions };
    const project = args.place === "project" ? projectList(root, args.topic) : null;
    if (project) return project;
    return { topic: args.topic, file: earlier && earlier.topic === args.topic ? earlier.file : paths.decisions };
  };

  /** Where Claude made it: the last message of the session, for the receipt to stand under. */
  const lastIn = (session: string): Pick<Message, "id" | "session"> => {
    deps.refresh?.(session);
    return journal.of(session).messages.filter(m => !m.dropped).at(-1) ?? { id: "", session };
  };

  const earlierOf = (entry: string): Recorded | undefined => journal.changes().find(c => c.entry === entry && !c.undone);

  const record = (session: string, given: RecordArgs, into?: string): Outcome => {
    const place = placeFor(given, given.entry ? earlierOf(given.entry) : undefined);
    const args = { ...given, topic: place.topic };
    const earlier = args.entry ? earlierOf(args.entry) : undefined;
    if (args.entry && !earlier) throw new Error(`mag recorded no entry "${args.entry}". Only an entry recorded here can be mended; replace another one with "replaces"`);
    if (earlier && standingOf(earlier).state !== "there") throw new Error(`^${args.entry} is not as it was recorded: the person changed it or it was replaced. Leave it`);
    const decision = squeeze(args.decision);
    const reason = squeeze(args.reason);
    if (!decision) throw new Error("What was decided is missing");
    if (decision.length > DECISION_MAX || reason.length > REASON_MAX) throw new Error(`Too long: the decision in a sentence or two (${DECISION_MAX} characters at most), the reason in up to ${REASON_MAX}. One call for each decision`);
    if (isSeveral(decision) && !args.entry) {
      throw new Error("Not recorded: this is several decisions in one, split by a semicolon. One call for each, so that one can change without the others; the first may carry the reason. What only explains it goes into `reason`");
    }
    const message = args.by === "claude" ? lastIn(session) : quoted(session, args.quote, args.message, earlier);
    const target = into ?? place.file;
    mustBeWritable(topicPaths(root, args.topic), target);

    // Everything is found before anything is written.
    const all = places(args.topic);
    const named = [...new Set(args.replaces)]
      .filter(id => id !== args.entry && !earlier?.replaced.some(r => r.id === id))
      .map(id => id.replace(/^\^/, ""));
    const amends = new Map([
      // Not what a later decision or a hand changed again: that is newer than this one.
      ...(earlier?.amended ?? []).filter(asLeft).map(a => [a.id, a.now] as const),
      ...(args.amends ?? []).map(a => [a.entry.replace(/^\^/, ""), a.now.trim()] as const),
    ]);
    for (const id of [args.entry ?? "", ...named, ...(earlier?.replaced ?? []).map(r => r.id)]) amends.delete(id);
    for (const [id, words] of amends) {
      if (!words) throw new Error(`Nothing was written: "now" is empty for "${id}". One of which nothing holds any more goes into "replaces"`);
      if (words.length > DECISION_MAX + REASON_MAX) throw new Error(`Nothing was written: what "${id}" reads now is too long`);
    }
    const above = chainOf(args.topic).slice(0, -1);
    const found = [...named, ...amends.keys()].map((id) => {
      const place = all.find(p => entriesOf(p.file).some(e => e.id === id));
      const entry = place && entriesOf(place.file).find(e => e.id === id);
      if (!place || !entry) throw new Error(`Nothing was written: there is no decision "${id}". The ids stand after ^ in the lists of decisions`);
      return { ...place, entry };
    });
    const persons = args.by === "claude" ? found.find(f => f.entry.by !== CLAUDE) : undefined;
    if (persons) {
      throw new Error(`Nothing was written: ^${persons.entry.id} is the person's decision ("${persons.entry.lead}"), and yours does not go before it. When it should change, ask them, or put both before them with ask_which_holds`);
    }
    // A rule from above stays for everyone else: here it is only noted what goes against it.
    const goesAgainst: readonly Against[] = found
      .filter(f => f.file !== target && above.includes(f.topic))
      .map(f => ({ topic: f.topic, id: f.entry.id, lead: f.entry.lead }));
    // An entry that is mended goes against what it went against before.
    const against: readonly Against[] = [
      ...(earlier?.against ?? []).filter(a => above.includes(a.topic) && stillStands(a) && !goesAgainst.some(b => b.id === a.id)),
      ...goesAgainst,
    ];
    const binding = found.filter(f => f.file === target || !above.includes(f.topic));
    const replacing = binding.filter(f => !amends.has(f.entry.id));
    const amending = binding.filter(f => amends.has(f.entry.id));

    const bare = (lead: string) => plain(lead).toLowerCase().replace(/[.\s]+$/, "");
    const known = entriesOf(target).find(e => e.kind === args.kind && bare(e.lead) === bare(decision));
    if (known && !earlier && binding.length === 0) {
      const line: RecordedLine = {
        k: "recorded",
        change: `c${known.id}`,
        message: message.id,
        at: now().toISOString(),
        topic: args.topic,
        file: target,
        entry: known.id,
        text: known.text,
        kind: args.kind,
        quote: args.quote,
        replaced: [],
        ...(args.by && { by: args.by }),
      };
      return { change: { ...line, session: message.session, undone: false }, topic: args.topic, lead: known.lead, replaced: [], amended: [], against: [], already: true };
    }

    if (earlier) takeBack(earlier);
    const id = args.entry ?? freeId(new Set(all.flatMap(p => entriesOf(p.file).map(e => e.id))));
    const date = todayOf(now());
    const replaced: Omit<Replaced, "note">[] = [];
    const entry: NewEntry = {
      decision,
      reason: [reason, ...against.map(onlyHere)].filter(Boolean).join(" "),
      date,
      id,
      kind: args.kind,
      by: args.by === "claude" ? CLAUDE : target === topicPaths(root, args.topic).ownDecisions ? "" : nameIn(target),
      ...(args.section && { section: args.section }),
    };
    const again = (earlier?.replaced ?? []).map(r => ({ topic: r.topic, file: r.file, id: r.id }));
    const out = [...again, ...replacing.map(f => ({ topic: f.topic, file: f.file, id: f.entry.id }))];
    const stands = (o: { readonly id: string }) => entriesOf(target).findIndex(e => e.id === o.id);
    const inTarget = out.filter(o => o.file === target).sort((a, b) => stands(a) - stands(b));
    if (place.file === target && args.place === "project" && projectList(root, args.topic)?.file === target) nameProjectList(root, args.topic, target);
    const written = write(target, (text) => {
      replaced.length = 0;
      let next = withEntry(text, { ...entry, ...(inTarget[0] && { near: inTarget[0].id }) });
      for (const o of inTarget) {
        const taken = takenFrom(next, o.id);
        if (!taken) continue;
        // Its neighbour is told as it was before the new entry came between.
        replaced.push({ ...taken, ...(takenFrom(text, o.id) ?? taken), topic: o.topic, file: o.file });
        next = withoutEntry(next, o.id);
      }
      return next;
    });
    for (const o of out.filter(x => x.file !== target)) {
      write(o.file, (text) => {
        const taken = takenFrom(text, o.id);
        if (!taken) return null;
        replaced.push({ ...taken, topic: o.topic, file: o.file });
        return withoutEntry(text, o.id);
      });
    }
    const put = readEntries(written, date).find(e => e.id === id);
    const text = put?.text ?? entryText(entry);
    const lead = leadIn(text);
    const noted = replaced.map(r => ({ ...r, note: historyNote(r, { id, lead }, date) }));
    for (const r of noted) addToHistory(historyOf(r.file), r.note);
    const amended = amending.flatMap((f): readonly Amended[] => {
      const now = amends.get(f.entry.id) ?? "";
      // One amended by the entry that is mended now has just got its old words back, and the id that goes with them.
      const was = earlier?.amended?.find(a => a.id === f.entry.id)?.was;
      const old = entriesOf(f.file).find(e => e.id === f.entry.id || e.id === was);
      const before = old && takenFrom(readFileSync(f.file, "utf8"), old.id);
      if (!before) return [];
      const own = isMarked(old) ? old.id : freeId(new Set(all.flatMap(p => entriesOf(p.file).map(e => e.id))));
      const words = old.row ? now : respoken(old.text, ended(spoken(now)));
      if (squeeze(words) === squeeze(old.text)) return [];
      const changed = write(f.file, text => withWords(text, old.id, words, own));
      const next = readEntries(changed, date).find(e => e.id === own);
      if (!next) return [];
      const note = historyNote(before, { id, lead }, date, "Changed");
      addToHistory(historyOf(f.file), note);
      return [{ topic: f.topic, file: f.file, id: own, ...(own !== old.id && { was: old.id }), raw: before.raw, text: next.text, now, note }];
    });
    const change = append(message.session, {
      k: "recorded",
      change: earlier?.change ?? `c${id}${now().getTime().toString(36)}`,
      message: message.id,
      at: now().toISOString(),
      topic: args.topic,
      file: target,
      entry: id,
      text,
      kind: args.kind,
      decision,
      reason,
      quote: args.quote,
      ...(args.by ? { by: args.by } : { sorts: false as const }),
      replaced: noted,
      ...(amended.length > 0 && { amended }),
      ...(against.length > 0 && { against }),
    });
    return { change, topic: args.topic, lead, replaced: replaced.map(r => r.lead), amended, against, already: false };
  };

  /** The rule above that a decision goes against, as an entry its words can take the place of. */
  const ruleOf = (change: Recorded): Against | null => (change.against ?? []).find(stillStands) ?? null;

  /** The decision and its reason, without what mag added about the rule. */
  const saidIn = (change: Recorded, entry: Entry): { readonly decision: string; readonly reason: string } => {
    if (change.decision !== undefined) return { decision: change.decision, reason: change.reason ?? "" };
    const said = squeeze((change.against ?? []).reduce((text, a) => text.replace(onlyHere(a), () => ""), squeeze(spoken(entry.text))));
    // A row of a table: its cells, the decision first.
    if (entry.row) return { decision: said.split(" · ")[0] ?? said, reason: "" };
    const lead = /\*\*(.+?)\*\*/.exec(entry.text)?.[1] ?? said;
    return { decision: lead, reason: said.startsWith(lead) ? said.slice(lead.length).trim() : "" };
  };

  return {
    record,

    /** The messages a call to record is about, also one that was refused: the one it names, and the one its quote is from. */
    about(session: string, call: Pick<RecordArgs, "quote" | "message" | "entry">): readonly Message[] {
      deps.refresh?.(session);
      const named = call.message ? journal.named(session, call.message) : null;
      const source = sourceOf(session, call.quote, named ? call.message : undefined, call.entry ? earlierOf(call.entry) : undefined);
      return [...(named ? [named] : []), ...(source && source !== named ? [source] : [])];
    },

    leadIn,
    wordsIn,
    ruleOf,

    /** The person means it for everyone: it moves to where the rule stands, and takes its place. */
    everywhere(id: string): Recorded {
      const change = changeAt(id);
      const rule = ruleOf(change);
      const { state, entry } = standingOf(change);
      if (!rule || !entry) throw new Error("One of the two is not in its file any more");
      if (state === "edited") throw new Error("The entry was changed by hand since: change it in the file");
      return record(change.session, {
        ...saidIn(change, entry),
        quote: change.quote,
        topic: rule.topic,
        kind: change.kind,
        replaces: (change.against ?? []).filter(a => a.topic === rule.topic).map(a => a.id),
        message: change.message,
        entry: change.entry,
        ...(change.by && { by: change.by }),
      }, listWith(rule.topic, rule.id)).change;
    },

    /** The person means it only for its topic: nobody asks again. */
    keep(id: string) {
      const change = changeAt(id);
      journal.append(change.session, { k: "kept", change: id, at: now().toISOString() });
    },

    /** The person picked the other of two that do not agree: this one goes to the history. */
    setAside(topic: string, entry: string, by: { readonly id?: string; readonly lead: string }) {
      const file = listWith(topic, entry);
      const taken = file && takenFrom(readFileSync(file, "utf8"), entry);
      if (!file || !taken) throw new Error("It is not in the file any more");
      const date = todayOf(now());
      addToHistory(historyOf(file), by.id ? historyNote(taken, { id: by.id, lead: by.lead }, date) : `${historyNote(taken, { id: "", lead: "" }, date).split("\n  Replaced")[0]}\n  Taken back ${date}: ${by.lead}`);
      write(file, text => withoutEntry(text, entry));
    },

    entriesOf,
    titleOf,
    standingOf,
    /** Changes with the file. */
    stampOf(file: string): string {
      return read(file).stamp;
    },

    /** The entry with this id: looked for where the topic is, above it, then anywhere. */
    find(id: string, topic: string): { readonly topic: string; readonly file: string; readonly entry: Entry } | null {
      for (const place of places(topic)) {
        const entry = entriesOf(place.file).find(e => e.id === id);
        if (entry) return { ...place, entry };
      }
      return null;
    },

    /** What the topic's own lists hold. */
    own(topic: string): readonly Entry[] {
      return topicPaths(root, topic).lists.flatMap(entriesOf);
    },

    /** What was decided in any topic, this one and those above it first; also what was turned down, for it may be taken up again. */
    acrossTopics(topic: string): readonly { readonly topic: string; readonly entry: Entry }[] {
      return places(topic).flatMap(p => entriesOf(p.file).filter(e => e.kind !== "other").map(entry => ({ topic: p.topic, entry })));
    },

    /** Takes a recorded decision back: the entry goes, what it replaced returns. */
    undo(id: string) {
      const change = changeAt(id);
      takeBack(change);
      journal.append(change.session, { k: "undone", change: id, at: now().toISOString() });
    },

    /** The person's own wording, and the topic they mean. */
    edit(id: string, words: string, topic: string) {
      const change = changeAt(id);
      const entry = entriesOf(change.file).find(e => e.id === change.entry);
      const said = words.trim() && entry && !entry.row ? respoken(entry.text, words) : words.trim();
      if (!said) throw new Error("The decision is empty: undo it instead");
      const file = topic === change.topic ? change.file : topicPaths(root, topic).decisions;
      if (file === change.file) {
        if (!entry) throw new Error("The entry is not in the file any more");
        write(file, text => withWords(text, change.entry, said));
      } else {
        const taken = readFileSync(change.file, "utf8");
        if (!hasEntry(taken, change.entry)) throw new Error("The entry is not in the file any more");
        // First there, then out of here: a crash in between leaves two, never none.
        write(file, text =>
          withWords(withEntry(text, { decision: leadIn(said), reason: "", date: todayOf(now()), id: change.entry, kind: change.kind }), change.entry, said));
        write(change.file, text => withoutEntry(text, change.entry));
      }
      const text = entriesOf(file).find(e => e.id === change.entry)?.text ?? said;
      // Now in the person's words, not in what the agent gave it as.
      const { session, undone: _undone, decision: _decision, reason: _reason, ...rest } = change;
      append(session, { k: "recorded", ...rest, topic, file, text, at: now().toISOString() });
    },
  };
};
