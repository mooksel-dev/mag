import assert from "node:assert/strict";
import { test } from "node:test";
import { keptItems, nextCopy, parseCopy, withLost } from "./conversation-copy.ts";
import { cardOf } from "./journal.ts";
import { myMessages, outcomes } from "./session-index.ts";
import { spokenIn } from "./tail.ts";
import { parseTranscript, readTranscript, type ChatItem } from "./transcript.ts";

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

const said = (id: string): ChatItem => ({ kind: "user", id, text: id, images: 0, at: "t" });
const back = (...ids: readonly string[]): ChatItem => ({ kind: "left", id: `left:${ids[0]}`, at: "t", items: ids.map(said) });
type Shown = string | readonly Shown[];
const shown = (items: readonly ChatItem[]): readonly Shown[] => items.map(i => (i.kind === "left" ? shown(i.items) : i.id));
/** A transcript with these lines and calls. */
const lines = (...ids: readonly string[]) => ({
  holds(id: string) {
    return ids.includes(id);
  },
  cameBack() {
    return undefined;
  },
});

test("what the transcript lost stays where it stood, and a second look changes nothing", () => {
  const all = ["a", "b", "c", "d"].map(said);
  const cases: readonly (readonly [now: readonly ChatItem[], holds: readonly string[], want: readonly Shown[]])[] = [
    [all, ["a", "b", "c", "d"], ["a", "b", "c", "d"]],
    [[], [], ["a", "b", "c", "d"]],
    [["c", "d", "e"].map(said), ["c", "d", "e"], ["a", "b", "c", "d", "e"]],
    [["a", "d"].map(said), ["a", "d"], ["a", "b", "c", "d"]],
    [["a", "b"].map(said), ["a", "b"], ["a", "b", "c", "d"]],
    // Another conversation stands under the name.
    [["x", "y"].map(said), ["x", "y"], ["a", "b", "c", "d", "x", "y"]],
  ];
  for (const [now, holds, want] of cases) {
    const next = nextCopy(now, all, lines(...holds));
    assert.deepEqual(shown(next), want);
    assert.deepEqual(nextCopy(now, next, lines(...holds)), next);
  }
});

test("what the person went back from goes the way the reader says", () => {
  const copy = ["a", "b", "c"].map(said);
  // Before any answer: the transcript has the line, and the chat does not.
  assert.deepEqual(shown(nextCopy(["a", "c"].map(said), copy, lines("a", "b", "c"))), ["a", "c"]);
  // After an answer: it is kept to look at, once.
  assert.deepEqual(shown(nextCopy([said("a"), back("b", "c"), said("d")], copy, lines("a", "b", "c", "d"))), ["a", ["b", "c"], "d"]);
  // Of what was gone back from, a part is lost: that comes back to where it was, and not as something said.
  const again = [said("a"), back("b", "c"), said("d"), said("e")];
  assert.deepEqual(shown(nextCopy([said("a"), back("b"), said("d")], again, lines("a", "b", "d"))), ["a", ["b", "c"], "d", "e"]);
  assert.deepEqual(shown(nextCopy([said("a"), back("c"), said("d")], again, lines("a", "c", "d"))), ["a", ["b"], ["c"], "d", "e"]);
  assert.deepEqual(shown(nextCopy([said("d")], again, lines("d"))), ["a", ["b", "c"], "d", "e"]);
});

test("a step takes its result from the transcript, and keeps it when the transcript lost that line", () => {
  const whole = parseTranscript([user("u1", "Order paper"), ...step("t1", "Read", { file_path: "/shop/prices.md" })].join("\n"));
  const half = parseTranscript([user("u1", "Order paper"), step("t1", "Read", { file_path: "/shop/prices.md" })[0] ?? ""].join("\n"));
  const holds = lines("u1", "t1");
  const isDone = (items: readonly ChatItem[]) => items.map(i => i.kind === "tool" && i.done);
  assert.deepEqual(isDone(nextCopy(half, [], holds)), [false, false]);
  assert.deepEqual(isDone(nextCopy(whole, nextCopy(half, [], holds), holds)), [false, true]);
  assert.deepEqual(isDone(nextCopy(half, nextCopy(whole, [], holds), holds)), [false, true]);
});

