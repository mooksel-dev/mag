// What a topic's page reads from its files. They are plain markdown a person or a session wrote, so anything that does
// not read as a list is kept as text and never lost: the whole file is one click away.

export type BacklogItem = { readonly group: string; readonly text: string };

const BULLET = /^[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/;
const HEADING = /^#{1,6}\s+(.*?)\s*#*$/;

/** The open items of backlog.md, each with the heading it stands under; ticked ones are done and left out. */
export const parseBacklog = (text: string): readonly BacklogItem[] => {
  const items: BacklogItem[] = [];
  let group = "";
  for (const raw of text.split("\n")) {
    const heading = HEADING.exec(raw.trim());
    if (heading) {
      // The file's own title is no group.
      group = raw.startsWith("# ") ? "" : heading[1] ?? "";
      continue;
    }
    const bullet = BULLET.exec(raw);
    if (bullet && bullet[1]?.toLowerCase() !== "x" && bullet[2]?.trim()) items.push({ group, text: bullet[2].trim() });
  }
  return items;
};

/** The words of a line of markdown, to put into a message. */
export const plainText = (text: string): string =>
  text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`)/g, "").trim();
