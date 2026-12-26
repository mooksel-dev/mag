import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTranscripts, harnessTitle, projectFolder } from "./transcript.ts";

const user = (uuid: string, text: string) => JSON.stringify({ type: "user", uuid, timestamp: "2026-12-24T10:00:00Z", message: { content: text } });

const setUp = () => {
  process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "mag-config-"));
  const cwd = "/work/here";
  const dir = join(process.env.CLAUDE_CONFIG_DIR, "projects", projectFolder(cwd));
  mkdirSync(dir, { recursive: true });
  return { cwd, file: join(dir, "one.jsonl") };
};

const texts = (chat: { readonly items: readonly { readonly kind: string }[] }) =>
  chat.items.map(i => ("text" in i ? i.text : ""));

test("a transcript that grows is read on from where it was, also in the middle of a line or a letter", () => {
  const { cwd, file } = setUp();
  writeFileSync(file, `${user("1", "перше")}\n`);
  const transcripts = createTranscripts();
  assert.deepEqual(texts(transcripts.read("one", cwd)), ["перше"]);
  const next = Buffer.from(`${user("2", "друге")}\n`);
  const cut = next.indexOf(Buffer.from("друге")) + 3;
  appendFileSync(file, next.subarray(0, cut));
  assert.deepEqual(texts(transcripts.read("one", cwd)), ["перше"]);
  appendFileSync(file, next.subarray(cut));
  assert.deepEqual(texts(transcripts.read("one", cwd)), ["перше", "друге"]);
  assert.equal(transcripts.read("one", cwd), transcripts.read("one", cwd));
});

test("a transcript written anew is read from the start", () => {
  const { cwd, file } = setUp();
  writeFileSync(file, `${user("1", "a long first message")}\n${user("2", "and another")}\n`);
  const transcripts = createTranscripts();
  assert.equal(transcripts.read("one", cwd).items.length, 2);
  writeFileSync(file, `${user("3", "short")}\n`);
  assert.deepEqual(texts(transcripts.read("one", cwd)), ["short"]);
});

test("no transcript, no chat", () => {
  const { cwd } = setUp();
  assert.deepEqual(createTranscripts().read("none", cwd).items, []);
});

test("a title line that is still being written is no title yet", () => {
  const { cwd, file } = setUp();
  writeFileSync(file, `${user("u1", "Hello")}\n{"type":"ai-title","aiTitle":"Car`);
  assert.equal(harnessTitle("one", cwd), "");
  writeFileSync(file, `${user("u1", "Hello")}\n{"type":"ai-title","aiTitle":"Cart total"}\n`);
  assert.equal(harnessTitle("one", cwd), "Cart total");
});
