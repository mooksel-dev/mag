import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_DRAFT } from "./draft.ts";
import { draftOn, hasDialog, promptOn, screenAsk, showsText } from "./screen-ask.ts";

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

const RULE = "────────────────────";
const inPrompt = (...lines: readonly string[]): string => promptOn([RULE, ...lines, RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"]);

test("what stands in the prompt, and not the same words above it", () => {
  assert.equal(promptOn(["❯ Order glue", "", "⏺ Ordered.", RULE, "❯ ", RULE, "  auto mode on"]), "❯ ");
  assert.equal(inPrompt("❯ Order glue", "  and paper"), "❯ Order glue\n  and paper");
  // Longer than the screen, or one for the shell: there is no pointer.
  assert.equal(promptOn(["  and paper", "  and ink", RULE, "  auto mode on"]), "  and paper\n  and ink");
  // Not drawn yet, or in a way that is not known.
  assert.equal(promptOn([]), "");
  assert.equal(promptOn(["│ > Order glue │", "  auto mode on"]), "│ > Order glue │\n  auto mode on");
});

test("a text stands in the prompt once its end does, however it is wrapped and whatever signs it ends with", () => {
  const text = "Order glue, paper and a pen for the printer";
  assert.equal(showsText(inPrompt("❯ "), text), false);
  assert.equal(showsText(inPrompt("❯ Order glue, paper and a"), text), false);
  assert.equal(showsText(inPrompt("❯ Order glue, paper", "  and a pen for the p", "  rinter"), text), true);
  assert.equal(showsText(inPrompt("❯ Look at Мій файл.png"), "Look at Мій файл.png".normalize("NFD")), true);
  assert.equal(showsText(inPrompt("❯ Thank you for it 👨 👧"), "Thank you for it 👨‍👩‍👧"), true);
  // Signs alone.
  assert.equal(showsText(inPrompt("❯ "), "👍"), false);
  assert.equal(showsText(promptOn(["", ""]), "👍"), false);
  assert.equal(showsText(inPrompt("❯ 👍"), "👍"), true);
  assert.equal(showsText(inPrompt("❯ 👨 👩"), "👨‍👩‍👧"), true);
});

test("what is typed in the prompt and not sent is seen on the screen, and that something is put aside", () => {
  const RULE = "─".repeat(44);
  const HINT = "❯ Press up to edit queued messages";
  const STASHED = "     ◐ medium · /effort · draft stashed  ";
  const draftIn = (prompt: string, line = "     ◐ medium · /effort") => {
    const lines = ["⏺ A draft stashed", line, RULE, prompt, RULE, "  ? for shortcuts"];
    return draftOn({ lines, typed: lines.map(l => (l === HINT ? "❯ " : l)) });
  };
  assert.deepEqual(draftIn("❯ do NOT deploy"), { ...NO_DRAFT, text: "do NOT deploy" });
  assert.deepEqual(draftIn("❯ nor ink", STASHED), { ...NO_DRAFT, text: "nor ink", aside: "…" });
  assert.deepEqual([draftIn(HINT), draftIn(HINT, STASHED)], [NO_DRAFT, { ...NO_DRAFT, aside: "…" }]);
  // A command for the shell has another pointer, and one that is longer than the screen has none on it.
  assert.match(draftIn("! git push").text, /git push$/);
  const asked = ["  May I?", "", "  esc to cancel"];
  assert.deepEqual(draftOn({ lines: asked, typed: asked }), NO_DRAFT);
});

test("a long paste stands in the prompt folded, and a picture of one by its number", () => {
  assert.equal(showsText(inPrompt("❯ [Image #1] [Pasted", "  text #2 +20 lines]"), "Order glue"), true);
  assert.equal(showsText(inPrompt("❯ [Image #1] Look at this"), "Look at this\n/shop/till.png"), true);
  assert.equal(showsText(inPrompt("❯ Is the text pasted? [1]"), "Order glue"), false);
  // One that was in the person's draft before says nothing.
  assert.equal(showsText(inPrompt("❯ [Image #1] is this it?"), "Order glue", inPrompt("❯ [Image #1] is this it")), false);
  assert.equal(showsText(inPrompt("❯ [Pasted text #2 +20 lines]"), "Order glue", inPrompt("❯ [Image #1] is this it, as in #2?")), true);
});
