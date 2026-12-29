import type { Folder } from "./types.ts";

// How the window names the folder a session runs in, and says what that folder gives it.

/** A path with "~" for the home folder. */
export const fromHome = (path: string): string => path.replace(/^\/(?:Users|home)\/[^/]+/, "~");

/** The folder's own name. */
export const lastOf = (path: string): string => path.split("/").filter(Boolean).pop() ?? path;

/** The folder as a line names it: from the workspace folder when it is in it, else from the home folder. */
export const folderLabel = (root: string, path: string): string =>
  path === root ? "the whole workspace" : path.startsWith(`${root}/`) ? path.slice(root.length + 1) : fromHome(path);

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** What the folder is, in a line. */
export const folderKind = (folder: Folder): string => {
  if (!folder.exists) return "Not there. A session started now runs in the workspace folder.";
  if (folder.repo === folder.path) return folder.whole ? "The workspace folder, a git repository" : "A git repository";
  if (folder.repo) return `In the git repository ${lastOf(folder.repo)}`;
  return folder.whole ? `The workspace folder, no repository: ${count(folder.holds, "folder")} in it` : "Not a repository";
};

export type FolderLine = { readonly name: string; readonly text: string };

/** What Claude Code takes from the folder, a line for each kind of thing. */
export const folderLines = (folder: Folder): readonly FolderLine[] => {
  const above = folder.rulesAbove.length > 0 ? `what ${folder.rulesAbove.join(" and ")} above it ${folder.rulesAbove.length === 1 ? "has" : "have"}` : "";
  const loose = folder.whole && !folder.repo;
  const rules = [
    folder.rules.length > 0 ? folder.rules.join(", ") : loose && !above ? "none at the start: a project's CLAUDE.md is read once Claude opens a file in it" : "none of its own",
    above,
  ].filter(Boolean).join(", and ");
  const project = [
    folder.skills > 0 ? count(folder.skills, "skill") : "",
    folder.agents > 0 ? count(folder.agents, "agent") : "",
    folder.commands > 0 ? count(folder.commands, "command") : "",
    folder.hooks ? "hooks" : "",
    folder.servers > 0 ? count(folder.servers, "MCP server") : "",
  ].filter(Boolean);
  const shared = `every session in this ${folder.repo ? "repository" : "folder"}`;
  return [
    { name: "Rules", text: rules },
    { name: "Adds", text: project.length > 0 ? project.join(", ") : loose ? "no project's skills, hooks or MCP servers" : "no skills, hooks or MCP servers of its own" },
    { name: "Memory", text: folder.notes > 0 ? `${count(folder.notes, "note")} of Claude, shared by ${shared}` : `no notes of Claude yet; ${shared} shares them` },
    { name: "Files", text: folder.repo ? "@ offers its files" : "@ offers nothing: not a repository" },
  ];
};
