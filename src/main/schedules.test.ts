import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Schedule } from "../shared/types.ts";
import { createSchedules } from "./schedules.ts";

const at = (day: number, hour: number, minute = 0): Date => new Date(2026, 11, day, hour, minute);

/** A workspace with one topic, a clock that is set by hand, and runs that are only counted. */
const setUp = () => {
  const root = mkdtempSync(join(tmpdir(), "mag-schedules-"));
  const stateFile = join(root, "app-data", "schedules.json");
  const put = (path: string, text: string) => {
    const file = join(root, ".mag", "topics", path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  put("context.md", "---\ntitle: Work\n---\n");
  put("pay/context.md", "---\ntitle: Payments\n---\n");
  const world = { now: at(22, 8), going: false, brokenOff: false, fails: false, runs: [] as string[] };
  const open = () =>
    createSchedules({
      root,
      stateFile,
      now() {
        return world.now;
      },
      start(s: Schedule) {
        if (world.fails) throw new Error("no claude");
        world.runs.push(`${s.title} ${world.now.getDate()} ${world.now.getHours()}`);
      },
      isGoing() {
        return world.going;
      },
      wasBrokenOff() {
        return world.brokenOff;
      },
      onChange() {
        return undefined;
      },
    });
  const read = (path: string): string => readFileSync(join(root, ".mag", "topics", path), "utf8");
  return { root, stateFile, put, read, world, open };
};

const DIGEST = { title: "Morning digest", when: "0 9 * * *", recipe: "What is new?", mode: "auto" } as const;
const ID = "pay/schedules/morning-digest.md";

test("a schedule is a file in its topic, and runs nothing until it is turned on", () => {
  const { read, world, open } = setUp();
  const schedules = open();
  assert.equal(schedules.save("pay", DIGEST, undefined, true), ID);
  assert.equal(read(ID), "---\ntitle: Morning digest\nwhen: 0 9 * * *\nmode: auto\n---\n\nWhat is new?\n");
  assert.deepEqual(schedules.list().map(s => [s.id, s.topic, s.on, s.next]), [[ID, "pay", false, ""]]);
  world.now = at(22, 9);
  schedules.tick();
  assert.deepEqual(world.runs, []);
  schedules.turn(ID, true);
  assert.equal(schedules.find(ID).next, at(23, 9).toISOString());
  world.now = at(23, 9);
  schedules.tick();
  schedules.tick();
  assert.deepEqual(world.runs, ["Morning digest 23 9"]);
});

test("what was missed while mag was closed is made up once", () => {
  const { world, open } = setUp();
  const first = open();
  first.save("pay", DIGEST, undefined, true);
  first.turn(ID, true);
  world.now = at(26, 14);
  const again = open();
  again.tick();
  again.tick();
  assert.deepEqual(world.runs, ["Morning digest 26 14"]);
  assert.equal(again.find(ID).next, at(27, 9).toISOString());
});

test("missed while mag was closed in the middle of a run: it comes after that run, which goes on", () => {
  const { world, open } = setUp();
  const first = open();
  first.save("pay", DIGEST, undefined, true);
  first.turn(ID, true);
  world.now = at(23, 14);
  world.going = true;
  const again = open();
  again.tick();
  assert.deepEqual([world.runs, again.find(ID).note], [[], ""]);
  world.now = at(23, 15);
  world.going = false;
  again.tick();
  again.tick();
  assert.deepEqual(world.runs, ["Morning digest 23 15"]);
});

test("times that come while the usage limit holds a run up are made up once, after that run is over", () => {
  const { world, open } = setUp();
  const schedules = open();
  schedules.save("pay", DIGEST, undefined, true);
  schedules.turn(ID, true);
  Object.assign(world, { going: true, brokenOff: true });
  for (const day of [22, 23, 24]) {
    world.now = at(day, 9);
    schedules.tick();
  }
  assert.deepEqual([world.runs, schedules.find(ID).note], [[], ""]);
  world.now = at(24, 15);
  world.going = false;
  schedules.tick();
  schedules.tick();
  assert.deepEqual(world.runs, ["Morning digest 24 15"]);
});

test("a run still going skips the next time, and says so; one that could not start does not come twice", () => {
  const { world, open } = setUp();
  const schedules = open();
  schedules.save("pay", DIGEST, undefined, true);
  schedules.turn(ID, true);
  world.now = at(22, 9);
  world.going = true;
  schedules.tick();
  world.going = false;
  schedules.tick();
  assert.deepEqual(world.runs, []);
  assert.match(schedules.find(ID).note, /skipped: the run before it was still going/);
  world.now = at(23, 9);
  world.fails = true;
  schedules.tick();
  world.fails = false;
  schedules.tick();
  assert.deepEqual(world.runs, []);
  assert.match(schedules.find(ID).note, /did not start: no claude/);
  world.now = at(24, 9);
  schedules.tick();
  assert.equal(world.runs.length, 1);
  assert.equal(schedules.find(ID).note, "");
});

test("one moment runs once and is off after it", () => {
  const { world, open } = setUp();
  const schedules = open();
  const id = schedules.save("", { title: "Call back", when: "2026-12-22 10:00", recipe: "Remind me." }, undefined, true);
  assert.equal(id, "schedules/call-back.md");
  schedules.turn(id, true);
  world.now = at(22, 10);
  schedules.tick();
  assert.equal(world.runs.length, 1);
  assert.equal(schedules.find(id).on, false);
});

test("other times count from when they were changed", () => {
  const { put, world, open } = setUp();
  const schedules = open();
  schedules.save("pay", DIGEST, undefined, true);
  schedules.turn(ID, true);
  world.now = at(22, 12);
  schedules.tick();
  assert.equal(world.runs.length, 1);
  put(ID, "---\ntitle: Morning digest\nwhen: 0 11 * * *\nmode: auto\n---\nWhat is new?");
  world.now = at(22, 14);
  schedules.tick();
  schedules.tick();
  assert.equal(world.runs.length, 1);
  assert.equal(schedules.find(ID).next, at(23, 11).toISOString());
});

test("a file that asks for other permissions since is held; the recipe may change, but not of one that never asks", () => {
  const { put, world, open } = setUp();
  const schedules = open();
  schedules.save("pay", DIGEST, undefined, true);
  schedules.turn(ID, true);
  const write = (mode: string, recipe: string) => put(ID, `---\ntitle: Morning digest\nwhen: 0 9 * * *\nmode: ${mode}\n---\n${recipe}`);
  write("auto", "What is new and why?");
  assert.equal(schedules.find(ID).on, true);
  write("bypassPermissions", "What is new and why?");
  assert.deepEqual([schedules.find(ID).on, schedules.find(ID).held], [false, true]);
  world.now = at(22, 9);
  schedules.tick();
  assert.deepEqual(world.runs, []);
  schedules.turn(ID, true);
  assert.equal(schedules.find(ID).on, true);
  write("bypassPermissions", "Do something else");
  assert.equal(schedules.find(ID).held, true);
});

test("saving keeps the rest of the front matter; who may not give the permissions leaves it held", () => {
  const { put, read, open } = setUp();
  put("pay/schedules/old.md", "---\ntitle: Old\nwhen: 0 9 * * *\n# mine\nimported: v2\neffort: high\n---\nDo it");
  const schedules = open();
  const id = "pay/schedules/old.md";
  schedules.turn(id, true);
  schedules.save("pay", { title: "Old one", when: "0 10 * * *", recipe: "Do it well" }, id, true);
  assert.equal(read(id), "---\ntitle: Old one\nwhen: 0 10 * * *\n# mine\nimported: v2\n---\n\nDo it well\n");
  assert.equal(schedules.find(id).on, true);
  schedules.save("pay", { ...DIGEST }, id, false);
  assert.equal(schedules.find(id).held, true);
});

test("what cannot run says why and cannot be turned on; other markdown is no schedule", () => {
  const { put, stateFile, open } = setUp();
  put("pay/schedules/broken.md", "---\nwhen: every day\n---\nDo it");
  put("pay/schedules/empty.md", "---\nwhen: 0 9 * * *\n---\n");
  put("pay/schedules/notes.md", "# Only notes");
  const schedules = open();
  assert.deepEqual(schedules.list().map(s => s.title), ["broken", "empty"]);
  assert.match(schedules.find("pay/schedules/broken.md").problem, /five fields/);
  assert.throws(() => schedules.turn("pay/schedules/empty.md", true), /no recipe/);
  assert.throws(() => schedules.save("pay", { title: " ", when: "", recipe: "" }, undefined, true), /needs a name/);
  assert.equal(existsSync(stateFile), false);
});

test("a schedule whose file is gone runs nothing, and two with one name have two files", () => {
  const { root, world, open } = setUp();
  const schedules = open();
  schedules.save("pay", DIGEST, undefined, true);
  schedules.turn(ID, true);
  assert.equal(schedules.save("pay", DIGEST, undefined, true), "pay/schedules/morning-digest-2.md");
  rmSync(join(root, ".mag", "topics", ID));
  world.now = at(22, 9);
  schedules.tick();
  assert.deepEqual(world.runs, []);
  assert.equal(schedules.list().length, 1);
});

test("a schedule that is on stays on when its topic is moved, and is forgotten when its topic is deleted", () => {
  const { root, stateFile, put, world, open } = setUp();
  put("pay/refunds/context.md", "");
  put("payroll/context.md", "");
  const schedules = open();
  schedules.save("pay", DIGEST, undefined, true);
  schedules.turn(ID, true);
  const inside = schedules.save("pay/refunds", DIGEST, undefined, true);
  schedules.turn(inside, true);
  const beside = schedules.save("payroll", DIGEST, undefined, true);
  schedules.turn(beside, true);
  renameSync(join(root, ".mag", "topics", "pay"), join(root, ".mag", "topics", "payroll", "pay"));
  assert.deepEqual(schedules.list().map(s => s.on), [true, false, false]);
  schedules.moved("pay", "payroll/pay");
  assert.deepEqual(schedules.list().map(s => [s.id, s.on]), [[beside, true], ["payroll/pay/schedules/morning-digest.md", true], ["payroll/pay/refunds/schedules/morning-digest.md", true]]);
  world.now = at(22, 9);
  schedules.tick();
  assert.equal(world.runs.length, 3);
  rmSync(join(root, ".mag", "topics", "payroll", "pay"), { recursive: true });
  schedules.forgetIn("payroll/pay");
  assert.deepEqual(Object.keys((JSON.parse(readFileSync(stateFile, "utf8")) as Record<string, object>)[root] ?? {}), [beside]);
});

test("a state file that cannot be read is put aside and turns every schedule off; a folder named like a schedule is none", () => {
  const { put, open, stateFile } = setUp();
  put("pay/schedules/morning-digest.md", "---\ntitle: Morning digest\nwhen: 0 9 * * *\n---\nWhat is new?");
  mkdirSync(join(dirname(stateFile), "..", ".mag", "topics", "pay", "schedules", "folder.md"));
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, "{\"cut off");
  const schedules = open();
  assert.deepEqual(schedules.list().map(s => [s.title, s.on]), [["Morning digest", false]]);
  assert.equal(readFileSync(`${stateFile}.broken`, "utf8"), "{\"cut off");
  assert.equal(existsSync(stateFile), false);
});
