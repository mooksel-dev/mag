// What a topic's page reads from its files. They are plain markdown a person or a session wrote.

const BULLET = /^[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/;
const HEADING = /^#{1,6}\s+(.*?)\s*#*$/;
const WAITS_ON_YOU = /waiting on (you|me)|needs you|чекає на (вас|тебе|мене)/i;

/**
 * What backlog.md keeps for the person alone: the open items under a heading such as "Waiting on you". The rest of the
 * file is for the sessions.
 */
export const onlyYouIn = (backlog: string): readonly string[] => {
  const items: string[] = [];
  let isTheirs = false;
  for (const line of backlog.split("\n")) {
    const heading = HEADING.exec(line.trim());
    if (heading) isTheirs = WAITS_ON_YOU.test(heading[1] ?? "");
    const [, box = "", text = ""] = BULLET.exec(line) ?? [];
    if (isTheirs && box.toLowerCase() !== "x" && text.trim()) items.push(plainText(text));
  }
  return items;
};

/** The words of a line of markdown, to put into a message. */
export const plainText = (text: string): string =>
  text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`)/g, "").trim();
