import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Session } from "../shared/types.ts";
import { createCopies } from "./copies.ts";
import { createFind } from "./find.ts";
import { readEntries } from "../shared/decisions.ts";
import { talkId } from "./stand-in/talk-id.ts";
import { projectFolder } from "./transcript.ts";
import { createTopic, ensureWorkspace, read, topicPaths } from "./workspace.ts";

const PAPER = { id: "s", topic: "", name: "Paper", createdAt: "", lastActiveAt: "", status: "closed", lastMessage: "" } as Session;

const setUp = (rows: readonly Session[] = [PAPER], conversationsOf = (_session: string): readonly string[] => ["before", "now"]) => {
  const root = mkdtempSync(join(tmpdir(), "mag-find-"));
  process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
  ensureWorkspace(root);
  const shop = createTopic(root, "", "Shop");
  const talks = join(root, "claude", "projects", projectFolder(root));
  mkdirSync(talks, { recursive: true });
  const line = (uuid: string, type: string, content: unknown) => `${JSON.stringify({ type, uuid, timestamp: `2026-12-0${uuid.slice(1)}T10:00:00Z`, message: { role: type, content } })}\n`;
  const sessions = rows.map(row => ({ ...row, topic: shop }));
  const find = createFind({
    root,
    sessions() {
      return sessions;
    },
    conversations(session) {
      return { ids: conversationsOf(session).map(talkId), cwd: root };
    },
    copyOf: createCopies(root).read,
    decisionsOf(topic) {
      return topicPaths(root, topic).lists.flatMap(file => readEntries(read(file)));
    },
  });
  return { root, shop, talks, line, find };
};

test("a decision, a task and a report are found by their words", async () => {
  const { root, shop, find } = setUp();
  const { dir, decisions, backlog } = topicPaths(root, shop);
  writeFileSync(decisions, "# Decisions\n\n- 2026-12-01 **We print on recycled paper.** It is cheaper. ^ab12\n");
  writeFileSync(backlog, "- [ ] Order the envelopes\n- [ ] Order the paper\n");
  writeFileSync(join(dir, "prices.md"), "# Prices\n\nPaper went up.\n");
  const found = await find.written("paper");
  assert.deepEqual(found.map(f => (f.kind === "decision" ? f.entry : f.kind === "note" ? `${f.name}: ${f.text}` : "")), ["ab12", "backlog.md: Order the paper", "prices.md: Paper went up."]);
  assert.deepEqual(await find.written("?"), []);
});

test("what was said is found in every conversation of a session, and what tools printed is not", async () => {
  const { talks, line, find } = setUp();
  writeFileSync(join(talks, `${talkId("before")}.jsonl`), line("u1", "user", "Order the paper"));
  const now = join(talks, `${talkId("now")}.jsonl`);
  writeFileSync(now, line("a2", "assistant", [{ type: "text", text: "The paper is ordered" }]) + line("u3", "user", [{ type: "tool_result", tool_use_id: "t", content: "paper paper" }]));
  const said = async (query: string) => (await find.said(query)).map(f => (f.kind === "said" ? [f.item, f.mine] : []));
  assert.deepEqual(await said("paper"), [["a2:0", false], ["u1", true]]);
  // A line is found once its end is written.
  const next = line("u4", "user", "More paper");
  appendFileSync(now, next.slice(0, 40));
  assert.equal((await said("paper")).length, 2);
  appendFileSync(now, next.slice(40));
  assert.deepEqual((await said("paper"))[0], ["u4", true]);
});

test("the same complaint in separate sessions is found in each; what a fork began with is found once, in its source", async () => {
  const rows = [{ ...PAPER, id: "fork", fork: true }, PAPER, { ...PAPER, id: "again" }, { ...PAPER, id: "later" }];
  const { talks, line, find } = setUp(rows, session => [session]);
  const complaint = "The receipt loses its total";
  writeFileSync(join(talks, `${talkId("s")}.jsonl`), line("u1", "user", complaint));
  writeFileSync(join(talks, `${talkId("fork")}.jsonl`), line("u1", "user", complaint) + line("u4", "user", "And the total is in the wrong currency"));
  writeFileSync(join(talks, `${talkId("again")}.jsonl`), line("u2", "user", complaint));
  writeFileSync(join(talks, `${talkId("later")}.jsonl`), line("u3", "user", complaint));
  const found = (await find.said("receipt total")).map(f => (f.kind === "said" ? `${f.session} ${f.item}` : ""));
  assert.deepEqual(found, ["later u3", "again u2", "s u1"]);
});
