import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ChatItem } from "../shared/transcript.ts";
import type { Chat, HookEvent, Session } from "../shared/types.ts";
import { createMemory } from "./memory.ts";
import { createTopic, ensureWorkspace, journalDir, moveTopic, topicsDir } from "./workspace.ts";

const at = (minute: number): string => new Date(Date.UTC(2030, 0, 1, 10, minute)).toISOString();
const user = (id: string, text: string, minute: number): ChatItem => ({ kind: "user", id, text, images: 0, at: at(minute) });
const said = (id: string, text: string, minute: number): ChatItem => ({ kind: "assistant", id, text, at: at(minute) });
const prompt = (text: string): HookEvent => ({ hook_event_name: "UserPromptSubmit", session_id: "x", prompt: text });

const session = (id: string, patch: Partial<Session> = {}): Session => ({
  id,
  topic: "pay",
  name: `Session ${id}`,
  createdAt: at(0),
  lastActiveAt: at(0),
  status: "your-turn",
  lastMessage: "",
  ...patch,
});

const setUp = (list: readonly Session[], earlier: Readonly<Record<string, readonly string[]>> = {}) => {
  const root = mkdtempSync(join(tmpdir(), "mag-memory-"));
  ensureWorkspace(root);
  createTopic(root, "", "Pay");
  createTopic(root, "pay", "Refunds");
  const talks: Record<string, readonly ChatItem[]> = {};
  /** `quiet`: since when what is said in a session that runs has to be in its conversation. */
  const live = { sessions: list, quiet: "", runs: false, carries: [] as readonly string[], compactsAt: 0 };
  const clock = { now: new Date(at(0)) };
  const memory = createMemory({
    root,
    sessions: {
      list() {
        return live.sessions;
      },
      where(id: string) {
        return { resumeId: id, cwd: root, earlier: earlier[id] ?? [] };
      },
      quietSince() {
        return live.quiet;
      },
      running() {
        return live.runs;
      },
      carries(_: string, message: string) {
        return live.carries.includes(message);
      },
    } as never,
    readChat(id): Chat {
      return { stamp: `${id}:${talks[id]?.length ?? 0}`, items: talks[id] ?? [], tokens: 0, model: "" };
    },
    compactsAt() {
      return live.compactsAt;
    },
    standing(s) {
      return s.status;
    },
    now() {
      return clock.now;
    },
  });
  clock.now = new Date(at(30));
  const file = (topic: string, name: string) => join(topicsDir(root), topic, name);
  const record = (by: string, decision: string, quote: string, more: object = {}) =>
    memory.decisions.record(by, { decision, reason: "", quote, topic: "pay", kind: "force", replaces: [], ...more });
  return { root, memory, talks, live, clock, file, record };
};

test("a message that is not sorted comes back with the next one, three times at most, and never the one just sent", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1), said("a1", "Done. Cents or euros?", 2), user("u2", "cents", 3)];
  const first = memory.told("a", prompt("cents"));
  assert.match(first, /"Take Postgres"/);
  assert.doesNotMatch(first, /"cents"/);
  talks.a = [...talks.a, user("u3", "go on", 4)];
  assert.match(memory.told("a", prompt("go on")), /"cents" — it answered: "Done\. Cents or euros\?"/);
  memory.told("a", prompt("go on"));
  assert.doesNotMatch(memory.told("a", prompt("go on")), /Take Postgres/);
  assert.equal(memory.told("a", { ...prompt("go on"), agent_id: "sub" }), "");
  assert.equal(memory.told("a", prompt("/compact")), "");
});

test("nothing is brought up while a session plans, and all of it once the plan is accepted", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1), user("u2", "cents", 2)];
  for (const _ of [1, 2, 3, 4]) assert.equal(memory.told("a", { ...prompt("cents"), permission_mode: "plan" }), "");
  assert.equal(memory.told("a", { hook_event_name: "PostToolUse", session_id: "x", tool_name: "Read" }), "");
  const after = memory.told("a", { hook_event_name: "PostToolUse", session_id: "x", tool_name: "ExitPlanMode" });
  assert.match(after, /"Take Postgres"/);
  assert.match(after, /"cents"/);
});

