import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lookAt } from "./chosen.ts";
import { createTopic, ensureWorkspace, topicOfFolder } from "./workspace.ts";

/** A home folder with the shop's work in it: three repositories, and a folder that is none. */
const shop = (): { readonly home: string; readonly work: string } => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "mag-chosen-")));
  const work = join(home, "work");
  const put = (path: string, text = "") => {
    mkdirSync(join(work, path, ".."), { recursive: true });
    writeFileSync(join(work, path), text);
  };
  put("shop-web/.git/HEAD");
  put("shop-web/CLAUDE.md");
  put("shop-web/AGENTS.md");
  put("shop-api/.git/HEAD");
  put("shop-api/AGENTS.md");
  // A worktree or a submodule has a file of that name.
  put("shop-app/.git", "gitdir: elsewhere");
  put("notes/suppliers.md");
  put(".cache/tool/.git/HEAD");
  return { home, work };
};

test("a folder with repositories: each is found by name, with the file its rules are in", () => {
  const { home, work } = shop();
  const chosen = lookAt(work, home);
  assert.equal(chosen.name, "work");
  assert.equal(chosen.isWorkspace, false);
  assert.equal(chosen.isRepository, false);
  assert.deepEqual(chosen.repositories, [
    { name: "shop-api", path: join(work, "shop-api"), rules: "AGENTS.md", workspace: false },
    { name: "shop-app", path: join(work, "shop-app"), rules: "", workspace: false },
    { name: "shop-web", path: join(work, "shop-web"), rules: "CLAUDE.md", workspace: false },
  ]);
  assert.equal(chosen.inside, null);
  // The home folder is above it, and nobody means that as a workspace.
  assert.equal(chosen.above, null);
});

test("one repository: the folder above is named with the others it holds", () => {
  const { home, work } = shop();
  const chosen = lookAt(join(work, "shop-web"), home);
  assert.equal(chosen.isRepository, true);
  assert.deepEqual(chosen.repositories, []);
  assert.deepEqual(chosen.above, { root: work, name: "work", repositories: ["shop-api", "shop-app"] });
  assert.equal(chosen.inside, null);
});

test("a repository alone in its folder, or right in the home folder, has no folder above to take instead", () => {
  const { home, work } = shop();
  mkdirSync(join(work, "notes/site/.git"), { recursive: true });
  assert.equal(lookAt(join(work, "notes/site"), home).above, null);
  mkdirSync(join(home, "dotfiles/.git"), { recursive: true });
  mkdirSync(join(home, "other/.git"), { recursive: true });
  assert.equal(lookAt(join(home, "dotfiles"), home).above, null);
});

test("a folder in a workspace: the workspace is named, the nearest one above", () => {
  const { home, work } = shop();
  ensureWorkspace(work);
  assert.equal(lookAt(work, home).isWorkspace, true);
  assert.deepEqual(lookAt(join(work, "shop-web"), home).inside, { root: work, name: "work" });
  mkdirSync(join(work, "notes/drafts"), { recursive: true });
  assert.deepEqual(lookAt(join(work, "notes/drafts"), home).inside, { root: work, name: "work" });
  assert.equal(lookAt(work, home).inside, null);
});

test("a folder that is not there has nothing in it", () => {
  const { home, work } = shop();
  const chosen = lookAt(join(work, "gone"), home);
  assert.deepEqual([chosen.isWorkspace, chosen.isRepository, chosen.repositories], [false, false, []]);
});

test("the topic of a folder is the one that names it as its own working folder", () => {
  const { work } = shop();
  ensureWorkspace(work);
  assert.equal(topicOfFolder(work, join(work, "shop-web")), null);
  const web = createTopic(work, "", "shop-web", join(work, "shop-web"));
  const cart = createTopic(work, web, "Cart");
  assert.equal(web, "shop-web");
  assert.equal(topicOfFolder(work, join(work, "shop-web")), web);
  // A subtopic runs there too, but by the word of the topic above it.
  assert.equal(topicOfFolder(work, join(work, "shop-api")), null);
  const api = createTopic(work, cart, "API", join(work, "shop-api"));
  assert.equal(topicOfFolder(work, join(work, "shop-api")), api);
});
