import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import { isWithin, parentAt, type Spot } from "../shared/tree.ts";
import type { FileKey, Topic, TopicFile, TopicFiles } from "../shared/types.ts";
import type { ContextInput, ContextTopic, Neighbour } from "./context.ts";
import { contextTemplate, firstProse, parseContext, withKey, withoutKey, withTitle } from "./frontmatter.ts";
import { changeFile } from "./safe-write.ts";

// A workspace is a folder you choose, usually the one that holds your repositories. mag keeps everything of its own in
// <workspace>/.mag: the topics under .mag/topics and the sessions in .mag/sessions.json, next to whatever else is
// there. A topic is a folder under .mag/topics with a context.md; its subtopics are its
// subfolders with one. .mag/topics itself is the workspace's own topic. Hidden folders are never topics.

export const CONTEXT_FILE = "context.md";
export const STATE_FILE = "state.md";
const DECISIONS_FILE = "decisions.md";
const BACKLOG_FILE = "backlog.md";
/** A topic's schedules, a file each: they have pages of their own. */
export const SCHEDULES_FOLDER = "schedules";
/** Closed topics live here; it is listed last, unless the person put it elsewhere. */
const ARCHIVE_FOLDER = "archive";

const MAG_FOLDER = ".mag";
const TOPICS_FOLDER = "topics";
const SESSIONS_FILE = "sessions.json";
const JOURNAL_FOLDER = "journal";

export const magDir = (root: string): string => join(root, MAG_FOLDER);
export const topicsDir = (root: string): string => join(root, MAG_FOLDER, TOPICS_FOLDER);
export const journalDir = (root: string): string => join(root, MAG_FOLDER, JOURNAL_FOLDER);

/** Whether a path in the journal leads out of it, through a link: a workspace somebody else made may have one there. */
export const leadsOutOfJournal = (root: string, path: string): boolean => {
  const journal = journalDir(root);
  if (path === journal || !path.startsWith(`${journal}${sep}`)) return false;
  // What is not there yet comes to stand where its folder is.
  if (!existsSync(path)) return leadsOutOfJournal(root, dirname(path));
  return !realpathSync(path).startsWith(`${realpathSync(journal)}${sep}`);
};

export const sessionsFile = (root: string): string => join(root, MAG_FOLDER, SESSIONS_FILE);

/** Whether the folder is a workspace already: it has the workspace's own topic. */
export const isWorkspace = (root: string): boolean => existsSync(join(topicsDir(root), CONTEXT_FILE));

/** Makes the folder a workspace, if it is not one yet: .mag/topics with the workspace's own context.md. */
export const ensureWorkspace = (root: string) => {
  const dir = topicsDir(root);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, CONTEXT_FILE))) writeFileSync(join(dir, CONTEXT_FILE), contextTemplate(basename(root)));
};

/** What a file says; "" for none, and for one that does not open: cannotBeRead tells the two apart. */
export const read = (file: string): string => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

export const writtenAt = (file: string): string => (existsSync(file) ? statSync(file).mtime.toISOString() : "");

const dirOf = (root: string, topic: string): string =>
  topic === "" ? topicsDir(root) : join(topicsDir(root), ...topic.split("/"));

/** The topic's folder. */
export const topicDir = dirOf;

const nameOf = (root: string, topic: string): string =>
  topic === "" ? basename(root) || "Workspace" : topic.split("/").pop() ?? topic;

const isTopicFolder = (dir: string, name: string): boolean =>
  !name.startsWith(".") && existsSync(join(dir, name, CONTEXT_FILE));

/** Between the names in an order: the one character no folder's name has. */
const ORDER_SEPARATOR = "/";

/** A folder's name as an order has it: one line, and letters with marks written one way, whichever the disk uses. */
const inOrderAs = (name: string): string => name.replace(/\s+/g, " ").trim().normalize();

/**
 * The folders of the topics in this one, in the person's order: those its context.md names in `order`, then the rest
 * by name, "archive" last.
 */
