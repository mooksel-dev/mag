import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMPTY_INFO } from "../shared/session-info.ts";
import type { HookEvent, Session } from "../shared/types.ts";
import { createAsks } from "./asks.ts";
import { hookSettings } from "./hook-server.ts";
import { createSessions } from "./sessions.ts";
import { magDir } from "./workspace.ts";

// What Claude Code 2.1.358 really said, hook by hook, in a made-up shop: `recorded/` has one run a file, cut to the
// fields mag reads. The stand-in for claude says less than the harness does (no event of an agent it sent, no prompt
// the harness writes itself), so the rules are held against these.

const DIR = join(import.meta.dirname, "recorded");
type Recorded = HookEvent & { readonly at: number };
const recorded = (name: string): readonly Recorded[] => JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8")) as Recorded[];

const HOOKS = (JSON.parse(hookSettings(1)) as { readonly hooks: Readonly<Record<string, unknown>> }).hooks;
/** It asks mag whether a switch may be made, and says nothing of the session. */
const SUBSCRIBED = new Set(Object.keys(HOOKS).filter(name => name !== "PreModelSwitch"));

/** A session whose hooks arrive as they do in the app: an ask is held, and what passes it lets it go. */
const listening = () => {
  const root = mkdtempSync(join(tmpdir(), "mag-recorded-"));
  mkdirSync(magDir(root));
  const row = { id: "1", resumeId: "s", topic: "t", name: "s", createdAt: "2026-12-24T10:00:00Z", lastActiveAt: "2026-12-24T10:00:00Z", status: "closed", lastMessage: "", cwd: root, info: EMPTY_INFO };
  writeFileSync(join(magDir(root), "sessions.json"), JSON.stringify([row]));
  const sessions = createSessions({
    root,
    settings: "{}",
    tools: "{}",
    cwdOf() {
      return root;
    },
    harnessTitle() {
      return "";
    },
    onData() {
      return undefined;
    },
    onChange() {
      return undefined;
    },
  });
  const asks = createAsks({
    waitMs: 60_000,
    onChange() {
      return undefined;
    },
    onSession(id, waiting) {
      return sessions.asks(id, waiting);
    },
  });
  return {
    hear(event: HookEvent): Session {
      if (event.hook_event_name === "PermissionRequest") {
        sessions.hook("1", event, true);
        void asks.ask("1", event, new Promise<void>(() => undefined));
      } else {
        asks.passed("1", event);
        sessions.hook("1", event, asks.pending("1"));
      }
      const [session] = sessions.list();
      assert.ok(session);
      return session;
    },
    end() {
      asks.drop("1");
      sessions.dispose();
    },
  };
};

const ASKS: ReadonlySet<string> = new Set(["permission_prompt", "elicitation_dialog", "agent_needs_input"]);
const PAST_AN_ASK: ReadonlySet<string> = new Set(["PostToolUse", "Stop", "StopFailure", "Interrupt"]);
const ENDS: ReadonlySet<string> = new Set(["Stop", "StopFailure", "Interrupt"]);

/** What the recording itself says of the session after each event, whoever wrote the rules. */
const truthAfter = (events: readonly Recorded[]): readonly Session["status"][] => {
  let open = false;
  let asked = false;
  return events.map((e) => {
    const name = e.hook_event_name;
    const own = !e.agent_id;
    if (own && (name === "UserPromptSubmit" || (name === "PreCompact" && e.trigger === "manual"))) open = true;
    if (own && (ENDS.has(name) || (name === "PostCompact" && e.trigger === "manual"))) open = false;
    if (name === "PermissionRequest" || (name === "Notification" && ASKS.has(e.notification_type ?? ""))) asked = true;
    else if (PAST_AN_ASK.has(name)) asked = false;
    return asked ? "needs-you" : open ? "working" : "your-turn";
  });
};

for (const file of readdirSync(DIR).filter(f => f.endsWith(".json")).sort()) {
  const name = file.replace(/\.json$/, "");
  test(`recorded, ${name.replaceAll("-", " ")}: the session works exactly while its own turn is open`, () => {
    const events = recorded(name).filter(e => SUBSCRIBED.has(e.hook_event_name));
    const truth = truthAfter(events);
    const session = listening();
    events.forEach((e, i) => {
      const { status } = session.hear({ ...e, session_id: "s" });
      const who = e.agent_id ? ` of ${e.agent_type || "an agent of the harness's own"}` : "";
      assert.equal(status, truth[i], `after ${e.hook_event_name}${who} at ${e.at}s`);
    });
    session.end();
  });
}

const after = (name: string, until: (e: Recorded, seen: number) => boolean = () => false): Session => {
  const session = listening();
  let last: Session | undefined;
  let seen = 0;
  for (const e of recorded(name).filter(r => SUBSCRIBED.has(r.hook_event_name))) {
    last = session.hear({ ...e, session_id: "s" });
    seen += 1;
    if (until(e, seen)) break;
  }
  session.end();
  assert.ok(last);
  return last;
};

const isNotice = (e: Recorded): boolean => e.hook_event_name === "UserPromptSubmit" && (e.prompt ?? "").startsWith("<task-notification>");

test("recorded: a command that ended is off the list with the harness's word, before the turn it began is over", () => {
  const stopped = after("a-background-command", e => e.hook_event_name === "Stop");
  assert.deepEqual([stopped.background?.map(t => t.type), stopped.unread], [["shell"], true]);
  const told = after("a-background-command", isNotice);
  assert.deepEqual([told.background, told.status, told.unread], [[], "working", true]);
});

test("recorded: an agent that was stopped is off the list, though the harness sends no SubagentStop for it", () => {
  assert.deepEqual(after("an-agent-is-stopped", e => e.hook_event_name === "Stop").background?.map(t => t.type), ["subagent"]);
  assert.deepEqual(after("an-agent-is-stopped").background, []);
});

test("recorded: a timer of the session's own that goes off is no word of the person's", () => {
  const set = after("a-timer", e => e.hook_event_name === "Stop");
  assert.deepEqual([set.background?.map(t => t.type), set.unread], [["timer"], true]);
  // It began a turn, and what was not read is still not read.
  const fired = after("a-timer", (e, seen) => e.hook_event_name === "UserPromptSubmit" && seen > 2);
  assert.deepEqual([fired.status, fired.unread], ["working", true]);
  assert.deepEqual(after("a-timer").background, []);
});
