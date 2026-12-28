import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import type { HookEvent } from "../shared/types.ts";
import { WHAT_TO_KEEP } from "./context.ts";
import { hookSettings, startHookServer } from "./hook-server.ts";

type Hook = { readonly type: string; readonly command?: string; readonly timeout?: number };

test("before a compaction a command prints what the summary has to keep: the harness takes that from no other hook", () => {
  const { hooks } = JSON.parse(hookSettings(1)) as { readonly hooks: Record<HookEvent["hook_event_name"], readonly { readonly hooks: readonly Hook[] }[]> };
  const before = hooks.PreCompact?.flatMap(h => h.hooks) ?? [];
  assert.deepEqual(before.map(h => h.type), ["http", "command"]);
  assert.equal(execFileSync("/bin/sh", ["-c", before[1]?.command ?? ""], { encoding: "utf8" }).trim(), WHAT_TO_KEEP);
});

test("a session that starts waits for a mag that is slow to answer, and the harness waits longer than the command", () => {
  const { hooks } = JSON.parse(hookSettings(1)) as { readonly hooks: { readonly SessionStart: readonly { readonly hooks: readonly Hook[] }[] } };
  for (const hook of hooks.SessionStart.flatMap(h => h.hooks)) {
    const waits = Number(/--max-time (\d+)/.exec(hook.command ?? "")?.[1]);
    assert.ok(waits >= 60);
    assert.ok((hook.timeout ?? 0) > waits);
  }
});

test("an event whose conversation id is no id is not the harness's", async () => {
  const seen: string[] = [];
  const hooks = await startHookServer({
    context() {
      return "";
    },
    event(_id, event) {
      seen.push(event.session_id);
      return "";
    },
    async permission() {
      return null;
    },
    switching() {
      return false;
    },
    async tools() {
      return undefined;
    },
  });
  const post = (session_id: string) =>
    fetch(`http://127.0.0.1:${hooks.port}/event`, { method: "POST", headers: { "x-mag-session": "me" }, body: JSON.stringify({ hook_event_name: "Stop", session_id }) }).then(r => r.status);
  try {
    assert.deepEqual([await post("0b9c6e1e-7c1f-4c57-9d0a-1f2e3d4c5b6a"), await post("../../elsewhere"), await post("")], [200, 400, 400]);
    assert.deepEqual(seen, ["0b9c6e1e-7c1f-4c57-9d0a-1f2e3d4c5b6a"]);
  } finally {
    hooks.close();
  }
});

test("a switch of the model that is the person's pick needs no answer in the terminal; any other is left to the harness", async () => {
  const hooks = await startHookServer({
    context() {
      return "";
    },
    event() {
      return "";
    },
    async permission() {
      return null;
    },
    switching(id) {
      return id === "picked";
    },
    async tools() {
      return undefined;
    },
  });
  const ask = (id: string) =>
    fetch(`http://127.0.0.1:${hooks.port}/switch`, { method: "POST", headers: { "x-mag-session": id }, body: JSON.stringify({ hook_event_name: "PreModelSwitch", session_id: "h" }) }).then(r => r.text());
  try {
    assert.deepEqual(JSON.parse(await ask("picked")), { hookSpecificOutput: { hookEventName: "PreModelSwitch", permissionDecision: "allow" } });
    assert.equal(await ask("other"), "");
  } finally {
    hooks.close();
  }
});