const subfolders = (dir: string, order = ""): readonly string[] => {
  const named = order.split(ORDER_SEPARATOR).map(inOrderAs).filter(name => name !== "");
  const placeOf = (name: string): number => {
    const at = named.indexOf(inOrderAs(name));
    return at < 0 ? named.length : at;
  };
  return readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && isTopicFolder(dir, entry.name))
    .map(entry => entry.name)
    .sort((a, b) => placeOf(a) - placeOf(b) || Number(a === ARCHIVE_FOLDER) - Number(b === ARCHIVE_FOLDER) || a.localeCompare(b));
};

export const scanTopic = (root: string, topic = ""): Topic => {
  const dir = dirOf(root, topic);
  const doc = parseContext(read(join(dir, CONTEXT_FILE)));
  const children = subfolders(dir, doc.meta.order).map(name => scanTopic(root, topic === "" ? name : `${topic}/${name}`));
  return {
    path: topic,
    title: doc.meta.title || nameOf(root, topic),
    summary: doc.meta.summary || firstProse(doc.body),
    children,
  };
};

const FILES_MAX = 60;
/** How deep a folder inside the topic's is looked into. */
const FILES_DEEP = 3;

/** What stands in the topic's folder beside the files mag keeps there; its subtopics have their own. */
export const filesOf = (root: string, topic: string): readonly TopicFile[] => {
  const top = dirOf(root, topic);
  const kept = new Set([CONTEXT_FILE, STATE_FILE, BACKLOG_FILE, DECISIONS_FILE, historyOf(DECISIONS_FILE), SCHEDULES_FOLDER]);
  const within = (dir: string, deep: number): readonly TopicFile[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e): readonly TopicFile[] => {
      const path = join(dir, e.name);
      if (e.name.startsWith(".") || e.name === "node_modules" || (dir === top && kept.has(e.name))) return [];
      if (e.isDirectory()) return deep === 0 || isTopicFolder(dir, e.name) ? [] : within(path, deep - 1);
      return e.isFile() ? [{ topic, path, name: path.slice(top.length + 1), at: statSync(path).mtime.toISOString() }] : [];
    });
  return existsSync(top) ? [...within(top, FILES_DEEP)].sort((a, b) => b.at.localeCompare(a.at)).slice(0, FILES_MAX) : [];
};

export const filesOfTopics = (root: string): readonly TopicFile[] => {
  const all = (t: Topic): readonly TopicFile[] => [...filesOf(root, t.path), ...t.children.flatMap(all)];
  return all(scanTopic(root));
};

/** The topic and its ancestors, from the root down. */
export const chainOf = (topic: string): readonly string[] => {
  const parts = topic === "" ? [] : topic.split("/");
  return ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))];
};

const parentOf = (topic: string): string | null => (topic === "" ? null : topic.split("/").slice(0, -1).join("/"));

export const expandHome = (path: string): string => (path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);

const isInside = (folder: string, file: string): boolean => file.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);

/** The nearest topic, from this one up, whose context.md names a working folder, with what it names; null when none does. */
const namedCwd = (root: string, topic: string): { readonly topic: string; readonly cwd: string } | null =>
  [...chainOf(topic)]
    .reverse()
    .map(t => ({ topic: t, cwd: parseContext(read(join(dirOf(root, t), CONTEXT_FILE))).meta.cwd ?? "" }))
    .find(named => named.cwd.length > 0) ?? null;

/**
 * Where the topic's sessions run, its working folder: the cwd of the nearest context.md that names one, else the
 * workspace folder. A relative cwd is from the workspace folder ("cwd: mag" is <workspace>/mag).
 */
export const resolveCwd = (root: string, topic: string): string => {
  const named = namedCwd(root, topic);
  if (!named) return root;
  const path = expandHome(named.cwd);
  return isAbsolute(path) ? path : resolve(root, path);
};

/** The topic whose context.md names the working folder of this one: itself, one above, or null when none does. */
export const cwdTopic = (root: string, topic: string): string | null => namedCwd(root, topic)?.topic ?? null;

/**
 * How a context.md names a folder: from the workspace folder when it is in it ("." for the workspace folder itself),
 * else from the home folder, else in full. A name that is not absolute is taken from the workspace folder.
 */
