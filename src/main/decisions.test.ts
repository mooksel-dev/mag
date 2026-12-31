import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDecisions, type RecordArgs } from "./decisions.ts";
import { createJournal } from "./journal.ts";
import { createTopic, ensureWorkspace, topicsDir } from "./workspace.ts";

const now = () => new Date("2026-12-24T12:00:00");

const setUp = () => {
  const root = mkdtempSync(join(tmpdir(), "mag-decisions-"));
  ensureWorkspace(root);
  createTopic(root, "", "payments");
  createTopic(root, "payments", "refunds");
  const journal = createJournal(root, now);
  const hub = createDecisions({ root, journal, now });
  const file = (topic: string, name = "decisions.md") => join(topicsDir(root), topic, name);
  const read = (topic: string, name?: string) => readFileSync(file(topic, name), "utf8");
  const say = (text: string, answers = "", by: "owner" | "agent" = "owner") => journal.said("s1", { topic: "payments", by, text, answers });
  const record = (args: Partial<RecordArgs>) =>
    hub.record("s1", { decision: "Postgres for the ledger", reason: "SQLite locks", quote: "yes", topic: "payments", kind: "force", replaces: [], ...args });
  return { root, journal, hub, file, read, say, record };
};

test("a decision goes into the file of the topic it binds, resting on the person's words", () => {
  const { read, say, record, journal } = setUp();
  const id = say("Yes, let's do Postgres.", "Postgres or SQLite?");
  const done = record({ quote: "yes, let’s do postgres" });
  assert.equal(done.change.message, id);
  assert.match(read("payments"), /^# Decisions\n\n- \*\*Postgres for the ledger\.\*\* SQLite locks\. \(2026-12-24\) \^\w{4}\n$/);
  // It may settle more: that it does not, the session says.
  assert.equal(journal.find(id)?.sorted, false);
});

test("without the person's words nothing is written, and the model is told why", () => {
  const { file, say, record } = setUp();
  say("What do you think?", "I would take Postgres for the ledger.");
  assert.throws(() => record({ quote: "take Postgres for the ledger" }), /your own words/);
  assert.throws(() => record({ quote: "take Oracle" }), /wrote nothing like that/);
  assert.throws(() => record({ quote: "thin" }), /wrote nothing like that/);
  say("Take Redis everywhere", "", "agent");
  assert.throws(() => record({ quote: "Take Redis everywhere" }), /an agent or mag wrote/);
  assert.equal(existsSync(file("payments")), false);
});

test("what is replaced leaves the list, stays in the history, and comes back with Undo", () => {
  const { read, say, record, hub, file } = setUp();
  say("yes");
  const old = record({ decision: "SQLite for the ledger", reason: "Simple" });
  record({ decision: "Amounts in cents", reason: "" });
  const before = read("payments");
  say("no, Postgres");
  const next = record({ quote: "Postgres", replaces: [`^${old.change.entry}`] });
  assert.deepEqual(next.replaced, ["SQLite for the ledger."]);
  assert.equal(hub.own("payments").map(e => e.lead).join(" "), "Postgres for the ledger. Amounts in cents.");
  assert.match(read("payments", "decisions-history.md"), /^# Replaced decisions\n\n- \*\*SQLite for the ledger\.\*\* Simple\. \(2026-12-24\) \^\w{4}\n {2}Replaced 2026-12-24 by \^\w{4}: Postgres for the ledger\.\n$/);
  assert.equal(hub.standingOf(old.change).state, "replaced");
  hub.undo(next.change.change);
  assert.equal(read("payments"), before);
  assert.equal(hub.standingOf(old.change).state, "there");
  assert.equal(read("payments", "decisions-history.md").trim(), "# Replaced decisions");
  assert.ok(existsSync(file("payments")));
});

test("several replaced at once go back in their order", () => {
  const { read, say, record, hub } = setUp();
  say("yes");
  const ids = ["One rule", "Two rule", "Three rule", "Four rule"].map(decision => record({ decision, reason: "" }).change.entry);
  const before = read("payments");
  const next = record({ decision: "Other", reason: "", replaces: [ids[2] ?? "", ids[1] ?? ""] });
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["One rule.", "Other.", "Four rule."]);
  hub.undo(next.change.change);
  assert.equal(read("payments"), before);
});

test("one that is untrue in a part goes on in other words, with its place, its id and its date", () => {
  const { read, say, record, hub } = setUp();
  say("yes");
  const sync = record({ decision: "The person starts the sync with a button", reason: "Nothing runs in the background" });
  record({ decision: "Amounts in cents", reason: "" });
  const other = record({ decision: "Refunds start with the button too", reason: "", topic: "payments/refunds" });
  const before = [read("payments"), read("payments/refunds")];
  const next = record({
    decision: "The sync starts when the list is pulled down",
    reason: "",
    amends: [
      { entry: `^${sync.change.entry}`, now: "The person starts the sync by pulling the list down. Nothing runs in the background." },
      { entry: other.change.entry, now: "Refunds start with a pull too" },
    ],
  });
  assert.deepEqual(hub.own("payments").map(e => [e.id, e.text]).slice(0, 2), [
    [sync.change.entry, "**The person starts the sync by pulling the list down.** Nothing runs in the background. (2026-12-24)"],
    [hub.own("payments")[1]?.id, "**Amounts in cents.** (2026-12-24)"],
  ]);
  assert.equal(hub.own("payments/refunds")[0]?.lead, "Refunds start with a pull too.");
  assert.match(read("payments", "decisions-history.md"), /with a button\.\*\* Nothing runs in the background\. \(2026-12-24\) \^\w{4}\n {2}Changed 2026-12-24 by \^\w{4}: The sync starts/);
  assert.equal(hub.standingOf(sync.change).state, "amended");
  assert.throws(() => hub.undo(sync.change.change), /take that one back first/);
  hub.undo(next.change.change);
  assert.deepEqual([read("payments"), read("payments/refunds")], before);
  assert.equal(read("payments", "decisions-history.md").trim(), "# Replaced decisions");
  assert.equal(hub.standingOf(sync.change).state, "there");
});

test("Undo leaves an amended entry alone when it was changed again since", () => {
  const { say, record, hub, file, read } = setUp();
  say("yes");
  const old = record({ decision: "Sync with a button", reason: "" });
  const next = record({ decision: "No buttons", reason: "", amends: [{ entry: old.change.entry, now: "Sync with a pull" }] });
  writeFileSync(file("payments"), read("payments").replace("Sync with a pull", "Sync by voice"));
  assert.equal(hub.standingOf(old.change).state, "edited");
  hub.undo(next.change.change);
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["Sync by voice."]);
});

