import assert from "node:assert/strict";
import { test } from "node:test";
import { isPage, linkedFrom, pagePolicy, pageUrl, toldBy, withTells } from "./page.ts";

test("a page is told by its ending, and has an address under its folder's name", () => {
  assert.ok(isPage("overview.html") && isPage("INDEX.HTM"));
  assert.ok(!isPage("overview.html.md") && !isPage("html"));
  const url = new URL(pageUrl("4f9a-71c2", "price list.html"));
  assert.deepEqual([url.protocol, url.host, url.pathname], ["mag-page:", "4f9a-71c2", "/price%20list.html"]);
});

test("a page loads from its own folder and from nowhere else", () => {
  const policy = pagePolicy("mag-page://4f9a-71c2");
  assert.match(policy, /^default-src 'none'; /);
  assert.match(policy, /script-src 'unsafe-inline' mag-page:\/\/4f9a-71c2;/);
  assert.doesNotMatch(policy, /https?:|\*|connect-src|frame-src|unsafe-eval/);
});

test("a link of a page leads to a file beside the page, above it, or out to the browser", () => {
  const page = "/shop/docs/work/price list.html";
  const to = (raw: unknown) => linkedFrom(page, { raw });
  assert.deepEqual(to("launch.md"), { kind: "file", path: "/shop/docs/work/launch.md" });
  assert.deepEqual(to("../tasks/READ%20ME.md#first"), { kind: "file", path: "/shop/docs/tasks/READ ME.md" });
  assert.deepEqual(to("sub/"), { kind: "file", path: "/shop/docs/work/sub/" });
  assert.deepEqual(to("/shop/notes.txt"), { kind: "file", path: "/shop/notes.txt" });
  assert.deepEqual(to("file:///shop/notes.txt"), { kind: "file", path: "/shop/notes.txt" });
  assert.deepEqual(to("https://example.com/a?b=1"), { kind: "link", url: "https://example.com/a?b=1" });
  assert.deepEqual(to("mailto:shop@example.com"), { kind: "link", url: "mailto:shop@example.com" });
});

test("what is no link to a file or to the web leads nowhere", () => {
  const to = (said: unknown) => linkedFrom("/shop/docs/overview.html", said);
  for (const raw of ["javascript:alert(1)", "data:text/html,<p>x", "mag-page://other/x.html", "ftp://example.com/x", "", "x".repeat(4001), 7, null]) assert.equal(to({ raw }), null, String(raw).slice(0, 30));
  assert.equal(to("launch.md"), null);
  assert.equal(to(null), null);
});

test("the script that tells of clicks is the first thing in a page, after its doctype", () => {
  const OPEN = "<script>";
  const CLOSE = "</script>";
  const plain = withTells("<!doctype html><html><p>x</p>", "k1");
  assert.ok(plain.startsWith(`<!doctype html>${OPEN}`) && plain.endsWith(`${CLOSE}<html><p>x</p>`) && plain.includes("'k1'"));
  assert.ok(withTells("\uFEFF\n<!-- made by hand -->\n<!DOCTYPE html>\n<p>x</p>", "k1").startsWith(`\uFEFF\n<!-- made by hand -->\n<!DOCTYPE html>${OPEN}`));
  const bare = withTells("<p>x</p>", "k1");
  assert.ok(bare.startsWith(OPEN) && bare.endsWith(`${CLOSE}<p>x</p>`));
  assert.ok(withTells("<!-- never closed <!doctype html><p>x</p>", "k1").startsWith(OPEN));
  // Many comments and no doctype: read once, from the left.
  const long = "<!---->".repeat(200_000);
  const began = Date.now();
  assert.ok(withTells(long, "k1").startsWith(OPEN));
  assert.ok(Date.now() - began < 1000);
});

test("a key that could end the script it stands in is no key", () => {
  for (const key of ["</script><script>alert(1)//", "k'+alert(1)+'", "k\u2028", "", "k 1"]) assert.throws(() => withTells("<p>x</p>", key), /key/);
});

test("the window takes a page's word only with the page's key", () => {
  assert.deepEqual(toldBy("k1", { magPage: { raw: "a.md" }, key: "k1" }), { raw: "a.md" });
  assert.equal(toldBy("k1", { magPage: "close", key: "k1" }), "close");
  for (const data of [{ magPage: { raw: "a.md" } }, { magPage: { raw: "a.md" }, key: "k2" }, { magPage: { raw: "a.md" }, key: "" }, "close", null, 4]) assert.equal(toldBy("k1", data), undefined);
  assert.equal(toldBy("", { magPage: "close", key: "" }), undefined);
});