export const cwdText = (root: string, folder: string): string => {
  const named = expandHome(folder.trim());
  const path = isAbsolute(named) ? resolve(named) : resolve(root, named);
  const from = (base: string): string | null => (path === base ? "" : isInside(base, path) ? path.slice(base.length + 1) : null);
  const inWorkspace = from(resolve(root));
  if (inWorkspace !== null) return inWorkspace || ".";
  const inHome = from(resolve(homedir()));
  return inHome ? `~/${inHome}` : path;
};

/** The topic whose own context.md names this folder as its working folder, the first from the top; null when none does. */
export const topicOfFolder = (root: string, folder: string): string | null => {
  const path = resolve(folder);
  const named = (topic: Topic): string | null => {
    if (topic.path !== "" && cwdTopic(root, topic.path) === topic.path && resolveCwd(root, topic.path) === path) return topic.path;
    return topic.children.map(named).find(found => found !== null) ?? null;
  };
  return named(scanTopic(root));
};

/** Names the topic's working folder in its context.md; with null the line goes, and its sessions run where those of the topic above do. */
export const setTopicFolder = (root: string, topic: string, folder: string | null) => {
  changeFile(join(dirOf(root, topic), CONTEXT_FILE), text => (folder === null ? withoutKey(text, "cwd") : withKey(text, "cwd", cwdText(root, folder))));
};

type TopicPaths = {
  readonly dir: string;
  readonly context: string;
  readonly state: string;
  /** Where a decision goes when nobody says: the list its project keeps, else mag's own. */
  readonly decisions: string;
  /** mag's own list: how the person works here, which nobody needs who opens the project without mag. */
  readonly ownDecisions: string;
  /** Every list of the topic: its project's, then its own. */
  readonly lists: readonly string[];
  /** What was replaced, beside the decisions. */
  readonly history: string;
  readonly backlog: string;
  /** Those of these files that its context.md names: they are meant to be there. */
  readonly named: readonly string[];
};

/** What was replaced in a list stands beside it. */
export const historyOf = (file: string): string => `${file.slice(0, -extname(file).length || undefined)}-history.md`;

/**
 * Whether a context.md may name this file as the topic's: a markdown file in the workspace folder or in the folder the
 * topic's sessions run in. mag's tools read and write these files without asking, so a line in a context.md must not
 * point them anywhere else.
 */
const mayKeepAt = (root: string, cwd: string, file: string): boolean =>
  extname(file).toLowerCase() === ".md" && (isInside(resolve(root), file) || isInside(resolve(cwd), file));

/**
 * Where the topic's files are. A context.md can name others than its own, from the workspace folder as its cwd is
 * ("decisions: shop/docs/decisions.md"): a project that keeps such files already goes on with them. A name that
 * mayKeepAt refuses counts as none.
 */
export const topicPaths = (root: string, topic: string): TopicPaths => {
  const dir = dirOf(root, topic);
  const { meta } = parseContext(read(join(dir, CONTEXT_FILE)));
  const namedAt = (key: string): string | null => {
    const named = expandHome(meta[key] ?? "");
    if (named === "") return null;
    const file = isAbsolute(named) ? resolve(named) : resolve(root, named);
    return mayKeepAt(root, resolveCwd(root, topic), file) ? file : null;
  };
  const [namedDecisions, namedState, namedBacklog] = ["decisions", "state", "backlog"].map(namedAt);
  const decisions = namedDecisions ?? join(dir, DECISIONS_FILE);
  const ownDecisions = join(dir, DECISIONS_FILE);
  return {
    dir,
    context: join(dir, CONTEXT_FILE),
    state: namedState ?? join(dir, STATE_FILE),
    decisions,
    ownDecisions,
    lists: [...new Set([decisions, ownDecisions])],
    history: historyOf(decisions),
    backlog: namedBacklog ?? join(dir, BACKLOG_FILE),
    named: [namedDecisions, namedState, namedBacklog].filter(file => typeof file === "string"),
  };
};

