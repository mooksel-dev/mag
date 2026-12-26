import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { nameIn } from "./people.ts";

const repository = (me: string, ...authors: readonly string[]): string => {
  const dir = mkdtempSync(join(tmpdir(), "mag-people-"));
  const git = (...args: readonly string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  git("init", "-q");
  git("config", "user.name", me);
  git("config", "user.email", "me@example.com");
  for (const name of authors) git("-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x", `--author=${name} <a@example.com>`);
  return join(dir, "docs", "decisions.md");
};

test("a name is said only where several people commit", () => {
  assert.equal(nameIn(repository("Olena", "Olena", "Taras")), "Olena");
  assert.equal(nameIn(repository("Olena", "Taras")), "Olena");
  assert.equal(nameIn(repository("Olena", "Olena", "Claude", "dependabot[bot]")), "");
  assert.equal(nameIn(repository("Olena")), "");
  assert.equal(nameIn(repository("Olena (work), K.", "Taras")), "Olena work K.");
  assert.equal(nameIn(join(mkdtempSync(join(tmpdir(), "mag-none-")), "decisions.md")), "");
});
