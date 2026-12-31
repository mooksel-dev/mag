import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readJournal, isQuoted } from "../shared/journal.ts";
import type { ChatItem, ChatTool } from "../shared/transcript.ts";
import { createJournal, isCommand, isOwnCommand } from "./journal.ts";
import { ensureWorkspace, journalDir, sessionsFile } from "./workspace.ts";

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

for (const [which, sentAgain] of [["first", 0], ["second", 1]] as const) {
  test(`of two equal messages mag held, the ${which} is sent: the receipt is its own, and the other one is still held`, () => {
    const { root, journal } = setUp();
    const ids = [0, 1].map(() => {
      const id = journal.said("s", { topic: "a", by: "owner", text: "Order glue" });
      journal.put("s", id, "held");
      return id;
    });
    createJournal(root, () => new Date(LATER)).put("s", ids[sentAgain] ?? "", "handed");
    journal.reconcile("s", { topic: "a", items: [user("u1", "Order glue")] });
    const uuids = () => journal.of("s").messages.map(m => m.uuid);
    assert.deepEqual(uuids(), sentAgain === 0 ? ["u1", undefined] : [undefined, "u1"]);
    // What mag took for held and Claude had after all has its receipt too.
    journal.reconcile("s", { topic: "a", items: [user("u1", "Order glue"), user("u2", "Order glue")] });
    assert.deepEqual(uuids(), sentAgain === 0 ? ["u1", "u2"] : ["u2", "u1"]);
  });
}

test("what the harness took together is made up of what was handed to it, before what mag still holds", () => {
  const { journal } = setUp();
  const [cart, totals, heldTotals] = ["Fix the cart", "and the totals", "and the totals"].map(text => journal.said("s", { topic: "a", by: "owner", text }));
  for (const id of [cart, totals]) journal.put("s", id ?? "", "handed");
  journal.put("s", heldTotals ?? "", "held");
  journal.reconcile("s", { topic: "a", items: [user("u1", "Fix the cartand the totals")] });
  assert.deepEqual([cart, totals, heldTotals].map(id => journal.find(id ?? "")?.uuid), ["u1", "u1", undefined]);
});

test("a journal of before mag wrote down where it had a message reads as it did, and the last such line counts", () => {
  const { journal } = setUp();
  const id = journal.said("s", { topic: "a", by: "owner", text: "Order glue" });
  journal.append("s", { k: "said", id: "m000001", at: START, topic: "a", by: "owner", text: "Order tape" });
  assert.deepEqual([journal.find(id)?.put?.k, journal.find("m000001")?.put], ["held", undefined]);
  journal.put("s", id, "handed");
  const { put } = journal.of("s").messages[0] ?? {};
  assert.deepEqual([put?.k, put?.at, put?.n], ["handed", START, 2]);
});

test("two mags go on from the same line of a message: the first one has it, and the other leaves it alone", () => {
  const { root, journal } = setUp();
  const other = createJournal(root);
  const id = journal.said("s", { topic: "a", by: "owner", text: "Order glue" });
  assert.deepEqual([journal.put("s", id, "held", 1), other.put("s", id, "held", 1)], [2, false]);
  // Nor does it get the message later by what it knew.
  assert.deepEqual([journal.put("s", id, "handed", 2), other.put("s", id, "held", 1), other.put("s", id, "handed", 2)], [3, false, false]);
  // The person has it sent once more from there, by what stands there now.
  assert.equal(other.put("s", id, "held", 3), 4);
  assert.equal(journal.put("s", id, "held", 3), false);
  assert.deepEqual([journal, other].map(j => j.of("s").messages[0]?.put?.n), [4, 4]);
});

