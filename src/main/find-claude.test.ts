import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findClaude } from "./find-claude.ts";

process.env.SHELL = "/bin/sh";
const dir = mkdtempSync(join(tmpdir(), "mag-find-"));
const claude = (name: string, auth: string): string => {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\nif [ "$1" = --version ]; then echo "2.1.358 (Claude Code)"; else ${auth}; fi\n`);
  chmodSync(file, 0o755);
  return file;
};

test("a claude that is there says its version, and whether it is signed in", async () => {
  const env = { PATH: "/usr/bin:/bin" };
  assert.deepEqual(await findClaude(claude("in", "echo '{ \"loggedIn\": true }'"), env), { version: "2.1.358", signedIn: true });
  assert.deepEqual(await findClaude(claude("out", "echo '{ \"loggedIn\": false }'; exit 1"), env), { version: "2.1.358", signedIn: false });
  // One that does not know the question is not called signed out.
  assert.deepEqual(await findClaude(claude("old", "echo \"unknown command\" >&2; exit 1"), env), { version: "2.1.358", signedIn: true });
  assert.deepEqual(await findClaude(join(dir, "none"), env), { version: "", signedIn: false });
});
