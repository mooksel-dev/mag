import assert from "node:assert/strict";
import { test } from "node:test";
import { takesWords } from "./source.ts";
import type { OwedWork } from "./types.ts";

const work = (session: string): OwedWork => ({ session, message: `${session} 1`, name: session, topic: "shop", asked: "", at: "", state: "open" });

test("the line above the box says how much of a closed coordinator goes over, and how much there is when the person leaves some out", () => {
  const all = [work("van"), work("stock")];
  const words = (children: readonly string[], ticked: readonly OwedWork[], owed = all) => takesWords({ work: owed }, { children, work: ticked });
  assert.equal(words(["a", "b", "c"], all), "3 child sessions, 2 pieces of work");
  assert.equal(words(["a", "b", "c"], [work("stock")]), "3 child sessions, 1 of 2 pieces of work");
  assert.equal(words(["a"], [], [work("van")]), "1 child session, 0 of 1 piece of work");
  assert.equal(words([], all), "2 pieces of work");
  assert.equal(words([], [], []), "");
});
