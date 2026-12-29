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
  writeFileSync(join(root, "site/.keys.css"), "hidden");
  symlinkSync(join(root, "site/.keys.css"), join(root, "site/keys.css"));
  symlinkSync(join(root, "site/.git"), join(root, "site/pub"));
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
  for (const asked of ["/../keys.css", "/%2e%2e/keys.css", "/img/../../keys.css", "/out.css", "/env.css", "/.env", "/.git/config.css", "/keys.css", "/pub/config.css", "/orders.csv", "/gone.css", "/img", "/", "/%E0%A4%A"]) {
    assert.equal(fileOfPage(folder, asked), null, asked);
  }
});

test("a page is served with its policy, and with the script that tells the window of a click, signed with a key", async () => {
  const root = shop();
  const shown = showPage(join(root, "site/index.html"));
  assert.ok(shown);
  assert.match(shown.url, /^mag-page:\/\/[0-9a-f-]{36}\/index\.html$/);
  // The folder keeps its name and its key, so a page shown again is the same page to the frame.
  assert.deepEqual(showPage(join(root, "site/index.html")), shown);
  const origin = new URL(shown.url).host;
  assert.ok(shown.key.length >= 32 && shown.key !== origin);

  const page = answerPage(shown.url);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(page.headers.get("content-security-policy") ?? "", new RegExp(`^default-src 'none'; script-src 'unsafe-inline' mag-page://${origin};`));
  assert.equal(page.headers.get("connection-allowlist"), "(response-origin)");
  const text = await page.text();
  assert.ok(text.startsWith("<!doctype html><script>"));
  assert.ok(text.includes(JSON.stringify(shown.key)));
  assert.ok(text.endsWith("</script><link rel=\"stylesheet\" href=\"site.css\"><h1>Shop</h1>"));

  const style = answerPage(`mag-page://${origin}/site.css`);
  assert.deepEqual([style.status, style.headers.get("content-type"), await style.text()], [200, "text/css; charset=utf-8", "h1{color:red}"]);
  assert.deepEqual([...new Uint8Array(await answerPage(`mag-page://${origin}/img/shelf.png`).arrayBuffer())], [1, 2, 3]);
  assert.equal(answerPage(`mag-page://${origin}/.env`).status, 404);
  assert.equal(answerPage(`mag-page://${origin}/out.css`).status, 404);
  // A folder nobody was shown a page of has no name, and one name does not open another folder.
  assert.equal(answerPage("mag-page://00000000-0000-0000-0000-000000000000/index.html").status, 404);
  assert.equal(showPage(join(root, "site/gone.html")), null);
});

test("a page shows a picture and a stylesheet of its folder without being let to read them", () => {
  const root = shop();
  writeFileSync(join(root, "site/site.js"), "let x = 1");
  writeFileSync(join(root, "site/shop.woff2"), "font");
  const origin = new URL(showPage(join(root, "site/index.html"))?.url ?? "").host;
  const shared = (name: string) => answerPage(`mag-page://${origin}/${name}`).headers.get("access-control-allow-origin");
  assert.deepEqual([shared("index.html"), shared("site.css"), shared("img/shelf.png")], [null, null, null]);
  assert.deepEqual([shared("site.js"), shared("shop.woff2")], ["*", "*"]);
});
