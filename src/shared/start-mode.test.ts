import assert from "node:assert/strict";
import { test } from "node:test";
import { modeIn, withMode, type StartModes } from "./start-mode.ts";

test("a topic keeps the mode last picked in it, for itself only", () => {
  const modes = withMode(withMode({}, "game", "plan"), "game", "auto");
  assert.equal(modeIn(modes, "game"), "auto");
  assert.equal(modeIn(modes, "game/map"), undefined);
  assert.equal(modeIn(modes, ""), undefined);
});

test("picking the default makes the topic forget", () => {
  assert.deepEqual(withMode({ game: "auto", shop: "plan" }, "game", undefined), { shop: "plan" });
});

test("never asking is not kept, nor taken from a list that has it", () => {
  assert.deepEqual(withMode({ game: "auto" }, "game", "bypassPermissions"), { game: "auto" });
  assert.equal(modeIn({ game: "bypassPermissions" }, "game"), undefined);
  assert.equal(modeIn({ game: "nonsense" } as unknown as StartModes, "game"), undefined);
});