test("a mend keeps what the decision amended, and can add to it or replace it after all", () => {
  const { say, record, hub } = setUp();
  say("yes");
  const [one, two] = ["Sync with a button", "Stop with a button"].map(decision => record({ decision, reason: "" }).change.entry);
  const first = record({ decision: "No buttons", reason: "", amends: [{ entry: one ?? "", now: "Sync with a pull" }] });
  const id = first.change.entry;
  record({ entry: id, decision: "No buttons at all", reason: "", amends: [{ entry: two ?? "", now: "Stop with a swipe" }] });
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["Sync with a pull.", "Stop with a swipe.", "No buttons at all."]);
  const last = record({ entry: id, decision: "No buttons at all", reason: "", replaces: [two ?? ""] });
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["Sync with a pull.", "No buttons at all."]);
  assert.equal(last.change.amended?.length, 1);
  hub.undo(last.change.change);
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["Sync with a button.", "Stop with a button."]);
});

test("one written by hand gets an id when it is amended, and comes back letter for letter", () => {
  const { read, say, record, hub, file } = setUp();
  say("yes");
  const by = "# Our log\n\n## Decided\n\n* Sync with a button, *never* by itself\n  - as agreed\n\n| What | Why |\n|---|---|\n| Stop with a button | Safe |\n";
  mkdirSync(join(file("payments"), ".."), { recursive: true });
  writeFileSync(file("payments"), by);
  const [one, two] = hub.own("payments");
  const amends = [{ entry: one?.id ?? "", now: "Sync with a pull, never by itself" }, { entry: two?.id ?? "", now: "Stop with a swipe · Safe" }];
  const next = record({ decision: "No buttons", reason: "", amends });
  assert.match(read("payments"), /\n\* Sync with a pull, never by itself\. \^\w{4}\n/);
  assert.match(read("payments"), /\n\| Stop with a swipe \| Safe \^\w{4} \|\n/);
  assert.deepEqual(next.amended.map(a => a.was), [one?.id, two?.id]);
  const again = record({ entry: next.change.entry, decision: "No buttons at all", reason: "" });
  assert.deepEqual(again.amended.map(a => a.was), [one?.id, two?.id]);
  hub.undo(again.change.change);
  assert.equal(read("payments"), by);
});