/**
 * Whether a file of the topic says something nobody can read now: it is there and does not open, or a folder stands in
 * its place, or its context.md names it and it is not there, as on another branch of its repository. A file of the
 * topic's own that is not there is not written yet.
 */
export const cannotBeRead = ({ named }: Pick<TopicPaths, "named">, file: string): boolean => {
  const info = statSync(file, { throwIfNoEntry: false });
  if (!info) return named.includes(file);
  if (!info.isFile()) return true;
  try {
    accessSync(file, constants.R_OK);
    return false;
  } catch {
    return true;
  }
};

/**
 * Throws when a file of the topic must not be written now: it is there and cannot be read, or its context.md names it in
 * a folder that is not there. That one may only be away, and one made in its place would hide what it holds.
 */
export const mustBeWritable = (paths: Pick<TopicPaths, "named">, file: string) => {
  const isAway = paths.named.includes(file) && !existsSync(dirname(file));
  if (!isAway && !cannotBeRead({ named: [] }, file)) return;
  throw new Error(
    isAway
      ? `Nothing was written: ${file} cannot be read now, for its folder is not there. It may only be away, so mag does not make it anew. Tell the person; when the topic is to keep the file there from now on, make the folder first`
      : `Nothing was written: ${file} cannot be read now, so what it says would be lost. Tell the person`,
  );
};

/** What a file of the topic says, "" for one that is not written yet; null for one that cannot be read now. */
const readOf = (paths: TopicPaths, file: string): string | null => (cannotBeRead(paths, file) ? null : read(file));

export const readTopicFiles = (root: string, topic: string): TopicFiles => {
  const paths = topicPaths(root, topic);
  return {
    dir: paths.dir,
    context: read(paths.context),
    state: read(paths.state),
    backlog: read(paths.backlog),
    decisions: paths.lists.map(read).filter(text => text.trim() !== "").join("\n\n"),
    cwd: resolveCwd(root, topic),
  };
};

const inRepository = (dir: string): boolean => existsSync(join(dir, ".git")) || (dirname(dir) !== dir && inRepository(dirname(dir)));

/**
 * Where decisions about the project itself go: the list in its repository, of the nearest topic that names the
 * project's folder. Null when the topic is about no repository: then all of them stand in mag.
 */
export const projectList = (root: string, topic: string): { readonly topic: string; readonly file: string } | null => {
  for (const t of [...chainOf(topic)].reverse()) {
    const { meta } = parseContext(read(join(dirOf(root, t), CONTEXT_FILE)));
    if (meta.decisions) return { topic: t, file: topicPaths(root, t).decisions };
    if (!meta.cwd && t !== "") continue;
    const cwd = resolveCwd(root, t);
    if (!existsSync(cwd) || !inRepository(cwd)) return null;
    return { topic: t, file: keptIn(cwd, "decisions") ?? join(cwd, KEPT_AT.decisions[0] ?? DECISIONS_FILE) };
  }
  return null;
};

/** The topic goes on with the list its project gets: from now on it is named in its context.md. */
export const nameProjectList = (root: string, topic: string, file: string) => {
  if (topicPaths(root, topic).decisions !== file) keepFileAt(root, topic, "decisions", fromRoot(root, file));
};

const OWN_TITLE = "# How the work goes here";

/** The lists of a topic as one text: its project's as it is, then mag's own under a heading that says what they are. */
const listsText = (lists: ContextTopic["lists"]): string => {
  const [first, ...rest] = lists.map(l => l.text).filter(text => text.trim() !== "");
  return [first ?? "", ...rest.map(text => `${OWN_TITLE}\n\n${text.replace(/^\s*# .*\n+/, "")}`)].join("\n\n");
};

const findTopic = (tree: Topic, path: string): Topic | null =>
  tree.path === path ? tree : tree.children.map(c => findTopic(c, path)).find(t => t !== null) ?? null;

const asNeighbour = (root: string, topic: Topic): Neighbour => ({
  title: topic.title,
  summary: topic.summary,
  dir: dirOf(root, topic.path),
});

