import assert from "node:assert/strict";
import { test } from "node:test";
import { inWords, nameOf, putIn, sizeOf, withPut } from "./pictures.ts";

const ONE = "/w/.mag/journal/pictures/a-1.png";
const SPACED = "/my work/.mag/journal/pictures/b-2.jpg";
const ZIP = "/Users/ann/Downloads/receipts.zip";
const FOLDER = "/Users/ann/Old laptop/skills";

test("a message with pictures reads back as its words and its pictures", () => {
  const sent = withPut("Look here\nand there", [ONE, SPACED]);
  assert.equal(sent, `Look here\nand there\n@${ONE}\n@"${SPACED}"`);
  assert.deepEqual(putIn(sent), { text: "Look here\nand there", pictures: [ONE, SPACED], files: [] });
  // The harness keeps the space mag types after a name.
  assert.deepEqual(putIn(`${withPut("Look", [ONE])} `), { text: "Look", pictures: [ONE], files: [] });
});

test("a file or a folder goes by its own path, after the pictures, and reads back", () => {
  const sent = withPut("Set these up", [ONE], [ZIP, FOLDER]);
  assert.equal(sent, `Set these up\n@${ONE}\n@${ZIP}\n@"${FOLDER}"`);
  assert.deepEqual(putIn(sent), { text: "Set these up", pictures: [ONE], files: [ZIP, FOLDER] });
  assert.deepEqual(putIn(`${withPut("", [], [ZIP])} `), { text: "", pictures: [], files: [ZIP] });
  // A picture that is a file of the person's is no picture mag kept: it is a file like any other.
  assert.deepEqual(putIn("@/Users/me/shot.png"), { text: "", pictures: [], files: ["/Users/me/shot.png"] });
});

test("a message of pictures or files alone has words for a list", () => {
  assert.equal(inWords(withPut("", [ONE])), "A picture");
  assert.equal(inWords(withPut("", [ONE, SPACED])), "2 pictures");
  assert.equal(inWords(withPut("Why?", [ONE], [ZIP])), "Why?");
  assert.equal(inWords(withPut("", [], [ZIP])), "receipts.zip");
  assert.equal(inWords(withPut("", [], [ZIP, FOLDER])), "2 files");
  assert.equal(inWords(withPut("", [ONE], [ZIP])), "2 files");
  assert.equal(nameOf("/Users/ann/Old laptop/skills/"), "skills");
});

test("a file the person names in their words stays in them", () => {
  for (const text of ["See @src/a.png", `Text @${ONE} in the middle`, `Open @${ZIP} and say what is in it`, `@${ZIP}\nWhat is in it?`, "@src/a.ts", "No picture  "]) {
    assert.deepEqual(putIn(text), { text, pictures: [], files: [] });
  }
});

test("a size reads as Finder says it", () => {
  assert.deepEqual([0, 805, 1000, 2_440_000, 9_960_000, 73_500_000, 999_600_000, 4_300_000_000].map(sizeOf), ["0 B", "805 B", "1.0 KB", "2.4 MB", "10 MB", "74 MB", "1.0 GB", "4.3 GB"]);
});
