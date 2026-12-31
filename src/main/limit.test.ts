import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { GoesOn } from "../shared/process-end.ts";
import type { HookEvent } from "../shared/types.ts";
import type { Mag } from "./stand-in/mag.ts";
import { now, settled, until, useStandIn, wait } from "./stand-in/set-up.ts";

// The usage limit breaks off a turn: mag says until when, has the session go on by itself once, or leaves it to the
// person and says why. With the stand-in for claude in a real terminal, mag's real hooks and its memory.

const { home: HOME } = useStandIn("mag-limit-");
const { fresh, RUNNING } = await import("./stand-in/mag.ts");
after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

/** So long a session is silent until mag is sure that nothing is on its way there. */
const TAKEN_MS = 300;
const HOUR_S = 3600;
const inSeconds = (seconds: number): number => Math.floor(Date.now() / 1000) + seconds;

type Limit = {
  readonly until?: number;
  readonly only?: "quota" | "params";
  readonly on?: string;
  readonly steps?: readonly ("done" | "open")[];
  readonly lateMs?: number;
  readonly silent?: true;
};
const limitFile = (mag: Mag): string => join(mag.root, "limit");
const refuses = (mag: Mag, limit: Limit) => writeFileSync(limitFile(mag), JSON.stringify(limit));
const isOver = (mag: Mag) => rmSync(limitFile(mag), { force: true });

const waitsFor = (mag: Mag, id: string): GoesOn | undefined => now(mag, id).goesOn;
const why = (mag: Mag, id: string): string => (waitsFor(mag, id) ? "it goes on" : now(mag, id).leftAtLimit ?? "");
const broke = (mag: Mag, id: string) => until("its turn broke off", () => now(mag, id).status === "your-turn" && now(mag, id).failed === true);

/** A session whose first turn the limit refused, for an hour. */
const refused = async (mag: Mag, text = "Count the till", limit: Limit = {}): Promise<string> => {
  refuses(mag, { until: inSeconds(HOUR_S), ...limit });
  const { id } = mag.sessions.start("", text, { model: "opus" });
  await broke(mag, id);
  await until("mag knows what becomes of it", () => why(mag, id) !== "");
  return id;
};
const shop = () => fresh(HOME, TAKEN_MS);

test("the limit refuses a turn: the time is known from either place of the line, and what it ran with is noted", async () => {
  const mag = await shop();
  const at = inSeconds(HOUR_S);
  for (const only of [undefined, "quota", "params"] as const) {
    const id = await refused(mag, `Count the till, ${only ?? "both"}`, { until: at, steps: ["done"], ...(only && { only }) });
    const { items } = mag.memory.chat(id) ?? { items: [] };
    assert.deepEqual(waitsFor(mag, id), { at: new Date(at * 1000).toISOString(), after: items.at(-1)?.id.replace(/:0$/, ""), model: "opus", mode: "auto" });
  }
  mag.quit();
});

for (const [what, limit, reason] of [
  ["no time in the line", { until: 0 }, "no-time"],
  ["a time that is past", { until: inSeconds(-60) }, "no-time"],
  ["a line that never comes", { silent: true }, "no-time"],
  ["a step without its result", { steps: ["done", "open"] }, "open-step"],
] as const) {
  test(`${what}: it does not go on by itself, and mag knows why`, async () => {
    const mag = await shop();
    const id = await refused(mag, "Count the till", limit);
    assert.deepEqual([waitsFor(mag, id), why(mag, id)], [undefined, reason]);
    mag.quit();
  });
}

test("the line comes a moment after the event: it is looked for again; a turn that begins meanwhile ends that", async () => {
  const mag = await shop();
  assert.ok(waitsFor(mag, await refused(mag, "Count the till", { lateMs: 600 })));
  refuses(mag, { until: inSeconds(HOUR_S), on: "stamps", lateMs: 600 });
  const { id } = mag.sessions.start("", "Count the stamps");
  await broke(mag, id);
  mag.sessions.send(id, "Count the coins", "owner");
  await until("it answers", () => now(mag, id).lastMessage === "Answer to: Count the coins");
  await wait(3000);
  assert.deepEqual([waitsFor(mag, id), why(mag, id)], [undefined, ""]);
  mag.quit();
});

test("another error of the harness's changes nothing: it stands as before, with no word of a limit", async () => {
  const mag = await shop();
  const { id } = mag.sessions.start("", "OVERLOAD the shop");
  await broke(mag, id);
  await wait(200);
  assert.deepEqual([waitsFor(mag, id), why(mag, id)], [undefined, ""]);
  mag.quit();
});

const heard = (mag: Mag, id: string, event: Partial<HookEvent>) => mag.sessions.hook(id, { hook_event_name: "Notification", session_id: mag.sessions.where(id).resumeId, ...event });
for (const [what, does, reason] of [
  ["the person writes", (mag: Mag, id: string) => mag.sessions.send(id, "Count the coins", "owner"), ""],
  ["something it left running ends", (mag: Mag, id: string) => heard(mag, id, { hook_event_name: "UserPromptSubmit", prompt: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>" }), ""],
  ["the person presses Don't, or Stop", (mag: Mag, id: string) => void mag.sessions.interrupt(id), "stopped"],
  ["the person closes it", (mag: Mag, id: string) => mag.sessions.putAway(id), ""],
  ["it asks the person something", (mag: Mag, id: string) => heard(mag, id, { notification_type: "permission_prompt" }), "asked"],
  ["another model is picked", (mag: Mag, id: string) => mag.sessions.pick(id, { model: { value: "sonnet", model: "claude-sonnet-5-6" } }), "model"],
  ["another permission mode is picked", (mag: Mag, id: string) => void mag.sessions.mode(id, "plan"), "mode"],
  ["the conversation is cleared", (mag: Mag, id: string) => heard(mag, id, { hook_event_name: "SessionStart", source: "clear", session_id: "0b5e55ed-0000-4000-8000-000000000001" }), ""],
] as const) {
  test(`${what}: it does not go on by itself any more`, async () => {
    const mag = await shop();
    const id = await refused(mag, "Count the till");
    assert.ok(waitsFor(mag, id));
    isOver(mag);
    does(mag, id);
    await until("it waits no more", () => !waitsFor(mag, id));
    assert.equal(why(mag, id), reason);
    mag.quit();
  });
}

test("another effort, the same model by its full name and the terminal of a closed session do not end the wait", async () => {
  const mag = await shop();
  const id = await refused(mag);
  const before = waitsFor(mag, id);
  mag.sessions.pick(id, { effort: "high" });
  heard(mag, id, { model: "claude-opus-5-6[1m]" });
  mag.sessions.rest(id);
  mag.sessions.open(id);
  await settled(mag, id);
  assert.equal(now(mag, id).info?.model, "claude-opus-5-6[1m]");
  assert.deepEqual(waitsFor(mag, id), before);
  mag.quit();
});
