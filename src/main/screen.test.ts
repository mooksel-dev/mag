import assert from "node:assert/strict";
import { test } from "node:test";
import { screenAfter } from "./screen.ts";

test("what the harness proposes in an empty prompt is on the screen, and is not typed there", async () => {
  const hint = "❯ \x1b[7mP\x1b[27m\x1b[2mress up to edit queued messages\x1b[22m";
  const words = "❯ order \x1b[31mink\x1b[39m\x1b[7m \x1b[27m";
  const { lines, typed } = await screenAfter(`${hint}\r\n${words}`, { cols: 40, rows: 3 });
  assert.deepEqual(lines.map(l => l.trimEnd()), ["❯ Press up to edit queued messages", "❯ order ink", ""]);
  assert.deepEqual(typed.map(l => l.trimEnd()), ["❯", "❯ order ink", ""]);
});
