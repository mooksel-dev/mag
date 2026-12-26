import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// A token a screen reads is declared somewhere, so a typo or a removed name shows here.
const ROOT = fileURLToPath(new URL("..", import.meta.url));

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.(css|tsx?)$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [p] : [];
  });

const FILES = sources(ROOT).map(path => ({ path, text: readFileSync(path, "utf8") }));

test("every token a screen reads without a fallback is declared", () => {
  const declared = new Set<string>();
  for (const { text } of FILES) {
    for (const m of text.matchAll(/--([a-zA-Z0-9-]+)\s*:/g)) declared.add(m[1]!);
    for (const m of text.matchAll(/['"`]--([a-zA-Z0-9-]+)['"`]/g)) declared.add(m[1]!);
  }
  const missing = new Set<string>();
  for (const { text } of FILES) {
    for (const m of text.matchAll(/var\(\s*--([a-zA-Z0-9-]+)\s*\)/g)) if (!declared.has(m[1]!)) missing.add(m[1]!);
  }
  assert.deepEqual([...missing], []);
});
