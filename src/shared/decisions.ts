// A file of decisions, read and changed without converting it. It may be mag's own (written below), one a person wrote
// by hand, or a project's docs/decisions.md with sections, tables and prose. An entry is a top-level list item, a table
// row or a line that starts with a date. Everything mag does not write itself stays letter for letter as it was.

/** force: decided. dropped: turned down. leaning: the person tends to it and has not settled it. other: advice, numbers, open questions. */
export type EntryKind = "force" | "dropped" | "leaning" | "other";

export type Entry = {
  /** "k3fa" when the entry carries ^k3fa; "h1a2b3" made from its words when it does not. */
  readonly id: string;
  /** What is decided, in one line without markdown. */
  readonly lead: string;
  /** The whole entry as markdown, without its bullet and its id. */
  readonly text: string;
  /** YYYY-MM-DD; "" when the entry names no date. */
  readonly date: string;
  /** The headings it stands under, without the file's title. */
  readonly path: readonly string[];
  readonly kind: EntryKind;
  /** Whose it is, when its brackets say so: "Claude", or a name in a list of several people. The person's own say nothing. */
  readonly by: string;
  readonly row: boolean;
  /** Its lines in the file: from the first, up to and without the last. */
  readonly from: number;
  readonly to: number;
};

export type NewEntry = {
  readonly decision: string;
  readonly reason: string;
  /** YYYY-MM-DD */
  readonly date: string;
  readonly id: string;
  readonly kind: "force" | "dropped" | "leaning";
  readonly by?: string;
  /** The heading to put it under, when the file has one like it. */
  readonly section?: string;
  /** An entry of the file it takes the place of, or belongs beside. */
  readonly near?: string;
};

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const RULE_ROW = /^\|[\s:|-]+\|?\s*$/;
const ISO_FIRST = /^\**(\d{4}-\d{2}-\d{2})\**(\s*[:—–-]\s*|\s+|$)/;
const ISO = /\b(\d{4}-\d{2}-\d{2})\b/g;
const DAY_MONTH = /(?<![\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?![\d.]*\d)/g;
const OWN_ID = /\s\^([a-z0-9]{4})\s*$/;
const LEAD_MAX = 180;

// From the start of a word: "reject" is not in "project", nor "history" in "prehistory".
const DROPPED = /(?<!\p{L})(?:відкин|відхил|не робимо|reject|dropped|declin|discard|ruled out|turned down|not doing|отклон|отказ)/iu;
const LEANING = /(?<!\p{L})(?:схиля|leaning|tends? to|склоня)/iu;
const OTHER = /(?<!\p{L})(?:порад|пропоз|питанн|числа|цифр|історі|замінен|advice|advis|suggest|propos|recommend|question|numbers|figures|history|superseded|replaced|совет|предлож|вопрос|истори)/iu;

/** The words of a line of markdown. */
export const plain = (text: string): string =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();

const hash = (text: string): string => {
  let h = 0x811c9dc5;
  for (const c of text) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return h.toString(36).padStart(5, "0").slice(-5);
};

/** An id for an entry that carries none: it stays while the entry's words do. */
const wordsId = (text: string): string => `h${hash(text.replace(/\s+/g, " ").trim())}`;

const kindOf = (path: readonly string[], text: string): EntryKind => {
  for (const heading of [...path].reverse()) {
    if (DROPPED.test(heading)) return "dropped";
    if (LEANING.test(heading)) return "leaning";
    if (OTHER.test(heading)) return "other";
  }
  const brackets = [...text.matchAll(/\(([^()]{0,40})\)/g)].at(-1)?.[1] ?? "";
  return LEANING.test(brackets) ? "leaning" : "force";
};

/** The name beside an entry's date: "(Claude, 2026-12-24)", "(leaning, Olena, 24.12)"; in a table, the cell with it. */
const byOf = (text: string): string => {
  const marked = [...text.matchAll(/\(([^()]{0,60})\)|(?:^| · )([^·()]{1,40}, \d{1,2}\.\d{1,2}(?:\.\d{4})?)(?= · |$)/g)]
    .map(m => m[1] ?? m[2] ?? "")
    .filter(part => /\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}/.test(part))
    .at(-1);
  const names = (marked ?? "").split(",").map(p => p.trim()).filter(p => /^\p{Lu}[\p{L}.'’ -]{1,40}$/u.test(p) && !LEANING.test(p));
  return names.length === 1 ? names[0] ?? "" : "";
};

/** "21.12" as a date: of this year, or of the last one when this year's is still to come. */
const dayMonth = (day: string, month: string, year: string | undefined, today: string): string => {
  const d = Number(day);
  const m = Number(month);
  if (d < 1 || d > 31 || m < 1 || m > 12) return "";
  const tail = `-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (year) return `${year}${tail}`;
  const now = Number(today.slice(0, 4));
  return `${now}${tail}` > today ? `${now - 1}${tail}` : `${now}${tail}`;
};

const dateOf = (text: string, today: string): string => {
  const first = ISO_FIRST.exec(text)?.[1];
  if (first) return first;
  const brackets = [...text.matchAll(/\(([^()]*)\)/g)].map(m => m[1] ?? "").reverse();
  for (const part of [...brackets, text.split("·").at(-1) ?? ""]) {
    const iso = [...part.matchAll(ISO)].at(-1)?.[1];
    if (iso) return iso;
    const dm = [...part.matchAll(DAY_MONTH)].at(-1);
    const date = dm ? dayMonth(dm[1] ?? "", dm[2] ?? "", dm[3], today) : "";
    if (date) return date;
  }
  return [...text.matchAll(ISO)].at(-1)?.[1] ?? "";
};

const cutLead = (text: string): string => {
  if (text.length <= LEAD_MAX) return text;
  const room = text.slice(0, LEAD_MAX);
  return `${room.slice(0, Math.max(room.lastIndexOf(" "), LEAD_MAX / 2)).trimEnd()}…`;
};

/** Up to the end of its first sentence: a full stop after "e.g." or "вул.", or before a small letter, ends none. */
const firstSentence = (text: string): string => {
  for (const m of text.matchAll(/[.!?…]+["”»')\]]*\s+/g)) {
    const end = (m.index ?? 0) + m[0].trimEnd().length;
    const word = /(\S*)$/.exec(text.slice(0, m.index))?.[1] ?? "";
    const isShort = m[0].startsWith(".") && (/^\p{L}$/u.test(word) || /\.\p{L}+$/u.test(word) || SHORT.test(word));
    if (!isShort && !/^\p{Ll}/u.test(text.slice((m.index ?? 0) + m[0].length))) return text.slice(0, end);
  }
  return text;
};
const SHORT = /^["“«(]?(?:e\.g|i\.e|etc|vs|cf|approx|no|напр|вул|просп|буд|кв|ст|стор|див|тис|млн|млрд|грн|хв|год|сек|р|т|ін|др|пр)$/iu;

const leadOf = (text: string): string => {
  const said = (text.split("\n")[0] ?? "").replace(ISO_FIRST, "");
  const bold = /^\*\*(.+?)\*\*/.exec(said)?.[1];
  return cutLead(plain(bold ?? firstSentence(said)));
};

/** What an entry says past its date and its lead; all of it, when the lead is not simply how it begins. */
export const pastLead = ({ text, lead }: Pick<Entry, "text" | "lead">): string => {
  const said = text.replace(ISO_FIRST, "");
  const bold = /^\*\*(.+?)\*\*/.exec(said);
  if (bold && plain(bold[1] ?? "") === lead) return said.slice(bold[0].length).trim();
  return said.startsWith(lead) ? said.slice(lead.length).trim() : said;
};

const cellsOf = (line: string): readonly string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map(c => c.trim());

export const todayOf = (at: Date = new Date()): string =>
  [at.getFullYear(), String(at.getMonth() + 1).padStart(2, "0"), String(at.getDate()).padStart(2, "0")].join("-");

type Found = {
  readonly lines: string[];
  readonly row: boolean;
  readonly path: readonly string[];
  readonly from: number;
  // eslint-disable-next-line no-restricted-syntax -- an entry grows line by line while the file is read
  to: number;
};

/** The entries of a file, in its order. */
export const readEntries = (source: string, today: string = todayOf()): readonly Entry[] => {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const found: Found[] = [];
  let path: readonly string[] = [];
  let open: (typeof found)[number] | null = null;
  let fence = false;
  let table: "none" | "head" | "body" = "none";
  let blank = false;

  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      if (open && /^\s/.test(line)) {
        open.lines.push(line);
        open.to = i + 1;
      } else if (fence) open = null;
      return;
    }
    if (fence) {
      if (open) {
        open.lines.push(line);
        open.to = i + 1;
      }
      return;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const depth = heading[1]?.length ?? 1;
      const kept = [...path];
      kept.length = depth - 1;
      path = [...Array.from({ length: depth - 1 }, (_, n) => kept[n] ?? ""), heading[2] ?? ""];
      open = null;
      table = "none";
      blank = false;
      return;
    }
    if (line.trim() === "") {
      blank = true;
      table = "none";
      return;
    }
    if (line.startsWith("|")) {
      open = null;
      if (table === "none") table = "head";
      else if (RULE_ROW.test(line)) table = "body";
      else if (table === "body") found.push({ lines: [line], row: true, path, from: i, to: i + 1 });
      blank = false;
      return;
    }
    table = "none";
    const item = ITEM.exec(line);
    if (item || ISO_FIRST.test(line)) {
      open = { lines: [item ? item[1] ?? "" : line], row: false, path, from: i, to: i + 1 };
      found.push(open);
    } else if (open && (/^\s/.test(line) || (!blank && !/^[>#<]/.test(line)))) {
      open.lines.push(line);
      open.to = i + 1;
    } else open = null;
    blank = false;
  });

  const seen = new Set<string>();
  // A file with one "# Decisions" at its top has it as a title: it tells nothing about an entry.
  return found
    .map((f): Entry | null => {
      const row = f.row ? cellsOf(f.lines[0] ?? "") : null;
      const body = row ? [row.join(" · ")] : f.lines;
      const at = [0, body.length - 1].find(n => OWN_ID.test(` ${body[n] ?? ""}`));
      const own = at === undefined ? undefined : OWN_ID.exec(` ${body[at]}`)?.[1];
      const text = body.map((l, n) => (n === at ? ` ${l}`.replace(OWN_ID, "").trim() : l)).join("\n").trim();
      if (!text.replace(/[·\s]/g, "")) return null;
      const base = own && !seen.has(own) ? own : wordsId(text);
      const id = seen.has(base) ? wordsId(`${text}#${f.from}`) : base;
      seen.add(id);
      const headings = f.path.slice(1).filter(Boolean);
      return {
        id,
        lead: row ? cutLead(plain((row[0] ?? "").replace(OWN_ID, ""))) : leadOf(text),
        text,
        date: dateOf(text, today),
        path: headings,
        kind: kindOf(f.path.filter((h, n) => n > 0 || !/^(decisions?|рішення|решения)\b/iu.test(h)), text),
        by: byOf(text),
        row: f.row,
        from: f.from,
        to: f.to,
      };
    })
    .filter((e): e is Entry => e !== null);
};

