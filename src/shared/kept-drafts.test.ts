import assert from "node:assert/strict";
import { test } from "node:test";
import { keptText, readKept } from "./kept-drafts.ts";

test("drafts are kept as they were written, without the empty ones and without what is no draft", () => {
  const drafts = new Map([
    ["session:a", { text: "Order ten packs", pictures: ["/shop/.mag/journal/pictures/list.png"], files: [] }],
    ["topic:/shop\npayments", { text: " ", pictures: [], files: [] }],
    ["child:a", { text: "", pictures: ["/shop/.mag/journal/pictures/shelf.png"], files: [] }],
    ["child:b", { text: "", pictures: [], files: ["/Users/ann/Downloads/receipts.zip"] }],
  ]);
  assert.deepEqual([...readKept(keptText(drafts))], [["session:a", drafts.get("session:a")], ["child:a", drafts.get("child:a")], ["child:b", drafts.get("child:b")]]);
  assert.equal(readKept(null).size, 0);
  assert.equal(readKept("{").size, 0);
  assert.equal(readKept("{\"a\":1}").size, 0);
  // A draft kept before files could be put to a message is read as one without them.
  assert.deepEqual([...readKept(JSON.stringify([["a", { text: "x", pictures: [] }], ["b", { text: 1 }], "c", ["d"], ["e", { text: "y", pictures: [], files: [1] }]]))], [["a", { text: "x", pictures: [], files: [] }]]);
});

test("of many drafts the ones written last are kept", () => {
  const many = new Map(Array.from({ length: 250 }, (_, i) => [`session:${i}`, { text: `Order ${i}`, pictures: [], files: [] }]));
  const kept = readKept(keptText(many));
  assert.equal(kept.size, 200);
  assert.ok(!kept.has("session:49") && kept.has("session:50") && kept.has("session:249"));
});
