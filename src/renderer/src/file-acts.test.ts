import assert from "node:assert/strict";
import { test } from "node:test";
import type { FilePlace } from "../../shared/types.ts";
import { fileItems, openWords, showWords } from "./file-acts.ts";

const place = (over: Partial<FilePlace>): FilePlace => ({ path: "/shop/docs/overview.html", name: "overview.html", kind: "file", opensIn: "Google Chrome", ...over });

/** The menu as its words, with what each did when picked. */
const menuOf = (file: FilePlace, beside = false) => {
  const done: string[] = [];
  const acts = {
    open(path: string) {
      done.push(`open ${path}`);
    },
    show(path: string) {
      done.push(`show ${path}`);
    },
    copy(path: string) {
      done.push(`copy ${path}`);
    },
  };
  const items = fileItems(file, acts, beside ? () => done.push("beside") : undefined);
  for (const item of items) if (item !== "line") item.onPick();
  return { labels: items.map(item => (item === "line" ? "-" : item.label)), done };
};

test("a file's menu names the app it opens in, and is the same wherever the file stands", () => {
  assert.deepEqual(menuOf(place({}), true), {
    labels: ["Open in mag", "Open in Google Chrome", "Show in Finder", "-", "Copy path"],
    done: ["beside", "open /shop/docs/overview.html", "show /shop/docs/overview.html", "copy /shop/docs/overview.html"],
  });
  // In the viewer that shows the file there is nothing to open in mag.
  assert.deepEqual(menuOf(place({})).labels, ["Open in Google Chrome", "Show in Finder", "-", "Copy path"]);
});

test("what would run, or what no app takes, is only shown in Finder", () => {
  const run = place({ path: "/shop/install.command", name: "install.command", opensIn: "" });
  assert.equal(openWords(run), "");
  assert.deepEqual(menuOf(run).labels, ["Show in Finder", "-", "Copy path"]);
});

test("a folder opens in Finder, which is not said twice", () => {
  const folder = place({ path: "/shop/docs", name: "docs", kind: "folder", opensIn: "Finder" });
  assert.deepEqual(menuOf(folder).labels, ["Open in Finder", "-", "Copy path"]);
  assert.equal(showWords(folder), "");
});

test("of a file that is not there only its folder can be shown", () => {
  const gone = place({ kind: "missing", opensIn: "" });
  assert.deepEqual(menuOf(gone, true).labels, ["Open in mag", "Show its folder in Finder", "-", "Copy path"]);
});
