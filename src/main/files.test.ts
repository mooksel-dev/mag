import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileNamed, filePlace, nearestThere, readFileView, runsWhenOpened } from "./files.ts";

const shop = (): string => {
  const root = mkdtempSync(join(tmpdir(), "mag-files-"));
  mkdirSync(join(root, "docs/pictures"), { recursive: true });
  mkdirSync(join(root, "topic"));
  writeFileSync(join(root, "docs/prices.md"), "# Prices\n");
  writeFileSync(join(root, "docs/overview.html"), "<!doctype html><title>Shop</title>");
  writeFileSync(join(root, "docs/pictures/logo.png"), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
  writeFileSync(join(root, "docs/pictures/mark.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
  writeFileSync(join(root, "docs/report.pdf"), new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 0]));
  writeFileSync(join(root, "docs/.hidden"), "x");
  writeFileSync(join(root, "topic/notes.md"), "Notes of the topic\n");
  return root;
};

test("a path is found in the first folder it may be named from, with or without the line an agent adds", () => {
  const root = shop();
  assert.equal(fileNamed("notes.md", [join(root, "docs"), join(root, "topic")]), join(root, "topic/notes.md"));
  assert.equal(fileNamed("docs/prices.md:12", [root]), join(root, "docs/prices.md"));
  assert.equal(fileNamed("docs/prices.md:3-9", [root]), join(root, "docs/prices.md"));
  assert.equal(fileNamed(join(root, "docs/prices.md"), ["/nowhere"]), join(root, "docs/prices.md"));
  // What is nowhere is named from the first folder, so that the viewer can say where it looked.
  assert.equal(fileNamed("gone.md:4", [root, join(root, "topic")]), join(root, "gone.md"));
});

test("a place says whether the path is a file, a folder or not there", () => {
  const root = shop();
  assert.deepEqual(filePlace("docs/report.pdf", [root]), { path: join(root, "docs/report.pdf"), name: "report.pdf", kind: "file" });
  assert.deepEqual(filePlace("docs/", [root]), { path: join(root, "docs"), name: "docs", kind: "folder" });
  assert.equal(filePlace("docs/gone.pdf", [root]).kind, "missing");
});

test("the viewer gets text as text, a picture as a picture, a folder as its list, and of the rest only what it is", () => {
  const root = shop();
  const read = (path: string) => readFileView(path, [root]);
  const { changed, ...prices } = read("docs/prices.md");
  assert.deepEqual(prices, { path: join(root, "docs/prices.md"), name: "prices.md", size: 9, kind: "text", text: "# Prices\n" });
  assert.ok(changed > 0);
  assert.equal(read("docs/overview.html").kind, "text");

  const logo = read("docs/pictures/logo.png");
  assert.equal(logo.kind, "picture");
  assert.equal(logo.picture, "data:image/png;base64,iVBORwABAg==");
  assert.equal(logo.text, "");
  // An SVG is a picture and is written as text: the viewer has both.
  const mark = read("docs/pictures/mark.svg");
  assert.equal(mark.kind, "picture");
  assert.match(mark.picture ?? "", /^data:image\/svg\+xml;base64,/);
  assert.match(mark.text, /^<svg/);

  const report = read("docs/report.pdf");
  assert.deepEqual([report.kind, report.text, report.size, report.picture], ["binary", "", 6, undefined]);
  assert.deepEqual([read("docs").kind, read("docs").text], ["folder", "overview.html\npictures/\nprices.md\nreport.pdf"]);
  assert.deepEqual([read("docs/gone.md").kind, read("docs/gone.md").size], ["missing", 0]);
});

test("a text too long to read here is only named", () => {
  const root = shop();
  writeFileSync(join(root, "long.log"), "x".repeat(1_000_001));
  const long = readFileView("long.log", [root]);
  assert.deepEqual([long.kind, long.text, long.size], ["binary", "", 1_000_001]);
});

test("of what is not there Finder shows the nearest folder that is", () => {
  const root = shop();
  assert.equal(nearestThere(join(root, "docs/prices.md")), join(root, "docs/prices.md"));
  assert.equal(nearestThere(join(root, "docs/old/2025/prices.md")), join(root, "docs"));
});

test("what macOS would run, mount or send elsewhere is known by its name, and a program by its mode", () => {
  const root = shop();
  for (const name of ["Shop.app", "install.command", "setup.pkg", "shop.dmg", "link.webloc", "tool.jar", "Shop.APP/"]) assert.ok(runsWhenOpened(join(root, name)), name);
  for (const name of ["docs/prices.md", "docs/overview.html", "docs/report.pdf", "docs"]) assert.ok(!runsWhenOpened(join(root, name)), name);
  writeFileSync(join(root, "deploy"), "#!/bin/sh\n");
  assert.ok(!runsWhenOpened(join(root, "deploy")));
  chmodSync(join(root, "deploy"), 0o755);
  assert.ok(runsWhenOpened(join(root, "deploy")));
});