test("a question that stood when its transcript was deleted takes its answer from the transcript after that one", () => {
  const said = "Your questions have been answered: \"Which paper?\"=\"Recycled\". You can now continue.";
  const asks = step("q", "AskUserQuestion", { questions: [{ question: "Which paper?" }] }, said);
  const runs = step("t1", "Bash", { command: SECRET, description: "Count the paper" }, SECRET);
  const copy = keptItems(parseTranscript([user("u1", "Order paper"), runs[0], asks[0]].join("\n")));
  const after = readTranscript([runs[1], asks[1], user("u2", "Order ink")].join("\n"));
  for (const items of [withLost(after.items, copy, after), nextCopy(after.items, copy, after)]) {
    assert.deepEqual(items.map(i => i.id), ["u1", "t1", "q", "u2"]);
    assert.deepEqual(items.map(i => i.kind === "tool" && [i.summary, i.done, cardOf(i)?.text]), [false, ["Count the paper", true, undefined], ["Which paper?", true, "Recycled"], false]);
    // Of a step its own words and that it is done, as in every copy.
    assert.ok(!JSON.stringify(items).includes(SECRET));
    assert.deepEqual(nextCopy(after.items, items, after), nextCopy(after.items, copy, after));
  }
  // It was cut off, and nobody answered it.
  const cut = line({ type: "user", uuid: "r", timestamp: "t", message: { content: [{ type: "tool_result", tool_use_id: "q", is_error: true, content: "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown.]" }] } });
  const lost = readTranscript([cut, user("u2", "Order ink")].join("\n"));
  assert.deepEqual(withLost(lost.items, copy, lost).map(i => i.kind === "tool" && i.done), [false, false, false, false]);
});

test("a text that is no copy is told from one, also from the one an earlier mag wrote", () => {
  assert.deepEqual(parseCopy(JSON.stringify([said("a")])), [said("a")]);
  for (const text of ["", "{", "{\"items\":[]}", "[1]", "[{\"kind\":\"user\"}]"]) assert.equal(parseCopy(text), null, text);
});

test("what the copy knows of a going back or of an answer holds when the end of the transcript is lost", () => {
  const copy = [said("a"), back("b", "c"), said("d")];
  // The transcript as it was before the conversation went back.
  const before = ["a", "b", "c"].map(said);
  const holds = lines("a", "b", "c");
  assert.deepEqual(shown(withLost(before, copy, holds)), ["a", ["b", "c"], "d"]);
  const again = nextCopy(before, copy, holds);
  assert.deepEqual([shown(again), nextCopy(before, again, holds)], [["a", ["b", "c"], "d"], again]);

  const asks = step("q", "AskUserQuestion", { questions: [{ question: "Which paper?" }] }, "Your questions have been answered: \"Which paper?\"=\"Recycled\". You can now continue.");
  const [whole, half] = [parseTranscript(asks.join("\n")), parseTranscript(asks[0] ?? "")];
  const answers = (items: readonly ChatItem[]) => items.flatMap(i => (i.kind === "left" ? i.items : [i])).map(i => i.kind === "tool" && cardOf(i)?.text);
  const inLeft = (items: readonly ChatItem[]): readonly ChatItem[] => [{ kind: "left", id: "left:q", at: "t", items }];
  for (const put of [(items: readonly ChatItem[]) => items, inLeft]) {
    assert.deepEqual(answers(withLost(put(half), keptItems(put(whole)), lines("q"))), ["Recycled"]);
    assert.deepEqual(answers(nextCopy(put(half), keptItems(put(whole)), lines("q"))), ["Recycled"]);
  }
});

test("a chat of which nothing is lost is the reader's own, not a copy of it", () => {
  const now = [said("a"), back("b", "c"), said("d")];
  assert.equal(withLost(now, keptItems(now), lines("a", "b", "c", "d")), now);
});

test("the pull requests a step made stand in a copy by their addresses, with nothing else of the command or its output", () => {
  const url = "https://github.com/shop/web/pull/";
  const made = step("t1", "Bash", { command: `cd web && gh  pr create --title Prices --body "${SECRET}"`, description: "Open the pull request" }, `${SECRET}\n${url}7\nand ${url}8\nand ${url}7`);
  const all = [
    ...made,
    ...step("t2", "Bash", { command: "gh pr list" }, `${url}1`),
    ...step("t3", "Write", { file_path: "/shop/prices.md", content: SECRET }),
  ];
  const now = parseTranscript(all.join("\n"));
  const items = keptItems(now);
  assert.ok(!JSON.stringify(items).includes(SECRET));
  assert.deepEqual(items.map(i => i.kind === "tool" && [i.summary, i.input, i.result]), [["Open the pull request", "gh pr create", `${url}8\n${url}7`], ["", "", ""], ["prices.md", "", ""]]);
  assert.deepEqual(outcomes(items), outcomes(now));
  assert.deepEqual(outcomes(items).map(o => o.name), ["prices.md", "shop/web#7", "shop/web#8"]);
  // The transcript lost the line with the result.
  const half = parseTranscript(made[0] ?? "");
  for (const next of [nextCopy(half, items, lines("t1")), withLost(half, items, lines("t1"))]) assert.deepEqual(outcomes(next), outcomes(now));
});
