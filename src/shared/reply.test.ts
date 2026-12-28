import assert from "node:assert/strict";
import { test } from "node:test";
import { ownWords } from "./needs.ts";
import { quotedFrom, quoteOf, replyText } from "./reply.ts";
import type { ChatItem } from "./transcript.ts";

const user = (id: string, text: string): ChatItem => ({ kind: "user", id, text, images: 0, at: "" });
const said = (id: string, text: string): ChatItem => ({ kind: "assistant", id, text, at: "" });

test("a reply quotes what it answers in a line, and leads back to it", () => {
  const answer = "## Paper\n\n- **White**, see [the list](https://shop.example/list)\n- `A4`";
  assert.equal(quoteOf(answer), "Paper White, see the list A4");
  const items = [said("a", answer), user("b", replyText("Paper White, see the list A4", "The second one")), said("c", "Ordered.")];
  assert.equal(quotedFrom([...items, user("d", "")], quoteOf(answer), "d"), "a");
  assert.equal(quotedFrom(items, "Nobody said this", "c"), "");
  // A reply to a reply quotes its own words, and none of the quoted ones are the person's.
  assert.equal(quoteOf("> Paper White\nThe second one"), "The second one");
  assert.equal(ownWords(replyText("Paper White", "The second one")), "The second one");
  const long = "word ".repeat(200);
  assert.ok(quoteOf(long).length < 300 && quoteOf(long).endsWith("word…"));
  assert.equal(quotedFrom([said("l", long), user("m", "")], quoteOf(long), "m"), "l");
});