test("an unsorted message stays on the page, and the chat says nothing of it", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = [user("u1", "Look at the logs", 1), user("u2", "Take Postgres", 2)];
  memory.refresh("a");
  const [logs] = memory.journal.of("a").messages;
  assert.equal(memory.settle([logs?.id ?? ""]), "Noted.");
  assert.deepEqual(memory.page("pay")?.waiting.map(w => [w.text, w.item]), [["Take Postgres", "u2"]]);
  assert.deepEqual(memory.chat("a")?.notes, {});
});

test("a page has what only the person can do there and in the topics under it, and is read again when that changes", () => {
  const { memory, root } = setUp([session("a")]);
  const backlog = join(topicsDir(root), "pay/refunds/backlog.md");
  writeFileSync(backlog, "## Waiting on you\n- [ ] Sign the contract\n\n## Later\n- [ ] Partial refunds\n");
  const page = memory.page("pay");
  assert.deepEqual(page?.onlyYou, [{ topic: "pay/refunds", text: "Sign the contract" }]);
  assert.equal(memory.page("pay", page?.stamp), null);
  writeFileSync(backlog, "## Waiting on you\n- [x] Sign the contract\n");
  assert.deepEqual(memory.page("pay", page?.stamp)?.onlyYou, []);
});

test("a chat is read again when the place it is summed up at moves, though nothing new was said", () => {
  const { memory, live } = setUp([session("a")]);
  const stamp = memory.chat("a")?.stamp;
  assert.equal(memory.chat("a", stamp), null);
  live.compactsAt = 367_000;
  assert.equal(memory.chat("a", stamp)?.compactsAt, 367_000);
});

test("the receipt keeps what was written then, and says what became of it", () => {
  const { memory, talks, file, record } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1), user("u2", "no, SQLite", 2)];
  const first = record("a", "Postgres for the ledger", "Take Postgres");
  const stamp = memory.chat("a")?.stamp;
  assert.equal(memory.chat("a", stamp), null);
  assert.deepEqual(memory.chat("a")?.notes?.u1?.receipts.map(r => [r.title, r.lead, r.state]), [["Pay", "Postgres for the ledger.", "there"]]);
  record("a", "SQLite for the ledger", "no, SQLite", { replaces: [first.change.entry] });
  const notes = memory.chat("a", stamp)?.notes;
  assert.equal(notes?.u1?.receipts[0]?.state, "replaced");
  assert.deepEqual(notes?.u2?.receipts[0]?.replaced, ["Postgres for the ledger."]);
  const own = file("pay", "decisions.md");
  writeFileSync(own, readFileSync(own, "utf8").replace("SQLite for the ledger", "SQLite for all of it"));
  assert.deepEqual(memory.chat("a")?.notes?.u2?.receipts.map(r => [r.lead, r.now, r.state]), [["SQLite for the ledger.", "SQLite for all of it.", "edited"]]);
  writeFileSync(own, "# Decisions\n");
  assert.equal(memory.chat("a")?.notes?.u2?.receipts[0]?.state, "gone");
});

test("what a topic is: written whole by a session that has seen it, shown with what changed, and taken back", () => {
  const { memory, talks, file, record } = setUp([session("a"), session("b")]);
  const about = file("pay", "context.md");
  writeFileSync(about, "---\ntitle: Pay\ncwd: repo\n---\nThe goal: get it live.\n\nFor one shop.\n");
  talks.a = [user("u1", "It is live now", 1)];
  memory.refresh("a");
  memory.context("a", "topic", () => "");
  assert.match(memory.writeContext("a", "pay", "The goal: keep it running.\n\nFor one shop.", "Payments of the shop"), /^Written/);
  assert.equal(readFileSync(about, "utf8"), "---\ntitle: Pay\ncwd: repo\nsummary: Payments of the shop\n---\n\nThe goal: keep it running.\n\nFor one shop.\n");
  const note = () => memory.chat("a")?.notes?.u1?.briefs[0];
  assert.deepEqual([note()?.came, note()?.gone, note()?.state], [["The goal: keep it running."], ["The goal: get it live."], "there"]);
  // Another session did not read it yet.
  assert.throws(() => memory.writeContext("b", "pay", "Something else entirely."), /has not seen all it says[\s\S]*keep it running/);
  assert.throws(() => memory.writeContext("a", "pay", "слово ".repeat(1000)), /5000 is the most/);
  memory.undoContext(note()?.change ?? "");
  assert.match(readFileSync(about, "utf8"), /get it live/);
  assert.equal(note()?.state, "undone");
  // A decision is held against its lines too, and a new session is not sent off with an old one.
  const told = memory.record("a", { decision: "The shop is live, so nothing is got live any more", reason: "", quote: "live now", topic: "pay", kind: "force", replaces: [] });
  assert.match(told, /- the description: "The goal: get it live\."/);
  assert.match(memory.behind("pay"), /written before this decision: "The shop is live/);
  assert.equal(memory.behind("pay"), "");
  record("a", "Two shops", "live now");
  assert.match(memory.behind("pay"), /2 decisions, the last of them/);
});

test("a topic with another name: where the old one still stands is told", () => {
  const { memory, talks, file, record } = setUp([session("a")]);
  writeFileSync(file("pay", "context.md"), "---\ntitle: Letters\n---\nTeapot is a shop.\n");
  talks.a = [user("u1", "Teapot is in Polish too", 1)];
  const { change } = record("a", "Teapot has a Polish version", "in Polish too");
  assert.equal(memory.renamed("pay", "Teapot"), `The old name "Teapot" still stands in the description, 1 decision (^${change.entry}). Mend what is said of today: write_context, write_state, record_decision with \`entry\` or \`amends\`. What tells of the past keeps it.`);
  assert.equal(memory.renamed("pay", "Lett"), "");
});

test("a decision on the page has the words it rests on and the way to them", () => {
  const { memory, talks, record } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1)];
  const { change } = record("a", "Postgres", "Take Postgres");
  assert.deepEqual(memory.page("pay")?.origins, { [change.entry]: { quote: "Take Postgres", session: "a", item: "u1", at: at(1) } });
});

