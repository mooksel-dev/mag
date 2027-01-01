import assert from "node:assert/strict";
import { test } from "node:test";
import { changesFiles, isAbout, isLineOf, menuIn, passed, placesIn, promptsFrom } from "./go-back.ts";
import type { ChatItem } from "./transcript.ts";

const user = (id: string, text: string, more = {}): ChatItem => ({ kind: "user", id, text, images: 0, at: "", ...more });
const said = (id: string): ChatItem => ({ kind: "assistant", id, text: `Answer ${id}`, at: "" });
const tool = (id: string, name: string): ChatItem => ({ kind: "tool", id, name, summary: "", input: "", path: "", startedAt: "", tookMs: 0, edit: null, result: "", failed: false, done: true });
const note = (id: string, more = {}): ChatItem => ({ kind: "note", id, text: id, ...more });

test("one can go back to a message of the person's, and to an answer that a message follows, as far as the last compaction", () => {
  const left: ChatItem = { kind: "left", id: "l", at: "", items: [user("x", "Order glue"), said("y")] };
  const items = [user("a", "Old"), said("b"), note("cut", { cut: true }), user("c", "Order ink"), tool("t", "Edit"), said("d"), note("n"), left, { kind: "command", id: "m", text: "/model x", at: "" } as const, user("e", "And glue"), said("f"), tool("u", "Read"), said("g")];
  assert.deepEqual([...placesIn(items)], [["c", "c"], ["d", "m"], ["e", "e"]]);
  assert.deepEqual(promptsFrom(items, "c"), ["And glue", "/model x", "Order ink"]);
  assert.deepEqual(promptsFrom(items, "a"), []);
  assert.deepEqual([changesFiles(items, "c"), changesFiles(items, "e")], [true, false]);
  // Nobody typed the one that wakes a session; a picture from the terminal cannot be sent again.
  assert.deepEqual([...placesIn([user("a", "Look", { images: 1 }), said("b"), user("c", "Order")])], [["b", "c"], ["c", "c"]]);
});

const RULE = "▔".repeat(40);
const LIST = ["❯ Order ink", "⏺ Rewind", RULE, "  Rewind", "", "  Restore the code and/or conversation to the point before…", "", "    ↑ 3 more", "    Order ink", "    No code changes", "", "  ❯ > Which ink?…", "    ⚠ No code restore", "", "    (current)", "", "  ↑/↓ to navigate · enter to continue · esc to cancel"];
const ASK = [RULE, "  Rewind", "", "  Restore to the point before you sent this message:", "", "  │", "  │ > Which ink?", "  │ Black", "  │ (4s ago)", "", "  The conversation goes back to before this message.", "", "  ❯ 1. Restore code and conversation", "    2. Restore conversation", "    3. Never mind", "", "  enter to confirm · esc to go back"];

test("the menu of the harness is read off its screen: where the pointer is, and what it asks of the message picked", () => {
  const list = menuIn(LIST);
  assert.deepEqual([list?.kind, list?.kind === "list" && list.said], ["list", "> Which ink?…"]);
  const ask = menuIn(ASK);
  assert.deepEqual(ask?.kind === "ask" && [ask.said, ask.options, ask.picked], ["> Which ink?", ["Restore code and conversation", "Restore conversation", "Never mind"], 0]);
  assert.equal(menuIn(["❯ Rewind", "  Rewind", "⏺ The list is called", "  Rewind"]), null);
  // Half drawn, or at work: there, and nothing to go by.
  assert.equal(menuIn([...LIST.slice(0, 8), "  ❯ Order ink", ...LIST.slice(9)])?.kind, "other");
  assert.equal(menuIn([RULE, "  Rewind", "", "  Restoring…"])?.kind, "other");
});

test("a message is found in the list by its first line, and the same words said twice are told apart", () => {
  assert.ok(isLineOf("Order ink", "Order  ink "));
  assert.ok(isLineOf("Order ink…", "Order ink\nand paper"));
  assert.ok(!isLineOf("Order ink", "Order ink\nand paper"));
  assert.ok(!isLineOf("…", "Order ink"));
  assert.deepEqual(["Order ink", "Order i…", "Order glue", ""].map(line => isAbout(line, "Order ink\nand paper")), [true, true, false, false]);
  const messages = ["yes", "Order ink", "yes"];
  const walk = (...lines: readonly string[]) => lines.reduce((count, line) => passed(messages, count, line), 0);
  assert.equal(walk("(current)", "yes"), 1);
  assert.equal(walk("(current)", "yes", "/theme", "Order ink"), 2);
  assert.equal(walk("(current)", "yes", "/theme", "Order ink", "yes"), 3);
});

test("one goes back only in a conversation the harness still has, not in what is read from mag's copy", () => {
  const user = (id: string): ChatItem => ({ kind: "user", id, text: `Order ${id}`, images: 0, at: "" });
  const [before, after] = [user("before"), user("after")];
  const copy: ChatItem = { kind: "note", id: "copy-1", text: "From mag's copy", source: "copy" };
  const compacted: ChatItem = { kind: "note", id: "c", text: "Compacted", cut: true, compactionSummary: "Paper was ordered." };
  const cleared: ChatItem = { kind: "note", id: "cleared-1", text: "Cleared", cut: true };
  const cases: readonly (readonly [readonly ChatItem[], boolean])[] = [
    [[copy, before, after], false],
    [[copy, before, compacted, after], false],
    [[before, compacted, after], true],
    [[copy, before, cleared, after], true],
    [[copy, before, compacted, cleared, before, compacted, after], true],
    [[before, cleared, copy, compacted, after], false],
  ];
  for (const [items, may] of cases) assert.deepEqual([placesIn(items).has("after"), promptsFrom(items, "after").length > 0], [may, may], items.map(i => i.id).join());
});
