import type { Change, Entry, EntryDiff } from "./decisions.ts";
import type { Given } from "./fit.ts";

// What mag tells a session that is open while the decisions it works by change: only the difference, as facts. The
// chat shows that it was told, read from the transcript.

export const NEWS_MARK = "mag: what holds for this topic changed while this session is open.";

/** What of a text is new, and what of it is gone, by whole lines. */
export type LineDiff = { readonly came: readonly string[]; readonly gone: readonly string[] };

const linesIn = (text: string): readonly string[] => text.split("\n").map(l => l.trim()).filter(Boolean);

export const diffLines = (before: string, after: string): LineDiff => {
  const [old, now] = [linesIn(before), linesIn(after)];
  return { came: now.filter(l => !old.includes(l)), gone: old.filter(l => !now.includes(l)) };
};

/** What changed in one topic of the session's way up. */
export type News = {
  readonly title: string;
  readonly file: string;
  readonly diff: EntryDiff;
  /** The lines of the topic's own words about itself that came and went, when they changed. */
  readonly rules?: LineDiff;
  /** What took the place of an entry that is gone, by its id. */
  readonly by: Readonly<Record<string, string>>;
};

/** One hook's worth, with room for the heading. */
const NEWS_MAX = 8800;
const RULES_MAX = 2500;

const SAYS = "the topic says of itself now";
const SAID = "the topic says no more";

/** The changed lines as far as there is room, and how many are left; those are in the file. */
const fitRules = (rules: LineDiff): { readonly kept: readonly string[]; readonly left: number } => {
  const all = [...rules.came.map(l => `- ${SAYS}: ${l}`), ...rules.gone.map(l => `- ${SAID}: ${l}`)];
  let room = RULES_MAX;
  const kept = all.filter(l => (room -= l.length) >= 0);
  return { kept, left: all.length - kept.length };
};
const ruleLines = (rules: LineDiff): readonly string[] => {
  const { kept, left } = fitRules(rules);
  return left > 0 ? [...kept, `- and ${left} more changed line${left === 1 ? "" : "s"}: read the file`] : kept;
};

const bare = (lead: string): string => lead.replace(/\s+/g, " ").trim();
const full = (e: Entry): string => `${e.text.replace(/\n/g, "\n  ")} ^${e.id}`;
const short = (e: Entry): string => `${e.lead} ^${e.id}`;
const KINDS: Readonly<Partial<Record<Entry["kind"], string>>> = { dropped: "turned down", leaning: "leaning to" };

const headingOf = (e: Entry): string => e.path.join(" › ");
export const isUnderSame = (a: Entry, b: Entry): boolean => headingOf(a) === headingOf(b);
/** Where an entry stands in its file, as a session is told it; "" under no heading. */
export const underHeading = (e: Entry): string => (e.path.length > 0 ? `under "${headingOf(e)}"` : "");
const labelled = (...parts: readonly string[]): string => parts.filter(Boolean).join(", ");

/** Decisions a session does not have whole, for the message that is close to them. */
export const closestLine = (e: Entry): string => {
  const label = labelled(KINDS[e.kind] ?? "", underHeading(e));
  return `- ${label ? `${label}: ` : ""}${full(e)}`;
};
export const closestText = (lines: readonly string[]): string => ["mag: decisions closest to this message, in full:", ...lines].join("\n");

const kindNow = ({ before, after }: Change): string => {
  if (after.kind === "dropped") return "turned down now";
  if (after.kind === "leaning") return "only leaned to now";
  return before.kind === "dropped" ? "holds again" : "now holds";
};

const became = (c: Change): string => {
  const { before, after } = c;
  const isOtherKind = before.kind !== after.kind;
  return labelled(
    isOtherKind ? kindNow(c) : KINDS[after.kind] ?? "",
    bare(before.text) === bare(after.text) ? "" : "reads now",
    isOtherKind || isUnderSame(before, after) ? underHeading(after) : `now ${underHeading(after) || "under no heading"}`,
  );
};

const linesOf = (n: News, words: (e: Entry) => string): readonly string[] => [
  `"${n.title}" (${n.file}):`,
  ...n.diff.added.map(e => `- ${labelled(KINDS[e.kind] ?? "now holds", underHeading(e))}: ${words(e)}`),
  ...n.diff.changed.map(c => `- ${became(c)}: ${words(c.after)}`),
  ...n.diff.gone.map(e => `- no longer holds: ${bare(e.lead)} ^${e.id}${n.by[e.id] ? ` (instead: ^${n.by[e.id]})` : ""}`),
  ...(n.rules ? ruleLines(n.rules) : []),
];

type NewsText = {
  readonly text: string;
  /** How much of the entries stands in it: their leads when all their words are too many. */
  readonly given: Given;
  /** The files of the topics all of whose changed lines stand in it. */
  readonly rulesWhole: ReadonlySet<string>;
};

/** The news as the session gets them; null when there is no room even to say that there are some. */
export const newsText = (news: readonly News[], room: number): NewsText | null => {
  const max = Math.min(NEWS_MAX, room);
  const said = (words: (e: Entry) => string): string =>
    [
      NEWS_MARK,
      ...(words === short ? ["The decisions stand here by their first words, for they are many: all of each is in its file."] : []),
      ...news.flatMap(n => linesOf(n, words)),
      "From here on it stands as said here. What was already done by an old one may need another look.",
    ].join("\n");
  const whole = said(full);
  const rulesWhole = new Set(news.filter(n => n.rules && fitRules(n.rules).left === 0).map(n => n.file));
  if (whole.length <= max) return { text: whole, given: "whole", rulesWhole };
  const leads = said(short);
  if (leads.length <= max) return { text: leads, given: "short", rulesWhole };
  const text = `${NEWS_MARK}\nIt is much. Read again before you go on: ${news.map(n => n.file).join(", ")}`;
  return text.length <= max ? { text, given: "left out", rulesWhole: new Set() } : null;
};

const FIRST_WORDS = 90;
const LABEL = "now holds|holds again|turned down now|turned down|only leaned to now|leaning to|reads now|now under no heading|(?:now )?under \".*?\"|no longer holds";
const TOLD_LINE = new RegExp(`^- ((?:${LABEL})(?:, (?:${LABEL}))*|${SAYS}): (.+)$`, "gm");

/** What a text of news told, in a line for the chat; null when the text is none. */
export const newsNote = (text: string): string | null => {
  if (!text.includes(NEWS_MARK)) return null;
  const lines = [...text.matchAll(TOLD_LINE)].map(([, what = "", words = ""]) => {
    const lead = (/\*\*(.+?)\*\*/.exec(words)?.[1] ?? words.replace(/\s*\^\w{4,}.*$/, "")).trim();
    const line = lead.length > FIRST_WORDS ? `${lead.slice(0, FIRST_WORDS).replace(/\s+\S*$/, "")}…` : lead;
    return { gone: what === "no longer holds", line: what === SAYS ? `description: ${line}` : line };
  });
  // What only moved to another topic is not gone.
  const now = new Set(lines.filter(l => !l.gone).map(l => l.line));
  const told = lines.filter(l => !l.gone || !now.has(l.line)).map(l => (l.gone ? `no longer: ${l.line}` : l.line));
  return `Was told what changed${told.length > 0 ? `: ${told.slice(0, 3).join(" · ")}${told.length > 3 ? ` · and ${told.length - 3} more` : ""}` : ""}`;
};