const wordSet = (text: string): ReadonlySet<string> =>
  new Set((text.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]{3,}/gu) ?? []).map(w => w.slice(0, 5)));

/** How many of the shorter text's words the longer one has too, 0 to 1. It orders lists and finds an edited entry; it judges nothing. */
export const alike = (a: string, b: string): number => {
  const one = wordSet(a);
  const two = wordSet(b);
  if (one.size === 0 || two.size === 0) return 0;
  return [...one].filter(w => two.has(w)).length / Math.min(one.size, two.size);
};

/**
 * The texts closest to one, by the words they share: one that few of them have counts for much, one that all have for
 * nothing. It only puts them in order.
 */
export const closestTo = <T>(text: string, all: readonly T[], textOf: (item: T) => string): readonly T[] => {
  const sets = all.map(item => ({ item, words: wordSet(textOf(item)) }));
  const held = new Map<string, number>();
  for (const { words } of sets) for (const w of words) held.set(w, (held.get(w) ?? 0) + 1);
  const weight = (w: string): number => Math.max(0, Math.log((all.length + 1) / ((held.get(w) ?? 0) + 0.5)));
  const sum = (words: readonly string[]): number => words.reduce((n, w) => n + weight(w), 0);
  const own = wordSet(text);
  return sets
    .map(({ item, words }) => ({ item, score: sum([...own].filter(w => words.has(w))) / Math.sqrt(sum([...words]) || 1) }))
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
};

