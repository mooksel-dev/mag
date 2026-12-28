import assert from "node:assert/strict";
import { test } from "node:test";
import { keptText, readKept } from "./kept-drafts.ts";

test("drafts are kept as they were written, without the empty ones and without what is no draft", () => {
  const drafts = new Map([
    ["session:a", { text: "Order ten packs", pictures: ["/shop/.mag/journal/pictures/list.png"] }],
    ["topic:/shop\npayments", { text: " ", pictures: [] }],
    ["child:a", { text: "", pictures: ["/shop/.mag/journal/pictures/shelf.png"] }],
  ]);
  assert.deepEqual([...readKept(keptText(drafts))], [["session:a", drafts.get("session:a")], ["child:a", drafts.get("child:a")]]);
  assert.equal(readKept(null).size, 0);
  assert.equal(readKept("{").size, 0);
  assert.equal(readKept("{\"a\":1}").size, 0);
  assert.deepEqual([...readKept(JSON.stringify([["a", { text: "x", pictures: [] }], ["b", { text: 1 }], "c", ["d"]]))], [["a", { text: "x", pictures: [] }]]);
});

test("of many drafts the ones written last are kept", () => {
  const many = new Map(Array.from({ length: 250 }, (_, i) => [`session:${i}`, { text: `Order ${i}`, pictures: [] }]));
  const kept = readKept(keptText(many));
  assert.equal(kept.size, 200);
  assert.ok(!kept.has("session:49") && kept.has("session:50") && kept.has("session:249"));
});
