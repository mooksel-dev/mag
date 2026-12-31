import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseTranscript } from "../shared/transcript.ts";
import { talkId } from "./stand-in/talk-id.ts";
import { conversationAt, conversationFiles, createTranscripts, findTranscript, harnessTitle, projectFolder, readOn, readWhole, transcriptPath } from "./transcript.ts";

const ONE = talkId("one");
const user = (uuid: string, text: string) => JSON.stringify({ type: "user", uuid, timestamp: "2026-12-24T10:00:00Z", message: { content: text } });

const setUp = () => {
  process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "mag-config-"));
  const cwd = "/work/here";
  const dir = join(process.env.CLAUDE_CONFIG_DIR, "projects", projectFolder(cwd));
  mkdirSync(dir, { recursive: true });
  return { cwd, file: join(dir, `${ONE}.jsonl`) };
};

const texts = (chat: { readonly items: readonly { readonly kind: string }[] }) =>
  chat.items.map(i => ("text" in i ? i.text : ""));

test("a transcript that grows is read on from where it was, also in the middle of a line or a letter", () => {
  const { cwd, file } = setUp();
  writeFileSync(file, `${user("1", "перше")}\n`);
  const transcripts = createTranscripts();
  assert.deepEqual(texts(transcripts.read(ONE, cwd)), ["перше"]);
  const next = Buffer.from(`${user("2", "друге")}\n`);
  const cut = next.indexOf(Buffer.from("друге")) + 3;
  appendFileSync(file, next.subarray(0, cut));
  assert.deepEqual(texts(transcripts.read(ONE, cwd)), ["перше"]);
  appendFileSync(file, next.subarray(cut));
  assert.deepEqual(texts(transcripts.read(ONE, cwd)), ["перше", "друге"]);
  assert.equal(transcripts.read(ONE, cwd), transcripts.read(ONE, cwd));
});

test("a transcript written anew is read from the start", () => {
  const { cwd, file } = setUp();
  writeFileSync(file, `${user("1", "a long first message")}\n${user("2", "and another")}\n`);
  const transcripts = createTranscripts();
  assert.equal(transcripts.read(ONE, cwd).items.length, 2);
  writeFileSync(file, `${user("3", "short")}\n`);
  assert.deepEqual(texts(transcripts.read(ONE, cwd)), ["short"]);
});

test("a transcript written anew in its place is read from the start, whatever its length and its time", async () => {
  const { cwd, file } = setUp();
  const first = `${user("1", "Capsule")}\n`;
  for (const [next, setsBack] of [[`${user("2", "Caliper is ready")}\n`, false], [`${user("2", "Caliper")}\n`, false], [`${user("2", "Caliper")}\n`, true]] as const) {
    writeFileSync(file, first);
    const { mtime } = statSync(file);
    const transcripts = createTranscripts();
    assert.deepEqual(texts(transcripts.read(ONE, cwd)), ["Capsule"]);
    const known = await readOn(file, undefined);
    writeFileSync(file, next);
    if (setsBack) utimesSync(file, mtime, mtime);
    const want = parseTranscript(next).map(i => i.id);
    assert.deepEqual(transcripts.read(ONE, cwd).items.map(i => i.id), want);
    assert.deepEqual((await readOn(file, known)).reader.read().items.map(i => i.id), want);
  }
});

test("a transcript that is written to while it is read is read to its end, and holds also what its chat does not show", async () => {
  const { file } = setUp();
  writeFileSync(file, `${user("1", "Order paper")}\n${JSON.stringify({ type: "system", uuid: "2" })}\n${user("3", "Order ink").slice(0, 30)}`);
  const reading = readWhole(file);
  appendFileSync(file, `${user("3", "Order ink").slice(30)}\n${user("4", "Order gl")}`);
  const { items, holds } = await reading;
  assert.deepEqual(items.map(i => i.id), ["1", "3"]);
  assert.deepEqual(["1", "2", "3", "4"].map(holds), [true, true, true, false]);
});

test("no transcript, no chat", () => {
  const { cwd } = setUp();
  assert.deepEqual(createTranscripts().read(talkId("none"), cwd).items, []);
});

test("a title line that is still being written is no title yet", () => {
  const { cwd, file } = setUp();
  writeFileSync(file, `${user("u1", "Hello")}\n{"type":"ai-title","aiTitle":"Car`);
  assert.equal(harnessTitle(ONE, cwd), "");
  writeFileSync(file, `${user("u1", "Hello")}\n{"type":"ai-title","aiTitle":"Cart total"}\n`);
  assert.equal(harnessTitle(ONE, cwd), "Cart total");
});

test("a chat has the size of its last request, and for how long the provider keeps that", () => {
  const { cwd, file } = setUp();
  const usage = { input_tokens: 10, cache_read_input_tokens: 500, cache_creation_input_tokens: 40, cache_creation: { ephemeral_5m_input_tokens: 40 } };
  const answer = { type: "assistant", uuid: "2", timestamp: "2026-12-24T10:00:05Z", message: { id: "m", model: "claude-opus-5-6", content: [{ type: "text", text: "Done." }], usage } };
  writeFileSync(file, `${user("1", "hello")}\n${JSON.stringify(answer)}\n`);
  const { tokens, cached } = createTranscripts().read(ONE, cwd);
  assert.deepEqual([tokens, cached], [550, { at: "2026-12-24T10:00:05Z", minutes: 5 }]);
});

test("only a UUID names a conversation: a path or another name leads to no file, also to one that is there", () => {
  const { cwd, file } = setUp();
  writeFileSync(file, `${user("1", "Order paper")}\n`);
  assert.deepEqual([findTranscript(ONE, cwd), transcriptPath(ONE, cwd), conversationFiles(ONE), conversationAt(ONE, cwd) > 0], [file, file, [file], true]);
  for (const name of ["notes", "../notes", "../../notes", ""]) {
    for (const at of [join(file, "..", `${name}.jsonl`), join(file, "..", "notes.jsonl")]) writeFileSync(at, `${user("1", "My notes")}\n`);
    assert.deepEqual([findTranscript(name, cwd), transcriptPath(name, cwd), conversationFiles(name), conversationAt(name, cwd), createTranscripts().read(name, cwd).items, harnessTitle(name, cwd)], [null, null, [], 0, [], ""], name);
  }
});