test("a long message of the person that came as a paste is said to be their own", () => {
  const { memory } = setUp([session("a")]);
  memory.journal.said("a", { topic: "pay", by: "owner", text: "Line one\nline two" });
  assert.match(memory.told("a", prompt("<pasted_content id=\"1\">\nLine one\nline two\n</pasted_content>")), /the person wrote this message themself/);
  memory.journal.said("a", { topic: "pay", by: "agent", text: "Other\nwords" });
  assert.doesNotMatch(memory.told("a", prompt("<pasted_content id=\"1\">\nOther\nwords\n</pasted_content>")), /themself/);
});

test("what was said before /clear stays in the chat", () => {
  const { memory, talks } = setUp([session("a")], { a: ["old"] });
  talks.old = [user("u1", "first", 1)];
  talks.a = [user("u2", "second", 2)];
  assert.deepEqual(memory.chat("a")?.items.map(i => ("text" in i ? i.text : "")), ["first", "Cleared", "second"]);
});

const CLEARED: ChatItem = { kind: "command", id: "c", text: "/clear", at: at(5) };

test("of a run what was said stays, also when the harness deleted its conversation", () => {
  const { memory, talks } = setUp([session("a", { schedule: "pay/schedules/digest.md" })]);
  talks.a = [user("u1", "Make the digest", 1), said("a1", "Nothing new.", 2)];
  memory.told("a", { hook_event_name: "Stop", session_id: "a", last_assistant_message: "Nothing new." });
  talks.a = [];
  assert.deepEqual(memory.chat("a")?.items.map(i => ("text" in i ? i.text : "")), ["Make the digest", "Nothing new."]);
  assert.ok(memory.keptFile("a"));
});

test("the parts of one start are told apart from those of the next, however soon it comes", () => {
  const { memory, file } = setUp([session("a")]);
  assert.equal(memory.context("a", "state", () => "", "old"), "");
  writeFileSync(file("pay", "state.md"), "Ledger done.\n");
  assert.equal(memory.context("a", "state", () => "", "old"), "");
  assert.match(memory.context("a", "state", () => "", "new"), /Ledger done/);
});

test("a conversation in which nothing was said leaves no line in the chat: the person went back from it", () => {
  const { memory, talks } = setUp([session("a")], { a: ["fresh"] });
  talks.fresh = [CLEARED];
  talks.a = [user("u1", "Which one?", 1), said("a1", "Cents?", 2)];
  assert.deepEqual(memory.chat("a")?.items.map(i => ("text" in i ? i.text : "")), ["Which one?", "Cents?"]);
});

test("a session the harness compacted is told that what was said is a look away", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = [user("u1", "Which one?", 1), said("a1", "Cents?", 2)];
  assert.equal(memory.context("a", "said", () => "", "a"), "");
  const later = setUp([session("a")]);
  assert.match(later.memory.context("a", "said", () => "", "a", true), /was compacted[\s\S]*read_session \(session "a", `find`/);
});