/** What the files say of the topic and of those around it, for the context of its sessions. */
export const readContextInput = (root: string, topic: string): Omit<ContextInput, "relation" | "work" | "unsorted" | "stateWritten"> => {
  const tree = scanTopic(root);
  const chain: readonly ContextTopic[] = chainOf(topic).map((t) => {
    const paths = topicPaths(root, t);
    const doc = parseContext(read(paths.context));
    const all = paths.lists.map(file => ({ file, text: readOf(paths, file) }));
    const lists = all.flatMap(({ file, text }) => (text === null ? [] : [{ file, text }]));
    return {
      title: doc.meta.title || nameOf(root, t),
      dir: paths.dir,
      body: doc.body,
      contextFile: paths.context,
      decisions: listsText(lists),
      decisionsFile: lists.filter(l => l.text.trim() !== "").map(l => l.file).join(" and ") || paths.decisions,
      lists,
      unreadable: all.filter(l => l.text === null).map(l => l.file),
    };
  });
  const self = findTopic(tree, topic);
  const parentPath = parentOf(topic);
  const parent = parentPath === null ? null : findTopic(tree, parentPath);
  const paths = topicPaths(root, topic);
  const state = readOf(paths, paths.state);
  const backlog = readOf(paths, paths.backlog);
  return {
    chain,
    project: projectList(root, topic)?.file ?? "",
    state: state ?? "",
    stateFile: paths.state,
    backlog: backlog ?? "",
    backlogFile: paths.backlog,
    unreadable: [...(state === null ? [paths.state] : []), ...(backlog === null ? [paths.backlog] : [])],
    children: (self?.children ?? []).map(c => asNeighbour(root, c)),
    siblings: (parent?.children ?? []).filter(c => c.path !== topic).map(c => asNeighbour(root, c)),
  };
};

/** A folder name from what the person typed: lower case, words joined by "-". */
export const folderName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "") || "topic";

/** A name no folder of the parent has yet: the one asked for, or that one with a number. */
export const freeName = (parentDir: string, base: string): string | undefined =>
  [base, ...Array.from({ length: 50 }, (_, i) => `${base}-${i + 2}`)].find(name => !existsSync(join(parentDir, name)));

/** A new topic under this one. With a folder, its sessions run there; without, where those of the topic above do. */
export const createTopic = (root: string, parent: string, title: string, folder?: string): string => {
  const base = folderName(title);
  const parentDir = dirOf(root, parent);
  const free = freeName(parentDir, base);
  if (!free) throw new Error(`No free folder name for "${title}"`);
  const dir = join(parentDir, free);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, CONTEXT_FILE), contextTemplate(title.trim(), folder?.trim() ? cwdText(root, folder) : ""));
  return parent === "" ? free : `${parent}/${free}`;
};

/** Whether nobody put anything into the topic's folder since it was made with this context.md. Finder's own note of a folder counts for nothing. */
export const isAsMade = (root: string, topic: string, context: string): boolean => {
  const dir = dirOf(root, topic);
  const files = existsSync(dir) ? readdirSync(dir).filter(name => name !== ".DS_Store") : [];
  return files.length === 1 && files[0] === CONTEXT_FILE && read(join(dir, CONTEXT_FILE)) === context;
};

/** Gives the topic another title in its context.md. The folder keeps its name: sessions and links point at it. */
export const renameTopic = (root: string, topic: string, title: string) => {
  if (!title.trim()) return;
  changeFile(join(dirOf(root, topic), CONTEXT_FILE), text => withTitle(text, title));
};

/**
 * Writes the order of the topics in `parent` into its context.md, with the folder `name` before or after its neighbour
 * `by`. An "archive" that comes last is left out, so that topics made later stand before it.
 */
const putInOrder = (root: string, parent: string, name: string, at: "before" | "after", by: string) => {
  const dir = dirOf(root, parent);
  changeFile(join(dir, CONTEXT_FILE), (text) => {
    const now = subfolders(dir, parseContext(text).meta.order);
    const others = now.filter(n => n !== name);
    const place = others.indexOf(by) + (at === "after" ? 1 : 0);
    const next = [...others.slice(0, place), name, ...others.slice(place)];
    if (next.join(ORDER_SEPARATOR) === now.join(ORDER_SEPARATOR)) return null;
    const named = next.at(-1) === ARCHIVE_FOLDER ? next.slice(0, -1) : next;
    return withKey(text, "order", named.map(inOrderAs).join(` ${ORDER_SEPARATOR} `));
  });
};

