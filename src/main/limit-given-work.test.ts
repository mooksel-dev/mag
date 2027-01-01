import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { isBeforeNext } from "../shared/schedule.ts";
import type { Limit } from "./stand-in/limit.ts";
import type { Mag } from "./stand-in/mag.ts";
import { now, settled, until, useStandIn, wait } from "./stand-in/set-up.ts";

// The usage limit breaks off work another session gave: who gave it waits as long as it is to go on by itself, and hears
// that it stopped only when it is not.

const { home: HOME } = useStandIn("mag-limit-work-");
const { again, open, RUNNING } = await import("./stand-in/mag.ts");
const { answered, broke, change, DAY_MS, heard, HOUR_S, inSeconds, isOver, later, NOTHING_MS, refuses, rows, shop: openShop, TAKEN_MS, waitsFor, why, words } = await import("./stand-in/limit.ts");
const shop = (): Promise<Mag> => openShop(HOME);
after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

/** A session that gave another one work, which the limit refused for an hour. */
const given = async (mag: Mag, limit: Limit = {}) => {
  const giver = mag.sessions.start("", "Say hi").id;
  await until("it answers", () => now(mag, giver).lastMessage !== "");
  mag.sessions.seen(giver);
  refuses(mag, { until: inSeconds(HOUR_S), on: "Count", ...limit });
  const work = mag.sessions.start("", "Count the till", { model: "opus" }, { name: "Till", by: giver }).id;
  await broke(mag, work);
  await until("mag knows what becomes of it", () => why(mag, work) !== "");
  return { giver, work };
};
const endsOf = (mag: Mag, id: string) => mag.memory.journal.of(id).ends.map(e => [e.to, e.failed, e.text]);
const REFUSED = "You've hit your weekly limit";
const isWaitedFor = (mag: Mag, giver: string, work: string): boolean => mag.memory.waits().get(giver)?.some(w => w.id === work) === true;
/** How often the giver was told, in a message or with its own step. */
const told = (mag: Mag, giver: string): number => words(mag, giver).filter(w => w.includes("work under this session came to an end")).length;

for (const how of ["", "quit", "crash"] as const) {
  test(`the session that gave the work${how ? `, ${how} meanwhile,` : ""} waits for it, hears nothing of the limit, and hears once when it is done`, async () => {
    let mag = await shop();
    const { giver, work } = await given(mag);
    if (how) mag = await again(mag, how);
    await wait(NOTHING_MS);
    assert.deepEqual([isWaitedFor(mag, giver, work), endsOf(mag, work), told(mag, giver)], [true, [], 0]);
    later(mag);
    await answered(mag, work);
    await until("the giver is told", () => told(mag, giver) === 1);
    await wait(NOTHING_MS);
    assert.deepEqual([endsOf(mag, work).map(([to, failed, text]) => [to, failed, String(text).startsWith("Answer to: mag: the usage limit")]), told(mag, giver)], [[[giver, false, true]], 1]);
    assert.equal(isWaitedFor(mag, giver, work), false);
    mag.quit();
  });
}

for (const [what, does] of [
  ["the person presses Don't", (mag: Mag, id: string) => void mag.sessions.interrupt(id)],
  ["the person closes it", (mag: Mag, id: string) => mag.sessions.putAway(id)],
  ["another model is picked", (mag: Mag, id: string) => mag.sessions.pick(id, { model: { value: "sonnet", model: "claude-sonnet-5-6" } })],
  ["another permission mode is picked", (mag: Mag, id: string) => void mag.sessions.mode(id, "plan")],
  ["the conversation is cleared", (mag: Mag, id: string) => heard(mag, id, { hook_event_name: "SessionStart", source: "clear", session_id: "0b5e55ed-0000-4000-8000-000000000001" })],
] as const) {
  for (const isAgain of [false, true]) {
    test(`${what}${isAgain ? ", after mag was closed" : ""}: the session that gave the work is told then that it stopped, once`, async () => {
      let mag = await shop();
      const { giver, work } = await given(mag);
      if (isAgain) {
        mag = await again(mag);
        mag.sessions.open(work);
        await settled(mag, work);
      }
      assert.deepEqual(endsOf(mag, work), []);
      does(mag, work);
      await until("the giver is told", () => told(mag, giver) === 1);
      await wait(300);
      assert.deepEqual([endsOf(mag, work), told(mag, giver), isWaitedFor(mag, giver, work)], [[[giver, true, REFUSED]], 1, false]);
      mag.quit();
    });
  }
}

