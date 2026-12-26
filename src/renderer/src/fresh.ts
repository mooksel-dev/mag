// Topics the person made here lately: they stay in Active until they get a session, so a topic just made doesn't
// vanish from the tree the moment it is left.

const KEEP_MS = 7 * 24 * 3600 * 1000;

const keyOf = (root: string): string => `mag.fresh:${root}`;

const read = (root: string): Readonly<Record<string, number>> =>
  JSON.parse(localStorage.getItem(keyOf(root)) ?? "{}") as Readonly<Record<string, number>>;

export const addFresh = (root: string, topic: string) => {
  const kept = Object.entries(read(root)).filter(([, at]) => Date.now() - at < KEEP_MS);
  localStorage.setItem(keyOf(root), JSON.stringify({ ...Object.fromEntries(kept), [topic]: Date.now() }));
};

export const freshTopics = (root: string): readonly string[] =>
  Object.entries(read(root))
    .filter(([, at]) => Date.now() - at < KEEP_MS)
    .map(([topic]) => topic);
