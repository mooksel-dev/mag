// A small Markdown reader for what agents write (a Result, a message): blocks and inline marks as data, never HTML, so
// nothing an agent writes can run in the page. Covers headings, paragraphs, lists, quotes, code blocks, rules, inline
// code, bold, italics, links and tables; a task list's items (`- [ ] item`) are ticks the reader may toggle in the text.
// A bare web address is a link, and an id a text names (`owner/repo#12`, `repo#12`, `KEY-12`) a ref the page resolves.

export type Inline =
  | { readonly t: "text"; readonly v: string }
  | { readonly t: "code"; readonly v: string }
  | { readonly t: "strong"; readonly c: Inline[] }
  | { readonly t: "em"; readonly c: Inline[] }
  | { readonly t: "link"; readonly href: string; readonly c: Inline[] }
  /** An id the text names, as written (`v`); the page makes it a link when it knows where the id leads. */
  | { readonly t: "ref"; readonly v: string; readonly ref: Ref };

/**
 * An id a text names: a GitHub issue or PR, `owner/repo#12`, or `repo#12` (owner null: the page knows the repo by its
 * name); a Jira issue, `KEY-12` (`project` KEY).
 */
export type Ref = { readonly kind: "github"; readonly owner: string | null; readonly repo: string; readonly n: number } | { readonly kind: "jira"; readonly project: string; readonly key: string };

/** Where the ids of a place lead: a repo's name to its `owner/name` on GitHub, a Jira project's key to its site. */
export type RefSites = {
  readonly repos?: Record<string, string>;
  readonly jira?: Record<string, string>;
};

/** The web address of an id: `owner/repo#N` on GitHub always; `repo#N` and a Jira key only where `sites` knows them. */
export const refHref = (r: Ref, sites: RefSites = {}): string | null => {
  if (r.kind === "jira") {
    const site = sites.jira?.[r.project];
    return site ? `${site.replace(/\/+$/, "")}/browse/${r.key}` : null;
  }
  const full = r.owner ? `${r.owner}/${r.repo}` : sites.repos?.[r.repo.toLowerCase()];
  return full ? `https://github.com/${full}/issues/${r.n}` : null;
};

/** A task item's box: `n` counts the ticks of the whole text from 0, in reading order. */
export type Tick = {
  readonly n: number;
  readonly on: boolean;
};

export type Block =
  | { readonly t: "h"; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly c: Inline[] }
  | { readonly t: "p"; readonly c: Inline[] }
  /**
   * `ticks`: only for a list with task items; per item its tick, null for a plain item. `subs`: only for a list with
   * nested blocks (a list indented under an item); per item what is nested under it, null for none.
   */
  | { readonly t: "list"; readonly ordered: boolean; readonly items: Inline[][]; readonly ticks?: (Tick | null)[]; readonly subs?: (Block[] | null)[] }
  | { readonly t: "quote"; readonly c: Block[] }
  | { readonly t: "code"; readonly lang: string; readonly v: string }
  /** `align`: per column, as its delimiter cell says (`:--`, `:-:`, `--:`); null when it says nothing. */
  | { readonly t: "table"; readonly head: Inline[][]; readonly align: Align[]; readonly rows: Inline[][][] }
  | { readonly t: "hr" };

export type Align = "left" | "center" | "right" | null;

