import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { picturesIn, withPictures } from "../shared/pictures.ts";
import { keepPicture, readPicture } from "./pictures.ts";

test("a picture is kept and shown again; no other file is read", () => {
  const root = mkdtempSync(join(tmpdir(), "mag-pictures-"));
  const path = keepPicture(root, "image/png", new Uint8Array([1, 2, 3]));
  assert.deepEqual(picturesIn(withPictures("Hi", [path])).pictures, [path]);
  assert.equal(readPicture(root, path), "data:image/png;base64,AQID");
  writeFileSync(join(root, "secret.png"), "x");
  assert.equal(readPicture(root, join(root, "secret.png")), "");
  assert.equal(readPicture(root, "../../secret.png"), "");
  assert.throws(() => keepPicture(root, "image/tiff", new Uint8Array()), /tiff/);
});