test("a message is dropped in its own session: one of another session can have the same id", () => {
  const { journal } = setUp();
  for (const session of ["orders", "receipts"]) journal.append(session, { k: "said", id: "m1234ab", at: START, topic: "", by: "owner", text: `Check ${session}` });
  journal.drop("receipts", "m1234ab");
  // What a window of before names a message by says no session: nothing is touched.
  journal.drop("m1234ab", undefined as never);
  assert.deepEqual(journal.messages().map(m => [m.session, m.dropped]), [["orders", false], ["receipts", true]]);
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

/** What became of each message: its words, the item of the transcript it stands in, and "sorted". */
const standing = (journal: ReturnType<typeof createJournal>) => journal.of("s").messages.map(m => [m.text, m.uuid, m.sorted ? "sorted" : ""]);

for (const [what, texts, whole] of [
  ["with no space between them", ["Fix the cart", "and the totals"], "Fix the cartand the totals"],
  ["three of them", ["Fix the cart", "and the totals", "Before noon"], "Fix the cart\nand the totals Before noon"],
  ["a picture and a word", ["@/shop/one.png", "here"], "@/shop/one.png here"],
  ["words with a picture each", ["What is this?\n@/shop/one.png", "The list scrolls sideways\n@/shop/two.png"], "What is this?\n@/shop/one.png \nThe list scrolls sideways\n@/shop/two.png"],
  ["a long one and a word, almost the same as the long one alone", ["Keep the ledger in Postgres because two processes write at the same time", "now"], "Keep the ledger in Postgres because two processes write at the same time now"],
  ["the same word twice", ["go on", "go on"], "go on\ngo on"],
] as const) {
  test(`messages the harness took as one are taken, and the whole is a message of its own: ${what}`, () => {
    const { root, journal } = setUp();
    for (const text of texts) journal.said("s", { topic: "a", by: "owner", text });
    const held = { topic: "a", items: [said("a1", "Anything else?"), user("u1", whole)] };
    journal.reconcile("s", held);
    const is = [...texts.map(text => [text, "u1", "sorted"]), [whole, "u1", ""]];
    assert.deepEqual(standing(journal), is);
    const file = readFileSync(join(journalDir(root), "s.jsonl"), "utf8");
    journal.reconcile("s", held);
    assert.equal(readFileSync(join(journalDir(root), "s.jsonl"), "utf8"), file);
  });
}

test("a message that was taken, given back and taken again with the next one is told by the last whole, and so is a whole before it", () => {
  const { root } = setUp();
  const clock = { minute: 0 };
  const now = () => new Date(Date.UTC(2026, 11, 24, 10, clock.minute));
  const journal = createJournal(root, now);
  for (const [text, whole] of [["Fix the cart", "Fix the cart"], ["and the totals", "Fix the cartand the totals"], ["before noon", "Fix the cartand the totalsbefore noon"]] as const) {
    clock.minute += 1;
    journal.said("s", { topic: "a", by: "owner", text });
    clock.minute += 1;
    journal.reconcile("s", { topic: "a", items: [user(`u${clock.minute}`, whole, now().toISOString())] });
  }
  assert.deepEqual(standing(journal), [
    ["Fix the cart", "u6", "sorted"],
    ["and the totals", "u6", "sorted"],
    ["Fix the cartand the totals", "u6", "sorted"],
    ["before noon", "u6", "sorted"],
    ["Fix the cartand the totalsbefore noon", "u6", ""],
  ]);
});

test("the same messages taken together a second time are taken too", () => {
  const { journal } = setUp();
  for (const id of ["u1", "u2"]) {
    for (const text of ["go on", "now"]) journal.said("s", { topic: "a", by: "owner", text });
    journal.reconcile("s", { topic: "a", items: [user(id, "go on now")] });
  }
  assert.deepEqual(journal.of("s").messages.map(m => [m.text, m.uuid]), ["u1", "u2"].flatMap(id => ["go on", "now", "go on now"].map(text => [text, id])));
});

test("what is sent after a message typed in the terminal may be taken with that one, also when both are seen at once", () => {
  const { journal } = setUp();
  journal.said("s", { topic: "a", by: "owner", text: "and the totals" });
  journal.reconcile("s", { topic: "a", items: [user("u1", "Fix the cart", "2026-12-24T09:59:00.000Z"), user("u2", "Fix the cart and the totals")] });
  assert.deepEqual(standing(journal), [["and the totals", "u2", "sorted"], ["Fix the cart", "u1", "sorted"], ["Fix the cart and the totals", "u2", ""]]);
});

test("what is no part of another message stays as it is", () => {
  const cases: readonly (readonly [sent: readonly string[], items: readonly string[], lost: readonly string[]])[] = [
    // It only stands somewhere inside.
    [["ok"], ["Is the cart ok"], ["ok"]],
    [["Fix the cart", "ok"], ["Fix the cart", "Fix the cart ok then"], ["ok"]],
    // Not in the order they were sent in.
    [["and the totals", "Fix the cart"], ["Fix the cart and the totals"], ["and the totals", "Fix the cart"]],
    // Between two that were taken together, one was not.
    [["Fix the cart", "Use euros", "and the totals"], ["Fix the cart and the totals"], ["Use euros"]],
    // Sent twice, taken once.
    [["Fix the cart", "go on", "go on"], ["Fix the cart go on"], ["go on"]],
    // Somebody sent all of it, or its end was a message by itself.
    [["ok", "go on", "ok go on"], ["ok go on"], ["ok", "go on"]],
    [["ok", "go on"], ["go on", "ok go on"], ["ok"]],
    [["ok", "go on", "on"], ["go on", "ok go on"], ["ok", "on"]],
    // It has no words.
    [[" "], ["Fix the cart"], [" "]],
  ];
  for (const [sent, items, lost] of cases) {
    const { journal } = setUp();
    for (const text of sent) journal.said("s", { topic: "a", by: "owner", text });
    journal.reconcile("s", { topic: "a", items: items.map((text, i) => user(`u${i}`, text)) });
    assert.deepEqual(journal.of("s").messages.filter(m => !m.uuid).map(m => m.text), lost, items.join(" | "));
  }
});

test("in a journal of an older mag the parts of a message are found too, and it is only added to", () => {
  const { root, journal } = setUp();
  const file = join(journalDir(root), "s.jsonl");
  const long = "Keep the ledger in Postgres because two processes write at the same time";
  const time = (minute: number): string => new Date(Date.UTC(2026, 11, 24, 10, minute)).toISOString();
  const line = (id: string, minute: number, text: string) => ({ k: "said" as const, id, at: time(minute), topic: "a", by: "owner" as const, text });
  // Its id is made of the uuid, so the two go together.
  const found = (id: string, uuid: string, minute: number, text: string) => ({ ...line(id, minute, text), uuid });
  journal.append(
    "s",
    line("m1", 1, "Fix the cart"),
    { k: "taken", id: "m1", uuid: "gone-1" },
    line("m2", 2, "and the totals"),
    // Written down only once the next message was there.
    line("m4", 4, "before noon"),
    found("m44dd2d", "gone-2", 3, "Fix the cart and the totals"),
    found("mc5ea71", "u1", 5, "Fix the cart and the totals before noon"),
    { k: "sorted", ids: ["m1", "m44dd2d", "mc5ea71"], at: START },
    // These two wholes were taken for the part that is nearly all of them.
    line("m6", 6, long),
    { k: "taken", id: "m6", uuid: "u2" },
    line("m7", 7, "now"),
    line("m9", 9, "ok"),
    line("m10", 10, long),
    { k: "taken", id: "m10", uuid: "u3" },
    // Said again after that, and really lost.
    line("m12", 12, "before noon"),
  );
  const before = readFileSync(file, "utf8");
  journal.reconcile("s", { topic: "a", items: [user("u1", "Fix the cart and the totals before noon", time(5)), user("u2", `${long} now`, time(8)), user("u3", `ok ${long}`, time(11))] });
  assert.ok(readFileSync(file, "utf8").startsWith(before));
  assert.deepEqual(standing(journal), [
    ["Fix the cart", "u1", "sorted"],
    ["and the totals", "u1", "sorted"],
    ["before noon", "u1", "sorted"],
    ["Fix the cart and the totals", "u1", "sorted"],
    ["Fix the cart and the totals before noon", "u1", "sorted"],
    [long, "u2", ""],
    ["now", "u2", "sorted"],
    ["ok", "u3", "sorted"],
    [long, "u3", ""],
    ["before noon", undefined, ""],
    [`${long} now`, "u2", ""],
    [`ok ${long}`, "u3", ""],
  ]);
});

test("a message others had a part in is not the person's, and what of it is theirs still waits to be sorted", () => {
  const { journal } = setUp();
  journal.said("s", { topic: "a", by: "owner", text: "ok" });
  journal.said("s", { topic: "a", by: "agent", from: "giver", text: "Take Postgres" });
  journal.reconcile("s", { topic: "a", items: [user("u1", "ok Take Postgres")] });
  assert.deepEqual(journal.of("s").messages.map(m => [m.text, m.uuid, m.by, m.from, m.sorted]), [
    ["ok", "u1", "owner", undefined, false],
    ["Take Postgres", "u1", "agent", "giver", false],
    ["ok Take Postgres", "u1", "agent", "giver", false],
  ]);
});

test("a part that still stands in the chat by itself stays where it is", () => {
  const { journal } = setUp();
  for (const text of ["ok", "go on"]) journal.said("s", { topic: "a", by: "owner", text });
  journal.reconcile("s", { topic: "a", items: [user("u1", "ok"), said("a1", "Done."), user("u2", "ok go on")] });
  assert.deepEqual(standing(journal), [["ok", "u1", ""], ["go on", "u2", "sorted"], ["ok go on", "u2", ""]]);
  // Also once the conversation went back to before it, and it stood in the prompt again.
  const back: ChatItem = { kind: "left", id: "left:u1", at: LATER, items: [user("u1", "ok"), said("a1", "Done."), user("u2", "ok go on")] };
  journal.said("s", { topic: "a", by: "owner", text: "now" });
  journal.reconcile("s", { topic: "a", items: [back, user("u3", "ok now")] });
  assert.deepEqual(standing(journal).slice(3), [["now", "u3", "sorted"], ["ok now", "u3", ""]]);
  assert.equal(journal.of("s").messages[0]?.uuid, "u1");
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
  journal.sort([{ session: "s", id: a }]);
  journal.drop("s", b);
  assert.ok(journal.of("s").messages.every(m => m.sorted));
  assert.equal(journal.find(b)?.dropped, true);
  // Typed again, those words are another message.
  journal.reconcile("s", { topic: "a", items: [user("u1", "lost")] });
  assert.equal(journal.find(b)?.uuid, undefined);
});

test("a decision sorted its message in the journal of an older mag; now a line of its own does", () => {
  const { root, journal } = setUp();
  const said = { k: "said", at: START, topic: "a", by: "owner", text: "Postgres, and cents" };
  const recorded = { k: "recorded", at: START, topic: "a", file: "decisions.md", entry: "abcd", text: "Postgres", kind: "force", quote: "Postgres", replaced: [] };
  const lines = [
    { ...said, id: "m000001", uuid: "u1" },
    { ...said, id: "m000002", uuid: "u2" },
    { ...recorded, change: "c1", message: "m000001" },
    { ...recorded, change: "c2", message: "m000002", sorts: false },
  ];
  writeFileSync(join(journalDir(root), "s.jsonl"), lines.map(l => `${JSON.stringify(l)}\n`).join(""));
  const sorted = () => journal.of("s").messages.map(m => m.sorted);
  assert.deepEqual(sorted(), [true, false]);
  journal.sort([{ session: "s", id: "m000002" }]);
  assert.deepEqual(sorted(), [true, true]);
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

test("a command is tied to the transcript's line for it, also a program typed without a space", () => {
  const { journal } = setUp();
  for (const text of ["/refund order 7", "!ls shop"]) journal.said("s", { topic: "a", by: "owner", text });
  const command = (id: string, text: string): ChatItem => ({ kind: "command", id, at: LATER, text });
  journal.reconcile("s", { topic: "a", items: [command("c1", "/refund order 7"), command("c2", "! ls shop")] });
  assert.deepEqual(journal.of("s").messages.map(m => m.uuid), ["c1", "c2"]);
  assert.deepEqual(["/compact", "/model opus", "/refund order 7", "/shop:refund", "! ls", "compact"].map(text => isOwnCommand(text, () => false)), [true, true, false, false, false, false]);
});

test("aliases of Claude Code's own commands are its own too; what begins a turn, or is replaced by the person's skill, is not", () => {
  const isOwn = (text: string) => isOwnCommand(text, name => name === "usage");
  assert.deepEqual(["/reset", "/new", "/settings", "/undo", "/checkpoint", "/cost"].map(isOwn), [true, true, true, true, true, true]);
  assert.deepEqual(["/doctor", "/init", "/review", "/usage"].map(isOwn), [false, false, false, false]);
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

test("an end takes out only the work it names, and none while something still runs; one of an older mag takes out all", () => {
  const said = (id: string) => ({ k: "said", id, at: "2030-01-01T10:00:00.000Z", topic: "", by: "agent", from: "lead", text: id });
  const taken = (id: string, uuid = `u-${id}`) => ({ k: "taken", id, uuid });
  const ended = (more: object) => ({ k: "ended", id: `e${JSON.stringify(more).length}`, at: "2030-01-01T10:01:00.000Z", to: "lead", wake: true, failed: false, text: "", ...more });
  const open = (...lines: readonly object[]) => [...readJournal("work", lines.map(l => JSON.stringify(l)).join("\n")).open];
  const two = [said("prices"), said("taxes"), taken("prices"), taken("taxes")];
  assert.deepEqual(open(...two), ["prices", "taxes"]);
  assert.deepEqual(open(...two, ended({ message: "prices" })), ["taxes"]);
  assert.deepEqual(open(...two, ended({ message: "prices", still: "CI" })), ["prices", "taxes"]);
  assert.deepEqual(open(...two, ended({ message: "prices", wake: false })), ["prices", "taxes"]);
  assert.deepEqual(open(...two, ended({ still: "CI" })), []);
  // Taken as one, they are two pieces of work and the whole is none, whichever was written down first.
  const whole = { ...said("whole"), uuid: "u1" };
  const parts = [said("prices"), said("taxes"), taken("prices", "u1"), taken("taxes", "u1")];
  assert.deepEqual(open(...parts, whole), ["prices", "taxes"]);
  assert.deepEqual(open(whole, ...parts), ["prices", "taxes"]);
  assert.deepEqual(open(whole, ended({}), ...parts), []);
});

test("nothing is added to the journal of a session that is deleted, also when another mag did it a moment ago", () => {
  const { root, journal } = setUp();
  const id = journal.said("s", { topic: "", by: "owner", text: "Order paper" });
  writeFileSync(sessionsFile(root), JSON.stringify([{ id: "s", deleted: true }]));
  // Nor is a message handed over there: that has to be written down first.
  assert.equal(journal.put("s", id, "handed"), false);
  const before = readFileSync(journal.fileOf("s"), "utf8");
  journal.said("s", { topic: "", by: "owner", text: "Order ink" });
  assert.equal(readFileSync(journal.fileOf("s"), "utf8"), before);
  rmSync(journal.fileOf("s"));
  journal.said("s", { topic: "", by: "owner", text: "Order ink" });
  assert.equal(existsSync(journal.fileOf("s")), false);
});
