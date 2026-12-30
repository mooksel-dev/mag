import assert from "node:assert/strict";
import { test } from "node:test";
import { plainModel } from "./session-info.ts";
import { dollarsLabel, isWarm, switchPrice } from "./switch-cost.ts";

const AT = "2026-12-30T10:00:00Z";
const later = (minutes: number) => Date.parse(AT) + minutes * 60_000;
const chat = (tokens: number, minutes = 60) => ({ tokens, kept: { at: AT, minutes } });

test("a switch has the whole chat read at the other model's price while the provider still has it", () => {
  const priced = (model: string, tokens = 260_000) => dollarsLabel(switchPrice(chat(tokens), model, later(10)) ?? NaN);
  assert.deepEqual(["claude-opus-5-6", "claude-fable-5-2[1m]", "claude-haiku-4-5-20251001"].map(m => priced(m)), ["$2.08", "$4.16", "$0.52"]);
  // Kept for five minutes only, it costs less to have it kept.
  assert.equal(switchPrice(chat(200_000, 5), "claude-opus-5-6", later(1)), 1);
  // Haiku 5.5 takes more for a long request.
  assert.deepEqual([priced("claude-haiku-5-5", 100_000), priced("claude-haiku-5-5", 200_000)], ["$0.02", "$0.20"]);
  assert.equal(switchPrice(chat(260_000), "shop-gateway-large", later(10)), undefined);
});

test("it costs nothing on top once nothing is kept, right after a compaction and before the first answer", () => {
  assert.deepEqual([59, 61].map(m => isWarm(chat(260_000), later(m))), [true, false]);
  assert.deepEqual([4, 6].map(m => isWarm(chat(260_000, 5), later(m))), [true, false]);
  assert.equal(switchPrice(chat(260_000), "shop-gateway-large", later(61)), 0);
  assert.equal(switchPrice(chat(0), "claude-opus-5-6", later(1)), 0);
  assert.equal(switchPrice({ tokens: 0 }, "claude-opus-5-6", later(1)), 0);
});

test("the words", () => {
  assert.deepEqual([2.08, 0.052, 0.001].map(dollarsLabel), ["$2.08", "$0.05", "<$0.01"]);
  assert.deepEqual(["claude-opus-5-6[1m]", "claude-haiku-4-5-20251001", "opus"].map(plainModel), ["claude-opus-5-6", "claude-haiku-4-5", "opus"]);
});
