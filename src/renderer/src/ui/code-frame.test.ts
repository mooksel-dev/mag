import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CodeFrame, CopyButton } from "./code-frame.ts";

const TEXT = "const a = \"<b>\" & 1\n  indented\n";

test("a code frame: its block as given, then one Copy in the corner, before the block", () => {
  const html = renderToStaticMarkup(h(CodeFrame, { text: TEXT }, h("pre", null, h("code", { className: "language-ts" }, TEXT))));
  assert.match(html, /^<div class="mag-code"><div class="mag-code-bar"><button type="button" class="mag-copy"[^>]*>Copy<\/button><\/div><pre>/);
  assert.equal(html.match(/<button/g)?.length, 1);
  // The block's text is the fence's, escaped once: no markup of its own.
  assert.ok(html.includes("<code class=\"language-ts\">const a = &quot;&lt;b&gt;&quot; &amp; 1\n  indented\n</code>"));
});

test("Copy: named for what it does, a button that submits nothing", () => {
  const html = renderToStaticMarkup(h(CopyButton, { text: TEXT }));
  assert.match(html, /aria-label="Copy code"/);
  assert.match(html, /type="button"/);
});
