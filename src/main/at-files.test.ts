import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { filesIn } from "./at-files.ts";

const write = (dir: string, path: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), "x");
};

const shop = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "mag-at-files-"));
  const git = (...args: readonly string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  git("init", "-q");
  for (const path of ["src/cart.ts", "orders/paper.md", ".gitignore"]) write(dir, path);
  writeFileSync(join(dir, ".gitignore"), "node_modules\n*.log\n");
  git("add", "src/cart.ts", ".gitignore");
  for (const path of ["node_modules/paper/index.js", "orders/print.log", "docs/ціни на папір.md"]) write(dir, path);
  return dir;
};

test("a folder's files are what git keeps and what it would take, without what it ignores", async () => {
  const dir = shop();
  assert.deepEqual([...(await filesIn(dir))].sort(), [".gitignore", "docs/ціни на папір.md", "orders/paper.md", "src/cart.ts"]);
  assert.deepEqual([...(await filesIn(join(dir, "orders")))], ["paper.md"]);
});

test("a listing is kept for a moment, and a file made since is there after it", async () => {
  const dir = shop();
  const at = Date.now();
  assert.equal((await filesIn(dir, at)).length, 4);
  write(dir, "orders/envelopes.md");
  assert.equal((await filesIn(dir, at + 5_000)).length, 4);
  assert.ok((await filesIn(dir, at + 11_000)).includes("orders/envelopes.md"));
});

test("a folder that is no checkout has none, nor one that is not there", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mag-no-checkout-"));
  write(dir, "orders/paper.md");
  assert.deepEqual(await filesIn(dir), []);
  assert.deepEqual(await filesIn(join(dir, "gone")), []);
});
