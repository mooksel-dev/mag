import assert from "node:assert/strict";
import { test } from "node:test";
import { plainModel } from "./session-info.ts";
import { dollarsLabel, isWarm, readingPrice, switchWords } from "./switch-cost.ts";

const AT = "2026-12-30T10:00:00Z";
const later = (minutes: number) => Date.parse(AT) + minutes * 60_000;
const chat = (tokens: number, minutes = 60) => ({ tokens, cached: { at: AT, minutes } });

test("a switch has the whole chat read at the other model's price while the provider still has it", () => {
  const priced = (model: string, tokens = 260_000) => dollarsLabel(readingPrice(chat(tokens), model) ?? NaN);
  assert.deepEqual(["claude-opus-5-6", "claude-fable-5-2[1m]", "claude-haiku-4-5-20251001"].map(m => priced(m)), ["$2.08", "$4.16", "$0.52"]);
  // Kept for five minutes only, it costs less to have it kept.
  assert.equal(readingPrice(chat(200_000, 5), "claude-opus-5-6"), 1);
  // Haiku 5.5 takes more for a long request.
  assert.deepEqual([priced("claude-haiku-5-5", 100_000), priced("claude-haiku-5-5", 200_000)], ["$0.02", "$0.20"]);
  assert.equal(readingPrice(chat(260_000), "shop-gateway-large"), undefined);
});

test("it costs nothing on top once nothing is kept, right after a compaction and before the first answer", () => {
  assert.deepEqual([59, 61].map(m => isWarm(chat(260_000), later(m))), [true, false]);
  assert.deepEqual([4, 6].map(m => isWarm(chat(260_000, 5), later(m))), [true, false]);
  assert.deepEqual([isWarm(chat(0), later(1)), isWarm({ tokens: 0 }, later(1))], [false, false]);
});

test("the list of models says what a switch costs now, or that it is free", () => {
  const words = (minutes: number, kept = 60) => switchWords(chat(291_000, kept), later(minutes));
  const costs = "The price beside a model is what a switch to it costs now: it has to read the whole chat (291k).";
  assert.equal(words(10), `${costs} After an hour without an answer a switch is free. API prices of December 2026.`);
  assert.equal(words(1, 5), `${costs} After five minutes without an answer a switch is free. API prices of December 2026.`);
  assert.equal(words(61), "A switch is free now. The price beside a model is what the next answer pays to read the whole chat (291k) with it. API prices of December 2026.");
  assert.equal(switchWords(chat(0), later(1)), "");
});

test("the words", () => {
  assert.deepEqual([2.08, 0.052, 0.001].map(dollarsLabel), ["$2.08", "$0.05", "<$0.01"]);
  assert.deepEqual(["claude-opus-5-6[1m]", "claude-haiku-4-5-20251001", "opus"].map(plainModel), ["claude-opus-5-6", "claude-haiku-4-5", "opus"]);
});