test("a mend of an older decision does not bring its words back over newer ones", () => {
  const { say, record, hub } = setUp();
  say("yes");
  const old = record({ decision: "Sync with a button", reason: "" }).change.entry;
  const first = record({ decision: "No buttons", reason: "", amends: [{ entry: old, now: "Sync with a pull" }] });
  record({ decision: "Voice for everything", reason: "", amends: [{ entry: old, now: "Sync by voice" }] });
  record({ entry: first.change.entry, decision: "No buttons at all", reason: "" });
  assert.equal(hub.own("payments")[0]?.lead, "Sync by voice.");
});

test("a rule above is not amended from below: it is noted that the decision goes against it", () => {
  const { read, say, record } = setUp();
  say("yes");
  const rule = record({ decision: "Everything in UTC", reason: "" });
  const before = read("payments");
  const here = record({ decision: "Refunds in local time", reason: "", topic: "payments/refunds", amends: [{ entry: rule.change.entry, now: "Everything but refunds in UTC" }] });
  assert.deepEqual([here.against.length, here.amended.length], [1, 0]);
  assert.equal(read("payments"), before);
});

test("several decisions in one are sent back to be told apart", () => {
  const { file, say, record } = setUp();
  say("yes");
  assert.throws(() => record({ decision: "Three tabs; search is a button" }), /One call for each/);
  assert.throws(() => record({ amends: [{ entry: "zzzz", now: "x" }] }), /there is no decision "zzzz"/);
  assert.equal(existsSync(file("payments")), false);
  assert.match(record({ decision: "Lines end with `; ` as in Go" }).lead, /as in Go/);
});

test("an unknown id stops it before anything is written", () => {
  const { file, say, record } = setUp();
  say("yes");
  assert.throws(() => record({ replaces: ["zzzz"] }), /there is no decision "zzzz"/);
  assert.equal(existsSync(file("payments")), false);
});

test("a decision against a rule above holds only here, and the rule stays", () => {
  const { read, say, record } = setUp();
  say("yes");
  const rule = record({ decision: "Everything in UTC", reason: "" });
  const here = record({ decision: "Refunds in local time", reason: "The bank wants it", topic: "payments/refunds", replaces: [rule.change.entry] });
  assert.deepEqual(here.against.map(a => [a.topic, a.id]), [["payments", rule.change.entry]]);
  assert.match(read("payments"), /Everything in UTC/);
  assert.match(read("payments/refunds"), /Only here: "Everything in UTC" \(\^\w{4}\) holds elsewhere\./);
});

