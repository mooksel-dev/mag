import assert from "node:assert/strict";
import { test } from "node:test";
import { inWords, picturesIn, withPictures } from "./pictures.ts";

const ONE = "/w/.mag/journal/pictures/a-1.png";
const SPACED = "/my work/.mag/journal/pictures/b-2.jpg";

test("a message with pictures reads back as its words and its pictures", () => {
  const sent = withPictures("Look here\nand there", [ONE, SPACED]);
  assert.equal(sent, `Look here\nand there\n@${ONE}\n@"${SPACED}"`);
  assert.deepEqual(picturesIn(sent), { text: "Look here\nand there", pictures: [ONE, SPACED] });
  // The harness keeps the space mag types after a name.
  assert.deepEqual(picturesIn(`${withPictures("Look", [ONE])} `), { text: "Look", pictures: [ONE] });
});

test("a message of pictures alone has words for a list", () => {
  assert.equal(inWords(withPictures("", [ONE])), "A picture");
  assert.equal(inWords(withPictures("", [ONE, SPACED])), "2 pictures");
  assert.equal(inWords(withPictures("Why?", [ONE])), "Why?");
});

test("any other file the person names stays in their words", () => {
  for (const text of ["See @src/a.png", "@/Users/me/shot.png", `Text @${ONE} in the middle`, "No picture  "]) {
    assert.deepEqual(picturesIn(text), { text, pictures: [] });
  }
});
