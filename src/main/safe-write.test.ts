import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changeFile } from "./safe-write.ts";

const folder = () => mkdtempSync(join(tmpdir(), "mag-write-"));

test("a write that comes in between is not lost: the change is worked out again", () => {
  const file = join(folder(), "a.md");
  writeFileSync(file, "one\n");
  let once = true;
  changeFile(file, t => `${t}mine\n`, {
    between() {
      if (once) writeFileSync(file, "one\ntheirs\n");
      once = false;
    },
  });
  assert.equal(readFileSync(file, "utf8"), "one\ntheirs\nmine\n");
  assert.deepEqual(readdirSync(join(file, "..")), ["a.md"]);
});

test("gives up without a trace when the file never holds still", () => {
  const file = join(folder(), "a.md");
  let n = 0;
  const between = () => writeFileSync(file, String(n++));
  assert.throws(() => changeFile(file, t => `${t}mine`, { between }), /keeps changing/);
  assert.deepEqual(readdirSync(join(file, "..")), ["a.md"]);
});

test("makes the file with its folder, keeps its mode and a link to it", () => {
  const dir = folder();
  const file = join(dir, "docs", "a.md");
  changeFile(file, () => "x");
  chmodSync(file, 0o600);
  const link = join(dir, "link.md");
  symlinkSync(file, link);
  changeFile(link, t => `${t}y`);
  assert.equal(readFileSync(file, "utf8"), "xy");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(lstatSync(link).isSymbolicLink());
});

test("no change makes no file", () => {
  const file = join(folder(), "a.md");
  changeFile(file, () => null);
  assert.equal(existsSync(file), false);
});
