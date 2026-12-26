import { test } from "node:test";
import assert from "node:assert/strict";
import { holds, latest, marked, passage, snippet, stems } from "./find.ts";

test("all the words have to be there, in any form of them", () => {
  assert.ok(holds("Ми беремо гроші за підписку", stems("підписки гроші")));
  assert.ok(!holds("We ship maps", stems("ship books")));
  assert.ok(!holds("anything", stems("?")));
});

test("a text is shown from its start, or from a little before the words when they are far in it; without markdown", () => {
  assert.equal(snippet("- [ ] **Order** the [paper](https://shop.example)", stems("paper")), "Order the paper");
  const long = snippet(`${"before ".repeat(60)}the paper came${" after".repeat(80)}`, stems("paper"));
  assert.match(long, /^…before .*the paper came after.*…$/);
  assert.ok(long.length < 230);
});

test("the words are marked, whatever stands around them", () => {
  assert.deepEqual(marked("Paper (A4)", stems("paper a4")), [
    { text: "Paper", hit: true },
    { text: " (", hit: false },
    { text: "A4", hit: true },
    { text: ")", hit: false },
  ]);
  assert.deepEqual(marked("без підписок", stems("підписка")).map(p => p.text), ["без ", "підписок"]);
  assert.deepEqual(marked("Paper", []), [{ text: "Paper", hit: false }]);
});

test("of a file the paragraph or the item with most of the words is shown", () => {
  const text = "# Shop\n\nPaper is sold here.\n\n- order envelopes\n- order the paper for maps\n";
  assert.equal(passage(text, stems("order paper")), "- order the paper for maps");
});

test("what a fork took over from its parent is found once, in the parent", () => {
  const said = [
    { text: "one", at: "2026-12-02", fork: true, in: "fork" },
    { text: "one", at: "2026-12-01", fork: false, in: "parent" },
    { text: "two", at: "2026-12-03", fork: true, in: "fork" },
  ];
  assert.deepEqual(latest(said, 5).map(s => `${s.text} ${s.in}`), ["two fork", "one parent"]);
  assert.equal(latest(said, 1).length, 1);
});