test("after a compaction the messages that are not sorted come back whole, however often they were shown", () => {
  const { memory, talks } = setUp([session("a")]);
  const quoted = `> ${"We could keep the old price list for a week. ".repeat(20)}Shall I remove it?\n\nYes, remove all of it`;
  talks.a = [user("u1", quoted, 1), said("a1", "Done.", 2), user("u2", "go on", 3)];
  // While it has the conversation, both ends of a long one are enough to know it by.
  const first = memory.told("a", prompt("go on"));
  assert.match(first, /"> We could keep [^"]* … [^"]*Yes, remove all of it"/);
  assert.ok(first.length < 700);
  for (const _ of [1, 2, 3]) memory.told("a", prompt("go on"));
  assert.equal(memory.told("a", prompt("go on")), "");
  const whole = memory.context("a", "said", () => "", "a", true);
  assert.ok(whole.includes(quoted.replace(/\s+/g, " ")));
  assert.doesNotMatch(memory.context("a", "state", () => "", "a", true), /remove all of it/);
});

test("a decision made before a /clear keeps its receipt and its Undo after it", () => {
  const earlier: Record<string, readonly string[]> = {};
  const { memory, talks, record, file } = setUp([session("a")], earlier);
  talks.a = [user("u1", "Take Postgres", 1), said("a1", "Done.", 2)];
  memory.refresh("a");
  record("a", "Postgres", "Take Postgres");
  talks.old = talks.a;
  talks.a = [CLEARED, user("u2", "go on", 6)];
  earlier.a = ["old"];
  const receipt = memory.chat("a")?.notes?.u1?.receipts[0];
  assert.equal(receipt?.state, "there");
  memory.decisions.undo(receipt?.change ?? "");
  assert.doesNotMatch(readFileSync(file("pay", "decisions.md"), "utf8"), /Postgres/);
  assert.equal(memory.chat("a")?.notes?.u1?.receipts[0]?.state, "undone");
});

test("a message the harness never got is offered again once the session is closed", () => {
  const { memory, live } = setUp([session("a")]);
  const id = memory.journal.said("a", { topic: "pay", by: "owner", text: "lost words" });
  memory.journal.said("a", { topic: "pay", by: "owner", text: "/compact" });
  assert.deepEqual(memory.chat("a")?.unsent, []);
  live.sessions = [session("a", { status: "closed" })];
  assert.deepEqual(memory.chat("a")?.unsent?.map(m => m.text), ["lost words"]);
  memory.journal.drop("a", id);
  assert.deepEqual(memory.chat("a")?.unsent, []);
});

test("a message a session that runs did not take is said to be lost, also when a later one went in; one it took is not", () => {
  const { memory, live, clock, talks } = setUp([session("a")]);
  memory.journal.said("a", { topic: "pay", by: "owner", text: "of the process before" });
  clock.now = new Date(at(40));
  const lost = memory.journal.said("a", { topic: "pay", by: "owner", text: "swallowed" });
  memory.journal.said("a", { topic: "pay", by: "owner", text: "Use Postgres" });
  // It may still be on its way.
  assert.deepEqual([memory.missed("a"), memory.chat("a")?.unsent], [false, []]);
  const stamp = memory.chat("a")?.stamp;
  talks.a = [{ kind: "user", id: "u1", at: at(41), text: "Use Postgres", images: 0 }];
  live.quiet = at(35);
  assert.equal(memory.missed("a"), true);
  assert.deepEqual(memory.chat("a", stamp)?.unsent?.map(m => m.text), ["swallowed"]);
  memory.journal.drop("a", lost);
  assert.equal(memory.missed("a"), false);
});