test("the person writes there: the end of the work is written down before their turn, and the giver hears both after it", async () => {
  const mag = await shop();
  const { giver, work } = await given(mag);
  isOver(mag);
  mag.sessions.send(work, "Try again.", "owner");
  await until("the giver is told", () => told(mag, giver) === 1);
  assert.deepEqual(endsOf(mag, work), [[giver, true, REFUSED], [giver, false, "Answer to: Try again."]]);
  const [, message = ""] = mag.said.find(([id, text]) => id === giver && text.includes("came to an end")) ?? [];
  assert.match(message, /stopped before it was done.*asked by the person\) finished its turn/s);
  mag.quit();
});

test("the work is deleted while it waits: its giver is told that nothing more comes", async () => {
  const mag = await shop();
  const { giver, work } = await given(mag);
  await mag.sessions.remove(work, async () => undefined);
  await until("the end is written down", () => mag.memory.journal.of(giver).ends.length === 1);
  assert.deepEqual(endsOf(mag, giver), [[giver, true, "It was deleted before it was done."]]);
  mag.quit();
});

for (const [what, limit] of [["no time is known", { until: 0 }], ["the line never comes", { silent: true }]] as const) {
  test(`${what}: the giver is told at once, as before`, async () => {
    const mag = await shop();
    const { giver, work } = await given(mag, limit);
    await until("the giver is told", () => told(mag, giver) === 1);
    assert.deepEqual(endsOf(mag, work), [[giver, true, REFUSED]]);
    mag.quit();
  });
}

test("refused again as it goes on: the giver is told then, once", async () => {
  const mag = await shop();
  const { giver, work } = await given(mag);
  refuses(mag, { until: inSeconds(HOUR_S), on: "usage limit" });
  mag.clock.aheadMs = DAY_MS;
  await until("it is refused again", () => why(mag, work) === "again");
  await until("the giver is told", () => told(mag, giver) === 1);
  assert.deepEqual(endsOf(mag, work), [[giver, true, REFUSED]]);
  mag.quit();
});

test("mag falls over as it has the work go on: the giver is told when mag is open again", async () => {
  const mag = await shop();
  const { giver, work } = await given(mag);
  mag.goOn.dispose();
  mag.sessions.goOnAfterLimit(work, "never typed");
  isOver(mag);
  const next = await again(mag, "crash");
  await until("the giver is told", () => told(next, giver) === 1);
  assert.deepEqual(endsOf(next, work).map(([to, failed]) => [to, failed]), [[giver, true]]);
  assert.equal(now(next, work).ended?.leftToPerson, "crashed-soon");
  next.quit();
});

test("a chain: the one between waits with its own giver, and each hears once when its part is done", async () => {
  const mag = await shop();
  const top = mag.sessions.start("", "Say hi").id;
  await until("it answers", () => now(mag, top).lastMessage !== "");
  const between = mag.sessions.start("", "Look after the shop", {}, { name: "Shop", by: top }).id;
  await until("it works", () => now(mag, between).status === "working" || now(mag, between).lastMessage !== "");
  refuses(mag, { until: inSeconds(HOUR_S), on: "Count" });
  const work = mag.sessions.start("", "Count the till", {}, { name: "Till", by: between }).id;
  await until("it waits", () => waitsFor(mag, work) !== undefined);
  assert.equal(isWaitedFor(mag, between, work), true);
  later(mag);
  await until("the top is told", () => told(mag, top) >= 1);
  await wait(NOTHING_MS);
  assert.equal(told(mag, between), 1);
  assert.deepEqual(endsOf(mag, work).map(([to, failed]) => [to, failed]), [[between, false]]);
  mag.quit();
});

test("an older mag finished the work while the wait stood: the giver is not told a second time that it stopped", async () => {
  const mag = await shop();
  const { giver, work } = await given(mag);
  const { goesOn } = rows(mag).find(r => r.id === work) ?? {};
  isOver(mag);
  mag.sessions.send(work, "Try again.", "owner");
  await until("the giver is told", () => told(mag, giver) === 1);
  mag.quit();
  change(mag, work, { goesOn });
  const next = await open(mag.root, true, TAKEN_MS);
  next.begin();
  await until("it waits no more", () => !waitsFor(next, work));
  await wait(NOTHING_MS);
  assert.deepEqual([endsOf(next, work).length, told(next, giver)], [2, 1]);
  next.quit();
});

