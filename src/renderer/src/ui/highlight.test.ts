import assert from "node:assert/strict";
import { test } from "node:test";
import hljs from "highlight.js/lib/common";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Code, fileLanguage, HIGHLIGHT_MAX, highlighted } from "./highlight.ts";

const KEYWORD = "<span class=\"hljs-keyword\">const</span>";

test("a fence's language is known by the names people write: ts, tsx, sh, shell, in any case", () => {
  assert.ok(highlighted(hljs, "ts", "const price = 12;")?.includes(KEYWORD));
  assert.ok(highlighted(hljs, "tsx", "const row = <li>{price}</li>;")?.includes(KEYWORD));
  assert.ok(highlighted(hljs, "TypeScript", "const price = 12;")?.includes(KEYWORD));
  assert.ok(highlighted(hljs, "sh", "echo \"12 orders\"")?.includes("<span class=\"hljs-built_in\">echo</span>"));
  assert.ok(highlighted(hljs, "shell", "$ pnpm test")?.includes("hljs-meta"));
  assert.ok(highlighted(hljs, "json", "{ \"orders\": 12 }")?.includes("hljs-attr"));
});

test("a block without a language, or with one highlight.js does not know, stays plain: nothing is guessed", () => {
  assert.equal(highlighted(hljs, "", "const price = 12;"), null);
  assert.equal(highlighted(hljs, "shoplang", "const price = 12;"), null);
  assert.equal(highlighted(hljs, "mermaid", "graph TD; cart-->order"), null);
});

test("a block too large stays plain, and one with a word no code has", () => {
  const line = "const price = 12;\n";
  const most = line.repeat(Math.floor(HIGHLIGHT_MAX / line.length));
  assert.ok(highlighted(hljs, "ts", most)?.includes(KEYWORD));
  assert.equal(highlighted(hljs, "ts", `${most}${line}`), null);
  assert.ok(highlighted(hljs, "ts", `const key = ${"a".repeat(499)};`)?.includes(KEYWORD));
  assert.equal(highlighted(hljs, "ts", `const key = ${"a".repeat(500)};`), null);
});

/** What a page shows of markup that has only highlight.js's spans in it. */
const shown = (html: string): string =>
  html
    .replace(/<\/?span\b[^<>]*>/g, "")
    .replace(/&(lt|gt|quot|#x27|amp);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: "\"", "#x27": "'", amp: "&" })[name] ?? "");

test("the markup is highlight.js's own: what the text holds is escaped", () => {
  const text = "const a = \"<script>alert(1)</script>\" & '<img src=x onerror=alert(1)>';";
  for (const lang of ["ts", "html", "sh", "md", "json", "txt"]) {
    const html = highlighted(hljs, lang, text);
    assert.ok(html !== null, lang);
    // Its only tags are its own spans, with a class and nothing else.
    assert.deepEqual(html.match(/<(?!\/span>|span class="[\w -]+">)/g), null, lang);
    assert.equal(shown(html), text, lang);
  }
});

test("a file's language is its ending, or its name where there is none", () => {
  assert.equal(fileLanguage("orders.ts"), "ts");
  assert.equal(fileLanguage("src/shop/Cart.test.TSX"), "tsx");
  assert.equal(fileLanguage("Makefile"), "makefile");
  assert.ok(highlighted(hljs, fileLanguage("Makefile"), "all:\n\tpnpm test\n") !== null);
  // Not a language: the file stays plain.
  assert.equal(highlighted(hljs, fileLanguage("orders.csv"), "id,price\n1,12\n"), null);
  assert.equal(highlighted(hljs, fileLanguage("README"), "The shop.\n"), null);
});

test("before it is coloured a block is its text, escaped once", () => {
  assert.equal(renderToStaticMarkup(h(Code, { lang: "ts", text: "const a = \"<b>\";" })), "<code class=\"language-ts\">const a = &quot;&lt;b&gt;&quot;;</code>");
  assert.equal(renderToStaticMarkup(h(Code, { lang: "", text: "1 < 2" })), "<code>1 &lt; 2</code>");
});
