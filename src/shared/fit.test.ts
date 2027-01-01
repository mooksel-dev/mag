import assert from "node:assert/strict";
import { test } from "node:test";
import { readEntries } from "./decisions.ts";
import { fitDecisions, fitProse, givenIn, inPages, shares } from "./fit.ts";

const day = (i: number) => `2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`;
const many = (count: number, size: number): string =>
  `# Decisions\n\n${Array.from({ length: count }, (_, i) => `- **Decision number ${i}.** ${"why ".repeat(size)}end${i}. (${day(i)})`).join("\n")}\n`;

test("the short ones get all they need, the long ones share the rest", () => {
  assert.deepEqual(shares([10, 1000, 2000], 610), [10, 300, 300]);
  assert.deepEqual(shares([10, 20], 100), [10, 20]);
  assert.deepEqual(shares([], 100), []);
});

test("a file that fits goes letter for letter, with an id at every entry", () => {
  const text = fitDecisions("# Decisions\n\nA word first.\n\n- One.\n- Two.\n", 1000, "d.md");
  assert.match(text, /^A word first\.\n\n- One\. \^h\w{5}\n- Two\. \^h\w{5}$/);
});

test("a long file gives every lead and the newest in full, and cuts no entry", () => {
  const source = many(60, 60);
  const text = fitDecisions(source, 6000, "d.md");
  assert.ok(text.length <= 6000, String(text.length));
  for (let i = 0; i < 60; i++) assert.ok(text.includes(`Decision number ${i}.`), String(i));
  const whole = Array.from({ length: 60 }, (_, i) => i).filter(i => text.includes(`end${i}.`));
  assert.ok(whole.length > 3);
  assert.deepEqual(whole, Array.from({ length: whole.length }, (_, n) => 60 - whole.length + n));
  assert.equal(text.match(/\^h/g)?.length, 60);
  assert.ok(text.endsWith(`\n(${60 - whole.length} by their first words: all of them are in d.md.)`));
});

test("when even the leads do not fit, the oldest are counted and the file is named", () => {
  const text = fitDecisions(many(200, 2), 3000, "docs/d.md");
  assert.ok(text.length <= 3000);
  const [, short = "", left = ""] = /\n\((\d+) by their first words, (\d+) older ones not at all: all of them are in docs\/d\.md\.\)$/.exec(text) ?? [];
  assert.equal(Number(left), 200 - (text.match(/^- .* \^h\w{5}$/gm)?.length ?? 0));
  assert.equal(Number(short), 200 - Number(left) - (text.match(/ end\d+\. /g)?.length ?? 0));
  assert.ok(text.includes("Decision number 199."));
});

test("advice and numbers go first when there is no room, and are named", () => {
  const source = `${many(10, 40)}\n## Advice not answered yet\n\n- **Sell in May.** ${"x ".repeat(400)}\n`;
  const text = fitDecisions(source, 1500, "d.md");
  assert.ok(!text.includes("Sell in May"));
  assert.match(text, /It also has: "Advice not answered yet"/);
});

test("prose ends with a whole block and says where the rest is", () => {
  const text = fitProse("First paragraph.\n\n- item one\n  still one\n- item two\n\nLast paragraph that is long.", 75, "state.md");
  assert.equal(text, "First paragraph.\n\n- item one\n  still one\n… (the rest is in state.md)");
  assert.equal(fitProse("short", 100, "x"), "short");
  assert.match(fitProse(`One sentence. ${"word ".repeat(100)}`, 60, "x"), /^One sentence\.\n…/);
  assert.equal(fitProse("word ".repeat(100), 40, "x"), "word word word word\n… (the rest is in x)");
  assert.equal(fitProse("w".repeat(100), 40, "x"), "… (the rest is in x)");
});

test("two pages hold a file whole that one could not, and break between entries", () => {
  const source = many(30, 60);
  const pages = inPages(9300, 2, room => fitDecisions(source, room, "d.md"));
  assert.equal(pages.length, 1);
  const big = many(60, 60);
  const two = inPages(9300, 2, room => fitDecisions(big, room, "d.md"));
  assert.equal(two.length, 2);
  assert.ok(two.every(p => p.length <= 9300));
  assert.equal(readEntries(two.join("\n")).length, 60);
  assert.ok(two[1]?.startsWith("- **"));
  for (let i = 0; i < 60; i++) assert.ok(two.join("\n").includes(`end${i}.`), String(i));
});

test("pages stay within their size whatever the file", () => {
  for (const [count, size] of [[1, 5], [90, 40], [300, 3], [12, 900], [2, 6000]] as const) {
    const pages = inPages(9300, 2, room => fitDecisions(many(count, size), room, "d.md"));
    assert.ok(pages.length <= 2 && pages.every(p => p.length <= 9300), `${count} × ${size}: ${pages.map(p => p.length).join(", ")}`);
    assert.ok(pages.join("\n").includes(`Decision number ${count - 1}.`));
  }
});

test("what a page holds of each decision is read from the page: whole, its lead only, or nothing", () => {
  const source = `${many(300, 20)}- **Cents.** (2030-01-01) ^cent\n- See ^cent: a line that ends with another id\n  as told in ^cent\n`;
  const entries = readEntries(source);
  const text = fitDecisions(source, 9000, "d.md");
  const given = givenIn(text, source);
  for (const e of entries) {
    const end = /end\d+\./.exec(e.text)?.[0];
    if (end) assert.equal(given.get(e.id) ?? "left out", text.includes(` ${end}`) ? "whole" : text.includes(`^${e.id}`) ? "short" : "left out", e.lead);
  }
  assert.ok([...given.values()].includes("short") && given.size < entries.length);
  assert.equal(given.get("cent"), "whole");
  assert.deepEqual([...givenIn("See ^cent", source)], []);
  // Letter for letter, over two pages: each has its own.
  const short = many(60, 60);
  const pages = inPages(9300, 2, room => fitDecisions(short, room, "d.md")).map(p => givenIn(p, short));
  assert.deepEqual(pages.map(p => p.size).reduce((a, b) => a + b), 60);
  assert.ok(pages.every(p => p.size > 0 && [...p.values()].every(g => g === "whole")));
});
