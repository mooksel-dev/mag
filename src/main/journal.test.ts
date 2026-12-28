import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isQuoted } from "../shared/journal.ts";
import type { ChatItem, ChatTool } from "../shared/transcript.ts";
import { createJournal, isCommand } from "./journal.ts";
import { ensureWorkspace, journalDir } from "./workspace.ts";

const START = "2026-12-24T10:00:00.000Z";
const LATER = "2026-12-24T11:00:00.000Z";

const setUp = () => {
  const root = mkdtempSync(join(tmpdir(), "mag-journal-"));
  ensureWorkspace(root);
  return { root, journal: createJournal(root, () => new Date(START)) };
};
const user = (id: string, text: string, at = LATER): ChatItem => ({ kind: "user", id, text, images: 0, at });
const said = (id: string, text: string): ChatItem => ({ kind: "assistant", id, text, at: LATER });
const tool = (patch: Partial<ChatTool>): ChatTool => ({
  kind: "tool",
  id: "t",
  name: "AskUserQuestion",
  summary: "",
  input: "{}",
  path: "",
  startedAt: LATER,
  tookMs: 0,
  edit: null,
  result: "",
  failed: false,
  done: true,
  ...patch,
});

test("a message mag sent is written down at once, and tied to the transcript when the harness took it", () => {
  const { journal } = setUp();
  const id = journal.said("s", { topic: "a", by: "owner", text: "two\nlines" });
  assert.equal(journal.of("s").messages[0]?.uuid, undefined);
  const held = { topic: "a", items: [said("a1", "Shall we?"), user("u1", "<pasted_content id=\"1\">\ntwo\nlines\n</pasted_content>")] };
  journal.reconcile("s", held);
  journal.reconcile("s", held);
  assert.deepEqual(journal.of("s").messages.map(m => [m.id, m.uuid, m.answers, m.by, m.sorted]), [[id, "u1", "Shall we?", "owner", false]]);
});

test("a long message the harness kept a little differently is still the one mag sent; another one is not", () => {
  const { journal } = setUp();
  const long = "Keep the ledger in Postgres because two processes write at the same time, and [Image #1] shows how it looks";
  const id = journal.said("s", { topic: "a", by: "owner", text: long });
  journal.reconcile("s", { topic: "a", items: [user("u0", "Keep the ledger in SQLite because one process writes"), user("u1", long.replace("[Image #1]", ""))] });
  assert.deepEqual(journal.of("s").messages.map(m => m.uuid).sort(), ["u0", "u1"]);
  assert.equal(journal.of("s").messages.find(m => m.id === id)?.uuid, "u1");
});

test("words typed past mag are found in the transcript, once, with what they answered", () => {
  const { root, journal } = setUp();
  const held = { topic: "a", items: [user("u1", "first"), said("a1", "Postgres?"), user("u2", "yes")] };
  journal.reconcile("s", held);
  // Another mag on the same workspace finds the same.
  createJournal(root).reconcile("s", held);
  assert.deepEqual(journal.of("s").messages.map(m => [m.text, m.answers]), [["first", ""], ["yes", "Postgres?"]]);
});

test("what an agent, a schedule, a program or the harness wrote is not the person's", () => {
  const { journal } = setUp();
  journal.said("s", { topic: "a", by: "agent", text: "Do the thing" });
  journal.reconcile("s", {
    topic: "a",
    items: [user("u1", "Do the thing"), user("u2", "[Written by the agent of the session \"x\", not by the person]\n\nhi"), { ...user("u3", "from a script"), sent: true } as ChatItem],
  });
  journal.reconcile("run", { topic: "a", first: "schedule", items: [user("r1", "the recipe"), user("r2", "thanks")] });
  assert.deepEqual(journal.messages().map(m => [m.text.slice(0, 12), m.by]).sort(), [["Do the thing", "agent"], ["[Written by ", "agent"], ["thanks", "owner"], ["the recipe", "schedule"]]);
});

test("the same short word twice is two messages", () => {
  const { journal } = setUp();
  journal.said("s", { topic: "a", by: "owner", text: "yes" });
  journal.said("s", { topic: "a", by: "owner", text: "yes" });
  journal.reconcile("s", { topic: "a", items: [user("u1", "yes")] });
  assert.deepEqual(journal.of("s").messages.map(m => m.uuid), ["u1", undefined]);
});

test("answers to a question form are the person's words; a question turned away is not", () => {
  const { journal } = setUp();
  journal.reconcile("s", {
    topic: "a",
    items: [
      tool({ id: "t1", input: "{\"q\":\"Which?\"}", result: "Your questions have been answered: \"Which?\"=\"Postgres\", \"And \"why\"?\"=\"It is fast, \"they\" say\". You can now continue with these answers in mind." }),
      tool({ id: "t2", result: "The user answered: \"Which?\"=\"[User dismissed the question]\". Then more." }),
      tool({ id: "t3", name: "ExitPlanMode", input: "{\"plan\":\"do\"}" }),
      tool({ id: "t4", name: "Bash" }),
    ],
  });
  assert.deepEqual(journal.of("s").messages.map(m => [m.text, m.sorted]), [["Postgres; It is fast, \"they\" say", false], ["Approved the plan.", true]]);
});