test("what a process before was handed, or mag held for it, is still shown while the next one runs, until its receipt comes or it is dropped", () => {
  const { memory, live, clock, talks } = setUp([session("a")]);
  const say = (text: string, by: "owner" | "agent" | "mag", k: "held" | "handed") => {
    const id = memory.journal.said("a", { topic: "pay", by, text });
    memory.journal.put("a", id, k);
    return id;
  };
  const refund = say("Refund order 7", "owner", "handed");
  const receipt = say("Check receipt 8", "agent", "held");
  say("mag: it was closed", "mag", "handed");
  live.runs = true;
  live.carries = [refund, receipt];
  assert.deepEqual(memory.chat("a")?.unsent, []);
  // The next process, however soon it came after that one.
  live.carries = [];
  assert.deepEqual(memory.chat("a")?.unsent?.map(m => [m.text, m.unclear ?? false]), [["Refund order 7", true], ["Check receipt 8", false]]);
  assert.equal(memory.missed("a"), true);
  // The transcript had it after all: the message is the one it was.
  talks.a = [user("u1", "Refund order 7", 31)];
  assert.deepEqual(memory.chat("a")?.unsent?.map(m => m.text), ["Check receipt 8"]);
  assert.deepEqual(memory.journal.of("a").messages.map(m => [m.id === refund, m.uuid]), [[true, "u1"], [false, undefined], [false, undefined]]);
  // Sent again, it is on its way to the process that runs.
  clock.now = new Date(at(36));
  memory.journal.put("a", receipt, "handed");
  live.carries = [receipt];
  assert.deepEqual(memory.chat("a")?.unsent, []);
  live.quiet = at(35);
  assert.deepEqual(memory.chat("a")?.unsent?.map(m => [m.text, m.unclear ?? false]), [["Check receipt 8", false]]);
  memory.journal.drop("a", receipt);
  assert.equal(memory.missed("a"), false);
});

for (const [where, status] of [["the chat of a closed session", "closed"], ["the dot", "your-turn"], ["what is sent again", "starting"]] as const) {
  test(`a message that was taken as a part of another one is not lost: ${where}`, () => {
    const { memory, live, clock, talks } = setUp([session("a", { status, began: at(39) })]);
    live.quiet = at(39);
    const say = (text: string, minute: number) => {
      clock.now = new Date(at(minute));
      memory.journal.said("a", { topic: "pay", by: "owner", text });
    };
    const lost = (): readonly string[] => {
      if (status === "starting") return memory.untaken("a").map(m => m.text);
      return status === "closed" || memory.missed("a") ? (memory.chat("a")?.unsent ?? []).map(m => m.text) : [];
    };
    say("Fix the cart", 40);
    say("and the totals", 41);
    assert.deepEqual(lost(), ["Fix the cart", "and the totals"]);
    talks.a = [user("u1", "Fix the cartand the totals", 42)];
    assert.deepEqual(lost(), []);
    say("in euros", 43);
    assert.deepEqual(lost(), ["in euros"]);
  });
}

test("what was recorded from a part of a message stands under the whole, which is the person's", () => {
  const { memory, talks, clock, record } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1)];
  record("a", "Postgres for the ledger", "Take Postgres");
  memory.writeContext("a", "pay", "Payments of the shop.");
  memory.journal.said("a", { topic: "pay", by: "owner", text: "in euros" });
  clock.now = new Date(at(40));
  // The turn was stopped, and its message stood in the prompt when the next one was typed.
  talks.a = [user("u2", "Take Postgres in euros", 31)];
  memory.refresh("a");
  const whole = memory.journal.of("a").messages.at(-1);
  const told = () => Object.entries(memory.chat("a")?.notes ?? {}).map(([item, n]) => [item, n.message, n.by, n.receipts.map(r => r.lead), n.briefs.length]);
  assert.equal(whole?.text, "Take Postgres in euros");
  assert.deepEqual(told(), [["u2", whole.id, "owner", ["Postgres for the ledger."], 1]]);
  record("a", "Prices are in euros", "in euros");
  assert.deepEqual(told(), [["u2", whole.id, "owner", ["Postgres for the ledger.", "Prices are in euros."], 1]]);
  assert.deepEqual(memory.page("pay")?.waiting, []);
  assert.deepEqual(Object.values(memory.page("pay")?.origins ?? {}).map(o => o.item), ["u2", "u2"]);
});

test("the state is not written over what the session has not seen", () => {
  const { memory, file } = setUp([session("a")]);
  assert.match(memory.writeState("a", "pay", "Ledger done."), /^Written/);
  writeFileSync(file("pay", "state.md"), "By hand.\n");
  assert.throws(() => memory.writeState("a", "pay", "Ledger done, refunds next."), /It says now:\n\nBy hand\./);
  memory.writeState("a", "pay", "By hand. Refunds next.");
  assert.equal(readFileSync(file("pay", "state.md"), "utf8"), "By hand. Refunds next.\n");
  assert.throws(() => memory.writeState("a", "pay", "x".repeat(5000)), /a few short lines/);
});

