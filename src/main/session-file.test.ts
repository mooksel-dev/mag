import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { StoredSession } from "../shared/types.ts";
import { createSessions } from "./sessions.ts";

const row = (id: string): StoredSession => ({
  id,
  resumeId: id,
  topic: "",
  name: id,
  createdAt: "",
  lastActiveAt: "2026-12-20T00:00:00Z",
  status: "working",
  lastMessage: "",
  cwd: "/",
});

const workspace = (ids: readonly string[]) => {
  const root = mkdtempSync(join(tmpdir(), "mag-"));
  mkdirSync(join(root, ".mag"));
  const file = join(root, ".mag/sessions.json");
  const write = (rows: readonly StoredSession[]) => writeFileSync(file, JSON.stringify(rows));
  write(ids.map(row));
  const mag = (more: Partial<Parameters<typeof createSessions>[0]> = {}) => createSessions({
    root,
    settings: "{}",
    tools: "{}",
    cwdOf() {
      return "/";
    },
    harnessTitle() {
      return "Cart total";
    },
    onData() {
      return undefined;
    },
    onChange() {
      return undefined;
    },
    ...more,
  });
  return {
    write,
    mag,
    rows() {
      return JSON.parse(readFileSync(file, "utf8")) as readonly StoredSession[];
    },
  };
};

test("two mags on one workspace keep each other’s changes", () => {
  const { mag, rows } = workspace(["a", "b"]);
  const one = mag();
  const two = mag();
  one.rename("a", "By one");
  two.rename("b", "By two");
  assert.deepEqual(rows().map(r => r.name), ["By one", "By two"]);
  one.reread();
  assert.deepEqual(one.list().map(s => s.name), ["By one", "By two"]);
});

test("a mag that changed nothing leaves the status another one wrote", () => {
  const { mag, rows } = workspace(["a", "b"]);
  mag().rename("a", "Renamed");
  assert.deepEqual(rows().map(r => r.status), ["closed", "working"]);
});

test("a session that an older copy of the list dropped goes back in", () => {
  const { mag, rows, write } = workspace(["a", "b"]);
  const one = mag();
  write([row("a"), row("c")]);
  one.reread();
  assert.deepEqual(rows().map(r => r.id), ["a", "c", "b"]);
  assert.deepEqual(one.list().map(s => s.id), ["a", "c", "b"]);
});

test("a deleted session is gone from both mags, and an older copy of the list does not bring it back", async () => {
  const { mag, rows, write } = workspace(["a", "b"]);
  const one = mag();
  const two = mag();
  const discarded: string[] = [];
  await one.remove("a", async resumeId => void discarded.push(resumeId));
  assert.deepEqual(discarded, ["a"]);
  two.rename("b", "By two");
  assert.deepEqual([one, two, mag()].map(m => m.list().map(s => s.id)), [["b"], ["b"], ["b"]]);
  write([row("a"), row("b")]);
  one.reread();
  assert.deepEqual(one.list().map(s => s.id), ["b"]);
  assert.deepEqual(rows()[1], { id: "a", deleted: true });
});

test("a session is off the list before anything of it goes, and stays off when the rest is broken off", async () => {
  const { mag, rows } = workspace(["a", "b"]);
  const one = mag();
  const heard: string[] = [];
  const two = mag({
    onDeleted(id) {
      heard.push(id);
    },
  });
  let marked: unknown;
  const breaks = () => {
    marked = rows()[1];
    return Promise.reject(new Error("No Trash here"));
  };
  await assert.rejects(one.remove("a", breaks), /No Trash here/);
  assert.deepEqual(marked, { id: "a", deleted: true });
  two.reread();
  assert.deepEqual([one, two, mag()].map(m => m.list().map(s => s.id)), [["b"], ["b"], ["b"]]);
  // The other mag is told, for what it holds of it; and what is left of it can be found by the mark.
  assert.deepEqual([heard, one.deleted(), mag().deleted()], [["a"], ["a"], ["a"]]);
});

test("a conversation another session goes on with is kept", async () => {
  const { mag, write } = workspace([]);
  write([row("a"), { ...row("b"), resumeId: "a" }]);
  const one = mag();
  await one.remove("a", () => Promise.reject(new Error("Not to be discarded")));
  assert.deepEqual(one.list().map(s => s.id), ["b"]);
});

test("the harness titles a session named by its first words; a name the person gave stays", () => {
  const { mag, write } = workspace([]);
  write([{ ...row("a"), untitled: true }, { ...row("b"), untitled: true }, row("c")]);
  const one = mag();
  one.rename("b", "Mine");
  for (const id of ["a", "b", "c"]) one.hook(id, { hook_event_name: "Stop", session_id: id });
  assert.deepEqual(one.list().map(s => s.name), ["Cart total", "Mine", "c"]);
});

test("a reminder that the session waits does not make it look just used", () => {
  const { mag } = workspace(["a"]);
  const one = mag();
  const used = () => one.list()[0]?.lastActiveAt;
  one.hook("a", { hook_event_name: "Notification", session_id: "a", notification_type: "idle_prompt" });
  assert.equal(used(), "2026-12-20T00:00:00Z");
  one.hook("a", { hook_event_name: "Stop", session_id: "a" });
  assert.notEqual(used(), "2026-12-20T00:00:00Z");
});

test("a row that is no session does not take the others with it", () => {
  const { write, mag } = workspace([]);
  write([null, 7, row("a"), { name: "no id" }] as unknown as readonly StoredSession[]);
  assert.deepEqual(mag().list().map(s => s.id), ["a"]);
});

test("a topic that leads out of the folder of topics counts as the workspace, for a session and for one it proposed", () => {
  const { write, mag, rows } = workspace([]);
  const need = (topic: string) => ({ id: "n", kind: "session", text: "Count", at: "", start: { topic, message: "Count the stock" } });
  const outside = ["..", "../..", "shop/../../..", "/etc", "shop//cart", ".", "shop/."];
  const inside = ["", "shop", "shop/cart", "shop/..cart"];
  write([...outside, ...inside].map((topic, i) => ({ ...row(`s${i}`), topic, needs: [need(topic)] }) as unknown as StoredSession));
  const want = [...outside.map(() => ""), ...inside];
  const sessions = mag();
  assert.deepEqual(sessions.list().map(s => s.topic), want);
  assert.deepEqual(sessions.list().map(s => s.needs?.[0]?.start?.topic), want);
  // Another mag writes one while this one is open.
  write([...rows(), { ...row("late"), topic: "../../notes" }]);
  sessions.reread();
  assert.equal(sessions.list().find(s => s.id === "late")?.topic, "");
});
