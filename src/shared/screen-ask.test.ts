import assert from "node:assert/strict";
import { test } from "node:test";
import { hasDialog, screenAsk } from "./screen-ask.ts";

const TRUST = [
  "",
  "────────────────────────────────────────",
  " Trust this folder?",
  "",
  " /work/shop",
  "",
  " Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions",
  "",
  " ❯ No, exit",
  "   Yes, I trust this folder",
  "",
  " enter to confirm · esc to cancel",
  "",
];

test("a question off the screen: its title, what it says, the options and the picked one", () => {
  assert.deepEqual(screenAsk(TRUST), {
    title: "Trust this folder?",
    about: ["/work/shop", "Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions"],
    options: [
      { label: "No, exit", detail: "" },
      { label: "Yes, I trust this folder", detail: "" },
    ],
    picked: 0,
  });
  const moved = TRUST.map(l => (l.includes("No, exit") ? "   No, exit" : l.replace("   Yes", " ❯ Yes")));
  assert.equal(screenAsk(moved)?.picked, 1);
  assert.equal(screenAsk(moved)?.options.length, 2);
});

test("numbered options, with what each means under it", () => {
  const ask = screenAsk([
    "❯ an earlier message of the person",
    "  with two lines",
    "────────────────────",
    " New server found",
    " It is in .mcp.json",
    "",
    "   1. Use it",
    "      In this folder only",
    " ❯ 2. Leave it off",
    "",
    " Enter to confirm · Esc to cancel",
  ]);
  assert.equal(ask?.title, "New server found");
  assert.deepEqual(ask?.about, ["It is in .mcp.json"]);
  assert.equal(ask?.picked, 1);
});

test("no question: the prompt, a message of several lines, options to tick, a longer list", () => {
  assert.equal(screenAsk([]), null);
  assert.equal(screenAsk(["────────────", "❯ ", "────────────", "  ⏵⏵ auto mode on (shift+tab to cycle)"]), null);
  assert.equal(screenAsk(["──────────", " Earlier", "", "❯ first line", "  second line", "", "  esc to interrupt"]), null);
  const over = (options: readonly string[]) => screenAsk(["──────────", " Pick", "", ...options, "", " Enter to confirm"]);
  assert.equal(over([" ❯ [ ] One", "   [x] Two"]), null);
  assert.equal(over([" ❯ One", "   Two", "   ↓ 5 more"]), null);
  assert.notEqual(over([" ❯ One", "   Two"]), null);
});

const PROMPT = ["────────────", "❯ ", "────────────", "  ⏵⏵ auto mode on (shift+tab to cycle)"];

test("a form with switches is not answered by a click", () => {
  const form = ["──────────", " Teach it about your shop?", "", " ❯ Also read the till  on", "   Continue", ""];
  assert.equal(screenAsk([...form, " enter to confirm · esc to cancel"])?.options.length, 2);
  assert.equal(screenAsk([...form, " ↑/↓ to navigate · space to toggle · esc to cancel"]), null);
});

test("something of the harness's own stands in the place of its prompt", () => {
  assert.equal(hasDialog(TRUST), true);
  assert.equal(hasDialog(["❯ /status", "────────────", "  Settings  Status   Config", "", "  Version: 2.1", "  ←/→ to switch · esc to close"]), true);
  assert.equal(hasDialog(["▔▔▔▔▔▔▔▔▔▔▔▔", "  Rewind", "", "  ❯ (current)", "", "  enter to continue · esc to cancel"]), true);
});

test("the prompt is there: empty, with a draft, while it works, under an answer that talks of keys", () => {
  assert.equal(hasDialog([]), false);
  assert.equal(hasDialog(PROMPT), false);
  assert.equal(hasDialog(["────────────", "❯ first line", "  press enter to go on", "────────────", "  auto mode on · esc to interrupt"]), false);
  assert.equal(hasDialog(["⏺ In the form:", "────────────", "  esc to cancel", "", ...PROMPT]), false);
  // Not known for a dialog, so a message is typed.
  assert.equal(hasDialog(["────────────", "  A letter for you"]), false);
});
