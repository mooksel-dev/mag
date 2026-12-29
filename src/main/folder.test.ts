import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { folderFacts } from "./folder.ts";
import { projectFolder } from "./transcript.ts";

/** A workspace with a rule of its own, a checkout "shop" with all a project can have, and a plain folder "notes". */
const acme = (): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mag-folder-")));
  const put = (path: string, text = "") => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put("CLAUDE.md", "Workspace rules.");
  put("shop/.git/HEAD", "ref: refs/heads/main");
  put("shop/CLAUDE.md", "Shop rules.");
  put("shop/AGENTS.md", "For agents.");
  put("shop/.claude/skills/greet/SKILL.md", "---\nname: greet\n---");
  put("shop/.claude/skills/drafts/notes.txt", "no skill: no SKILL.md");
  put("shop/.claude/agents/clerk.md", "---\nname: clerk\n---");
  put("shop/.claude/commands/prices.md", "List the prices.");
  put("shop/.claude/commands/stock/count.md", "Count the stock.");
  put("shop/.claude/settings.json", JSON.stringify({ hooks: { SessionStart: [] } }));
  put("shop/.mcp.json", JSON.stringify({ mcpServers: { till: { command: "till" } } }));
  put("shop/web/index.html", "<h1>Shop</h1>");
  put("notes/todo.txt", "buy paper");
  put("notes/AGENTS.md", "Notes for agents.");
  return root;
};

const withConfig = <T>(dir: string, run: () => T): T => {
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
};

test("a checkout gives its rules and those above it, its skills, agents, commands, hooks and servers", () => {
  const root = acme();
  const shop = withConfig(join(root, "no-config"), () => folderFacts(root, join(root, "shop")));
  assert.equal(shop.exists, true);
  assert.equal(shop.whole, false);
  assert.equal(shop.repo, join(root, "shop"));
  // AGENTS.md is read only where there is no CLAUDE.md.
  assert.deepEqual(shop.rules, ["CLAUDE.md"]);
  assert.deepEqual(shop.rulesAbove.slice(0, 1), [root.split("/").pop()]);
  assert.deepEqual([shop.skills, shop.agents, shop.commands, shop.servers, shop.hooks], [1, 1, 2, 1, true]);
});

test("a folder in a checkout has the checkout's skills, but hooks only of its own settings", () => {
  const root = acme();
  const web = withConfig(join(root, "no-config"), () => folderFacts(root, join(root, "shop", "web")));
  assert.equal(web.repo, join(root, "shop"));
  assert.deepEqual(web.rules, []);
  assert.deepEqual(web.rulesAbove.slice(0, 2), ["shop", root.split("/").pop()]);
  assert.deepEqual([web.skills, web.agents, web.commands, web.servers, web.hooks], [1, 1, 2, 1, false]);
});

test("the workspace folder that is no checkout has nothing of the projects in it, and says how many it holds", () => {
  const root = acme();
  const whole = withConfig(join(root, "no-config"), () => folderFacts(root, root));
  assert.equal(whole.whole, true);
  assert.equal(whole.repo, "");
  assert.equal(whole.holds, 2);
  assert.deepEqual(whole.rules, ["CLAUDE.md"]);
  assert.deepEqual([whole.skills, whole.agents, whole.commands, whole.servers, whole.hooks], [0, 0, 0, 0, false]);
});

test("a folder that is not there gives nothing", () => {
  const root = acme();
  const gone = withConfig(join(root, "no-config"), () => folderFacts(root, join(root, "gone")));
  assert.equal(gone.exists, false);
  assert.deepEqual([gone.repo, gone.rules, gone.notes], ["", [], 0]);
});

test("the notes of Claude's memory are counted for the checkout, also from a folder in it, without the index", () => {
  const root = acme();
  const config = join(root, "config");
  const memory = join(config, "projects", projectFolder(join(root, "shop")), "memory");
  mkdirSync(memory, { recursive: true });
  for (const name of ["MEMORY.md", "prices-in-cents.md", "ask-before-refunds.md"]) writeFileSync(join(memory, name), "note");
  assert.equal(withConfig(config, () => folderFacts(root, join(root, "shop"))).notes, 2);
  assert.equal(withConfig(config, () => folderFacts(root, join(root, "shop", "web"))).notes, 2);
  assert.equal(withConfig(config, () => folderFacts(root, join(root, "notes"))).notes, 0);
});

test("a worktree shares the memory of the checkout it belongs to", () => {
  const root = acme();
  const config = join(root, "config");
  const tree = join(root, "trees", "refunds");
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(tree, ".git"), `gitdir: ${join(root, "shop", ".git", "worktrees", "refunds")}\n`);
  const memory = join(config, "projects", projectFolder(join(root, "shop")), "memory");
  mkdirSync(memory, { recursive: true });
  writeFileSync(join(memory, "prices-in-cents.md"), "note");
  assert.equal(withConfig(config, () => folderFacts(root, tree)).notes, 1);
});

test("where there is no CLAUDE.md, AGENTS.md is the rule; the person's own instructions are no folder's", () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "mag-home-")));
  // The harness's own folder stands above the notes: its CLAUDE.md holds everywhere, and is the folder's of nobody.
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "The person's own.");
  mkdirSync(join(home, "notes"), { recursive: true });
  writeFileSync(join(home, "notes", "AGENTS.md"), "Notes for agents.");
  const notes = withConfig(join(home, ".claude"), () => folderFacts(home, join(home, "notes")));
  assert.deepEqual(notes.rules, ["AGENTS.md"]);
  assert.deepEqual(notes.rulesAbove, []);
  // With a CLAUDE.md above it, the AGENTS.md is not read.
  writeFileSync(join(home, "CLAUDE.md"), "Rules of the folder above.");
  const under = withConfig(join(home, ".claude"), () => folderFacts(home, join(home, "notes")));
  assert.deepEqual(under.rules, []);
  assert.deepEqual(under.rulesAbove, [home.split("/").pop()]);
  // A home folder that git keeps: the skills the person has for every project are not this folder's.
  mkdirSync(join(home, ".git"));
  mkdirSync(join(home, ".claude", "skills", "mine"), { recursive: true });
  writeFileSync(join(home, ".claude", "skills", "mine", "SKILL.md"), "---\nname: mine\n---");
  assert.equal(withConfig(join(home, ".claude"), () => folderFacts(home, join(home, "notes"))).skills, 0);
});