// `_x_` and `__x__` only at word boundaries (as CommonMark), so ERR_PNPM_PEER_DEP keeps its underscores; `*` marks anywhere.
// Then a bare web address; an issue (`owner/repo#12`, `repo#12`), not inside a path; a Jira key (`KEY-12`).
const INLINE
  = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|(?<![\p{L}\p{N}_])__[^_\n]+__(?![\p{L}\p{N}_]))|(\*[^*\s][^*\n]*\*|(?<![\p{L}\p{N}_])_[^_\s][^_\n]*_(?![\p{L}\p{N}_]))|(\[[^\]\n]+\]\([^)\s]+\))|((?<![\w/])https?:\/\/[^\s<>`"]+)|((?<![\w/.#-])(?:[A-Za-z0-9-]+\/)?[\w.-]+#\d+(?![\w-]))|((?<![\w-])[A-Z][A-Z0-9_]{1,9}-\d+(?![\w-]))/u;

/** A bare address without what follows it in the sentence: end punctuation, a closing bracket it does not open. */
const bareUrl = (tok: string): string => {
  let u = tok.replace(/[.,;:!?'"*_]+$/, "");
  while (/[)\]]$/.test(u)) {
    const [open, close] = u.endsWith(")") ? ["(", ")"] : ["[", "]"];
    if (u.split(open).length >= u.split(close).length) break;
    u = u.slice(0, -1).replace(/[.,;:!?'"*_]+$/, "");
  }
  return u;
};

/** `bare`: bare addresses and ids are links (not inside a link's own text). */
export const inline = (src: string, bare = true): Inline[] => {
  const out: Inline[] = [];
  const text = (v: string) => {
    const last = out.at(-1);
    if (last?.t === "text") out[out.length - 1] = { t: "text", v: last.v + v };
    else if (v) out.push({ t: "text", v });
  };
  let s = src;
  while (s) {
    const m = s.match(INLINE);
    if (!m || m.index === undefined) {
      text(s);
      break;
    }
    let tok = m[0];
    if (!bare && (m[5] || m[6] || m[7])) {
      // Inside a link's text an address or an id stays text.
      text(s.slice(0, m.index + tok.length));
      s = s.slice(m.index + tok.length);
      continue;
    }
    text(s.slice(0, m.index));
    if (m[1]) out.push({ t: "code", v: tok.slice(1, -1) });
    else if (m[2]) out.push({ t: "strong", c: inline(tok.slice(2, -2), bare) });
    else if (m[3]) out.push({ t: "em", c: inline(tok.slice(1, -1), bare) });
    else if (m[4]) {
      const [, text, href] = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      out.push({ t: "link", href: href!, c: inline(text!, false) });
    } else if (m[5]) {
      tok = bareUrl(tok);
      out.push({ t: "link", href: tok, c: [{ t: "text", v: tok }] });
    } else if (m[6]) {
      const [, owner, repo, n] = tok.match(/^(?:([^/]+)\/)?(.+)#(\d+)$/)!;
      out.push({ t: "ref", v: tok, ref: { kind: "github", owner: owner ?? null, repo: repo!, n: Number(n) } });
    } else {
      out.push({ t: "ref", v: tok, ref: { kind: "jira", project: tok.slice(0, tok.lastIndexOf("-")), key: tok } });
    }
    s = s.slice(m.index + tok.length);
  }
  return out;
};

/** A table row's cells: split at `|` outside inline code, an escaped one (`\\|`) kept as text; the outer pipes are optional. */
export const tableCells = (line: string): string[] => {
  const cells: string[] = [];
  let cur = "";
  let code = false;
  const s = line.trim();
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "`") {
      code = !code;
      cur += ch;
    } else if (ch === "|" && !code) {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  cells.push(cur.trim());
  if (s.startsWith("|")) cells.shift();
  // The closing pipe leaves an empty cell; an escaped one at the end does not close the row.
  if (/(^|[^\\])\|$/.test(s)) cells.pop();
  return cells;
};

const DELIMITER = /^:?-+:?$/;

/** The columns' alignment when `line` is a table's delimiter row (`|---|:-:|`); null when it is not one. */
export const tableAlign = (line: string): Align[] | null => {
  if (!line.includes("-") || !/^[\s|:-]+$/.test(line)) return null;
  const cells = tableCells(line);
  if (!cells.length || !cells.every(c => DELIMITER.test(c))) return null;
  return cells.map(c => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : null));
};

