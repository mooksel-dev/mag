import assert from "node:assert/strict";
import { test } from "node:test";
import { goOnText } from "./process-end.ts";
import { foundText, spokenIn } from "./tail.ts";
import type { ChatItem, ChatTool } from "./transcript.ts";

const user = (text: string, more: object = {}): ChatItem => ({ kind: "user", id: text, text, images: 0, at: "2026-12-24T10:00:00Z", ...more });
const said = (text: string): ChatItem => ({ kind: "assistant", id: text, text, at: "2026-12-24T10:01:00Z" });
const tool = (patch: Partial<ChatTool>): ChatItem => ({
  kind: "tool",
  id: "t",
  name: "Bash",
  summary: "",
  input: "",
  path: "",
  startedAt: "",
  tookMs: 0,
  edit: null,
  result: "",
  failed: false,
  done: true,
  ...patch,
});

test("what was said: each message, the last answer of each turn, and what was picked in a form", () => {
  const spoken = spokenIn([
    user("fix it"),
    said("I look."),
    tool({}),
    said("Fixed. Deploy?"),
    user("[Written by the agent of the session \"Mail\", not by the person]\n\nIt is red", { images: 1 }),
    said("Which one?"),
    tool({ name: "AskUserQuestion", input: "Red or blue?", result: "User has answered: \"Which?\"=\"Blue\". " }),
    said("Blue then."),
    said("Nothing needed."),
  ]);
  assert.deepEqual(
    spoken.map(s => [s.who, s.text]),
    [
      ["person", "fix it"],
      ["you", "Fixed. Deploy?"],
      ["the agent of the session \"Mail\"", "It is red (with 1 image)"],
      ["you", "Which one?"],
      ["person", "Blue\n(their answer to this form: Red or blue?)"],
      ["you", "Blue then."],
    ],
  );
});

test("that mag had the session go on is said by mag, not by the person", () => {
  const goesOn = goOnText({ why: "mag", said: "", at: "" }, { gaveWork: false });
  assert.deepEqual(spokenIn([user("fix it"), user(goesOn)]).map(s => [s.who, s.text]), [["person", "fix it"], ["mag", "(mag was closed in the middle of this, and had it go on)"]]);
});

test("what was said is found by stems, those messages first that hold most of the words, and told in order with who said it when", () => {
  const spoken = spokenIn([user("Гроші беремо за місяць"), said("Записав."), user("А ціна для підписок яка?"), said(`${"слово ".repeat(400)}Ціна підписки 4 долари.${" слово".repeat(400)}`), user("добре")]);
  const text = foundText(spoken, "ціни підписка", 2);
  assert.match(text, /^\[The person · 2026-12-24 10:00 UTC\]\nА ціна для підписок яка\?\n\n\[The agent · .*\]\n….*4 долари/);
  assert.ok(text.length < 1300);
  assert.match(foundText(spoken, "ціна гроші підписки", 1), /4 долари[\s\S]*2 more/);
  assert.match(foundText(spoken, "вода", 5), /^Nothing/);
});

test("a version is looked for as one word, and its place is what is shown of a long message", () => {
  const spoken = spokenIn([user("The till is on 1.2.4"), said(`v1.2.30 ${"word ".repeat(400)}The till is on v1.2.3 now.`)]);
  const text = foundText(spoken, "1.2.3", 5);
  assert.match(text, /^\[The agent · .*\]\n….*on v1\.2\.3 now\.$/);
});