test("a session starts with the rules above, what is in force, and the other sessions of its topic", () => {
  const { memory, talks, file, record } = setUp([session("a"), session("new"), session("kid", { topic: "pay/refunds", lastMessage: "Half done" })]);
  writeFileSync(file("", "context.md"), "---\ntitle: Shop\n---\nEverything in English.\n");
  talks.a = [user("u1", "Take Postgres", 1), user("u2", "and think of retries", 2)];
  record("a", "Postgres for the ledger", "Take Postgres");
  const part = (id: string, name: "topic" | "above" | "decisions" | "state") => memory.context(id, name, () => "");
  assert.match(part("kid", "above"), /Everything in English\.[\s\S]*Postgres for the ledger/);
  assert.doesNotMatch(part("kid", "state"), /Other sessions/);
  assert.match(part("a", "state"), /"Session kid" in "Refunds" · your-turn · Half done/);
  assert.match(part("new", "decisions"), /Postgres for the ledger/);
  assert.match(part("new", "state"), /"Session a" · your-turn/);
});

test("a message left unsorted in a session that does nothing goes to the next one that starts in the topic, once each start", () => {
  const { memory, talks, live } = setUp([session("a"), session("new"), session("kid", { topic: "pay/refunds" })]);
  talks.a = [user("u1", "Take Postgres", 1)];
  memory.refresh("a");
  assert.match(memory.context("new", "state", () => ""), /in the session "Session a"\): "Take Postgres"/);
  assert.doesNotMatch(memory.context("kid", "state", () => ""), /Take Postgres/);
  // With its next messages the new one only hears of its own.
  assert.doesNotMatch(memory.told("new", prompt("Go on")), /Take Postgres/);
  live.sessions = live.sessions.map(s => (s.id === "a" ? { ...s, status: "working" as const } : s));
  assert.doesNotMatch(memory.context("new", "state", () => "", "next"), /Take Postgres/);
});

test("that a topic was renamed is heard by the first of its sessions that does something, and by no other", () => {
  const { memory } = setUp([session("a"), session("b"), session("kid", { topic: "pay/refunds" })]);
  memory.tellTopic("pay", "The person renamed this topic.");
  assert.equal(memory.told("kid", prompt("Go on")), "");
  assert.match(memory.told("b", prompt("Go on")), /mag: The person renamed this topic\./);
  assert.equal(memory.told("a", prompt("Go on")), "");
});

test("a new decision is shown next to what was turned down before: it may take it up again", () => {
  const { memory, talks, record } = setUp([session("a")]);
  talks.a = [user("u1", "No tabs on the main screen", 1), user("u2", "Three tabs after all", 2)];
  const turned = record("a", "Tabs on the main screen", "No tabs on the main screen", { kind: "dropped" });
  const told = memory.record("a", { decision: "Three tabs on the main screen", reason: "", quote: "Three tabs after all", topic: "pay", kind: "force", replaces: [] });
  assert.ok(told.includes(`^${turned.change.entry} (turned down) Tabs on the main screen.`), told);
});

test("a new decision is held against whole entries, of the topics beside too, and against what was only leaned to", () => {
  const { root, memory, talks, record } = setUp([session("a")]);
  createTopic(root, "", "Mail");
  talks.a = [user("u1", "yes", 1), user("u2", "pull the list down", 2)];
  const mail = record("a", "The person starts the sync", "yes", { topic: "mail", reason: "With the button, for nothing runs in the background" });
  const lean = record("a", "Pull the list for a sync", "yes", { kind: "leaning" });
  const told = memory.record("a", { decision: "The sync starts when the list is pulled down", reason: "", quote: "pull the list down", topic: "pay", kind: "force", replaces: [] });
  assert.ok(told.includes(`- ^${mail.change.entry} (in "Mail") The person starts the sync. With the button, for nothing runs in the background.`), told);
  assert.match(told, new RegExp(`\\^${lean.change.entry} was only leaned to\\.`));
});

test("what is like a replaced entry is shown too, though it shares no word with the new decision", () => {
  const { memory, talks, record } = setUp([session("a")]);
  talks.a = [user("u1", "yes", 1), user("u2", "I cannot stand it", 2)];
  const old = record("a", "The look follows the prototype \"Letters\"", "yes");
  const rest = record("a", "Muted text as in the prototype \"Letters\"", "yes");
  for (let n = 0; n < 20; n++) record("a", `Another design rule${" again".repeat(n + 1)} number${n}`, "yes");
  const told = memory.record("a", { decision: "Another design", reason: "", quote: "cannot stand it", topic: "pay", kind: "force", replaces: [old.change.entry] });
  assert.ok(told.includes(`- ^${rest.change.entry} Muted text`), told);
  assert.equal(told.split(`^${rest.change.entry}`).length, 2);
});