test("a turn of the person's in a session with older work of another: the work is not taken for what the limit broke off", async () => {
  const mag = await shop();
  const giver = mag.sessions.start("", "Say hi").id;
  await until("it answers", () => now(mag, giver).lastMessage !== "");
  const work = mag.sessions.start("", "Weigh the coins", {}, { name: "Coins", by: giver }).id;
  await until("the giver is told of the work", () => told(mag, giver) === 1);
  refuses(mag, { until: inSeconds(HOUR_S), on: "Count" });
  mag.sessions.send(work, "Count the till", "owner");
  await until("it waits", () => waitsFor(mag, work) !== undefined);
  assert.equal(isWaitedFor(mag, giver, work), false);
  later(mag);
  await answered(mag, work);
  await wait(NOTHING_MS);
  assert.deepEqual(endsOf(mag, work).filter(([, failed]) => failed), []);
  mag.quit();
});

test("it asks the person something: the end is written down, and told once that is over", async () => {
  const mag = await shop();
  const { giver, work } = await given(mag);
  isOver(mag);
  heard(mag, work, { notification_type: "permission_prompt" });
  await wait(NOTHING_MS);
  assert.deepEqual([endsOf(mag, work), told(mag, giver)], [[[giver, true, REFUSED]], 0]);
  mag.sessions.asks(work, false);
  mag.sessions.send(work, "Go on", "owner");
  await until("the giver is told", () => told(mag, giver) === 1);
  mag.quit();
});

for (const goesOn of [true, false]) {
  test(`the giver waits for the limit itself: work that ends does not wake it, and comes along ${goesOn ? "as it goes on" : "with the person's next message"}`, async () => {
    const mag = await shop();
    const giver = mag.sessions.start("", "Say hi", { model: "opus" }).id;
    await until("it answers", () => now(mag, giver).lastMessage !== "");
    writeFileSync(join(mag.root, "script"), JSON.stringify([{ on: "Weigh", wait: 1500 }]));
    const work = mag.sessions.start("", "Weigh the coins", {}, { name: "Coins", by: giver }).id;
    refuses(mag, { until: inSeconds(HOUR_S), on: "Count" });
    mag.sessions.send(giver, "Count the till", "owner");
    await until("the giver waits", () => waitsFor(mag, giver) !== undefined);
    assert.deepEqual(endsOf(mag, work), []);
    await until("the work ends", () => endsOf(mag, work).length === 1);
    await wait(NOTHING_MS);
    const isTold = () => mag.memory.journal.of(work).ends[0]?.given === true;
    assert.deepEqual([words(mag, giver).length, waitsFor(mag, giver) !== undefined, isTold()], [2, true, false]);
    isOver(mag);
    if (goesOn) later(mag);
    else mag.sessions.send(giver, "And the stamps", "owner");
    await until("it is told", isTold);
    await settled(mag, giver);
    await wait(NOTHING_MS);
    assert.deepEqual([words(mag, giver).length, told(mag, giver)], [3, 0]);
    mag.quit();
  });
}

/** A session the limit refused for an hour, while work it had given ended. */
const refusedGiver = async (mag: Mag, limit: Limit = {}) => {
  const giver = mag.sessions.start("", "Say hi", { model: "opus" }).id;
  await until("it answers", () => now(mag, giver).lastMessage !== "");
  writeFileSync(join(mag.root, "script"), JSON.stringify([{ on: "Weigh", wait: 1500 }]));
  const work = mag.sessions.start("", "Weigh the coins", {}, { name: "Coins", by: giver }).id;
  refuses(mag, { until: inSeconds(HOUR_S), on: "Count", ...limit });
  mag.sessions.send(giver, "Count the till", "owner");
  await until("mag knows what becomes of the giver", () => why(mag, giver) !== "");
  await until("the work ends", () => endsOf(mag, work).length === 1);
  await wait(NOTHING_MS);
  assert.equal(told(mag, giver), 0);
  return { giver, work };
};
const areTold = (mag: Mag, id: string): readonly boolean[] => mag.memory.journal.of(id).ends.map(e => e.given === true);
/** What mag sent there by itself, also when the session has not got to it yet. */
const wokenWith = (mag: Mag, id: string): readonly string[] => mag.woke.flatMap(([to, text]) => (to === id ? [text] : []));
const pickSonnet = (mag: Mag, id: string) => mag.sessions.pick(id, { model: { value: "sonnet", model: "claude-sonnet-5-6" } });
/** The time Claude Code named has come. */
const timeComes = (mag: Mag, id: string) => {
  isOver(mag);
  // Of a session it runs a mag takes no row from the file.
  mag.sessions.rest(id);
  change(mag, id, { refusedUntil: { at: new Date().toISOString(), model: "opus" } });
  mag.sessions.reread();
  assert.ok(Date.parse(now(mag, id).refusedUntil?.at ?? "") <= Date.now());
};

