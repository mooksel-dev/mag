import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { ChosenFolder, FolderAbove, FoundRepository } from "../shared/types.ts";
import { isWorkspace } from "./workspace.ts";

// A folder before it is a workspace. A person has one workspace, and their repositories are topics in it; whoever comes
// from an editor chooses one repository instead, as they would open a project there. So mag looks at what was chosen
// before it opens it: what in it could be a topic, and whether the folder above would be the better choice.

/** Where a repository keeps its rules for Claude Code, the first that is there. */
const RULES = ["CLAUDE.md", "AGENTS.md"] as const;

/** A checkout has a .git folder; a worktree or a submodule has a file of that name. */
const isRepository = (dir: string): boolean => existsSync(join(dir, ".git"));

/** The repositories right inside a folder, by name. A folder that cannot be read has none. */
const repositoriesIn = (dir: string): readonly FoundRepository[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith(".") && isRepository(join(dir, entry.name)))
      .map((entry) => {
        const path = join(dir, entry.name);
        return { name: entry.name, path, rules: RULES.find(file => existsSync(join(path, file))) ?? "", workspace: isWorkspace(path) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
};

const named = (root: string): FolderAbove => ({ root, name: basename(root) || root });

/** The nearest folder above that is a workspace. */
const workspaceAbove = (root: string): FolderAbove | null => {
  const dir = dirname(root);
  if (dir === root) return null;
  return isWorkspace(dir) ? named(dir) : workspaceAbove(dir);
};

/**
 * The folder above, when it would hold more than the chosen one: other repositories. The home folder and the disk hold
 * everything, and nobody means them as a workspace.
 */
const folderAbove = (root: string, home: string): ChosenFolder["above"] => {
  const dir = dirname(root);
  if (dir === root || dir === home || dirname(dir) === dir) return null;
  const others = repositoriesIn(dir).filter(found => found.path !== root);
  return others.length > 0 ? { ...named(dir), repositories: others.map(found => found.name) } : null;
};

export const lookAt = (root: string, home = homedir()): ChosenFolder => ({
  ...named(root),
  isWorkspace: isWorkspace(root),
  isRepository: isRepository(root),
  repositories: repositoriesIn(root),
  inside: workspaceAbove(root),
  above: folderAbove(root, home),
});
