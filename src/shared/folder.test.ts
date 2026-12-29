import { test } from "node:test";
import assert from "node:assert/strict";
import { folderKind, folderLabel, folderLines, fromHome } from "./folder.ts";
import type { Folder } from "./types.ts";

const NONE: Folder = { path: "/srv/acme/shop", exists: true, whole: false, repo: "", holds: 0, rules: [], rulesAbove: [], skills: 0, agents: 0, commands: 0, servers: 0, hooks: false, notes: 0 };

const textOf = (folder: Folder, name: string): string => folderLines(folder).find(line => line.name === name)?.text ?? "";

test("a folder is named from the workspace folder, the workspace folder as what it is, any other from home", () => {
  assert.equal(folderLabel("/Users/ann/acme", "/Users/ann/acme/shop/web"), "shop/web");
  assert.equal(folderLabel("/Users/ann/acme", "/Users/ann/acme"), "the whole workspace");
  assert.equal(folderLabel("/Users/ann/acme", "/Users/ann/acme-old/shop"), "~/acme-old/shop");
  assert.equal(fromHome("/srv/shop"), "/srv/shop");
});

test("what a folder is: a repository, a folder in one, none, or not there", () => {
  assert.equal(folderKind({ ...NONE, repo: "/srv/acme/shop" }), "A git repository");
  assert.equal(folderKind({ ...NONE, path: "/srv/acme/shop/web", repo: "/srv/acme/shop" }), "In the git repository shop");
  assert.equal(folderKind(NONE), "Not a repository");
  assert.equal(folderKind({ ...NONE, path: "/srv/acme", whole: true, holds: 3 }), "The workspace folder, no repository: 3 folders in it");
  assert.equal(folderKind({ ...NONE, path: "/srv/acme", whole: true, repo: "/srv/acme" }), "The workspace folder, a git repository");
  assert.match(folderKind({ ...NONE, exists: false }), /^Not there/);
});

test("what a repository gives: its rules and those above, its skills, its memory, its files", () => {
  const shop: Folder = { ...NONE, repo: "/srv/acme/shop", rules: ["CLAUDE.md"], rulesAbove: ["acme"], skills: 2, agents: 1, hooks: true, servers: 1, notes: 19 };
  assert.equal(textOf(shop, "Rules"), "CLAUDE.md, and what acme above it has");
  assert.equal(textOf(shop, "Adds"), "2 skills, 1 agent, hooks, 1 MCP server");
  assert.equal(textOf({ ...shop, skills: 0, agents: 0, servers: 0 }, "Adds"), "hooks");
  assert.equal(textOf(NONE, "Adds"), "no skills, hooks or MCP servers of its own");
  assert.equal(textOf(shop, "Memory"), "19 notes of Claude, shared by every session in this repository");
  assert.equal(textOf(shop, "Files"), "@ offers its files");
});

test("what a folder of projects gives: nobody's rules at the start, no skills, nothing for @", () => {
  const acme: Folder = { ...NONE, path: "/srv/acme", whole: true, holds: 3 };
  assert.match(textOf(acme, "Rules"), /^none at the start/);
  assert.equal(textOf(acme, "Adds"), "no project's skills, hooks or MCP servers");
  assert.equal(textOf(acme, "Memory"), "no notes of Claude yet; every session in this folder shares them");
  assert.equal(textOf(acme, "Files"), "@ offers nothing: not a repository");
  assert.equal(textOf({ ...NONE, notes: 1 }, "Memory"), "1 note of Claude, shared by every session in this folder");
  assert.equal(textOf(NONE, "Rules"), "none of its own");
  assert.equal(textOf({ ...NONE, rulesAbove: ["acme"] }, "Rules"), "none of its own, and what acme above it has");
});