test("the receipt says which older entries read otherwise since, and how they read before", () => {
  const { memory, talks, record } = setUp([session("a")]);
  talks.a = [user("u1", "with a button", 1), user("u2", "no, a pull", 2)];
  const first = record("a", "Sync with a button", "with a button", { reason: "Nothing runs by itself" });
  const told = memory.record("a", {
    decision: "No buttons for a sync",
    reason: "",
    quote: "no, a pull",
    topic: "pay",
    kind: "force",
    replaces: [],
    amends: [{ entry: first.change.entry, now: "Sync with a pull. Nothing runs by itself." }],
  });
  assert.match(told, /\^\w{4} reads now: Sync with a pull\. Nothing runs by itself\./);
  assert.doesNotMatch(told, /Hold it against/);
  const notes = memory.chat("a")?.notes;
  assert.equal(notes?.u1?.receipts[0]?.state, "amended");
  assert.deepEqual(notes?.u2?.receipts[0]?.amended, [
    { title: "Pay", topic: "pay", lead: "Sync with a pull.", before: "Sync with a button. Nothing runs by itself.", now: "Sync with a pull. Nothing runs by itself." },
  ]);
});

test("a moved topic keeps its receipts, its questions and what the person last knew of its decisions; a deleted one keeps nothing", () => {
  const { root, memory, talks, live, file, record } = setUp([session("a"), session("b", { topic: "pay/refunds" })]);
  createTopic(root, "", "Shop");
  talks.a = [user("u1", "Take Postgres", 1)];
  talks.b = [user("u2", "Refunds in cents", 1)];
  const first = record("a", "Postgres for the ledger", "Take Postgres");
  const second = record("b", "Refunds are in cents", "Refunds in cents", { topic: "pay/refunds" });
  memory.askWhich("a", "pay", { entry: first.change.entry, other: second.change.entry, why: "One of them", proposal: "The first" });
  memory.catchUp();
  memory.tellTopic("pay/refunds", "Something for the next one there.");
  const own = file("pay/refunds", "decisions.md");
  writeFileSync(own, `${readFileSync(own, "utf8")}- **A line put in by hand.**\n`);
  assert.equal(memory.page("pay/refunds")?.elsewhere?.added.length, 1);

  const to = moveTopic(root, "pay", { at: "in", by: "shop" });
  live.sessions = [session("a", { topic: "shop/pay" }), session("b", { topic: "shop/pay/refunds" })];
  memory.moved("pay", to);

  assert.deepEqual(memory.chat("a")?.notes?.u1?.receipts.map(r => [r.topic, r.title, r.state, r.file]), [["shop/pay", "Pay", "there", file("shop/pay", "decisions.md")]]);
  assert.deepEqual(memory.chat("b")?.notes?.u2?.receipts.map(r => [r.topic, r.state]), [["shop/pay/refunds", "there"]]);
  const page = memory.page("shop/pay/refunds");
  assert.equal(page?.elsewhere?.added.length, 1);
  assert.deepEqual(Object.keys(page?.origins ?? {}), [second.change.entry]);
  assert.deepEqual(page?.questions.map(q => [q.state, q.sides[1].file]), [["open", file("shop/pay/refunds", "decisions.md")]]);
  assert.match(memory.told("b", { hook_event_name: "PostToolUse", session_id: "x", tool_name: "Read" }), /Something for the next one there/);

  const known = () => readdirSync(join(journalDir(root), ".known")).map(name => (JSON.parse(readFileSync(join(journalDir(root), ".known", name), "utf8")) as { readonly file: string }).file);
  assert.equal(known().some(f => f.startsWith(join(topicsDir(root), "pay"))), false);
  assert.equal(known().includes(file("shop/pay/refunds", "decisions.md")), true);
  renameSync(join(topicsDir(root), "shop", "pay"), join(root, "trash"));
  memory.gone("shop/pay");
  assert.equal(known().some(f => f.startsWith(join(topicsDir(root), "shop", "pay"))), false);
});
