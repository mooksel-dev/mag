// A context.md may open with a small front matter of "key: value" lines between two "---" lines. mag reads its
// keys: title, summary and cwd, the order of the topics in it, and where the topic keeps its decisions, state and
// backlog when that is not in its own folder. Anything else is left for the person.

type ContextDoc = {
  readonly meta: Readonly<Record<string, string>>;
  readonly body: string;
};

const FENCE = "---";

export const parseContext = (text: string): ContextDoc => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== FENCE) return { meta: {}, body: text.trim() };
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === FENCE);
  if (end < 0) return { meta: {}, body: text.trim() };
  const meta = Object.fromEntries(
    lines
      .slice(1, end)
      .map(line => line.match(/^\s*([A-Za-z_][\w-]*)\s*:\s*(.*?)\s*$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map(m => [m[1].toLowerCase(), unquote(m[2])]),
  );
  return { meta, body: lines.slice(end + 1).join("\n").trim() };
};

const unquote = (value: string): string => {
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return quoted ? quoted[2] : value;
};

/** A value of the front matter is one line: a new line in it would begin another key. */
const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();

/** The same document with this key set; everything else in it stays as it was. */
export const withKey = (text: string, key: string, value: string): string => {
  const lines = text.split("\n");
  const end = lines[0]?.trim() === FENCE ? lines.findIndex((line, i) => i > 0 && line.trim() === FENCE) : -1;
  const entry = `${key}: ${oneLine(value)}`;
  if (end < 0) return [FENCE, entry, FENCE, "", text].join("\n");
  const at = lines.findIndex((line, i) => i > 0 && i < end && new RegExp(`^\\s*${key}\\s*:`, "i").test(line));
  if (at >= 0) return lines.map((line, i) => (i === at ? entry : line)).join("\n");
  // The title goes first, anything else after what is there.
  const place = key === "title" ? 1 : end;
  return [...lines.slice(0, place), entry, ...lines.slice(place)].join("\n");
};

/** The same document without this key; a document that has no such key stays as it is. */
export const withoutKey = (text: string, key: string): string => {
  const lines = text.split("\n");
  const end = lines[0]?.trim() === FENCE ? lines.findIndex((line, i) => i > 0 && line.trim() === FENCE) : -1;
  const named = new RegExp(`^\\s*${key}\\s*:`, "i");
  return lines.filter((line, i) => !(i > 0 && i < end && named.test(line))).join("\n");
};

/** The same document with another title. */
export const withTitle = (text: string, title: string): string => withKey(text, "title", title);

/**
 * The same document with these keys and this body: a key without a value goes, one it did not have comes last, and
 * whatever else its front matter holds stays.
 */
export const withDoc = (text: string, meta: Readonly<Record<string, string | undefined>>, body: string): string => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const end = lines[0]?.trim() === FENCE ? lines.findIndex((line, i) => i > 0 && line.trim() === FENCE) : -1;
  const kept = lines.slice(1, Math.max(1, end)).filter((line) => {
    const key = /^\s*([A-Za-z_][\w-]*)\s*:/.exec(line)?.[1]?.toLowerCase();
    return key === undefined || !(key in meta);
  });
  const own = Object.entries(meta).flatMap(([key, value]) => (value === undefined ? [] : [`${key}: ${oneLine(value)}`]));
  return [FENCE, ...own, ...kept, FENCE, "", body.trim(), ""].join("\n");
};

/** The same document with other words under its front matter. */
export const withBody = (text: string, body: string): string => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const end = lines[0]?.trim() === FENCE ? lines.findIndex((line, i) => i > 0 && line.trim() === FENCE) : -1;
  // A body that opens with the fence would be read as front matter: then an empty one goes before it.
  const opens = end < 0 && body.trim().split("\n")[0]?.trim() === FENCE;
  const head = end < 0 ? (opens ? [FENCE, FENCE, ""] : []) : [...lines.slice(0, end + 1), ""];
  return [...head, body.trim(), ""].join("\n");
};

/** The first line of prose in a body: no heading, list marker or blank. */
export const firstProse = (body: string): string =>
  body
    .split("\n")
    .map(line => line.trim())
    .find(line => line.length > 0 && !/^(#|[-*+]\s|\d+\.\s)/.test(line)) ?? "";

/** A new topic's context.md; with a cwd its sessions run there, without one the line only says how to name one. */
export const contextTemplate = (title: string, cwd = ""): string =>
  [
    FENCE,
    `title: ${oneLine(title)}`,
    "summary: ",
    "# Where this topic's sessions run, from the workspace folder or absolute; inherited by subtopics.",
    cwd ? `cwd: ${oneLine(cwd)}` : "# cwd: my-repo",
    "# Below: what this topic is, what it is for, for whom, and what it must not be or look like. Every session here and in subtopics starts with it.",
    FENCE,
    "",
  ].join("\n");
