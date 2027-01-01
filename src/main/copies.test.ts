import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ChatItem } from "../shared/transcript.ts";
import { createCopies } from "./copies.ts";
import { ensureWorkspace, journalDir, sessionsFile } from "./workspace.ts";

const said = (id: string): ChatItem => ({ kind: "user", id, text: `Order ${id}`, images: 0, at: "2030-01-01T10:00:00.000Z" });
const shown = (...ids: readonly string[]) => ({
  items: ids.map(said),
  holds(id: string) {
    return ids.includes(id);
  },
  cameBack() {
    return undefined;
  },
});
const GONE = shown();

/** The folder of the session's copies, in the journal's. */
const OWN = join("copies", "s");

const setUp = () => {
  const root = mkdtempSync(join(tmpdir(), "mag-copies-"));
  ensureWorkspace(root);
  const put = (folder: string, text: string): string => {
    const file = join(journalDir(root), folder, "talk.json");
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  const copies = createCopies(root);
  const ids = () => copies.read("s", "talk").items.map(i => i.id);
  return { root, put, copies, ids, file: join(journalDir(root), OWN, "talk.json") };
};
const modeOf = (path: string): string => (statSync(path).mode & 0o777).toString(8);

test("a copy, its folder and the file it is written through are the person's account's only", () => {
  const { copies, file } = setUp();
  const dir = join(file, "..");
  const modes = () => [join(dir, ".."), dir, file].map(modeOf);
  const before = process.umask(0o022);
  copies.keep("s", "talk", shown("paper"));
  assert.deepEqual(modes(), ["700", "700", "600"]);
  // Made readable by something else, they are no longer so with the next look, also when it has nothing new.
  for (const next of [shown("paper"), shown("paper", "ink")]) {
    chmodSync(join(dir, ".."), 0o755);
    chmodSync(dir, 0o755);
    chmodSync(file, 0o644);
    copies.keep("s", "talk", next);
    assert.deepEqual(modes(), ["700", "700", "600"]);
  }
  process.umask(before);
  assert.deepEqual(readdirSync(dir), ["talk.json"]);
});

test("a copy is written only when something in it is new, and none is made of nothing", () => {
  const { copies, file, ids } = setUp();
  copies.keep("s", "talk", GONE);
  assert.equal(existsSync(file), false);
  copies.keep("s", "talk", shown("paper"));
  utimesSync(file, 1, 1);
  copies.keep("s", "talk", shown("paper"));
  copies.keep("s", "talk", GONE);
  assert.equal(statSync(file).mtimeMs, 1000);
  assert.deepEqual(ids(), ["paper"]);
});

test("a copy that changed is read again, also by another program and at the same length, and one that is gone is no more", () => {
  const { copies, file, ids } = setUp();
  copies.keep("s", "talk", shown("paper"));
  assert.deepEqual(ids(), ["paper"]);
  assert.equal(copies.read("s", "talk").items, copies.read("s", "talk").items);
  writeFileSync(file, readFileSync(file, "utf8").replaceAll("paper", "glues"));
  assert.deepEqual(ids(), ["glues"]);
  // Of the same length, and with its time set back.
  utimesSync(file, 5, 5);
  assert.deepEqual(ids(), ["glues"]);
  writeFileSync(file, readFileSync(file, "utf8").replaceAll("glues", "cards"));
  utimesSync(file, 5, 5);
  assert.deepEqual(ids(), ["cards"]);
  rmSync(file);
  assert.deepEqual(ids(), []);
});

test("what an earlier mag kept of a run is read, goes on in a copy, and stays for that mag", () => {
  const { copies, put, ids, file } = setUp();
  const old = JSON.stringify([said("paper"), { kind: "assistant", id: "a:0", text: "Ordered.", at: "2030-01-01T10:00:01.000Z" }]);
  const run = put("left", old);
  assert.deepEqual(ids(), ["paper", "a:0"]);
  copies.keep("s", "talk", shown("ink"));
  assert.deepEqual(ids(), ["paper", "a:0", "ink"]);
  assert.equal(readFileSync(run, "utf8"), old);
  assert.deepEqual([existsSync(file), copies.runFileOf("talk"), copies.runFileOf("other")], [true, run, null]);
});

const UNREADABLE = [
  ["broken off", "[{\"kind\":\"user\",\"id\":\"pap"],
  ["of a shape it does not know", "{\"version\":2,\"items\":[]}"],
  ["empty", ""],
  ["with an item of a kind it does not know", JSON.stringify([said("paper"), { kind: "drawing", id: "d" }])],
  ["with a message that has no text", JSON.stringify([{ kind: "user", id: "paper" }])],
  ["with such a message in what the conversation went back from", JSON.stringify([{ kind: "left", id: "left:paper", at: "", items: [{ kind: "user", id: "paper" }] }])],
] as const;
for (const [what, text] of UNREADABLE) {
  test(`a copy that is ${what} is never written over: it says so, until the file is gone or can be read`, () => {
    const { copies, put, ids, file } = setUp();
    put(OWN, text);
    for (const _ of [1, 2]) {
      copies.keep("s", "talk", shown("paper"));
      assert.equal(readFileSync(file, "utf8"), text);
      assert.match(copies.read("s", "talk").trouble, /^mag cannot read its copy of this conversation, and leaves it as it is: .*talk\.json is not a copy it knows$/);
      assert.deepEqual(readdirSync(join(file, "..")), ["talk.json"]);
    }
    rmSync(file);
    copies.keep("s", "talk", shown("paper"));
    assert.deepEqual([ids(), copies.read("s", "talk").trouble], [["paper"], ""]);
  });
}

test("a copy that cannot be written says so and why, until it can; what was there stays", () => {
  const { copies, file, ids } = setUp();
  copies.keep("s", "talk", shown("paper"));
  const dir = join(file, "..");
  rmSync(dir, { recursive: true });
  writeFileSync(dir, "a file in the place of the folder");
  copies.keep("s", "talk", shown("paper", "ink"));
  assert.match(copies.read("s", "talk").trouble, /^mag could not write its copy of this conversation: ./);
  rmSync(dir);
  copies.keep("s", "talk", shown("paper", "ink"));
  assert.deepEqual([ids(), copies.read("s", "talk").trouble], [["paper", "ink"], ""]);
});

test("a write that was broken off leaves the copy as it was", () => {
  const { copies, file, ids } = setUp();
  copies.keep("s", "talk", shown("paper"));
  writeFileSync(`${file}.123.abc.tmp`, "[{\"kind\":\"user\",\"id\":\"pa");
  assert.deepEqual(ids(), ["paper"]);
  copies.keep("s", "talk", shown("paper", "ink"));
  assert.deepEqual(ids(), ["paper", "ink"]);
});

test("nothing is written for a session that is deleted, also when another mag did it a moment ago", () => {
  const { copies, root, ids, file } = setUp();
  copies.keep("s", "talk", shown("ink"));
  writeFileSync(sessionsFile(root), JSON.stringify([{ id: "s", deleted: true }]));
  // What was there is on its way to the Trash as it was.
  copies.keep("s", "talk", shown("ink", "paper"));
  assert.deepEqual(ids(), ["ink"]);
  rmSync(join(file, ".."), { recursive: true });
  copies.keep("s", "talk", shown("paper"));
  assert.deepEqual([copies.folderOf("s"), ids(), copies.read("s", "talk").trouble], [null, [], ""]);
  // A conversation it shared goes on in the copies of the other.
  copies.keep("other", "talk", shown("paper"));
  assert.deepEqual(copies.read("other", "talk").items.map(i => i.id), ["paper"]);
});

test("a conversation whose name is a path is not copied, and nothing is read under it", () => {
  const { copies, root } = setUp();
  const outside = join(root, "notes.json");
  for (const conversation of ["../../../../notes", "..", "", join(root, "notes")]) {
    rmSync(outside, { force: true });
    copies.keep("s", conversation, shown("paper"));
    assert.deepEqual([existsSync(outside), existsSync(join(journalDir(root), "copies"))], [false, false], conversation);
    writeFileSync(outside, JSON.stringify([said("paper")]));
    assert.deepEqual([copies.read("s", conversation).items, copies.runFileOf(conversation)], [[], null], conversation);
  }
});
