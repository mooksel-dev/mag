// Workspaces the person keeps apart although mag would hold them in one with others: a repository that is a workspace
// of its own, a workspace inside another one. mag says so once; after "as it is" it does not say it again.

const keyOf = (root: string): string => `mag.apart:${root}`;

export const isKeptApart = (root: string): boolean => localStorage.getItem(keyOf(root)) === "1";

export const keepApart = (root: string) => localStorage.setItem(keyOf(root), "1");
