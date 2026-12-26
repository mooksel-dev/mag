import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import type { HookEvent } from "../shared/types.ts";
import { WHAT_TO_KEEP } from "./context.ts";
import { hookSettings, startHookServer } from "./hook-server.ts";

type Hook = { readonly type: string; readonly command?: string };

test("before a compaction a command prints what the summary has to keep: the harness takes that from no other hook", () => {
  const { hooks } = JSON.parse(hookSettings(1)) as { readonly hooks: Record<HookEvent["hook_event_name"], readonly { readonly hooks: readonly Hook[] }[]> };
  const before = hooks.PreCompact?.flatMap(h => h.hooks) ?? [];
  assert.deepEqual(before.map(h => h.type), ["http", "command"]);
  assert.equal(execFileSync("/bin/sh", ["-c", before[1]?.command ?? ""], { encoding: "utf8" }).trim(), WHAT_TO_KEEP);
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
