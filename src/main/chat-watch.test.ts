import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createChatWatch } from "./chat-watch.ts";

const until = async (look: () => boolean, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end && !look();) await new Promise(done => setTimeout(done, 10));
  return look();
};

test("a chat that is read is told of when its files are written to, come to be or are put anew", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mag-watch-"));
  const told: string[] = [];
  const watch = createChatWatch(id => told.push(id));
  try {
    const transcript = join(dir, "talk.jsonl");
    const journal = join(dir, "journal.jsonl");
    writeFileSync(transcript, "{}\n");
    const tells = async (what: string, write: () => void) => {
      const before = told.length;
      write();
      assert.ok(await until(() => told.length > before), what);
    };
    // Once it watches, for what was written while it began to.
    await tells("the watch began", () => watch.read("paper", [transcript, journal]));
    await tells("a line added", () => appendFileSync(transcript, "{}\n{}\n"));
    // The journal begins with the first message.
    await tells("a file that was not there", () => writeFileSync(journal, "{}\n"));
    await tells("a line in it", () => appendFileSync(journal, "{}\n"));
    await tells("another file under the name", () => {
      writeFileSync(join(dir, "new"), "{}\n{}\n");
      renameSync(join(dir, "new"), transcript);
    });
    await tells("a line in that one", () => appendFileSync(transcript, "{}\n"));
    // Another chat is read now, and this one no more.
    watch.close();
    const after = told.length;
    appendFileSync(transcript, "{}\n");
    await new Promise(done => setTimeout(done, 150));
    assert.equal(told.length, after);
  } finally {
    watch.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a chat nobody reads any more is let go of when another is read", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mag-watch-"));
  const told: string[] = [];
  let at = 0;
  const watch = createChatWatch(id => told.push(id), () => at);
  try {
    const [paper, ink] = [join(dir, "paper.jsonl"), join(dir, "ink.jsonl")];
    writeFileSync(paper, "{}\n");
    writeFileSync(ink, "{}\n");
    watch.read("paper", [paper]);
    at = 60_000;
    watch.read("ink", [ink]);
    assert.ok(await until(() => told.length === 1));
    appendFileSync(paper, "{}\n");
    appendFileSync(ink, "{}\n");
    assert.ok(await until(() => told.length === 2));
    await new Promise(done => setTimeout(done, 100));
    assert.deepEqual([...new Set(told)], ["ink"]);
  } finally {
    watch.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a folder that is read from is told of when a file in it is written to or comes to be", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mag-watch-"));
  const told: string[] = [];
  const watch = createChatWatch(id => told.push(id), Date.now, 40);
  try {
    const agent = join(dir, "agent-a1.jsonl");
    writeFileSync(agent, "{}\n");
    const tells = async (what: string, write: () => void) => {
      const before = told.length;
      write();
      assert.ok(await until(() => told.length > before), what);
    };
    await tells("the watch began", () => watch.read("paper", [dir]));
    await tells("a line added to a file in it", () => appendFileSync(agent, "{}\n"));
    await tells("another file in it", () => writeFileSync(join(dir, "agent-a2.jsonl"), "{}\n"));
    await tells("a line in that one", () => appendFileSync(join(dir, "agent-a2.jsonl"), "{}\n"));
  } finally {
    watch.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
