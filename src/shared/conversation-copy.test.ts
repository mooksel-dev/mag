import assert from "node:assert/strict";
import { test } from "node:test";
import { keptItems } from "./conversation-copy.ts";
import { cardOf } from "./journal.ts";
import { myMessages } from "./session-index.ts";
import { spokenIn } from "./tail.ts";
import { parseTranscript, type ChatItem } from "./transcript.ts";

const SECRET = "till-code-4711";
const line = (value: object): string => JSON.stringify({ timestamp: "2030-01-01T10:00:00.000Z", ...value });
const user = (uuid: string, content: unknown, more: object = {}) => line({ type: "user", uuid, message: { role: "user", content }, ...more });
const answer = (uuid: string, text: string) => line({ type: "assistant", uuid, message: { content: [{ type: "text", text }] } });
const step = (id: string, name: string, input: object, result = SECRET) => [
  line({ type: "assistant", uuid: `l-${id}`, message: { content: [{ type: "tool_use", id, name, input }] } }),
  user(`r-${id}`, [{ type: "tool_result", tool_use_id: id, content: result }]),
];
const kept = (...lines: readonly string[]): readonly ChatItem[] => keptItems(parseTranscript(lines.join("\n")));

test("what was said is kept as it was said, with who said it and how it came", () => {
  const items = kept(
    user("u1", [{ type: "text", text: "Order paper" }, { type: "image" }]),
    answer("a1", "Ordered."),
    line({ type: "attachment", uuid: "u2", attachment: { type: "queued_command", prompt: "And ink" } }),
    user("u3", "Count the stock", { promptSource: "sdk" }),
  );
  const at = "2030-01-01T10:00:00.000Z";
  assert.deepEqual(items, [
    { kind: "user", id: "u1", text: "Order paper", images: 1, at },
    { kind: "assistant", id: "a1:0", text: "Ordered.", at },
    { kind: "user", id: "u2", text: "And ink", images: 0, at, midTurn: true },
    { kind: "user", id: "u3", text: "Count the stock", images: 0, at, sent: true },
  ]);
});

test("of a step it is kept that it was done, on which file and what for, and nothing it was given or gave back", () => {
  const items = kept(
    ...step("t1", "Bash", { command: `echo ${SECRET}`, description: "Open the till" }),
    ...step("t2", "Bash", { command: `echo ${SECRET}` }),
    ...step("t3", "WebFetch", { url: `https://shop.invalid/?key=${SECRET}` }),
    ...step("t4", "Grep", { pattern: SECRET, path: "/shop" }),
    ...step("t5", "Edit", { file_path: "/shop/prices.md", old_string: SECRET, new_string: SECRET }),
    ...step("t6", "mcp__mag__draw", { title: SECRET, code: `<svg>${SECRET}</svg>` }),
    ...step("t7", "mcp__crm__add_note", { description: SECRET }),
  );
  assert.ok(!JSON.stringify(items).includes(SECRET));
  assert.deepEqual(items.map(i => i.kind === "tool" && [i.name, i.summary, i.path, i.done]), [
    ["Bash", "Open the till", "", true],
    ["Bash", "", "", true],
    ["WebFetch", "", "", true],
    ["Grep", "", "", true],
    ["Edit", "prices.md", "/shop/prices.md", true],
    ["mcp__mag__draw", "", "", true],
    ["mcp__crm__add_note", "", "", true],
  ]);
  assert.deepEqual(items[0], {
    kind: "tool",
    id: "t1",
    name: "Bash",
    summary: "Open the till",
    input: "",
    path: "",
    startedAt: "2030-01-01T10:00:00.000Z",
    tookMs: 0,
    edit: null,
    result: "",
    failed: false,
    done: true,
  });
});

test("the agent a step sent is kept with it", () => {
  const [sent] = kept(...step("t1", "Agent", { description: "Count the shelves", prompt: SECRET }, `Async agent launched successfully.\nagentId: a1 (internal ID)`));
  assert.ok(sent?.kind === "tool" && !JSON.stringify(sent).includes(SECRET));
  assert.deepEqual([sent.summary, sent.agent], ["Count the shelves", { id: "a1", background: true }]);
});

test("a question the person answered and a plan they approved are kept with the answer", () => {
  const items = kept(
    ...step("q", "AskUserQuestion", { questions: [{ question: "Which paper?", options: [{ label: "Recycled" }] }] }, "Your questions have been answered: \"Which paper?\"=\"Recycled\". You can now continue."),
    ...step("p", "ExitPlanMode", { plan: "# Order paper on Monday" }, "User has approved your plan."),
  );
  const cards = items.map(i => (i.kind === "tool" ? cardOf(i) : null));
  assert.deepEqual(cards.map(c => c?.text), ["Recycled", "Approved the plan."]);
  assert.match(cards[0]?.answers ?? "", /Which paper\?/);
  assert.match(cards[1]?.answers ?? "", /Order paper on Monday/);
});

test("a command is kept without what it printed, also when that stands by itself", () => {
  const items = kept(
    user("c1", "<bash-input>cat till.txt</bash-input>"),
    user("c2", `<bash-stdout>${SECRET}</bash-stdout><bash-stderr></bash-stderr>`),
    user("c3", `<bash-stdout>${SECRET}</bash-stdout><bash-stderr></bash-stderr>`),
    line({ type: "system", uuid: "c4", subtype: "local_command", content: `<local-command-stdout>${SECRET}</local-command-stdout>` }),
    user("c5", "<command-message>tidy</command-message>\n<command-name>/tidy</command-name>"),
  );
  assert.deepEqual(items.map(i => (i.kind === "command" ? [i.text, i.output, i.prompt] : i.kind)), [["! cat till.txt", undefined, undefined], ["/tidy", undefined, true]]);
});

test("the notes mag words itself are kept, and of a compaction the summary, which is nobody's words", () => {
  const summary = "This session is being continued. The person wants recycled paper.";
  const items = kept(
    user("u1", "Order paper"),
    user("s", summary, { isCompactSummary: true }),
    user("i", [{ type: "text", text: "[Request interrupted by user]" }]),
    line({ type: "assistant", uuid: "e", isApiErrorMessage: true, message: { model: "<synthetic>", content: [{ type: "text", text: "API Error: Overloaded" }] } }),
    user("n", "<task-notification>\n<summary>Background command \"Run the till\" completed (exit code 0)</summary>\n</task-notification>"),
  );
  assert.deepEqual(items.flatMap(i => (i.kind === "note" ? [[i.text, i.cut ?? i.stopped ?? i.failed ?? i.task]] : [])), [["Compacted", true], ["Interrupted", true], ["API Error: Overloaded", true], ["“Run the till” finished", true]]);
  const compacted = items[1];
  assert.equal(compacted?.kind === "note" && compacted.compactionSummary, summary);
  assert.deepEqual(myMessages(items).map(m => m.id), ["u1"]);
  assert.deepEqual(spokenIn(items).map(s => s.text), ["Order paper"]);
});

test("what a conversation went back from is kept in its place, made small the same way", () => {
  const items = keptItems([{ kind: "left", id: "left:u1", at: "t", items: parseTranscript([user("u1", "Order ink"), ...step("t1", "Bash", { command: SECRET })].join("\n")) }]);
  assert.ok(!JSON.stringify(items).includes(SECRET));
  assert.deepEqual(items.map(i => i.kind === "left" && i.items.map(inner => inner.id)), [["u1", "t1"]]);
});
