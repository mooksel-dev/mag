import { test } from "node:test";
import assert from "node:assert/strict";
import { answerText, openNeeds, ownWords, pastNeeds, questionIn } from "./needs.ts";
import type { Need, Session } from "./types.ts";

test("a text that ends with a question asks it; one further up, in code or in an address does not", () => {
  assert.equal(questionIn("Done.\n\nThe page is up. **Which name** do you want?"), "Which name do you want?");
  assert.equal(questionIn("Готово.\n\nДомен вільний. Купуємо? Скажіть, і я продовжу."), "Купуємо?");
  assert.equal(questionIn("- Is it blue?\n- Or red?"), "Or red?");
  assert.equal(questionIn("Which one?\n\nI took the first."), "");
  assert.equal(questionIn("See https://example.com/?a=1 for it."), "");
  assert.equal(questionIn("It works:\n\n```\nwhat?\n```"), "");
  assert.equal(questionIn(""), "");
});

test("what an answer quotes is not the person's own word", () => {
  const need = { id: "n1", kind: "ask", text: "Shall I open\na session for it?", options: ["Yes", "No"], at: "" } as const;
  const no = answerText([need], [{ need: "n1", words: "No" }]);
  assert.equal(no, "> Shall I open a session for it?\nNo");
  assert.equal(ownWords(no), "No");
});

const asked = (id: string, at: string): Need => ({ id, kind: "ask", text: `Question ${id}?`, options: [], at });

test("several answers are one message, in the order they were asked; what has none is left out", () => {
  const needs = [asked("a", ""), asked("b", ""), asked("c", "")];
  const answers = [{ need: "c", words: "No\nThe shop closes at six" }, { need: "a", words: "Yes" }, { need: "b", words: "" }];
  assert.equal(answerText(needs, answers), "> Question a?\nYes\n\n> Question c?\nNo\nThe shop closes at six");
  assert.equal(answerText(needs, [{ need: "gone", words: "Yes" }]), "");
});

test("while a session works, what it asked before can still be answered; what it asks now waits for the end of the turn", () => {
  const needs = [asked("before", "2026-01-01T10:00:00.000Z"), asked("now", "2026-01-01T10:09:00.000Z")];
  const session = { status: "working", began: "2026-01-01T10:05:00.000Z", needs } as unknown as Session;
  const ids = (s: Session) => openNeeds(s).map(n => n.id);
  assert.deepEqual(ids(session), ["before"]);
  assert.deepEqual(ids({ ...session, status: "needs-you" }), ["before"]);
  assert.deepEqual(ids({ ...session, status: "your-turn" }), ["before", "now"]);
  assert.deepEqual(ids({ ...session, began: undefined }), []);
});

test("what the talk went past waits no more, and between two turns it can still be found", () => {
  const needs = [{ ...asked("old", "2026-01-01T10:00:00.000Z"), past: {} }, asked("new", "2026-01-01T10:01:00.000Z")];
  const session = { status: "your-turn", began: "2026-01-01T10:05:00.000Z", needs } as unknown as Session;
  assert.deepEqual(openNeeds(session).map(n => n.id), ["new"]);
  assert.deepEqual(pastNeeds(session).map(n => n.id), ["old"]);
  assert.deepEqual(pastNeeds({ ...session, status: "closed" }).map(n => n.id), ["old"]);
  assert.deepEqual(pastNeeds({ ...session, status: "working" }), []);
});