const CYRILLIC = /[а-яіїєґё]/gi;
const isCyrillic = (text: string): boolean => (text.match(CYRILLIC) ?? []).length > (text.match(/[a-z]/gi) ?? []).length;

const WORDS = {
  en: { dropped: "Dropped", leaning: "leaning", owner: "owner" },
  uk: { dropped: "Відкинуто", leaning: "схиляється", owner: "власник" },
} as const;

/** With a full stop, when nothing else ends it. */
export const ended = (text: string): string => (text === "" || /[.!?…:»”"')\]]$/.test(text) ? text : `${text}.`);
const sentence = (text: string): string => ended(text.replace(/\s+/g, " ").trim());

const shortDate = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** How the file writes its dates, for a new entry to read like the ones around it. */
type DateStyle = { readonly first: boolean; readonly dash: string; readonly short: boolean };

const styleOf = (entries: readonly Entry[]): DateStyle => {
  const dated = entries.filter(e => e.date && !e.row);
  const first = dated.filter(e => ISO_FIRST.test(e.text));
  if (first.length > dated.length / 2) {
    const dash = first.filter(e => /[—–:-]/.test(ISO_FIRST.exec(e.text)?.[2] ?? "")).length > first.length / 2;
    return { first: true, dash: dash ? ` ${(ISO_FIRST.exec(first.at(-1)?.text ?? "")?.[2] ?? "—").trim() || "—"} ` : " ", short: false };
  }
  const iso = dated.filter(e => /\d{4}-\d{2}-\d{2}/.test(e.text)).length;
  return { first: false, dash: " ", short: dated.length > 0 && iso * 2 < dated.length };
};

/** The entry's text as it goes into the file, without its bullet and its id. */
export const entryText = (rec: Omit<NewEntry, "id">, style: DateStyle = { first: false, dash: " ", short: false }, cyrillic = false): string => {
  const lead = sentence(rec.decision.replace(/\*\*/g, ""));
  const reason = sentence(rec.reason);
  const date = style.short ? shortDate(rec.date) : rec.date;
  const marks = [rec.kind === "leaning" ? WORDS[cyrillic ? "uk" : "en"].leaning : "", rec.by ?? "", style.first ? "" : date].filter(Boolean).join(", ");
  const said = [`**${lead}**`, reason, marks && `(${marks})`].filter(Boolean).join(" ");
  return style.first ? `${rec.date}${style.dash}${said}` : said;
};

/** An entry's words between its marks: the date before them, or the brackets with a date after them. */
const MARKED = /^(\**\d{4}-\d{2}-\d{2}\**(?:\s*[:—–-]\s*|\s+))?([\s\S]*?)(\s*\([^()]{0,40}\d{1,2}[.-]\d{1,2}[^()]{0,20}\))?$/;

/** The entry as a person would say it: without its date and the bold of its first words. */
export const spoken = (text: string): string => (MARKED.exec(text)?.[2] ?? text).replace(/\*\*/g, "").trim();

/** The entry's text with other words in it, and its marks kept. */
export const respoken = (text: string, words: string): string => {
  const [, before = "", middle = "", after = ""] = MARKED.exec(text) ?? [];
  const said = words.trim();
  const first = firstSentence(said);
  const bold = middle.startsWith("**") && !said.includes("**") && !first.includes("\n");
  return `${before}${bold ? `**${first}**${said.slice(first.length)}` : said}${MARKED.exec(said)?.[3] ? "" : after}`;
};

type Section = { readonly heading: number; readonly end: number; readonly title: string; readonly depth: number; readonly top: string; readonly path: readonly string[]; readonly kind: EntryKind; readonly entries: readonly Entry[] };

const sectionsOf = (lines: readonly string[], entries: readonly Entry[]): readonly Section[] => {
  let fence = false;
  const heads = lines.flatMap((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = fence ? null : HEADING.exec(line);
    return m ? [{ at: i, depth: m[1]?.length ?? 1, title: m[2] ?? "" }] : [];
  });
  const path: string[] = [];
  return [{ at: -1, depth: 0, title: "" }, ...heads].map((h, n, all) => {
    path.length = Math.max(0, h.depth - 1);
    if (h.depth > 0) path[h.depth - 1] = h.title;
    const end = all[n + 1]?.at ?? lines.length;
    const kind = kindOf(path.filter((p, i) => p && (i > 0 || !/^(decisions?|рішення|решения)\b/iu.test(p))), "");
    const own = Array.from(path, p => p ?? "").slice(1).filter(Boolean);
    return { heading: h.at, end, title: h.title, depth: h.depth, top: path[0] ?? "", path: own, kind, entries: entries.filter(e => e.from > h.at && e.from < end) };
  });
};

const FRESH = ["# Decisions", ""];

/** What stands under no heading but the file's title: where an entry goes when no other place is its. */
const topOf = (sections: readonly Section[]): Section | undefined => sections.filter(s => s.depth === 1).at(-1) ?? sections.find(s => s.depth === 0);

/** A table row for the entry, by what the table's columns are called. */
const rowText = (head: readonly string[], rec: NewEntry, cyrillic: boolean): string => {
  const who = `${rec.by || WORDS[cyrillic ? "uk" : "en"].owner}, ${shortDate(rec.date)}`;
  const safe = (t: string) => t.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
  const known = head.map((h, i) => {
    if (i === 0) return safe(rec.decision.replace(/[.]$/, ""));
    if (/who|хто|кто/i.test(h)) return who;
    if (/when|date|коли|дата|когда/i.test(h)) return rec.date;
    return null;
  });
  const free = known.indexOf(null);
  const cells = known.map((c, i) => (c === null ? (i === free ? safe(rec.reason) : "") : c));
  return `| ${cells.map((c, i) => (i === cells.length - 1 ? `${c} ^${rec.id}`.trim() : c)).join(" | ")} |`;
};

const lastText = (lines: readonly string[], from: number, end: number): number => {
  for (let i = end - 1; i >= from; i--) if ((lines[i] ?? "").trim() !== "") return i;
  return from - 1;
};

/** The file with the entry in it: beside the one it replaces, under the heading named, or where the closest ones stand. */
export const withEntry = (source: string, rec: NewEntry): string => {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const text = source.replace(/\r\n/g, "\n");
  const entries = readEntries(text, rec.date);
  const lines = text.trim() === "" ? [...FRESH] : text.replace(/\n+$/, "").split("\n");
  const cyrillic = isCyrillic(entries.length > 0 ? entries.map(e => e.text).join(" ") : `${rec.decision} ${rec.reason}`);
  const style = styleOf(entries);
  const bullet = `- ${entryText(rec, style, cyrillic)} ^${rec.id}`;
  const put = (at: number, ...added: readonly string[]): string =>
    `${[...lines.slice(0, at), ...added, ...lines.slice(at)].join("\n").replace(/\n*$/, "")}\n`.replace(/\n/g, eol);

  const sections = sectionsOf(lines, entries);
  const wanted: EntryKind = rec.kind === "dropped" ? "dropped" : "force";
  const fits = sections.filter(s => s.kind === wanted);
  const near = rec.near ? entries.find(e => e.id === rec.near) : undefined;
  const named = rec.section
    ? fits.find(s => s.title.toLowerCase() === rec.section?.toLowerCase()) ?? fits.find(s => s.title !== "" && alike(s.title, rec.section ?? "") >= 0.6)
    : undefined;
  const closest = fits
    .flatMap(s => s.entries.map(e => ({ s, score: alike(e.text, `${rec.decision} ${rec.reason}`) })))
    .sort((a, b) => b.score - a.score)[0];
  const holding = fits.filter(s => s.entries.length > 0);

  if (near && !near.row && near.kind !== "dropped" && wanted === "force") return put(near.to, bullet);
  const section = named ?? (closest && closest.score > 0 ? closest.s : undefined) ?? holding.at(-1) ?? fits.filter(s => s.depth > 1).at(-1) ?? (wanted === "force" ? topOf(fits) : undefined);
  if (wanted === "dropped" && !section) {
    return put(lines.length, ...(lines.at(-1)?.trim() ? [""] : []), `## ${WORDS[cyrillic && /[а-яіїєґ]/i.test(sections.map(s => s.title).join("")) ? "uk" : "en"].dropped}`, "", bullet);
  }
  const into = section;
  if (!into) return put(lines.length, ...(lines.at(-1)?.trim() && !ITEM.test(lines.at(-1) ?? "") ? [""] : []), bullet);
  const last = into.entries.at(-1);
  if (last?.row) {
    const top = lines.slice(0, last.from).reduce((at, l, i) => (RULE_ROW.test(l) ? i : at), -1);
    return put(last.to, rowText(cellsOf(lines[top - 1] ?? ""), rec, cyrillic));
  }
  const first = into.entries[0];
  // A file kept with the newest on top goes on so.
  if (first && last && first.date > last.date && last.date) return put(first.from, bullet);
  if (last) return put(last.to, bullet);
  const after = lastText(lines, into.heading + 1, into.end);
  if (after < 0) return put(0, bullet, "");
  return after <= into.heading ? put(into.heading + 1, "", bullet) : put(after + 1, "", bullet);
};

const titlesOf = (sections: readonly Section[]): readonly Section[] => sections.filter(s => s.depth === 1);

/** The first level heading an entry goes back under, "" for above all of them; null when that section is gone. */
const topFor = (sections: readonly Section[], taken: Taken): string | null => {
  const titles = titlesOf(sections);
  const [first] = titles;
  // Nothing but the title came above it since, unless what came says that the rest was turned down.
  if (!taken.top) return first && first.kind !== "dropped" && (taken.top === undefined || first.heading === 0) ? first.title : "";
  if (titles.some(s => s.title === taken.top)) return taken.top;
  if (taken.split) return null;
  // The file's title was only put in other words.
  return first && first.kind !== "dropped" ? first.title : null;
};

/** A row of a table as an item of a list, for where the table is gone. */
export const asItem = (raw: string): string =>
  raw.startsWith("|") ? `- ${raw.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim()).join(" · ")}` : raw;

/** Where an entry stood, to put it back: its lines, its headings, and the entry before it. */
export type Taken = {
  readonly id: string;
  readonly lead: string;
  readonly raw: string;
  readonly path: readonly string[];
  readonly after: string;
  /** The first level heading it stood under, and whether the file had several: there they are sections, not its title. */
  readonly top?: string;
  readonly split?: true;
};

export const takenFrom = (source: string, id: string): Taken | null => {
  const text = source.replace(/\r\n/g, "\n");
  const entries = readEntries(text);
  const at = entries.findIndex(e => e.id === id);
  const entry = entries[at];
  if (!entry) return null;
  const before = entries[at - 1];
  const lines = text.split("\n");
  const sections = sectionsOf(lines, entries);
  const topAt = (e: Entry): string => sections.filter(s => s.heading < e.from).at(-1)?.top ?? "";
  const isSplit = titlesOf(sections).length > 1;
  return {
    id,
    lead: entry.lead,
    raw: lines.slice(entry.from, entry.to).join("\n"),
    path: entry.path,
    after: before && before.path.join("/") === entry.path.join("/") && topAt(before) === topAt(entry) ? before.id : "",
    top: topAt(entry),
    ...(isSplit && { split: true as const }),
  };
};

/** The file without the entry. */
export const withoutEntry = (source: string, id: string): string => {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const text = source.replace(/\r\n/g, "\n");
  const entry = readEntries(text).find(e => e.id === id);
  if (!entry) return source;
  const lines = text.split("\n");
  const loose = (lines[entry.from - 1] ?? "").trim() === "" && entry.to < lines.length - 1 && (lines[entry.to] ?? "").trim() === "";
  return [...lines.slice(0, entry.from), ...lines.slice(entry.to + (loose ? 1 : 0))].join("\n").replace(/\n/g, eol);
};

/** An entry whose section is gone too comes back with its headings: under another one it would say something else. */
const underHeadings = (lines: readonly string[], sections: readonly Section[], taken: Taken, top: string | null): string => {
  const isUnderTop = (s: Section): boolean => s.top === top;
  const known = taken.path.map((_, n) => taken.path.slice(0, taken.path.length - 1 - n)).find(path => path.length > 0 && sections.some(s => isSection(s, path) && isUnderTop(s))) ?? [];
  const parent = sections.find(s => isUnderTop(s) && (known.length > 0 ? isSection(s, known) : s.depth <= 1));
  // Below the parent, before what comes next to it; else at the end.
  const next = parent && sections.find(s => s.heading > parent.heading && s.depth <= Math.max(1, parent.depth));
  const at = next?.heading ?? lines.length;
  const missing = [
    ...(top === null && taken.top ? [{ depth: 1, title: taken.top }] : []),
    ...taken.path.slice(known.length).map((title, n) => ({ depth: Math.max(1, parent?.depth ?? 1) + 1 + n, title })),
  ];
  const heads = missing.flatMap(({ depth, title }) => [`${"#".repeat(depth)} ${title}`, ""]);
  const above = lines.slice(0, at);
  return [...above, ...(above.at(-1)?.trim() ? [""] : []), ...heads, ...asItem(taken.raw).split("\n"), ...(next ? [""] : []), ...lines.slice(at)].join("\n").replace(/\n+$/, "");
};

const isSection = (s: Section, path: readonly string[]): boolean => (path.length > 0 ? s.depth > 1 : s.depth <= 1) && s.path.join("/") === path.join("/");

/** The file with an entry back where it was taken from, or at the end of its section when its neighbour is gone. */
export const withTaken = (source: string, taken: Taken): string => {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const text = source.replace(/\r\n/g, "\n");
  const entries = readEntries(text);
  const lines = text.replace(/\n+$/, "").split("\n");
  const sections = sectionsOf(lines, entries);
  const top = topFor(sections, taken);
  const same = sections.filter(s => isSection(s, taken.path) && s.top === top);
  const home = same[0];
  if (!home) return `${underHeadings(lines, sections, taken, top)}\n`.replace(/\n/g, eol);
  // The last of its section left an empty heading behind.
  const bare = Math.max(lastText(lines, home.heading + 1, home.end), home.heading) + 1;
  const inside = same.flatMap(s => s.entries);
  const isRow = taken.raw.startsWith("|") && (inside.some(e => e.row) || RULE_ROW.test(lines[bare - 1] ?? ""));
  const raw = isRow ? taken.raw : asItem(taken.raw);
  const mates = inside.filter(e => e.row === isRow);
  const neighbour = taken.after ? mates.find(e => e.id === taken.after) : undefined;
  const at = neighbour ? neighbour.to : taken.after === "" && mates[0] ? mates[0].from : (mates.at(-1)?.to ?? bare);
  const gap = mates.length === 0 && !isRow && (lines[at - 1] ?? "").trim() !== "" ? [""] : [];
  const below = HEADING.test(lines[at] ?? "") ? [""] : [];
  return `${[...lines.slice(0, at), ...gap, ...raw.split("\n"), ...below, ...lines.slice(at)].join("\n").replace(/\n+$/, "")}\n`.replace(/\n/g, eol);
};

/** The file with the lines of an entry changed for those it had elsewhere (another version of the file). */
export const withEntryAs = (source: string, id: string, as: Taken | null): string => {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const text = source.replace(/\r\n/g, "\n");
  const entry = readEntries(text).find(e => e.id === id);
  if (!entry || !as) return source;
  const lines = text.split("\n");
  return [...lines.slice(0, entry.from), ...as.raw.split("\n"), ...lines.slice(entry.to)].join("\n").replace(/\n/g, eol);
};

/** The file with other words in an entry, which keeps its place and its id. `given`: the id for one that carries none. */
export const withWords = (source: string, id: string, words: string, given = ""): string => {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const text = source.replace(/\r\n/g, "\n");
  const entry = readEntries(text).find(e => e.id === id);
  const said = words.replace(/\r\n/g, "\n").trim();
  if (!entry || !said) return source;
  const lines = text.split("\n");
  const own = OWN_ID.test(lines.slice(entry.from, entry.to).find(l => OWN_ID.test(l.replace(/\s*\|\s*$/, "")))?.replace(/\s*\|\s*$/, "") ?? "");
  const mark = own ? ` ^${id}` : given && ` ^${given}`;
  if (entry.row) {
    const cells = said.split("·").map(c => c.trim().replace(/\|/g, "\\|"));
    const row = `| ${cells.map((c, i) => (i === cells.length - 1 ? `${c}${mark}` : c)).join(" | ")} |`;
    return [...lines.slice(0, entry.from), row, ...lines.slice(entry.to)].join("\n").replace(/\n/g, eol);
  }
  const marker = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/.exec(lines[entry.from] ?? "")?.[0] ?? "";
  const [head = "", ...rest] = said.split("\n");
  const next = [`${marker}${head.trim()}${mark}`, ...rest.map(l => (l.trim() === "" || /^\s/.test(l) ? l : `  ${l}`))];
  return [...lines.slice(0, entry.from), ...next, ...lines.slice(entry.to)].join("\n").replace(/\n/g, eol);
};

/** `alike`: nothing but their words says that the two are one entry, so they may be two after all. */
export type Change = { readonly before: Entry; readonly after: Entry; readonly alike?: true };
export type EntryDiff = { readonly added: readonly Entry[]; readonly gone: readonly Entry[]; readonly changed: readonly Change[] };

/** The same words, of the same kind. */
export const saysTheSame = (a: Entry, b: Entry): boolean => a.text.replace(/\s+/g, " ") === b.text.replace(/\s+/g, " ") && a.kind === b.kind;

/** Written with an id of its own, not one made from its words. */
export const isMarked = (e: Entry): boolean => e.id !== wordsId(e.text) && e.id !== wordsId(`${e.text}#${e.from}`);
/** Two with ids of their own are two, however much their words are alike. */
const mayBe = (a: Entry, b: Entry): boolean => !(isMarked(a) && isMarked(b));

/** What became of the entries: matched by id, else by the same words, else by the same lead, else by most of the words. */
export const diffEntries = (before: readonly Entry[], after: readonly Entry[], isSame = saysTheSame): EntryDiff => {
  const left = new Set(after);
  const changed: Change[] = [];
  const take = (e: Entry, f: Entry, byWords = false) => {
    left.delete(f);
    if (!isSame(e, f)) changed.push({ before: e, after: f, ...(byWords && { alike: true as const }) });
  };
  const rest = before.filter((e) => {
    const same = [...left].find(f => f.id === e.id) ?? [...left].find(f => mayBe(e, f) && f.text === e.text) ?? [...left].find(f => mayBe(e, f) && f.lead === e.lead);
    if (same) take(e, same);
    return !same;
  });
  const gone = rest.filter((e) => {
    const best = [...left].filter(f => mayBe(e, f)).map(f => ({ f, score: alike(e.text, f.text) })).sort((a, b) => b.score - a.score)[0];
    if (!best || best.score < 0.6) return true;
    take(e, best.f, true);
    return false;
  });
  return { added: [...left], gone, changed };
};

/** The file with an id shown at every entry, for a model to name them by. The file itself is not changed. */
export const withIds = (source: string): string => {
  const text = source.replace(/\r\n/g, "\n").trimEnd();
  const lines = text.split("\n");
  const marks = new Map(readEntries(text).map(e => [e.from, e.id]));
  return lines
    .map((line, i) => {
      const id = marks.get(i);
      return id && !line.includes(`^${id}`) ? `${line} ^${id}` : line;
    })
    .join("\n");
};