/**
 * Puts the topic's folder, with all that is in it, in another topic, or beside one; returns the path it has from then
 * on. Its folder keeps its name, unless the new parent has one of that name already. Beside a neighbour it already has,
 * the folder stays and only the order changes. What names the topic by its path (sessions, schedules that are on, the
 * journal) is for the caller to carry over: `movedPath` says what each path became.
 */
export const moveTopic = (root: string, topic: string, to: Spot): string => {
  const isTopic = (path: string): boolean => existsSync(join(dirOf(root, path), CONTEXT_FILE));
  const parent = parentAt(to);
  if (topic === "") throw new Error("The workspace's own topic cannot be moved");
  for (const path of [topic, parent, to.by]) if (!isTopic(path)) throw new Error(`No topic ${path}`);
  if (to.at !== "in" && to.by === "") throw new Error("Nothing goes beside the workspace's own topic");
  if (isWithin(topic, to.by)) throw new Error("A topic cannot be moved into itself");
  const isNeighbour = parentOf(topic) === parent;
  if (isNeighbour && to.at === "in") throw new Error("The topic is there already");
  const parentDir = dirOf(root, parent);
  const name = nameOf(root, topic);
  const free = isNeighbour ? name : freeName(parentDir, name);
  if (!free) throw new Error(`No free folder name for "${name}"`);
  // The order first: when it cannot be written nothing has moved, and a name in it that has no folder counts for nothing.
  if (to.at !== "in") putInOrder(root, parent, free, to.at, nameOf(root, to.by));
  if (!isNeighbour) renameSync(dirOf(root, topic), join(parentDir, free));
  return parent === "" ? free : `${parent}/${free}`;
};

/** Whether a file is the topic's folder or stands in it, at any depth. */
export const inTopicDir = (root: string, topic: string) => (file: string): boolean =>
  file === dirOf(root, topic) || isInside(dirOf(root, topic), file);

/** What a file was called before the topic `from` became `to`, as it is called now; a file of no topic moved stays. */
export const movedFile = (root: string, from: string, to: string) => (file: string): string =>
  inTopicDir(root, from)(file) ? `${dirOf(root, to)}${file.slice(dirOf(root, from).length)}` : file;

/** Where a project tends to keep such a file already. */
const KEPT_AT: Readonly<Record<FileKey, readonly string[]>> = {
  decisions: ["docs/decisions.md", "docs/DECISIONS.md", "decisions.md", "DECISIONS.md"],
  state: ["docs/state.md", "docs/STATE.md", "state.md", "STATE.md"],
};

/** The file a folder keeps already. The folder's own spelling: a disk that takes "DECISIONS.md" for "decisions.md" would find both. */
const keptIn = (cwd: string, key: FileKey): string | undefined =>
  KEPT_AT[key].map(name => join(cwd, name)).find(file => existsSync(file) && readdirSync(dirname(file)).includes(basename(file)));

const fromRoot = (root: string, file: string): string => (file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file);

/** Files in the topic's own project that it could go on with, while it has none of its own. */
export const filesOnOffer = (root: string, topic: string): readonly { readonly key: FileKey; readonly path: string }[] => {
  const paths = topicPaths(root, topic);
  const { meta } = parseContext(read(paths.context));
  // Only the folder this topic names: one inherited from above is its parent's project.
  if (!meta.cwd) return [];
  const cwd = resolveCwd(root, topic);
  return (["decisions", "state"] as const).flatMap((key) => {
    if (meta[key] || read(paths[key]).trim() !== "") return [];
    const found = keptIn(cwd, key);
    return found ? [{ key, path: fromRoot(root, found) }] : [];
  });
};

export const keepFileAt = (root: string, topic: string, key: FileKey, path: string) => {
  const file = join(dirOf(root, topic), CONTEXT_FILE);
  changeFile(file, text => withKey(text, key, path));
};
