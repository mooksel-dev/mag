import assert from "node:assert/strict";
import { test } from "node:test";
import { turned, withRoom } from "./panel-shown.ts";

const SHOWN = { isShown: true, isWanted: true };
const HIDDEN = { isShown: false, isWanted: false };

test("the panel goes when the window has no room for it, and with the room it is as the person left it", () => {
  const narrow = withRoom(SHOWN, false);
  assert.equal(narrow.isShown, false);
  assert.deepEqual(withRoom(narrow, true), SHOWN);
  assert.deepEqual(withRoom(withRoom(HIDDEN, false), true), HIDDEN);
});

test("asked for in a narrow window it is shown there, and put away again it is still as they left it where there was room", () => {
  for (const left of [SHOWN, HIDDEN]) {
    const asked = turned(withRoom(left, false), true, false);
    assert.equal(asked.isShown, true);
    assert.deepEqual(withRoom(turned(asked, false, false), true), left);
    // What they look at does not go as the window gets wider, and goes as it gets narrow once more.
    assert.deepEqual(withRoom(asked, true), SHOWN);
    assert.equal(withRoom(withRoom(asked, true), false).isShown, false);
  }
});

test("shown or hidden where there is room, it is left so", () => {
  assert.deepEqual(turned(SHOWN, false, true), HIDDEN);
  assert.deepEqual(turned(HIDDEN, true, true), SHOWN);
});
