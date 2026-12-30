import { test } from "node:test";
import { alwaysOf } from "./ask-always.ts";
import assert from "node:assert/strict";
import { EMPTY_INFO, footerInfo, infoFromHook, isSameModel, modelLabel, modelNamed, modelToKeep, tokensLabel, whyItRunsSo } from "./session-info.ts";

test("info from a hook: what it says, the rest kept", () => {
  const info = infoFromHook(EMPTY_INFO, {
    hook_event_name: "Stop",
    session_id: "s",
    model: "claude-haiku-5-5",
    effort: { level: "medium" },
    permission_mode: "auto",
    context_window: { context_window_size: 1_000_000 },
  });
  assert.deepEqual(info, { model: "claude-haiku-5-5", effort: "medium", mode: "auto", contextSize: 1_000_000 });
  assert.deepEqual(infoFromHook(info, { hook_event_name: "UserPromptSubmit", session_id: "s", permission_mode: "plan" }), {
    ...info,
    mode: "plan",
  });
});

test("a switch of the model counts at once: the step that was under way still names the one before", () => {
  const was = { ...EMPTY_INFO, model: "claude-opus-5-6" };
  const now = infoFromHook(was, { hook_event_name: "PostModelSwitch", session_id: "h", from_model: "claude-opus-5-6", to_model: "claude-sonnet-5-6" });
  assert.equal(now.model, "claude-sonnet-5-6");
  assert.equal(infoFromHook(now, { hook_event_name: "PostToolUse", session_id: "h", model: "claude-opus-5-6" }, "claude-opus-5-6").model, "claude-sonnet-5-6");
  assert.equal(infoFromHook(now, { hook_event_name: "PostToolUse", session_id: "h", model: "claude-opus-5-6" }).model, "claude-opus-5-6");
});

test("a model it was switched to is kept until it answered, not until the step that was under way did", () => {
  const event = { session_id: "h" };
  const kept = modelToKeep(undefined, { ...event, hook_event_name: "PostModelSwitch", from_model: "claude-opus-5-6", to_model: "claude-sonnet-5-6" });
  assert.equal(kept, "claude-sonnet-5-6");
  assert.equal(modelToKeep(kept, { ...event, hook_event_name: "PostToolUse", model: "claude-opus-5-6" }), kept);
  assert.equal(modelToKeep(kept, { ...event, hook_event_name: "SessionStart", model: "claude-sonnet-5-6" }), kept);
  assert.equal(modelToKeep(kept, { ...event, hook_event_name: "Stop", model: "claude-sonnet-5-6" }), undefined);
});

test("the footer: the mode and effort drawn last", () => {
  const screen
    = "\x1b[2m⏵⏵ auto mode on\x1b[22m (shift+tab to cycle) · ← for agents\x1b[39m◐ medium · /effort"
      + "\x1b[3A\x1b[2K ⏸ plan mode on (shift+tab to cycle)";
  assert.deepEqual(footerInfo(screen), { mode: "plan", effort: "medium" });
  assert.deepEqual(footerInfo("⏸ manual mode on · ? for shortcuts"), { mode: "default" });
  assert.deepEqual(footerInfo("nothing here"), {});
});

test("labels", () => {
  assert.equal(modelLabel("claude-opus-5-5"), "Opus 5.5");
  assert.equal(modelLabel("claude-haiku-5-5[1m]"), "Haiku 5.5");
  assert.equal(modelLabel("gpt-x"), "gpt-x");
  assert.equal(tokensLabel(93_153), "93k");
  assert.equal(tokensLabel(1_000_000), "1M");
  assert.equal(tokensLabel(400), "400");
});

test("the \"don't ask again\" button says what it allows", () => {
  assert.equal(alwaysOf([]), null);
  assert.deepEqual(alwaysOf([{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "pnpm test:*" }] }]), { text: "Yes, don't ask again for ", code: "pnpm test:*" });
  assert.deepEqual(alwaysOf([{ type: "addDirectories", directories: ["/x"] }]), { text: "Yes, and allow the folder ", code: "/x", full: "/x" });
  assert.equal(alwaysOf([{ type: "addDirectories", directories: ["/Users/me/work/shop/api"] }])?.code, "…/shop/api");
  assert.deepEqual(alwaysOf([{ type: "setMode", mode: "acceptEdits" }]), { text: "Yes, and switch to “Accept edits”", code: "" });
});

test("why a session runs so is said for as long as it runs with what the agent picked", () => {
  const agentPick = { model: "opus", effort: "high", why: "the rules are not written down" };
  const why = (model: string, effort: string) => whyItRunsSo({ agentPick, info: { ...EMPTY_INFO, model, effort } });
  assert.deepEqual([why("claude-opus-5-6[1m]", "high"), why("claude-opus-5-6", "high")], [agentPick.why, agentPick.why]);
  assert.deepEqual([why("claude-sonnet-5-6", "high"), why("claude-opus-5-6", "low"), whyItRunsSo({})], ["", "", ""]);
  assert.deepEqual([isSameModel("claude-haiku-4-5-20251001", "claude-haiku-4-5"), isSameModel("claude-opus-5-6", "opus"), isSameModel("claude-opus-5-6", "claude-opus-5")], [true, true, false]);
});

test("a model is found by its alias, by its full name, and without the window or build it says; the exact one first", () => {
  const models = ["opus[1m]=claude-opus-5-6[1m]", "opus=claude-opus-5-6", "haiku=claude-haiku-4-5-20251001"].map((m) => {
    const [value = "", model = ""] = m.split("=");
    return { value, model, label: value, description: "", efforts: [] };
  });
  const found = (asked: string) => modelNamed(models, asked)?.value;
  assert.deepEqual(["opus", "claude-opus-5-6", "claude-opus-5-6[1m]", "claude-haiku-4-5", "fable"].map(found), ["opus", "opus", "opus[1m]", "haiku", undefined]);
});
