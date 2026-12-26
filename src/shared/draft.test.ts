import assert from "node:assert/strict";
import { test } from "node:test";
import { afterSending, draftAfter, emptying, isDrafting, NO_DRAFT, PUT_ASIDE } from "./draft.ts";

const after = (...keys: readonly string[]) => keys.reduce(draftAfter, NO_DRAFT);

test("what is typed and not sent is a draft; Enter, Ctrl+C and deleting it all end it", () => {
  assert.equal(isDrafting(after("d", "o", " ", "not")), true);
  assert.equal(isDrafting(after("do not", "\r")), false);
  assert.equal(isDrafting(after("do not", "\x03")), false);
  assert.equal(isDrafting(after("ab", "\x7f", "\x7f")), false);
  assert.equal(isDrafting(after("some words", "\x17", "\x1b\x7f")), false);
});

test("a new line in it does not send it, nor does a pasted one", () => {
  assert.equal(after("one", "\x1b\r", "two").text, "one\ntwo");
  assert.equal(after("one\\", "\r", "two").text, "one\ntwo");
  assert.equal(after("\x1b[200~one\rtwo\x1b[201~").text, "one\rtwo");
});

test("what the person put aside themself is no draft until the next message is sent", () => {
  const aside = after("do not", PUT_ASIDE);
  assert.equal(isDrafting(aside), false);
  assert.equal(afterSending(aside).text, "do not");
  assert.equal(after("do not", PUT_ASIDE, "yes", "\r").text, "do not");
  assert.equal(after("do not", PUT_ASIDE, PUT_ASIDE).text, "do not");
});

test("the focus, the mouse and the terminal's own answers are not typing", () => {
  assert.equal(isDrafting(after("\x1b[I", "\x1b[O", "\x1b[<35;10;5M", "\x1b[?1;2c", "\x1b]11;rgb:1a1a/1b1b/1e1e\x07", "\x1b[12;4R", "\x1b[Z", "\x1b[C")), false);
  assert.equal(isDrafting(after("\x1b[A")), true);
  assert.equal(isDrafting(after("\x1b[A", "\x1b[B")), false);
});

test("a prompt is emptied line by line, also where a long line is wrapped", () => {
  const left = (text: string, width: number): string => {
    // As the harness does it: the shown line up to its start, or the break before it.
    let now = text;
    for (const _ of emptying(text)) {
      const line = now.split("\n").at(-1) ?? "";
      now = line === "" ? now.slice(0, -1) : now.slice(0, now.length - (line.length % width || width));
    }
    return now;
  };
  assert.equal(left("one", 80), "");
  assert.equal(left("one\n\nthree\n", 80), "");
  assert.equal(left(`${"a long line ".repeat(60)}\nand another`, 24), "");
});