test("one that is lifted to a topic above leaves the one below", () => {
  const { say, record, hub } = setUp();
  say("yes");
  const low = record({ decision: "Refunds in UTC", reason: "", topic: "payments/refunds" });
  record({ decision: "Everything in UTC", reason: "", replaces: [low.change.entry] });
  assert.equal(hub.own("payments/refunds").length, 0);
  assert.equal(hub.own("payments").length, 1);
});

test("what a hand changed stands: neither Undo nor a mend goes over it", () => {
  const { read, say, record, hub, file } = setUp();
  say("yes");
  const done = record({});
  writeFileSync(file("payments"), read("payments").replace("SQLite locks", "Because I say so"));
  assert.equal(hub.standingOf(done.change).state, "edited");
  assert.throws(() => hub.undo(done.change.change), /changed by hand/);
  assert.throws(() => record({ entry: done.change.entry, decision: "Other" }), /changed it/);
  assert.match(read("payments"), /Because I say so/);
});

test("an entry recorded a moment ago can be mended: it says what it replaces after all", () => {
  const { say, record, hub } = setUp();
  say("yes");
  const old = record({ decision: "SQLite", reason: "" });
  const next = record({});
  const mended = record({ entry: next.change.entry, replaces: [old.change.entry] });
  assert.equal(mended.change.entry, next.change.entry);
  assert.equal(mended.change.change, next.change.change);
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["Postgres for the ledger."]);
  hub.undo(mended.change.change);
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["SQLite."]);
});

test("the person rewrites it, or moves it to the topic they mean", () => {
  const { read, say, record, hub, journal } = setUp();
  say("yes");
  const done = record({});
  hub.edit(done.change.change, "**Postgres 17.** Locks.", "payments");
  assert.match(read("payments"), /- \*\*Postgres 17\.\*\* Locks\. \(2026-12-24\) \^\w{4}\n/);
  hub.edit(done.change.change, "**Postgres 17.** Locks.", "payments/refunds");
  assert.equal(hub.own("payments").length, 0);
  assert.equal(hub.own("payments/refunds")[0]?.id, done.change.entry);
  const now = journal.changes()[0];
  assert.equal(now?.topic, "payments/refunds");
  assert.equal(now && hub.standingOf(now).state, "there");
});

test("the same said twice is one entry", () => {
  const { say, record, hub } = setUp();
  say("yes");
  record({});
  assert.equal(record({ reason: "Again" }).already, true);
  assert.equal(hub.own("payments").length, 1);
});

