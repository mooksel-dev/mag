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

test("a version is one word, written with or without v, and no other version has it", () => {
  for (const query of ["1.2.3", "v1.2.3", "V1.2.3"]) {
    for (const text of ["The shop app 1.2.3 is out", "Out in v1.2.3.", "(V1.2.3-beta)"]) assert.ok(holds(text, stems(query)), `${query} in ${text}`);
    for (const text of ["v1.2.4", "1.2.30", "11.2.3", "0.1.2.3", "1.2.3.4", "v1", "1 2 3"]) assert.ok(!holds(text, stems(query)), `${query} in ${text}`);
  }
  assert.ok(!holds("v1.2.3", stems("1.2")));
  assert.deepEqual(marked("v1.2.4, then v1.2.3", stems("1.2.3")).filter(p => p.hit).map(p => p.text), ["v1.2.3"]);
  assert.match(snippet(`v1.2.30 ${"before ".repeat(60)}the till runs 1.2.3 now`, stems("v1.2.3")), /^….*runs 1\.2\.3 now$/);
});

test("what a fork took over from its parent is found once, in the parent; the same words said anew are each found", () => {
  const said = [
    { id: "a", at: "2026-12-02", fork: true, in: "fork" },
    { id: "a", at: "2026-12-01", fork: false, in: "parent" },
    { id: "b", at: "2026-12-03", fork: true, in: "fork" },
  ];
  assert.deepEqual(latest(said, 5).map(s => `${s.id} ${s.in}`), ["b fork", "a parent"]);
  assert.equal(latest(said, 1).length, 1);
});
