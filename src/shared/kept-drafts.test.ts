import assert from "node:assert/strict";
import { test } from "node:test";
import { keptText, movedDraft, readKept, sourceDraft, topicDraft, withGivenBack, type PickedForOne, type Written } from "./kept-drafts.ts";
import { withPut } from "./pictures.ts";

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

test("what is written to go on from something is kept apart from the topic's own box, and from every other thing to go on from", () => {
  const places = [
    topicDraft("/shop", "payments"),
    topicDraft("/other", "payments"),
    sourceDraft({ kind: "session", session: "a" }),
    sourceDraft({ kind: "coordinator", session: "a" }),
    sourceDraft({ kind: "report", report: "a" }),
    sourceDraft({ kind: "session", session: "b" }),
  ];
  assert.equal(new Set(places).size, places.length);
  // Drafts of before stand under the same place.
  assert.equal(places[0], "topic:/shop\npayments");
});

test("a moved or renamed topic takes along what is written in its box and in those under it, and nothing else moves", () => {
  const moved = (place: string) => movedDraft(place, "/shop", "payments", "money/pay");
  assert.equal(moved(topicDraft("/shop", "payments")), topicDraft("/shop", "money/pay"));
  assert.equal(moved(topicDraft("/shop", "payments/refunds")), topicDraft("/shop", "money/pay/refunds"));
  for (const place of [topicDraft("/shop", ""), topicDraft("/shop", "payments-old"), topicDraft("/other", "payments"), sourceDraft({ kind: "session", session: "a" }), "session:a", "child:a"]) {
    assert.equal(moved(place), place);
  }
});

test("a message that did not go is in its box as it was written, before what was typed since", () => {
  const [picture, other] = ["/shop/.mag/journal/pictures/list.png", "/shop/.mag/journal/pictures/shelf.png"];
  const [file, folder] = ["/shop/orders.csv", "/shop/old receipts"];
  const message = withPut("Order ten packs", [picture], [file, folder]);
  assert.deepEqual(withGivenBack({ text: "", pictures: [], files: [] }, message), { text: "Order ten packs", pictures: [picture], files: [file, folder] });
  assert.deepEqual(withGivenBack({ text: "And two more", pictures: [other], files: [file] }, message), { text: "Order ten packs\nAnd two more", pictures: [picture, other], files: [file, folder] });
  assert.deepEqual(withGivenBack({ text: "And two more", pictures: [], files: [] }, withPut("", [picture])), { text: "And two more", pictures: [picture], files: [] });
});

test("what is picked for the one session a message starts is kept with the message, but never that it asks nothing", () => {
  const written = { text: "Take the spring market over", pictures: [], files: [] };
  const picked: PickedForOne = { options: { model: "opus", effort: "high", mode: "plan" }, folder: "/shop/stall", unticked: ["van m1"] };
  const again = (...drafts: readonly (readonly [string, unknown])[]) => [...readKept(keptText(new Map(drafts as readonly (readonly [string, Written])[])))].map(([, draft]) => draft);
  assert.deepEqual(again(["a", { ...written, picked }], ["b", { ...written, picked: { folder: null } }]), [{ ...written, picked }, { ...written, picked: { folder: null } }]);
  assert.deepEqual(again(["a", { ...written, picked: { options: { model: "opus", mode: "bypassPermissions" } } }]), [{ ...written, picked: { options: { model: "opus" } } }]);
  // With nothing written there is no such session yet.
  assert.deepEqual(again(["a", { ...written, text: " ", picked }]), []);
  // What says nothing is left out, and the message stays.
  for (const nothing of [{}, { options: {} }, null, 5, { options: "x", folder: 1, unticked: [2] }]) assert.deepEqual(again(["a", { ...written, picked: nothing }]), [written]);
  // A start that is refused gives the message back to what was picked for it.
  assert.deepEqual(withGivenBack({ ...written, text: "", picked }, "Take the spring market over"), { ...written, picked });
});
