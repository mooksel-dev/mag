import { isMode, modeLabel } from "./session-info.ts";

// What the harness offers with a permission so that it need not ask again: a rule to add, a folder to open, a mode to
// switch to. The button has to say which, as each allows something else.

type Suggestion = {
  readonly type?: string;
  readonly mode?: string;
  readonly directories?: readonly string[];
  readonly rules?: readonly { readonly toolName?: string; readonly ruleContent?: string }[];
};

/** `full`: the whole of what `code` shows cut. */
export type Always = { readonly text: string; readonly code: string; readonly full?: string };

/** The end of a path says which folder it is; its beginning is the same for all of them. */
const pathEnd = (path: string): string => {
  const parts = path.split("/").filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-2).join("/")}` : path;
};

export const alwaysOf = (suggestions: readonly unknown[]): Always | null => {
  if (suggestions.length === 0) return null;
  const list = suggestions.filter((s): s is Suggestion => typeof s === "object" && s !== null);
  const rules = list.flatMap(s => s.rules ?? []).map(r => r.ruleContent || r.toolName || "").filter(Boolean);
  if (rules.length > 0) return { text: "Yes, don't ask again for ", code: rules.join(", ") };
  const folders = list.flatMap(s => s.directories ?? []);
  if (folders.length > 0) return { text: "Yes, and allow the folder ", code: folders.map(pathEnd).join(", "), full: folders.join(", ") };
  const mode = list.find(s => s.type === "setMode")?.mode;
  if (isMode(mode)) return { text: `Yes, and switch to “${modeLabel(mode)}”`, code: "" };
  return { text: "Yes, don't ask again", code: "" };
};
