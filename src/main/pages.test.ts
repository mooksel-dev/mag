import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { answerPage, fileOfPage, showPage } from "./pages.ts";

const shop = (): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mag-pages-")));
  mkdirSync(join(root, "site/img"), { recursive: true });
  mkdirSync(join(root, "site/.git"));
  writeFileSync(join(root, "site/index.html"), "<!doctype html><link rel=\"stylesheet\" href=\"site.css\"><h1>Shop</h1>");
  writeFileSync(join(root, "site/site.css"), "h1{color:red}");
  writeFileSync(join(root, "site/img/shelf.png"), new Uint8Array([1, 2, 3]));
  writeFileSync(join(root, "site/.env"), "KEY=shop-key");
  writeFileSync(join(root, "site/.git/config.css"), "x");
  writeFileSync(join(root, "site/orders.csv"), "day,orders");
  writeFileSync(join(root, "keys.css"), "the shop's keys");
  symlinkSync(join(root, "keys.css"), join(root, "site/out.css"));
  symlinkSync(join(root, "site/.env"), join(root, "site/env.css"));
  return root;
};

test("a page gets what stands in its folder and is of a kind a page loads", () => {
  const folder = join(shop(), "site");
  assert.equal(fileOfPage(folder, "/index.html"), join(folder, "index.html"));
  assert.equal(fileOfPage(folder, "/img/shelf.png"), join(folder, "img/shelf.png"));
  assert.equal(fileOfPage(folder, "/site.css"), join(folder, "site.css"));
});

test("a page gets nothing from outside of its folder, nothing hidden, and no file of another kind", () => {
  const folder = join(shop(), "site");
  for (const asked of ["/../keys.css", "/%2e%2e/keys.css", "/img/../../keys.css", "/out.css", "/env.css", "/.env", "/.git/config.css", "/orders.csv", "/gone.css", "/img", "/", "/%E0%A4%A"]) {
    assert.equal(fileOfPage(folder, asked), null, asked);
  }
});

test("a page is served with its policy, and with what tells the window of a click on a link", async () => {
  const root = shop();
  const url = showPage(join(root, "site/index.html"));
  assert.match(url, /^mag-page:\/\/[0-9a-f-]{36}\/index\.html$/);
  // The folder keeps its name, so a page shown again is the same page to the frame.
  assert.equal(showPage(join(root, "site/index.html")), url);
  const origin = new URL(url).host;

  const page = answerPage(url);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(page.headers.get("content-security-policy") ?? "", new RegExp(`^default-src 'none'; script-src 'unsafe-inline' mag-page://${origin};`));
  const text = await page.text();
  assert.ok(text.startsWith("<!doctype html><link"));
  assert.match(text, /<script>.*magPage.*<\/script>$/s);

  const style = answerPage(`mag-page://${origin}/site.css`);
  assert.deepEqual([style.status, style.headers.get("content-type"), await style.text()], [200, "text/css; charset=utf-8", "h1{color:red}"]);
  assert.deepEqual([...new Uint8Array(await answerPage(`mag-page://${origin}/img/shelf.png`).arrayBuffer())], [1, 2, 3]);
  assert.equal(answerPage(`mag-page://${origin}/.env`).status, 404);
  assert.equal(answerPage(`mag-page://${origin}/out.css`).status, 404);
  // A folder nobody was shown a page of has no name, and one name does not open another folder.
  assert.equal(answerPage("mag-page://00000000-0000-0000-0000-000000000000/index.html").status, 404);
  assert.equal(showPage(join(root, "site/gone.html")), "");
});
