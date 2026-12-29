import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Folder } from "../shared/types.ts";
import { configDir, projectFolder } from "./transcript.ts";

// What the folder a session runs in gives it: the harness takes its instructions, its skills, its hooks and servers
// and its own memory from there. mag only reads what the files say, to tell the person before they start a session;
// the harness finds all of it itself, and what it loads is its own business.

/** The files of instructions the harness reads at a start, in the folder and in every folder above it. */
const RULES = ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"];
/** What it reads in their place where there is none of them. */
const OTHER_RULES = ["AGENTS.md"];
/** The index of the harness's memory, which is no note itself. */
const MEMORY_INDEX = "MEMORY.md";

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const entries = (dir: string): readonly string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const json = (file: string): Readonly<Record<string, unknown>> => {
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const keysOf = (value: unknown): number => (typeof value === "object" && value !== null ? Object.keys(value).length : 0);

/** The folder and those above it, the nearest first, without the root of the disk: the harness leaves that one out. */
const upFrom = (dir: string): readonly string[] => (dirname(dir) === dir ? [] : [dir, ...upFrom(dirname(dir))]);

/** The markdown files in a folder, at any depth. */
const notesIn = (dir: string): number =>
  entries(dir).reduce((sum, name) => sum + (isFolder(join(dir, name)) ? notesIn(join(dir, name)) : name.toLowerCase().endsWith(".md") ? 1 : 0), 0);

/** The checkout a worktree belongs to: its ".git" is a file that points into that one's. */
const mainCheckout = (repo: string): string => {
  try {
    const points = /^gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\][^/\\]+\s*$/m.exec(readFileSync(join(repo, ".git"), "utf8"));
    return points ? resolve(repo, points[1]) : repo;
  } catch {
    // A folder: the checkout itself.
    return repo;
  }
};

/** Whether the folder has one of these files; the user's own instructions, which hold everywhere, are no folder's. */
const namedIn = (dir: string, names: readonly string[]): readonly string[] =>
  names.filter(name => existsSync(join(dir, name)) && resolve(dir, dirname(name)) !== resolve(configDir()));

export const folderFacts = (root: string, folder: string): Folder => {
  const path = resolve(folder);
  const exists = isFolder(path);
  const chain = upFrom(path);
  const repo = exists ? (chain.find(dir => existsSync(join(dir, ".git"))) ?? "") : "";
  // Skills, agents, commands and servers are a project's: of the folder, and of those above it as far as its checkout.
  // What the person keeps for every project, in the harness's own folder, is no folder's.
  const project = (repo ? chain.slice(0, chain.indexOf(repo) + 1) : [path]).filter(dir => resolve(dir, ".claude") !== resolve(configDir()));
  const kinds = [RULES, OTHER_RULES].find(names => chain.some(dir => namedIn(dir, names).length > 0)) ?? [];
  const whole = path === resolve(root);
  return {
    path,
    exists,
    whole,
    repo,
    holds: exists && whole && !repo ? entries(path).filter(name => !name.startsWith(".") && isFolder(join(path, name))).length : 0,
    rules: exists ? namedIn(path, kinds) : [],
    rulesAbove: exists ? chain.slice(1).filter(dir => namedIn(dir, kinds).length > 0).map(dir => (dir === resolve(homedir()) ? "~" : basename(dir))) : [],
    skills: project.reduce((sum, dir) => sum + entries(join(dir, ".claude", "skills")).filter(name => existsSync(join(dir, ".claude", "skills", name, "SKILL.md"))).length, 0),
    agents: project.reduce((sum, dir) => sum + notesIn(join(dir, ".claude", "agents")), 0),
    commands: project.reduce((sum, dir) => sum + notesIn(join(dir, ".claude", "commands")), 0),
    servers: project.reduce((sum, dir) => sum + keysOf(json(join(dir, ".mcp.json")).mcpServers), 0),
    // Settings are read from the folder the session starts in, not from those above it.
    hooks: ["settings.json", "settings.local.json"].some(name => keysOf(json(join(path, ".claude", name)).hooks) > 0),
    notes: exists ? entries(join(configDir(), "projects", projectFolder(repo ? mainCheckout(repo) : path), "memory")).filter(name => name.toLowerCase().endsWith(".md") && name !== MEMORY_INDEX).length : 0,
  };
};
