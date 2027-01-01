import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { limitOverText } from "../shared/process-end.ts";
import { isBeforeNext, wasBrokenOff } from "../shared/schedule.ts";
import type { Mag } from "./stand-in/mag.ts";
import { now, settled, starts, until, useStandIn, wait } from "./stand-in/set-up.ts";

// The usage limit breaks off a turn: mag says until when, has the session go on by itself once, or leaves it to the
// person and says why. With the stand-in for claude in a real terminal, mag's real hooks and its memory.

const { home: HOME } = useStandIn("mag-limit-");
const { again, open, RUNNING } = await import("./stand-in/mag.ts");
const { answered, broke, change, DAY_MS, footer, heard, HOUR_S, inSeconds, isOver, later, NOTHING_MS, refused, refuses, rows, shop: openShop, TAKEN_MS, waitsFor, WENT_ON, why, words } = await import("./stand-in/limit.ts");
const shop = (): Promise<Mag> => openShop(HOME);
after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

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

for (const [what, does, reason] of [
  ["the person writes", (mag: Mag, id: string) => mag.sessions.send(id, "Count the coins", "owner"), ""],
  ["something it left running ends", (mag: Mag, id: string) => heard(mag, id, { hook_event_name: "UserPromptSubmit", prompt: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>" }), ""],
  ["the person presses Don't, or Stop", (mag: Mag, id: string) => void mag.sessions.interrupt(id), "stopped"],
  ["the person closes it", (mag: Mag, id: string) => mag.sessions.putAway(id), ""],
  ["it asks the person something", (mag: Mag, id: string) => heard(mag, id, { notification_type: "permission_prompt" }), "asked"],
  ["another model is picked", (mag: Mag, id: string) => mag.sessions.pick(id, { model: { value: "sonnet", model: "claude-sonnet-5-6" } }), "model"],
  ["another permission mode is picked", (mag: Mag, id: string) => void mag.sessions.mode(id, "plan"), "mode"],
  ["another permission mode is picked while it has no process", (mag: Mag, id: string) => {
    mag.sessions.rest(id);
    void mag.sessions.mode(id, "plan");
  }, "mode"],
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

test("the time comes: it goes on by itself, once, and not before", async () => {
  const mag = await shop();
  const id = await refused(mag);
  isOver(mag);
  await wait(NOTHING_MS);
  assert.deepEqual(words(mag, id), ["Count the till"]);
  later(mag);
  await answered(mag, id);
  assert.equal(mag.said.at(-1)?.[1], "mag: the usage limit that broke off your last turn is over. Nobody typed this message. Look at what is done and go on from there; do not do again what went through.");
  await wait(NOTHING_MS);
  assert.deepEqual([words(mag, id), starts(mag).length, waitsFor(mag, id), why(mag, id), now(mag, id).failed], [["Count the till", WENT_ON], 1, undefined, "", false]);
  mag.quit();
});

test("the limit is there again as it goes on: that turn is left to the person, until they write", async () => {
  const mag = await shop();
  const id = await refused(mag);
  mag.clock.aheadMs = DAY_MS;
  await until("it is refused again", () => why(mag, id) === "again");
  await wait(NOTHING_MS);
  assert.deepEqual(words(mag, id), ["Count the till", WENT_ON]);
  mag.clock.aheadMs = 0;
  mag.sessions.send(id, "Try again.", "owner");
  await until("a turn of the person's may wait again", () => waitsFor(mag, id) !== undefined);
  mag.quit();
});

test("a session without a process is started for it, and told once it is there", async () => {
  const mag = await shop();
  const id = await refused(mag);
  mag.sessions.rest(id);
  later(mag);
  await answered(mag, id);
  assert.deepEqual([words(mag, id), starts(mag).map(s => s.prompt)], [["Count the till", WENT_ON], ["Count the till", ""]]);
  mag.quit();
});

for (const how of ["quit", "crash"] as const) {
  test(`${how} before the time: it goes on at its time and not because mag was closed, and is told what stopped`, async () => {
    const mag = await shop();
    const id = await refused(mag);
    heard(mag, id, { background_tasks: [{ id: "b1", type: "shell", command: "mind the till" }] });
    isOver(mag);
    const next = await again(mag, how);
    await wait(NOTHING_MS);
    assert.deepEqual([now(next, id).status, words(next, id).length, starts(next).length], ["closed", 1, 1]);
    // Also when its terminal was opened, and mag closed once more.
    next.sessions.open(id);
    await settled(next, id);
    assert.ok(waitsFor(next, id));
    const last = await again(next, how);
    later(last);
    await answered(last, id);
    assert.match(last.said[0]?.[1] ?? "", /what went through\.\n\nMeanwhile this ended before it was done:\n- shell "mind the till"\n/);
    assert.deepEqual(words(last, id), ["Count the till", `${WENT_ON.slice(0, -1)}. Stopped meanwhile: “mind the till”)`]);
    assert.equal(now(last, id).ended, undefined);
    last.quit();
  });
}

test("the time came while mag was closed: it goes on once mag is open, and again only when mag is closed in the middle of that", async () => {
  const mag = await shop();
  const id = await refused(mag);
  writeFileSync(join(mag.root, "script"), JSON.stringify([{ on: "usage limit", wait: 60_000 }]));
  mag.quit();
  isOver(mag);
  const next = await open(mag.root, true, TAKEN_MS);
  next.clock.aheadMs = DAY_MS;
  next.begin();
  await until("it goes on", () => words(next, id).length === 2);
  // It fell over right after that: left to the person.
  next.crash();
  const last = await open(mag.root, true, TAKEN_MS);
  last.clock.aheadMs = DAY_MS;
  last.begin();
  await wait(NOTHING_MS);
  assert.deepEqual([now(last, id).status, now(last, id).ended?.leftToPerson, waitsFor(last, id), words(last, id).length], ["closed", "crashed-soon", undefined, 2]);
  last.quit();
});

test("mag falls over after it wrote down that it goes on, and before it was told: left to the person", async () => {
  const mag = await shop();
  const id = await refused(mag);
  mag.goOn.dispose();
  isOver(mag);
  mag.sessions.goOnAfterLimit(id, "never typed");
  mag.crash();
  const next = await open(mag.root, true, TAKEN_MS);
  next.clock.aheadMs = DAY_MS;
  next.begin();
  await wait(NOTHING_MS);
  assert.deepEqual([now(next, id).ended?.leftToPerson, waitsFor(next, id), words(next, id)], ["crashed-soon", undefined, ["Count the till"]]);
  next.quit();
});

test("Don't, and mag is closed while a command of it still runs: it is told nothing before the time, and goes on at the person's word", async () => {
  const mag = await shop();
  writeFileSync(join(mag.root, "script"), JSON.stringify([{ on: "mind", leaves: { background_tasks: [{ id: "b1", type: "shell", command: "mind the till" }], session_crons: [] } }]));
  const { id } = mag.sessions.start("", "Say hi and mind the till", { model: "opus" });
  await until("it has something left", () => (now(mag, id).background ?? []).length > 0);
  await settled(mag, id);
  refuses(mag, { until: inSeconds(HOUR_S), on: "Count" });
  mag.sessions.send(id, "Count the till", "owner");
  await until("it waits", () => waitsFor(mag, id) !== undefined);
  void mag.sessions.interrupt(id);
  assert.equal((now(mag, id).background ?? []).length, 1);
  const next = await again(mag);
  await until("it is left to the person", () => now(next, id).ended?.leftToPerson === "limit");
  await wait(NOTHING_MS);
  assert.deepEqual([now(next, id).status, words(next, id)], ["closed", ["Say hi and mind the till", "Count the till"]]);
  isOver(next);
  next.goOn.haveItGoOn(id);
  await until("it goes on", () => words(next, id).length === 3 && now(next, id).status === "your-turn");
  assert.equal(now(next, id).refusedUntil, undefined);
  next.quit();
});

test("something open in its terminal: nothing is sent until it is gone", async () => {
  const mag = await shop();
  const id = await refused(mag, "Count the till, then OFFER a setup");
  await until("the offer is there", () => now(mag, id).dialog === true);
  later(mag);
  await wait(NOTHING_MS);
  assert.deepEqual([words(mag, id).length, waitsFor(mag, id) !== undefined], [1, true]);
  mag.sessions.write(id, "\x1b");
  await answered(mag, id);
  assert.equal(words(mag, id).length, 2);
  mag.quit();
});

test("a message mag held while something was open goes in behind that, when mag was closed meanwhile", async () => {
  const mag = await shop();
  const id = await refused(mag);
  mag.sessions.rest(id);
  mag.memory.journal.said(id, { topic: "", by: "owner", text: "And the stamps" });
  const [message] = mag.memory.unsent(id);
  mag.memory.journal.put(id, message?.id ?? "", "held", 0);
  later(mag);
  await until("both went in", () => now(mag, id).lastMessage === "Answer to: And the stamps");
  assert.deepEqual(words(mag, id), ["Count the till", WENT_ON, "And the stamps"]);
  mag.quit();
});

for (const [what, changes, reason, mode] of [
  ["another model, by an older mag", (mag: Mag, id: string) => change(mag, id, { info: { model: "claude-sonnet-5-6", effort: "", mode: "auto", contextSize: 0 } }), "model", "auto"],
  ["another permission mode, by an older mag", (mag: Mag, id: string) => change(mag, id, { info: { model: "opus", effort: "", mode: "bypassPermissions", contextSize: 0 } }), "mode", "bypassPermissions"],
  ["another permission mode, outside mag", (mag: Mag) => footer(mag, "accept edits on"), "mode", "acceptEdits"],
] as const) {
  test(`${what}, while mag was closed: it is left to the person, with nothing sent`, async () => {
    const mag = await shop();
    const id = await refused(mag);
    mag.quit();
    changes(mag, id);
    isOver(mag);
    const next = await open(mag.root, true, TAKEN_MS);
    next.clock.aheadMs = DAY_MS;
    next.begin();
    await until("it waits no more", () => !waitsFor(next, id));
    await wait(NOTHING_MS);
    assert.deepEqual([why(next, id), words(next, id), now(next, id).info?.mode], [reason, ["Count the till"], mode]);
    // The person says it: it goes on with what it has now.
    next.sessions.send(id, "Try again.", "owner");
    await until("it answers", () => now(next, id).lastMessage === "Answer to: Try again.");
    assert.equal(why(next, id), "");
    next.quit();
  });
}

test("another permission mode in the last moment, when its time has come: nothing is sent", async () => {
  const mag = await shop();
  const id = await refused(mag);
  await wait(TAKEN_MS + 200);
  later(mag);
  mag.sessions.write(id, "\x1b[Z");
  mag.sessions.hook(id, { hook_event_name: "Notification", session_id: id, permission_mode: "acceptEdits" });
  mag.goOn.tick();
  await wait(NOTHING_MS);
  assert.deepEqual([why(mag, id), words(mag, id)], ["mode", ["Count the till"]]);
  mag.quit();
});

test("several sessions wait: each goes on once, one after the other", async () => {
  const mag = await shop();
  const ids = [];
  for (const what of ["till", "stamps", "coins"]) ids.push(await refused(mag, `Count the ${what}`));
  later(mag);
  for (const id of ids) await answered(mag, id);
  await wait(NOTHING_MS);
  for (const id of ids) assert.equal(words(mag, id).filter(w => w === WENT_ON).length, 1);
  mag.quit();
});

test("two mags: the one that runs the session has it go on; one without a process waits until a mag is alone", async () => {
  const first = await shop();
  const runs = await refused(first);
  const rests = await refused(first, "Count the stamps");
  first.sessions.rest(rests);
  const second = await open(first.root, false, TAKEN_MS);
  second.begin();
  for (const mag of [first, second]) later(mag);
  await answered(first, runs);
  await wait(NOTHING_MS);
  assert.deepEqual([second.sessions.running(runs), words(first, runs).length, words(first, rests).length], [false, 2, 1]);
  first.quit();
  await answered(second, rests);
  second.sessions.reread();
  assert.deepEqual([words(second, rests), words(second, runs).length], [["Count the stamps", WENT_ON], 2]);
  second.quit();
});

for (const isRead of [true, false]) {
  test(`an older mag, which passes the wait over, ran a turn that ${isRead ? "answered" : "was refused too"}: nothing is sent at the time`, async () => {
    const mag = await shop();
    const id = await refused(mag);
    const { goesOn } = rows(mag).find(r => r.id === id) ?? {};
    if (isRead) isOver(mag);
    mag.sessions.send(id, "Count the coins", "owner");
    await until("that turn is over", () => words(mag, id).length === 2 && now(mag, id).status === "your-turn");
    await wait(300);
    mag.quit();
    change(mag, id, { goesOn, leftAtLimit: undefined });
    isOver(mag);
    const next = await open(mag.root, true, TAKEN_MS);
    if (!isRead) next.clock.aheadMs = DAY_MS;
    next.begin();
    await until("it waits no more", () => !waitsFor(next, id));
    await wait(NOTHING_MS);
    assert.deepEqual([words(next, id), starts(next).length], [["Count the till", "Count the coins"], 1]);
    next.quit();
  });
}

test("a process that does not start for it is not tried again: it is left to the person", async () => {
  const mag = await shop();
  const id = await refused(mag);
  mag.sessions.rest(id);
  writeFileSync(join(mag.root, "mode"), "broken");
  later(mag);
  await until("it did not start", () => now(mag, id).ended?.why === "start");
  await wait(NOTHING_MS);
  assert.deepEqual([why(mag, id), starts(mag).length], ["failed", 2]);
  mag.quit();
});

test("a run of a schedule goes on like any session, and stays one nobody wrote to", async () => {
  const mag = await shop();
  refuses(mag, { until: inSeconds(HOUR_S) });
  const { id } = mag.sessions.start("", "Count the till every night", {}, { name: "Till", schedule: "till" });
  await until("it waits", () => waitsFor(mag, id) !== undefined);
  // A time of the schedule that comes now waits for this run, also while it goes on; one that comes only then does not.
  const missed = new Date();
  assert.deepEqual([isBeforeNext(now(mag, id)), wasBrokenOff(now(mag, id), missed)], [true, true]);
  writeFileSync(join(mag.root, "script"), JSON.stringify([{ on: "usage limit", wait: 1500 }]));
  later(mag);
  await until("it works", () => words(mag, id).length === 2 && now(mag, id).status === "working");
  assert.deepEqual([isBeforeNext(now(mag, id)), wasBrokenOff(now(mag, id), missed), wasBrokenOff(now(mag, id), new Date())], [true, true, false]);
  await answered(mag, id);
  assert.equal(isBeforeNext(now(mag, id)), false);
  assert.deepEqual([words(mag, id), now(mag, id).talked], [["Count the till every night", WENT_ON], undefined]);
  mag.quit();
});

for (const [what, event, reason] of [
  ["another model", { hook_event_name: "PostModelSwitch", from_model: "opus", to_model: "sonnet" }, "model"],
  ["another permission mode", { permission_mode: "acceptEdits" }, "mode"],
  ["nothing", null, ""],
] as const) {
  test(`${what} between putting the person's draft aside and typing: ${event ? "nothing is typed, and the draft is in the prompt again" : "it goes on, and the draft comes back behind it"}`, async () => {
    const mag = await shop();
    const id = await refused(mag);
    mag.sessions.write(id, "And the stamps");
    await wait(TAKEN_MS + 200);
    isOver(mag);
    mag.sessions.goOnAfterLimit(id, limitOverText(undefined));
    // The draft is aside after the look at the screen, and stays so for 120 ms.
    await wait(60);
    if (event) heard(mag, id, event);
    if (event) await until("it is left to the person", () => why(mag, id) === reason);
    else await answered(mag, id);
    await wait(NOTHING_MS);
    assert.deepEqual([words(mag, id), mag.said.filter(([, text]) => text.startsWith("mag:")).length, now(mag, id).status], [event ? ["Count the till"] : ["Count the till", WENT_ON], event ? 0 : 1, "your-turn"]);
    mag.sessions.write(id, "\r");
    await until("the draft was in the prompt", () => now(mag, id).lastMessage === "Answer to: And the stamps");
    mag.quit();
  });
}

test("Claude never takes the message: it is left to the person, also when mag is opened again after that", async () => {
  const mag = await shop();
  const id = await refused(mag);
  heard(mag, id, { background_tasks: [{ id: "b1", type: "shell", command: "mind the till" }] });
  mag.quit();
  isOver(mag);
  const next = await open(mag.root, true, TAKEN_MS, 1000);
  next.sessions.open(id);
  await settled(next, id);
  assert.equal(now(next, id).ended?.why, "mag");
  // Its own menu takes the keys, and no hook says so.
  next.sessions.write(id, "/rewind\r");
  await until("the menu is there", () => next.sessions.snapshot(id).includes("(current)"));
  next.sessions.goOnAfterLimit(id, limitOverText(now(next, id).ended));
  await until("it was silent for too long", () => why(next, id) === "failed");
  assert.deepEqual([now(next, id).status, now(next, id).ended], ["your-turn", undefined]);
  const last = await again(next);
  await wait(NOTHING_MS);
  assert.deepEqual([last.sessions.running(id), now(last, id).status, words(last, id), why(last, id)], [false, "closed", ["Count the till"], "failed"]);
  last.quit();
});
