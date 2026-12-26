import assert from "node:assert/strict";
import { test } from "node:test";
import { inline, parseMarkdown, refHref, safeHref, tableAlign, tableCells } from "./markdown.ts";

test("blocks: headings, paragraphs, lists, quotes, code and rules", () => {
  const b = parseMarkdown("# Findings\n\nOne line\nnext line\n\n- a\n- b\n  more\n\n1. x\n2. y\n\n> quoted\n\n```ts\nconst a = 1\n```\n---");
  assert.deepEqual(
    b.map(x => x.t),
    ["h", "p", "list", "list", "quote", "code", "hr"],
  );
  assert.deepEqual(b[2], { t: "list", ordered: false, items: [[{ t: "text", v: "a" }], [{ t: "text", v: "b more" }]] });
  assert.equal((b[3] as { readonly ordered: boolean }).ordered, true);
  assert.deepEqual(b[5], { t: "code", lang: "ts", v: "const a = 1" });
});

test("inline marks", () => {
  assert.deepEqual(inline("a `b` **c** *d* [e](https://x.y)"), [
    { t: "text", v: "a " },
    { t: "code", v: "b" },
    { t: "text", v: " " },
    { t: "strong", c: [{ t: "text", v: "c" }] },
    { t: "text", v: " " },
    { t: "em", c: [{ t: "text", v: "d" }] },
    { t: "text", v: " " },
    { t: "link", href: "https://x.y", c: [{ t: "text", v: "e" }] },
  ]);
});

test("underscores mark emphasis only at word boundaries", () => {
  assert.deepEqual(inline("ERR_PNPM_PEER_DEP_ISSUES snake_case_name"), [{ t: "text", v: "ERR_PNPM_PEER_DEP_ISSUES snake_case_name" }]);
  assert.deepEqual(inline("a _b_ and __c__."), [
    { t: "text", v: "a " },
    { t: "em", c: [{ t: "text", v: "b" }] },
    { t: "text", v: " and " },
    { t: "strong", c: [{ t: "text", v: "c" }] },
    { t: "text", v: "." },
  ]);
  assert.deepEqual(inline("x_y_ _z_w"), [{ t: "text", v: "x_y_ _z_w" }]);
});

test("HTML stays text and only web and mail links open", () => {
  assert.deepEqual(parseMarkdown("<img src=x onerror=alert(1)>"), [{ t: "p", c: [{ t: "text", v: "<img src=x onerror=alert(1)>" }] }]);
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("https://github.com"), "https://github.com");
});

test("an unclosed code fence takes the rest", () => {
  assert.deepEqual(parseMarkdown("```\nx"), [{ t: "code", lang: "", v: "x" }]);
});

test("task items are ticks, numbered through the whole text; a plain list has none", () => {
  const src = "Pick:\n\n- [x] one — reason\n- [ ] two\n- plain\n\n```\n- [ ] in code\n```\n\n> - [ ] quoted\n\n1. [X] numbered";
  const b = parseMarkdown(src);
  assert.deepEqual(b[1], {
    t: "list",
    ordered: false,
    items: [[{ t: "text", v: "one — reason" }], [{ t: "text", v: "two" }], [{ t: "text", v: "plain" }]],
    ticks: [{ n: 0, on: true }, { n: 1, on: false }, null],
  });
  assert.equal(b[2]!.t, "code");
  assert.deepEqual((b[3] as { readonly c: unknown[] }).c[0], { t: "list", ordered: false, items: [[{ t: "text", v: "quoted" }]], ticks: [{ n: 2, on: false }] });
  assert.deepEqual((b[4] as { readonly ticks: unknown }).ticks, [{ n: 3, on: true }]);
  assert.equal("ticks" in parseMarkdown("- a\n- b")[0]!, false);
});

test("a table: header, alignment, rows; pipes in code and escaped ones stay in their cell", () => {
  const b = parseMarkdown("Before\n| Name | Cost | Note |\n|:--|--:|:-:|\n| `a|b` | 1 | x \\| y |\n| short |\nAfter the table\n\nNext");
  assert.deepEqual(b.map(x => x.t), ["p", "table", "p"]);
  const t = b[1] as Extract<(typeof b)[number], { readonly t: "table" }>;
  assert.deepEqual(t.align, ["left", "right", "center"]);
  assert.deepEqual(t.head, [[{ t: "text", v: "Name" }], [{ t: "text", v: "Cost" }], [{ t: "text", v: "Note" }]]);
  assert.deepEqual(t.rows[0], [[{ t: "code", v: "a|b" }], [{ t: "text", v: "1" }], [{ t: "text", v: "x | y" }]]);
  // A short row is padded to the header's columns; a line without pipes is still a row (one cell), as GFM reads it.
  assert.deepEqual(t.rows[1], [[{ t: "text", v: "short" }], [], []]);
  assert.equal(t.rows.length, 3);
});