/** Whether a table starts at `lines[i]`: a header row with a pipe, then a delimiter row of as many columns. */
const tableAt = (lines: string[], i: number): Align[] | null => {
  const head = lines[i];
  const next = lines[i + 1];
  if (head === undefined || next === undefined || !head.includes("|")) return null;
  const align = tableAlign(next);
  return align && tableCells(head).length === align.length ? align : null;
};

const LIST = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;
/** A line's leading whitespace, in characters. */
const indent = (l: string) => l.match(/^\s*/)![0].length;
/** A task item's text: its box, then what it says. */
const TICK = /^\[([ xX])\](?:\s+(.*))?$/;

export const parseMarkdown = (src: string): Block[] => {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  return parseLines(lines, lines.map((_, i) => i), []);
};

/**
 * `at`: each line's number in the whole text (a quote's lines are parsed on their own); `ticks`: the line of each tick
 * found so far, in reading order.
 */
const parseLines = (lines: string[], at: number[], ticks: number[]): Block[] => {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)/);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i++]!);
      i++;
      out.push({ t: "code", lang: fence[2] ?? "", v: body.join("\n") });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      out.push({ t: "h", level: h[1]!.length as 1, c: inline(h[2]!) });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push({ t: "hr" });
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      const from: number[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) {
        from.push(at[i]!);
        body.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      }
      out.push({ t: "quote", c: parseLines(body, from, ticks) });
      continue;
    }
    const align = tableAt(lines, i);
    if (align) {
      const head = tableCells(line).map(c => inline(c));
      const rows: Inline[][][] = [];
      i += 2;
      // Rows go on to a blank line or a line that starts another block; each has as many cells as the header.
      while (i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|\s*```|\s*~~~|\s*>)/.test(lines[i]!)) {
        const cells = tableCells(lines[i++]!);
        rows.push(align.map((_, n) => inline(cells[n] ?? "")));
      }
      out.push({ t: "table", head, align, rows });
      continue;
    }
    const li = line.match(LIST);
    if (li) {
      const ordered = !!li[2];
      const base = indent(line);
      const items: Inline[][] = [];
      const boxes: (Tick | null)[] = [];
      const subs: (Block[] | null)[] = [];
      let cur: string[] = [];
      const close = () => {
        if (cur.length) items.push(inline(cur.join(" ")));
        cur = [];
      };
      while (i < lines.length) {
        const l = lines[i]!;
        const m = l.match(LIST);
        if (m && indent(l) > base && items.length + (cur.length ? 1 : 0) > 0) {
          // A list indented under the item: the lines indented past the item's marker are its own blocks, kept nested.
          close();
          const body: string[] = [];
          const from: number[] = [];
          while (i < lines.length && lines[i]!.trim() && indent(lines[i]!) > base) {
            from.push(at[i]!);
            body.push(lines[i++]!);
          }
          const pad = Math.min(...body.map(indent));
          const nested = parseLines(body.map(b => b.slice(pad)), from, ticks);
          const j = items.length - 1;
          subs[j] = [...(subs[j] ?? []), ...nested];
          continue;
        }
        if (m && !!m[2] === ordered && indent(l) <= base) {
          close();
          const box = m[3]!.match(TICK);
          if (box) {
            boxes.push({ n: ticks.length, on: box[1] !== " " });
            ticks.push(at[i]!);
          } else boxes.push(null);
          subs.push(null);
          cur = [box ? (box[2] ?? "") : m[3]!];
        } else if (!m && l.trim() && /^\s+/.test(l) && cur.length) {
          cur.push(l.trim());
        } else break;
        i++;
      }
      close();
      out.push({ t: "list", ordered, items, ...(boxes.some(Boolean) && { ticks: boxes }), ...(subs.some(Boolean) && { subs }) });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !LIST.test(lines[i]!) && !/^(#{1,6}\s|\s*```|\s*~~~|\s*>)/.test(lines[i]!) && !(para.length && tableAt(lines, i))) para.push(lines[i++]!.trim());
    out.push({ t: "p", c: inline(para.join("\n")) });
  }
  return out;
};

/** Only links the page may open: web and mail. */
export const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href) ? href : null);
