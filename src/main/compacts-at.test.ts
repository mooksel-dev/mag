import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compactsAt } from "./compacts-at.ts";

const setUp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mag-compacts-"));
  const at = { mine: join(dir, "home", ".claude"), shop: join(dir, "shop", ".claude"), managed: join(dir, "managed") };
  const files = { mine: "settings.json", shop: "settings.json", managed: "managed-settings.json" };
  return {
    says(whose: keyof typeof at, value: unknown) {
      mkdirSync(at[whose], { recursive: true });
      writeFileSync(join(at[whose], files[whose]), JSON.stringify(value));
    },
    of(model: string, contextSize = 1_000_000, env: Readonly<Record<string, string>> = {}) {
      return compactsAt({ model, contextSize }, join(dir, "shop"), { HOME: join(dir, "home"), ...env }, at.managed);
    },
  };
};

test("without a setting: about 400k for a model with 1M of its own, the window's end for the rest", () => {
  const { of } = setUp();
  assert.deepEqual(["claude-opus-5-6", "claude-fable-5-2", "claude-sonnet-5", "claude-haiku-5-5", "claude-opus-4-7"].map(m => of(m)), [367_000, 367_000, 367_000, 367_000, 367_000]);
  assert.deepEqual([of("claude-sonnet-4-6[1m]"), of("claude-opus-4-6", 200_000), of("shop-gateway-large", 200_000)], [967_000, 167_000, 167_000]);
  // What the model has is not known yet.
  assert.equal(of("claude-opus-5-6", 0), 0);
});

test("a window that is set: the model's own before the one for all, the nearer file before the farther, the environment before both", () => {
  const { says, of } = setUp();
  says("mine", { autoCompactWindow: 300_000, modelSettings: { "claude-fable-5-2": { autoCompactWindow: 1_000_000 }, "claude-opus-5-6": { effortLevel: "high" } } });
  assert.deepEqual([of("claude-fable-5-2[1m]"), of("claude-opus-5-6")], [967_000, 267_000]);
  says("shop", { modelSettings: { "claude-fable-5-2": { autoCompactWindow: "auto" } } });
  assert.deepEqual([of("claude-fable-5-2"), of("claude-opus-5-6")], [367_000, 267_000]);
  says("managed", { autoCompactWindow: 200_000 });
  assert.equal(of("claude-fable-5-2"), 167_000);
  const env = (CLAUDE_CODE_AUTO_COMPACT_WINDOW: string) => of("claude-opus-5-6", 1_000_000, { CLAUDE_CODE_AUTO_COMPACT_WINDOW });
  assert.deepEqual([env("500k"), env("1M"), env("600000"), env("200"), env("much")], [467_000, 967_000, 567_000, 67_000, 167_000]);
  // What a settings file puts into the environment goes before what the shell gave.
  says("shop", { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: 800_000 } });
  assert.equal(env("500k"), 767_000);
  says("shop", {});
  // Never more than the model has.
  assert.equal(of("claude-opus-5-6", 200_000, { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "1M" }), 167_000);
});

test("turned off, it is summed up nowhere", () => {
  const { says, of } = setUp();
  assert.equal(of("claude-opus-5-6", 1_000_000, { DISABLE_AUTO_COMPACT: "1" }), 0);
  says("mine", { env: { DISABLE_AUTO_COMPACT: "1" } });
  assert.equal(of("claude-opus-5-6"), 0);
  says("mine", { autoCompactEnabled: false });
  assert.equal(of("claude-opus-5-6"), 0);
  says("shop", { autoCompactEnabled: true });
  assert.equal(of("claude-opus-5-6"), 367_000);
});
