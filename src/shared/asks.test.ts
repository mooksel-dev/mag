import { test } from "node:test";
import assert from "node:assert/strict";
import { askTitle, askWords, questionsOf, withAsks } from "./asks.ts";
import type { Ask, Session } from "./types.ts";

const ask = (tool: string, input: Ask["input"], session = "pay"): Ask => ({ id: `${session} ${tool}`, session, tool, input, suggestions: [], at: "2026-12-24T12:00:00.000Z" });

test("what a session asks stands in a line: the question itself and how many more, what is to be allowed, or that a plan waits", () => {
  const questions = ["Which bank takes the refunds?\nThe shop has two.", "How many days?", "Who is told?"].map(question => ({ question, options: [{ label: "Yes" }] }));
  assert.equal(askWords(ask("AskUserQuestion", { questions: questions.slice(0, 1) })), "Which bank takes the refunds?");
  assert.equal(askWords(ask("AskUserQuestion", { questions: questions.slice(0, 2) })), "Which bank takes the refunds? · 1 more question");
  assert.equal(askWords(ask("AskUserQuestion", { questions })), "Which bank takes the refunds? · 2 more questions");
  assert.equal(askWords(ask("Bash", { command: "pnpm test", description: "Run the shop's tests" })), "Allow Bash? Run the shop's tests");
  assert.equal(askWords(ask("Bash", { command: "cd /shop && pnpm test" })), "Allow Bash? pnpm test");
  assert.equal(askWords(ask("Write", { file_path: "/shop/src/refunds.ts", content: "x" })), "Allow Write? refunds.ts");
  assert.equal(askWords(ask("mcp__mail__send_letter", {})), "Allow mail: send letter?");
  assert.equal(askWords(ask("ExitPlanMode", { plan: "# Refunds\nIn two steps." })), "Claude has a plan. Go ahead?");
});

test("the line begins as the card does, also for a question that cannot be read", () => {
  const odd = ask("AskUserQuestion", { questions: "?" });
  assert.deepEqual([questionsOf(odd), askTitle(odd), askWords(odd)], [[], "Allow AskUserQuestion?", "Allow AskUserQuestion?"]);
  assert.deepEqual(questionsOf(ask("Bash", { questions: [{ question: "Which bank?" }] })), []);
});

test("each session has what it asks itself, and one that asks nothing is as it was", () => {
  const [pay, mail] = ["pay", "mail"].map(id => ({ id }) as Session);
  assert.ok(pay && mail);
  const [bash, write] = [ask("Bash", { command: "ls" }), ask("Write", { file_path: "a.txt" })];
  const [asking, quiet] = withAsks([pay, mail], [bash, write, ask("Bash", { command: "ls" }, "gone")]);
  assert.deepEqual(asking, { id: "pay", asks: [bash, write] });
  assert.equal(quiet, mail);
});
