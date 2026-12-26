import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isMode } from "../shared/session-info.ts";
import { flatten } from "../shared/tree.ts";
import type { PermissionMode, ScheduleDraft } from "../shared/types.ts";
import { parseContext, withDoc } from "./frontmatter.ts";
import { SCHEDULES_FOLDER, folderName, scanTopic, topicsDir } from "./workspace.ts";

// A schedule is a markdown file in its topic's "schedules" folder: when it runs, with what, and under it the recipe.
//
//   ---
//   title: Morning digest
//   when: 0 9 * * 1-5
//   mode: auto
//   ---
//   Read what came in since yesterday and …

export type ScheduleFile = ScheduleDraft & {
  readonly id: string;
  readonly topic: string;
  readonly file: string;
};

/** The harness's command line calls its default mode "manual". */
const modeOf = (text: string | undefined): PermissionMode | undefined =>
  text === "manual" ? "default" : isMode(text) ? text : undefined;

const readOne = (root: string, topic: string, name: string): ScheduleFile | null => {
  const id = [...(topic ? [topic] : []), SCHEDULES_FOLDER, name].join("/");
  const file = join(topicsDir(root), ...id.split("/"));
  // A folder called like a file, or one that went away meanwhile: no schedule.
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  const doc = parseContext(readFileSync(file, "utf8"));
  // Any other markdown there is not a schedule: a topic may be called "schedules" too.
  if (doc.meta.when === undefined) return null;
  const mode = modeOf(doc.meta.mode);
  return {
    id,
    topic,
    file,
    title: doc.meta.title || name.replace(/\.md$/, ""),
    when: doc.meta.when,
    recipe: doc.body,
    ...(doc.meta.model && { model: doc.meta.model }),
    ...(doc.meta.effort && { effort: doc.meta.effort }),
    ...(mode && { mode }),
  };
};

export const readSchedules = (root: string): readonly ScheduleFile[] =>
  flatten(scanTopic(root)).flatMap(({ path }) => {
    const dir = join(topicsDir(root), ...path.split("/"), SCHEDULES_FOLDER);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter(name => name.endsWith(".md") && !name.startsWith("."))
      .sort((a, b) => a.localeCompare(b))
      .flatMap(name => readOne(root, path, name) ?? []);
  });

export const scheduleText = (draft: ScheduleDraft, before = ""): string =>
  withDoc(
    before,
    { title: draft.title, when: draft.when, mode: draft.mode, model: draft.model || undefined, effort: draft.effort || undefined },
    draft.recipe,
  );

/** Writes a schedule's file, a new one in the topic without an id; returns the id. */
export const writeSchedule = (root: string, topic: string, draft: ScheduleDraft, id?: string): string => {
  const inTopic = (name: string): string => [...(topic ? [topic] : []), SCHEDULES_FOLDER, `${name}.md`].join("/");
  const fileOf = (path: string): string => join(topicsDir(root), ...path.split("/"));
  const base = folderName(draft.title);
  const names = [base, ...Array.from({ length: 50 }, (_, i) => `${base}-${i + 2}`)];
  const target = id ?? names.map(inTopic).find(path => !existsSync(fileOf(path)));
  if (!target) throw new Error(`No free file name for "${draft.title}"`);
  const file = fileOf(target);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, scheduleText(draft, existsSync(file) ? readFileSync(file, "utf8") : ""));
  return target;
};
