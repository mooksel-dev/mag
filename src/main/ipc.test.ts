import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// The types hold a call from the window to the names in ApiChannels, and a handler too. They do not see a name that
// nobody handles: that call would wait for ever. So the sources are read as text.

const read = (path: string): string => readFileSync(join(import.meta.dirname, "..", path), "utf8");

const namesIn = (text: string, pattern: RegExp): readonly string[] => [...new Set([...text.matchAll(pattern)].map(m => m[1] ?? ""))].sort();

test("every call the window can make is handled, and nothing is handled that it cannot make", () => {
  const types = read("shared/types.ts");
  const from = types.indexOf("export type ApiChannels = {");
  const declared = namesIn(types.slice(from, types.indexOf("\n};", from)), /^ {2}(?:readonly )?"?([\w:-]+)"?\(/gm);
  const handled = namesIn(read("main/index.ts"), /\bhandle\("([\w:-]+)"/g);
  assert.ok(declared.length > 50, `only ${declared.length} channels were found in ApiChannels`);
  assert.deepEqual(handled, declared);
});
