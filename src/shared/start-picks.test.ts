import assert from "node:assert/strict";
import { test } from "node:test";
import { picksAbove, picksFrom, picksIn, withPicks, type StartPicks } from "./start-picks.ts";
import type { PermissionMode, Session } from "./types.ts";

test("a topic keeps what was last picked in it: the model, the effort and the mode", () => {
  const picks = withPicks(withPicks({}, "game", { mode: "plan" }), "game", { model: "opus", effort: "high", mode: "auto" });
  assert.deepEqual(picksIn(picks, "game"), { model: "opus", effort: "high", mode: "auto" });
  assert.deepEqual(picksIn(picks, "game/map"), {});
  assert.deepEqual(picksIn(picks, ""), {});
});

test("what is not picked in a topic is as in the nearest topic above that has it", () => {
  const picks: StartPicks = { "": { model: "sonnet", effort: "low" }, game: { model: "opus", mode: "auto" }, "game/map": { effort: "max" }, shop: { mode: "plan" } };
  assert.deepEqual(picksAbove(picks, "game/map/tiles"), { picks: { model: "opus", effort: "max", mode: "auto" }, from: { model: "game", effort: "game/map", mode: "game" } });
  assert.deepEqual(picksAbove(picks, "game/map"), { picks: { model: "opus", effort: "low", mode: "auto" }, from: { model: "game", effort: "", mode: "game" } });
  assert.deepEqual(picksAbove(picks, "game"), { picks: { model: "sonnet", effort: "low" }, from: { model: "", effort: "" } });
  // A topic beside it says nothing here, and nothing is above the workspace.
  assert.deepEqual(picksAbove(picks, "shop").picks, { model: "sonnet", effort: "low" });
  assert.deepEqual(picksAbove(picks, ""), { picks: {}, from: {} });
});

test("picking the default makes the topic forget that one, and a topic with no pick is not kept", () => {
  const picks: StartPicks = { game: { model: "opus", mode: "auto" }, shop: { mode: "plan" } };
  assert.deepEqual(withPicks(picks, "game", { model: "opus" }), { game: { model: "opus" }, shop: { mode: "plan" } });
  assert.deepEqual(withPicks(picks, "game", {}), { shop: { mode: "plan" } });
});

test("a list of before, with only a topic's mode as a word, is still read", () => {
  const before = { game: "auto", "game/map": "plan" } as StartPicks;
  assert.deepEqual(picksIn(before, "game"), { mode: "auto" });
  assert.deepEqual(picksAbove(before, "game/map/tiles"), { picks: { mode: "plan" }, from: { mode: "game/map" } });
  assert.deepEqual(withPicks(before, "game", { mode: "auto", effort: "high" }), { game: { mode: "auto", effort: "high" }, "game/map": "plan" });
});

test("never asking is not kept, nor taken from a list that has it", () => {
  assert.deepEqual(withPicks({ game: { mode: "auto" } }, "game", { mode: "bypassPermissions" }), {});
  assert.deepEqual(picksIn({ game: "bypassPermissions" }, "game"), {});
  assert.deepEqual(picksAbove({ game: { mode: "bypassPermissions", model: "opus" } }, "game/map").picks, { model: "opus" });
  assert.deepEqual(picksIn({ game: "nonsense" } as unknown as StartPicks, "game"), {});
  assert.deepEqual(picksIn({ game: { model: 5, effort: "" } } as unknown as StartPicks, "game"), {});
});

test("a session that goes on from another one starts as that one ran, but never without asking, whether that one is open or closed", () => {
  const source = (mode: PermissionMode | "", more: Partial<Session> = {}): Session =>
    ({ id: "a", topic: "shop", name: "a", createdAt: "", lastActiveAt: "", status: "your-turn", lastMessage: "", info: { model: "opus", effort: "high", mode, contextSize: 0 }, ...more });
  assert.deepEqual(picksFrom(source("plan"), { mode: "auto" }), { model: "opus", effort: "high", mode: "plan" });
  for (const more of [{}, { status: "closed", hidden: true }] as const) {
    assert.deepEqual(picksFrom(source("bypassPermissions", more), { mode: "auto", model: "sonnet" }), { model: "opus", effort: "high", mode: "auto" });
    assert.deepEqual(picksFrom(source("bypassPermissions", more), {}), { model: "opus", effort: "high" });
  }
});
