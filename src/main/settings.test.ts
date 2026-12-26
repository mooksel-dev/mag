import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readSettings, saveSettings, takeOver } from "./settings.ts";

const setUp = () => {
  const home = mkdtempSync(join(tmpdir(), "mag-settings-"));
  const old = join(home, "mag v3");
  const dir = join(home, "mag");
  mkdirSync(join(old, "Local Storage/leveldb"), { recursive: true });
  writeFileSync(join(old, "v3.json"), "{\"root\":\"/work\",\"theme\":\"dark\"}");
  writeFileSync(join(old, "schedules.json"), "{\"a\":1}");
  writeFileSync(join(old, "Local Storage/leveldb/000001.log"), "x");
  return { old, dir };
};

test("the settings of the app under its old name come over, once, and the old folder stays", () => {
  const { old, dir } = setUp();
  assert.equal(takeOver(old, dir), true);
  assert.deepEqual(readSettings(dir, assert.fail), { root: "/work", theme: "dark" });
  assert.equal(readFileSync(join(dir, "schedules.json"), "utf8"), "{\"a\":1}");
  assert.ok(existsSync(join(dir, "Local Storage/leveldb/000001.log")) && existsSync(join(old, "v3.json")));
  saveSettings(dir, { root: "/other" });
  assert.equal(takeOver(old, dir), false);
  assert.deepEqual(readSettings(dir, assert.fail), { root: "/other" });
});

test("without an old folder there is nothing to take over, and what is here is not written over", () => {
  const { old, dir } = setUp();
  assert.equal(takeOver(join(old, "none"), dir), false);
  assert.equal(existsSync(dir), false);
  mkdirSync(dir);
  writeFileSync(join(dir, "schedules.json"), "{\"b\":2}");
  takeOver(old, dir);
  assert.equal(readFileSync(join(dir, "schedules.json"), "utf8"), "{\"b\":2}");
});

test("settings that cannot be read are put aside and said", () => {
  const { dir } = setUp();
  mkdirSync(dir);
  writeFileSync(join(dir, "settings.json"), "{\"root\":");
  let said = 0;
  assert.deepEqual(readSettings(dir, () => void said++), {});
  assert.equal(said, 1);
  assert.equal(readFileSync(join(dir, "settings.json.broken"), "utf8"), "{\"root\":");
});