test("not a table: a delimiter of another width, dashes of one column under a line of two, pipes in a fence", () => {
  assert.deepEqual(parseMarkdown("a | b\n---").map(x => x.t), ["p"]);
  assert.deepEqual(parseMarkdown("a | b\n|--|--|--|").map(x => x.t), ["p"]);
  assert.deepEqual(parseMarkdown("```\n| a |\n|---|\n```").map(x => x.t), ["code"]);
  assert.equal(tableAlign("| - | text |"), null);
  assert.deepEqual(tableAlign("---|---"), [null, null]);
  assert.deepEqual(tableCells("| a | b |"), ["a", "b"]);
  assert.deepEqual(tableCells("a | b"), ["a", "b"]);
  assert.deepEqual(tableCells("| a | |"), ["a", ""]);
});

test("a code block keeps the language of its fence; a link of mag's own stays a link in the data", () => {
  assert.deepEqual(parseMarkdown("```mermaid\ngraph TD; A-->B\n```"), [{ t: "code", lang: "mermaid", v: "graph TD; A-->B" }]);
  assert.deepEqual(inline("see [Plan](canvas:ab12#n1) and [it](task:4f1c)"), [
    { t: "text", v: "see " },
    { t: "link", href: "canvas:ab12#n1", c: [{ t: "text", v: "Plan" }] },
    { t: "text", v: " and " },
    { t: "link", href: "task:4f1c", c: [{ t: "text", v: "it" }] },
  ]);
});

test("a list indented under an item stays nested under it; ticks keep reading order", () => {
  const b = parseMarkdown("- a\n  - a1\n  - [x] a2\n- [ ] b\n1. c\n   - c1");
  assert.deepEqual(b[0], {
    t: "list",
    ordered: false,
    items: [[{ t: "text", v: "a" }], [{ t: "text", v: "b" }]],
    ticks: [null, { n: 1, on: false }],
    subs: [[{ t: "list", ordered: false, items: [[{ t: "text", v: "a1" }], [{ t: "text", v: "a2" }]], ticks: [null, { n: 0, on: true }] }], null],
  });
  assert.deepEqual(b[1], {
    t: "list",
    ordered: true,
    items: [[{ t: "text", v: "c" }]],
    subs: [[{ t: "list", ordered: false, items: [[{ t: "text", v: "c1" }]] }]],
  });
});

test("a bare web address is a link, without the punctuation after it or a bracket it does not open", () => {
  assert.deepEqual(inline("See https://x.y/a?b=1. Then (https://x.y/wiki/A_(b)) and <https://z.w>"), [
    { t: "text", v: "See " },
    { t: "link", href: "https://x.y/a?b=1", c: [{ t: "text", v: "https://x.y/a?b=1" }] },
    { t: "text", v: ". Then (" },
    { t: "link", href: "https://x.y/wiki/A_(b)", c: [{ t: "text", v: "https://x.y/wiki/A_(b)" }] },
    { t: "text", v: ") and <" },
    { t: "link", href: "https://z.w", c: [{ t: "text", v: "https://z.w" }] },
    { t: "text", v: ">" },
  ]);
  // In bold it is still one; in code and in a link's own text it stays text.
  assert.deepEqual(inline("**https://x.y**"), [{ t: "strong", c: [{ t: "link", href: "https://x.y", c: [{ t: "text", v: "https://x.y" }] }] }]);
  assert.deepEqual(inline("`https://x.y`"), [{ t: "code", v: "https://x.y" }]);
  assert.deepEqual(inline("[see https://a.b and mag#3](https://x.y)"), [{ t: "link", href: "https://x.y", c: [{ t: "text", v: "see https://a.b and mag#3" }] }]);
});

test("ids are refs: owner/repo#N, repo#N and Jira keys; not inside a path or a word", () => {
  assert.deepEqual(inline("Merge acme/shop#331, then mag#12 and PROJ-42."), [
    { t: "text", v: "Merge " },
    { t: "ref", v: "acme/shop#331", ref: { kind: "github", owner: "acme", repo: "shop", n: 331 } },
    { t: "text", v: ", then " },
    { t: "ref", v: "mag#12", ref: { kind: "github", owner: null, repo: "mag", n: 12 } },
    { t: "text", v: " and " },
    { t: "ref", v: "PROJ-42", ref: { kind: "jira", project: "PROJ", key: "PROJ-42" } },
    { t: "text", v: "." },
  ]);
  for (const s of ["a/src/file.ts#12", "a.ts#L12", "see #12", "xPROJ-42", "PROJ-42x", "Proj-42", "https://x.y/#12"]) {
    assert.ok(!inline(s).some(x => x.t === "ref"), s);
  }
});

test("refHref: owner/repo#N always leads to GitHub; repo#N and a Jira key only where the place knows them", () => {
  const sites = { repos: { mag: "acme/shop" }, jira: { PROJ: "https://acme.atlassian.net/" } };
  assert.equal(refHref({ kind: "github", owner: "o", repo: "r", n: 1 }), "https://github.com/o/r/issues/1");
  assert.equal(refHref({ kind: "github", owner: null, repo: "Mag", n: 2 }, sites), "https://github.com/acme/shop/issues/2");
  assert.equal(refHref({ kind: "github", owner: null, repo: "other", n: 2 }, sites), null);
  assert.equal(refHref({ kind: "jira", project: "PROJ", key: "PROJ-7" }, sites), "https://acme.atlassian.net/browse/PROJ-7");
  assert.equal(refHref({ kind: "jira", project: "UTF", key: "UTF-8" }, sites), null);
});
