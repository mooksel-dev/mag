import assert from "node:assert/strict";
import { test } from "node:test";
import { atFile, atToken, cutMiddle, inFolder, rankFiles, withFile } from "./at-files.ts";

const SHOP = [
  "README.md",
  "orders/paper.md",
  "orders/2026/paper-prices.md",
  "src/cart.ts",
  "src/cart.test.ts",
  "src/checkout/card.tsx",
  "src/checkout/pay.ts",
  "docs/carriers and tariffs.md",
  "site/pages/cart/index.html",
];

const found = (query: string, limit?: number): readonly string[] => rankFiles(SHOP, query, limit).paths;

test("a file is being named from an \"@\" that begins a word up to the caret", () => {
  assert.deepEqual(atToken("@", 1), { start: 0, end: 1, query: "" });
  assert.deepEqual(atToken("@src/ca", 7), { start: 0, end: 7, query: "src/ca" });
  assert.deepEqual(atToken("Look at @car and say", 12), { start: 8, end: 12, query: "car" });
  assert.deepEqual(atToken("Look at @car and say", 10), { start: 8, end: 10, query: "c" });
  assert.deepEqual(atToken("First\n@pa", 9), { start: 6, end: 9, query: "pa" });
  assert.deepEqual(atToken("in @packages/@shop/ca", 21), { start: 3, end: 21, query: "packages/@shop/ca" });
});

test("no file is being named in an address, after the name's end or before its \"@\"", () => {
  assert.equal(atToken("Write to olena@shop.example", 27), null);
  assert.equal(atToken("Look at @car and say", 13), null);
  assert.equal(atToken("Look at @car and say", 20), null);
  assert.equal(atToken("Look at @car", 8), null);
  assert.equal(atToken("at 5 @ the shop", 7), null);
  assert.equal(atToken("", 0), null);
});

test("in quotes the name being typed may have spaces", () => {
  assert.deepEqual(atToken("See @\"carriers and t", 20), { start: 4, end: 20, query: "carriers and t" });
  assert.equal(atToken("See @\"docs/carriers and tariffs.md\" and", 39), null);
  assert.equal(atToken("See @\"carriers\nand", 18), null);
});

test("the file takes the place of what was typed of it, with a space behind it", () => {
  const text = "Look at @car and say";
  const token = atToken(text, 12);
  assert.ok(token);
  assert.deepEqual(withFile(text, token, "src/cart.ts"), { text: "Look at @src/cart.ts and say", caret: 21 });
  const end = atToken("Read @pap", 9);
  assert.ok(end);
  assert.deepEqual(withFile("Read @pap", end, "orders/paper.md"), { text: "Read @orders/paper.md ", caret: 22 });
  const middle = atToken("Read @paper", 9);
  assert.ok(middle);
  assert.deepEqual(withFile("Read @paper", middle, "orders/paper.md"), { text: "Read @orders/paper.md er", caret: 22 });
});

test("a path with spaces goes in quotes, as the harness reads it", () => {
  assert.equal(atFile("src/cart.ts"), "@src/cart.ts");
  assert.equal(atFile("docs/carriers and tariffs.md"), "@\"docs/carriers and tariffs.md\"");
  const token = atToken("See @\"carriers and t", 20);
  assert.ok(token);
  assert.deepEqual(withFile("See @\"carriers and t", token, "docs/carriers and tariffs.md"), { text: "See @\"docs/carriers and tariffs.md\" ", caret: 36 });
});

test("a name that begins with what was typed is first, then a name that has it, then a folder", () => {
  assert.deepEqual(found("cart", 3), ["src/cart.ts", "src/cart.test.ts", "site/pages/cart/index.html"]);
  assert.deepEqual(found("paper"), ["orders/paper.md", "orders/2026/paper-prices.md"]);
  assert.deepEqual(found("prices"), ["orders/2026/paper-prices.md"]);
  assert.deepEqual(found("checkout"), ["src/checkout/pay.ts", "src/checkout/card.tsx"]);
  assert.deepEqual(found("src/ca", 2), ["src/cart.ts", "src/cart.test.ts"]);
});

test("the letters typed may stand apart, in their order: in the name before in the path", () => {
  assert.deepEqual(found("cart").slice(3), ["src/checkout/card.tsx", "docs/carriers and tariffs.md"]);
  assert.deepEqual(found("crt"), ["src/cart.ts", "src/cart.test.ts", "src/checkout/card.tsx", "docs/carriers and tariffs.md", "site/pages/cart/index.html"]);
  assert.deepEqual(found("sct", 4), ["src/cart.ts", "src/cart.test.ts", "src/checkout/pay.ts", "src/checkout/card.tsx"]);
  assert.deepEqual(found("READ", 1), ["README.md"]);
  assert.deepEqual(found("carriers and t"), ["docs/carriers and tariffs.md"]);
  assert.deepEqual(found("zzz"), []);
});

test("only the best are given, with how many more fit; nothing typed fits nothing", () => {
  assert.deepEqual(rankFiles(SHOP, "c", 2), { paths: ["src/cart.ts", "src/checkout/card.tsx"], more: 5, all: 9 });
  assert.deepEqual(rankFiles(SHOP, ""), { paths: [], more: 0, all: 9 });
  assert.deepEqual(rankFiles(SHOP, "  "), { paths: [], more: 0, all: 9 });
  assert.deepEqual(rankFiles([], "cart"), { paths: [], more: 0, all: 0 });
});

test("a row has the file's name and its folder, a long one without its middle", () => {
  assert.deepEqual(inFolder("src/checkout/card.tsx"), { name: "card.tsx", folder: "src/checkout" });
  assert.deepEqual(inFolder("README.md"), { name: "README.md", folder: "" });
  assert.equal(cutMiddle("src/checkout", 20), "src/checkout");
  assert.equal(cutMiddle("orders/2026/spring/paper/prices", 16), "order…per/prices");
});
