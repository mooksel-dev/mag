import { test } from "node:test";
import assert from "node:assert/strict";
import { drawingFile, drawingFileName, drawingPage, drawingUrl, isSvg } from "./drawing.ts";

test("an address holds the session and the call as they are", () => {
  const url = new URL(drawingUrl("97e536bd-aa2d", "toolu_01AbC"));
  assert.equal(url.host, "97e536bd-aa2d");
  assert.equal(url.pathname, "/toolu_01AbC");
});

test("an svg is told from a page, also after a prolog or a comment", () => {
  assert.ok(isSvg("\n<svg viewBox=\"0 0 1 1\"></svg>"));
  assert.ok(isSvg("<?xml version=\"1.0\"?><!-- made by hand -->\n<SVG></SVG>"));
  assert.ok(!isSvg("<div><svg></svg></div>"));
  assert.ok(!isSvg("<svgx></svgx>"));
});

test("the page follows the theme of the app, or holds to one", () => {
  assert.match(drawingPage("<p>hi</p>"), /prefers-color-scheme:light/);
  assert.doesNotMatch(drawingPage("<p>hi</p>", { theme: "light" }), /prefers-color-scheme/);
  assert.match(drawingPage("<p>hi</p>"), /<div id="drawing"><p>hi<\/p><\/div>/);
});

test("a saved svg stands by itself: its namespace, its colours, its arrow", () => {
  const file = drawingFile("Flow", "<?xml version=\"1.0\"?>\n<svg viewBox=\"0 0 10 10\"><path class=\"arrow\"/></svg>", "light");
  assert.match(file, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 10 10"><style>/);
  assert.match(file, /<marker id="arrow"/);
  assert.match(file, /--bg:#ffffff/);
  assert.equal(drawingFile("Flow", "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", "dark").match(/xmlns=/g)?.length, 1);
});

test("a saved page has its title, and a file name holds no path", () => {
  assert.match(drawingFile("A <b> & c", "<p>x</p>", "dark"), /<title>A b> {2}c<\/title>/);
  assert.equal(drawingFileName("a/b: \"c\"\n?"), "a b c");
  assert.equal(drawingFileName("  "), "Drawing");
});

test("a picture is told from a page in no time, however many comments only open", () => {
  assert.equal(isSvg("<?xml version=\"1.0\"?>\n<!-- a --> <!-- b -->\n<svg viewBox=\"0 0 1 1\"></svg>"), true);
  assert.equal(isSvg("<!-- a --><div></div>"), false);
  const began = Date.now();
  assert.equal(isSvg(`${"<!--".repeat(50_000)}<svg>`), false);
  assert.ok(Date.now() - began < 500);
});
