import assert from "node:assert/strict";
import { test } from "node:test";
import { clampWidth, dragWidth, maxWidth, parseWidth } from "./pane-width.ts";

test("maxWidth: a share of the container, leaving the main column its room, never below the minimum", () => {
  assert.equal(maxWidth("rail", 1500), 600);
  assert.equal(maxWidth("rail", 1000), 400);
  assert.equal(maxWidth("rail", 700), 220);
  assert.equal(maxWidth("rail", 400), 160);
  assert.equal(maxWidth("page", 1600), 1220);
  assert.equal(maxWidth("page", 900), 520);
  assert.equal(maxWidth("page", 700), 340);
  assert.equal(maxWidth("panel", 500), 280);
});

test("clampWidth keeps each pane within its limits, in whole pixels", () => {
  assert.equal(clampWidth("rail", 100), 160);
  assert.equal(clampWidth("rail", 900, 1500), 600);
  assert.equal(clampWidth("panel", 100, 1200), 280);
  assert.equal(clampWidth("panel", 2000, 1200), 840);
  assert.equal(clampWidth("page", 300.6, 1200), 340);
  assert.equal(clampWidth("page", 400.6, 1200), 401);
  assert.equal(clampWidth("page", 900), 900);
  assert.equal(clampWidth("page", 900, 1200), 820);
});

test("parseWidth: nothing or garbage stored is the default (null); a stored width is kept, at least the minimum", () => {
  assert.equal(parseWidth("rail", null), null);
  assert.equal(parseWidth("rail", ""), null);
  assert.equal(parseWidth("rail", "wide"), null);
  assert.equal(parseWidth("rail", "260"), 260);
  assert.equal(parseWidth("rail", "20"), 160);
  assert.equal(parseWidth("panel", "1400"), 1400);
  assert.equal(parseWidth("page", "1400"), 1400);
});

test("dragWidth: the rail grows to the right, a panel to the left, within the container", () => {
  assert.equal(dragWidth("rail", 212, 40, 1400), 252);
  assert.equal(dragWidth("panel", 440, 40, 1400), 400);
  assert.equal(dragWidth("panel", 440, -1000, 1400), 980);
  assert.equal(dragWidth("rail", 212, -1000, 1400), 160);
  assert.equal(dragWidth("page", 420, -60, 1400), 480);
  assert.equal(dragWidth("page", 420, -400, 1400), 820);
  assert.equal(dragWidth("page", 420, -900, 1400), 1020);
  assert.equal(dragWidth("page", 420, 200, 1400), 340);
});