test("a topic can keep its decisions in a project's own file", () => {
  const { root, say, record, hub, read } = setUp();
  mkdirSync(join(root, "repo", "docs"), { recursive: true });
  writeFileSync(join(root, "repo", "docs", "decisions.md"), "# Log\n\nOurs.\n\n## Decided\n\n- **Rust.** Fast. (2026-12-01)\n\n## Rejected\n\n| What | Why |\n|---|---|\n| Go | GC |\n");
  writeFileSync(join(topicsDir(root), "payments", "context.md"), "---\ntitle: payments\ndecisions: repo/docs/decisions.md\n---\n");
  say("yes, and no Java");
  record({ decision: "Tokio", reason: "" });
  record({ decision: "Java", reason: "Heavy", kind: "dropped", quote: "no Java" });
  const text = readFileSync(join(root, "repo", "docs", "decisions.md"), "utf8");
  assert.match(text, /- \*\*Rust\.\*\* Fast\. \(2026-12-01\)\n- \*\*Tokio\.\*\* \(2026-12-24\) \^\w{4}\n\n## Rejected/);
  assert.match(text, /\| Go \| GC \|\n\| Java \| Heavy \^\w{4} \|\n$/);
  assert.equal(hub.own("payments").length, 4);
  assert.throws(() => read("payments"), /ENOENT/);
});

test("Claude can record a choice of its own: it says whose it is, sorts nothing, and never goes before the person's", () => {
  const { say, record, hub, read } = setUp();
  const words = say("Make the ledger, take Postgres");
  const theirs = record({ decision: "Postgres", reason: "", quote: "take Postgres" });
  const own = record({ decision: "Money is kept in cents", reason: "Floats lose", quote: "", by: "claude" });
  assert.match(read("payments"), /- \*\*Money is kept in cents\.\*\* Floats lose\. \(Claude, \d{4}-\d{2}-\d{2}\) \^\w{4}/);
  assert.deepEqual(hub.own("payments").map(e => [e.lead, e.by]), [["Postgres.", ""], ["Money is kept in cents.", "Claude"]]);
  assert.equal(own.change.message, words);
  assert.throws(() => record({ decision: "SQLite", reason: "", quote: "", by: "claude", replaces: [theirs.change.entry] }), /is the person's decision/);
  assert.throws(() => record({ decision: "Two of them", reason: "", quote: "", by: "claude", amends: [{ entry: theirs.change.entry, now: "Postgres 17." }] }), /is the person's decision/);
  // Theirs goes before it, as before any other.
  say("no, whole euros");
  record({ decision: "Money is kept in euros", reason: "", quote: "whole euros", replaces: [own.change.entry] });
  assert.deepEqual(hub.own("payments").map(e => [e.lead, e.by]), [["Postgres.", ""], ["Money is kept in euros.", ""]]);
});

test("a decision about the project goes to the list in its repository, one about how the person works stays in mag", () => {
  const { root, say, record, hub, read } = setUp();
  const repo = join(root, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  writeFileSync(join(topicsDir(root), "payments", "context.md"), "---\ntitle: payments\ncwd: repo\n---\nThe service.\n");
  createTopic(root, "payments", "Fees");
  say("In cents, and ask me before you deploy");
  const cents = record({ decision: "Money is kept in cents", reason: "", quote: "In cents", place: "project", topic: "payments/fees" });
  const asks = record({ decision: "Every deploy is asked for", reason: "", quote: "ask me before", place: "mag" });
  assert.match(readFileSync(join(repo, "docs", "decisions.md"), "utf8"), /^# Decisions\n\n- \*\*Money is kept in cents/);
  assert.match(read("payments"), /Every deploy is asked for/);
  assert.doesNotMatch(read("payments"), /cents/);
  // The topic that names the project's folder has it, and goes on with that list from now on.
  assert.match(readFileSync(join(topicsDir(root), "payments", "context.md"), "utf8"), /decisions: repo\/docs\/decisions\.md/);
  assert.deepEqual([cents.topic, asks.topic], ["payments", "payments"]);
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["Money is kept in cents.", "Every deploy is asked for."]);
  hub.undo(asks.change.change);
  assert.deepEqual(hub.own("payments").map(e => e.lead), ["Money is kept in cents."]);
  // Without a repository both are the same.
  createTopic(root, "", "Holidays");
  assert.match(record({ decision: "By train", reason: "", quote: "In cents", place: "project", topic: "holidays" }).change.file, /\.mag\/topics\/holidays\/decisions\.md$/);
});

test("words found only in a transcript count too, once the journal is brought up to it", () => {
  const { root, journal } = setUp();
  const hub = createDecisions({
    root,
    journal,
    now,
    refresh(session) {
      return journal.reconcile(session, { topic: "payments", items: [{ kind: "user", id: "u1", text: "Go with Postgres", images: 0, at: "2026-12-24T12:00:00Z" }] });
    },
  });
  const done = hub.record("s1", { decision: "Postgres", reason: "", quote: "go with postgres", topic: "payments", kind: "force", replaces: [] });
  assert.equal(journal.find(done.change.message)?.text, "Go with Postgres");
  appendFileSync(journal.fileOf("s1"), "{\"k\":\"said\",\"id\":");
  journal.said("s1", { topic: "payments", by: "owner", text: "after a crash" });
  assert.equal(journal.of("s1").messages.length, 2);
});