for (const [what, does] of [
  ["another model is picked", pickSonnet],
  ["it could not be made to go on at its time", (mag: Mag, id: string) => {
    timeComes(mag, id);
    mag.sessions.goesOnNoMore(id, "failed");
  }],
] as const) {
  test(`the giver waited for the limit itself while work ended, and ${what}: it is woken for that work, once`, async () => {
    const mag = await shop();
    const { giver, work } = await refusedGiver(mag);
    isOver(mag);
    does(mag, giver);
    // The hook that says so comes a moment after the message is in the transcript.
    await until("it is told", () => areTold(mag, work)[0] === true);
    await wait(NOTHING_MS);
    assert.deepEqual([told(mag, giver), areTold(mag, work)], [1, [true]]);
    mag.quit();
  });
}

for (const how of ["", "quit", "crash"] as const) {
  test(`Don't while a report is ready${how ? `, and ${how} after it` : ""}: no turn begins and no new wait, and the person's next message brings the report`, async () => {
    let mag = await shop();
    const { giver, work } = await refusedGiver(mag);
    void mag.sessions.interrupt(giver);
    await wait(NOTHING_MS);
    assert.deepEqual(wokenWith(mag, giver), []);
    if (how) mag = await again(mag, how);
    await wait(NOTHING_MS);
    assert.deepEqual([wokenWith(mag, giver), now(mag, giver).goesOn], [[], undefined]);
    assert.deepEqual([words(mag, giver), why(mag, giver), areTold(mag, work)], [["Say hi", "Count the till"], "stopped", [false]]);
    isOver(mag);
    mag.sessions.send(giver, "And the stamps", "owner");
    await until("it is told", () => areTold(mag, work)[0] === true);
    await settled(mag, giver);
    await wait(NOTHING_MS);
    assert.deepEqual([words(mag, giver), told(mag, giver)], [["Say hi", "Count the till", "And the stamps"], 0]);
    mag.quit();
  });
}

test("Don't while a report is ready, and then another model: it is woken for the report at once", async () => {
  const mag = await shop();
  const { giver, work } = await refusedGiver(mag);
  void mag.sessions.interrupt(giver);
  await wait(NOTHING_MS);
  assert.deepEqual([wokenWith(mag, giver), areTold(mag, work)], [[], [false]]);
  pickSonnet(mag, giver);
  await until("it is woken", () => told(mag, giver) === 1);
  // The hook that says so comes a moment after the message is in the transcript.
  await until("it is told", () => areTold(mag, work)[0] === true);
  mag.quit();
});

test("Don't while a report is ready: once the time has come it still wakes nobody, and a later end brings both", async () => {
  let mag = await shop();
  const { giver, work } = await refusedGiver(mag);
  void mag.sessions.interrupt(giver);
  await wait(NOTHING_MS);
  timeComes(mag, giver);
  await wait(NOTHING_MS);
  assert.deepEqual(wokenWith(mag, giver), []);
  mag = await again(mag);
  await wait(NOTHING_MS);
  assert.deepEqual([wokenWith(mag, giver), areTold(mag, work)], [[], [false]]);
  const next = mag.sessions.start("", "Sort the stamps", {}, { name: "Stamps", by: giver }).id;
  await until("it is woken", () => told(mag, giver) === 1);
  await wait(NOTHING_MS);
  assert.deepEqual([told(mag, giver), areTold(mag, work), areTold(mag, next)], [1, [true], [true]]);
  mag.quit();
});

test("a giver the limit stopped that does not go on by itself: a ready report wakes it when the time has come, and not before", async () => {
  const mag = await shop();
  const { giver, work } = await refusedGiver(mag, { steps: ["open"] });
  assert.deepEqual([why(mag, giver), wokenWith(mag, giver), areTold(mag, work)], ["open-step", [], [false]]);
  timeComes(mag, giver);
  await until("it is woken", () => told(mag, giver) === 1);
  await wait(NOTHING_MS);
  assert.deepEqual([told(mag, giver), areTold(mag, work)], [1, [true]]);
  mag.quit();
});

test("its process is there for it, and its hooks do not reach mag: the wait is over, and the giver is told", async () => {
  const mag = await shop();
  const { giver, work } = await given(mag);
  mag.sessions.rest(work);
  writeFileSync(join(mag.root, "mode"), "deaf");
  later(mag);
  await until("mag does not hear it", () => now(mag, work).deaf === true);
  assert.deepEqual([why(mag, work), isBeforeNext(now(mag, work)), endsOf(mag, work)], ["failed", false, [[giver, true, REFUSED]]]);
  await until("the giver is told", () => told(mag, giver) === 1);
  assert.equal(isWaitedFor(mag, giver, work), false);
  mag.quit();
});