test("a fork does not say its parent's words again", () => {
  const { journal } = setUp();
  journal.reconcile("s", { topic: "a", since: LATER, items: [user("u1", "old", START), user("u2", "new", LATER)] });
  assert.deepEqual(journal.of("s").messages.map(m => m.text), ["new"]);
});

test("words from before the journal are kept and ask for nothing", () => {
  const { journal } = setUp();
  journal.reconcile("s", { topic: "a", items: [user("u1", "long ago", "2026-12-01T10:00:00.000Z"), user("u2", "now")] });
  assert.deepEqual(journal.of("s").messages.map(m => [m.text, m.sorted]), [["long ago", true], ["now", false]]);
});

test("sorted and dropped messages ask for nothing more", () => {
  const { journal } = setUp();
  const a = journal.said("s", { topic: "a", by: "owner", text: "hello" });
  const b = journal.said("s", { topic: "a", by: "owner", text: "lost" });
  journal.sort([a]);
  journal.drop(b);
  assert.ok(journal.of("s").messages.every(m => m.sorted));
  assert.equal(journal.find(b)?.dropped, true);
});

test("git leaves the journal alone", () => {
  const { root } = setUp();
  assert.equal(readFileSync(join(journalDir(root), ".gitignore"), "utf8"), "*\n");
  assert.ok(existsSync(journalDir(root)));
});

test("a quote is a run of whole words, whatever its case, marks and line ends", () => {
  const text = "Так, давай **Postgres**,\nа не SQLite. Це ж ім'я";
  for (const good of ["так", "давай postgres а не", "“Postgres, а не SQLite”", "ім’я"]) assert.ok(isQuoted(good, text), good);
  for (const bad of ["Postg", "давай SQLite", "", "..."]) assert.ok(!isQuoted(bad, text), bad);
  assert.ok(isQuoted("👍", "👍"));
});

test("commands are words to the harness", () => {
  assert.deepEqual(["/compact", "/model opus", "! ls", "/usr/bin is a path", "so / so"].map(isCommand), [true, true, true, false, false]);
});

test("after a topic was moved the journal names it and its files as they are called now; every other line stays as it was", () => {
  const { root, journal } = setUp();
  const dir = (topic: string) => join(root, ".mag", "topics", topic);
  const id = journal.said("s1", { topic: "shop/checkout", by: "owner", text: "Take the \"topic\" out" });
  journal.said("s2", { topic: "life", by: "owner", text: "Elsewhere" });
  journal.append(
    "s1",
    {
      k: "recorded",
      change: "c1",
      message: id,
      at: START,
      topic: "shop/checkout",
      file: join(dir("shop/checkout"), "decisions.md"),
      entry: "e1",
      text: "One page",
      kind: "force",
      quote: "one page",
      replaced: [{ id: "e0", lead: "Two pages", raw: "- Two pages", topic: "shop", file: join(dir("shop"), "decisions.md"), note: "" } as never],
      against: [{ topic: "", id: "r1", lead: "Three pages" }],
    },
    { k: "question", id: "q1", at: START, topic: "shop", sides: [{ text: "a", date: "", source: "Shop", topic: "shop", file: join(root, "shop/docs/decisions.md"), entry: "e2" }, { text: "b", date: "", source: "a page" }], why: "", proposal: "" },
  );
  const other = readFileSync(journal.fileOf("s2"), "utf8");
  const torn = `${readFileSync(journal.fileOf("s1"), "utf8")}{"k":"said","topic":"shop`;
  writeFileSync(journal.fileOf("s1"), torn);
  const from = dir("shop");
  journal.moved({
    topic(path) {
      return path === "shop" || path.startsWith("shop/") ? `life/${path}` : path;
    },
    file(path) {
      return path.startsWith(`${from}/`) ? `${dir("life/shop")}${path.slice(from.length)}` : path;
    },
  });
  const now = journal.of("s1");
  assert.deepEqual(now.messages.map(m => [m.topic, m.text]), [["life/shop/checkout", "Take the \"topic\" out"]]);
  const [change] = now.changes;
  assert.deepEqual([change?.topic, change?.file], ["life/shop/checkout", join(dir("life/shop/checkout"), "decisions.md")]);
  assert.deepEqual(change?.replaced.map(r => [r.topic, r.file]), [["life/shop", join(dir("life/shop"), "decisions.md")]]);
  assert.deepEqual(change?.against, [{ topic: "", id: "r1", lead: "Three pages" }]);
  // A list the project keeps in its repository is where it was.
  assert.deepEqual(now.questions.map(q => [q.topic, q.sides[0].topic, q.sides[0].file]), [["life/shop", "life/shop", join(root, "shop/docs/decisions.md")]]);
  assert.equal(readFileSync(journal.fileOf("s1"), "utf8").endsWith("{\"k\":\"said\",\"topic\":\"shop"), true);
  assert.equal(readFileSync(journal.fileOf("s2"), "utf8"), other);
});
