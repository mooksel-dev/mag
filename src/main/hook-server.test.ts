import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import type { HookEvent } from "../shared/types.ts";
import { WHAT_TO_KEEP } from "./context.ts";
import { hookSettings } from "./hook-server.ts";

type Hook = { readonly type: string; readonly command?: string };

test("before a compaction a command prints what the summary has to keep: the harness takes that from no other hook", () => {
  const { hooks } = JSON.parse(hookSettings(1)) as { readonly hooks: Record<HookEvent["hook_event_name"], readonly { readonly hooks: readonly Hook[] }[]> };
  const before = hooks.PreCompact?.flatMap(h => h.hooks) ?? [];
  assert.deepEqual(before.map(h => h.type), ["http", "command"]);
  assert.equal(execFileSync("/bin/sh", ["-c", before[1]?.command ?? ""], { encoding: "utf8" }).trim(), WHAT_TO_KEEP);
});
