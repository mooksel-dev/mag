import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Mag } from "./stand-in/mag.ts";
import { now, settled, until, useStandIn, wait } from "./stand-in/set-up.ts";

// What ends together with a session's process, however that process went: whoever gave the work is told, and only of
// what does not go on. With the stand-in for claude in a real terminal, mag's real hooks and its memory.

const { home: HOME } = useStandIn("mag-with-process-");
const { fresh, GATHER_MS, RUNNING } = await import("./stand-in/mag.ts");
after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

const script = (mag: Mag, does: readonly object[]) => writeFileSync(join(mag.root, "script"), JSON.stringify(does));
const AGENT = { background_tasks: [{ id: "a1", type: "subagent", description: "Count the shelves" }], session_crons: [] };
const NOTHING_MS = GATHER_MS * 6;
/** The ends of what a session was given, also once it is deleted, in the order they came. */
const endsOf = (mag: Mag, id: string) => mag.memory.journal.ends().filter(e => e.session === id).map(e => [e.to, e.failed, e.text]);
const isWaitedFor = (mag: Mag, giver: string, id: string): boolean => mag.memory.waits().get(giver)?.some(w => w.id === id) === true;
const wakesOf = (mag: Mag, id: string): readonly string[] => mag.woke.filter(([to]) => to === id).map(([, text]) => text);

/** Idle, one under the other: the lead gave the shop to the one between, and that one gave the stock to the last. */
const chain = async (stock: object) => {
  const mag = await fresh(HOME);
  script(mag, [{ on: "Run the shop", wait: 700, say: "The stock is being counted." }, { on: "Count the stock", ...stock }]);
  const lead = mag.sessions.start("", "Say hi").id;
  await settled(mag, lead);
  const between = mag.sessions.start("", "Run the shop", {}, { name: "Shop", by: lead }).id;
  await until("it is at it", () => mag.memory.journal.of(between).messages[0]?.uuid !== undefined);
  const last = mag.sessions.start("", "Count the stock", {}, { name: "Stock", by: between }).id;
  await settled(mag, between);
  return { mag, lead, between, last };
};

const WAYS = [
  ["is closed", "The person closed it before it was done.", (mag: Mag, id: string) => mag.sessions.putAway(id)],
  ["starts again to go by another topic", "It was interrupted.", (mag: Mag, id: string) => mag.sessions.startAgain(id)],
  ["is deleted", "It was deleted before it was done.", (mag: Mag, id: string) => mag.sessions.remove(id, async () => undefined)],
  ["ends by itself", "Its process ended before it was done. A message to it starts it again where it was.", (mag: Mag, id: string) => mag.sessions.write(id, "/exit\r")],
] as const;

for (const [what, says, does] of WAYS) {
  test(`a session that ${what} while only an agent of it works: whoever gave the work is told that it stopped, once`, async () => {
    const { mag, lead, between, last } = await chain({ say: "An agent counts.", leaves: AGENT });
    await until("its agent works", () => now(mag, last).status === "your-turn" && now(mag, last).background?.length === 1);
    assert.deepEqual([endsOf(mag, last), isWaitedFor(mag, between, last), isWaitedFor(mag, lead, between)], [[], true, true]);
    await does(mag, last);
    await until("the one between is told", () => wakesOf(mag, between).length === 1);
    assert.match(wakesOf(mag, between)[0] ?? "", /asked "Count the stock"\) stopped before it was done/);
    await until("the lead is told", () => wakesOf(mag, lead).length === 1);
    await wait(NOTHING_MS);
    assert.deepEqual([endsOf(mag, last), wakesOf(mag, between).length, wakesOf(mag, lead).length], [[[between, true, says]], 1, 1]);
    assert.equal(isWaitedFor(mag, between, last), false);
    mag.quit();
  });
}

for (const [what, says, does] of WAYS.slice(0, 2)) {
  test(`a session that ${what} in the middle of its turn: the one that waits for it goes on at once`, async () => {
    const { mag, lead, between, last } = await chain({ wait: 60_000 });
    await until("it is at it", () => now(mag, last).status === "working" && mag.memory.journal.of(last).messages[0]?.uuid !== undefined);
    await does(mag, last);
    await until("the lead is told", () => wakesOf(mag, lead).length === 1);
    assert.deepEqual([endsOf(mag, last), wakesOf(mag, between).length], [[[between, true, says]], 1]);
    mag.quit();
  });
}

for (const [what, , does] of WAYS.filter(([way]) => way !== "is deleted")) {
  test(`a session that ${what} and waits only for a session below it, or for nothing: nobody is told that anything stopped`, async () => {
    const { mag, lead, between, last } = await chain({ wait: 2500, say: "Forty boxes." });
    await does(mag, between);
    await does(mag, lead);
    await wait(300);
    assert.deepEqual([endsOf(mag, between), endsOf(mag, lead)], [[], []]);
    assert.equal(now(mag, last).status, "working");
    await settled(mag, last);
    assert.deepEqual(endsOf(mag, last), [[between, false, "Forty boxes."]]);
    mag.quit();
  });
}

test("work that waited to be taken up goes along to the next process: only the work of the turn is told as stopped", async () => {
  const mag = await fresh(HOME);
  const giver = mag.sessions.start("", "Say hi").id;
  await settled(mag, giver);
  const { id } = mag.sessions.start("", "PERMIT the order", {}, { by: giver });
  await settled(mag, id, "needs-you");
  mag.sessions.send(id, "Count the boxes", "agent", giver);
  await wait(200);
  await mag.sessions.startAgain(id);
  await until("the second is done", () => now(mag, id).lastMessage === "Answer to: Count the boxes");
  await wait(NOTHING_MS);
  assert.deepEqual(endsOf(mag, id), [[giver, true, "It was interrupted."], [giver, false, "Answer to: Count the boxes"]]);
  const told = [...wakesOf(mag, giver), ...mag.heard.filter(([to]) => to === giver).map(([, text]) => text)].join("\n");
  assert.match(told, /asked "PERMIT the order"\) stopped before it was done/);
  assert.doesNotMatch(told, /asked "Count the boxes"\) stopped/);
  mag.quit();
});

for (const [how, opens] of [
  ["opened again", (mag: Mag, id: string) => void mag.sessions.bringBack(id)],
  ["opened by its terminal", (mag: Mag, id: string) => void mag.sessions.open(id)],
] as const) {
  test(`a report that waits for a closed session is told once that one is ${how}`, async () => {
    const mag = await fresh(HOME);
    const giver = mag.sessions.start("", "Say hi").id;
    await settled(mag, giver);
    script(mag, [{ on: "Count the stock", wait: 400, say: "Forty boxes." }]);
    const { id } = mag.sessions.start("", "Count the stock", {}, { by: giver });
    mag.sessions.putAway(giver);
    await settled(mag, id);
    await wait(NOTHING_MS);
    const waiting = () => (mag.memory.page("")?.reports ?? []).length;
    assert.deepEqual([waiting(), wakesOf(mag, giver)], [1, []]);
    opens(mag, giver);
    await until("it is told", () => mag.memory.journal.of(id).ends[0]?.given === true);
    await wait(NOTHING_MS);
    assert.equal(wakesOf(mag, giver).length, 1);
    assert.match(wakesOf(mag, giver)[0] ?? "", /Forty boxes\./);
    assert.equal(waiting(), 0);
    mag.quit();
  });
}
