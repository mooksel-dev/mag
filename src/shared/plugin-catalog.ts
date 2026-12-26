import { titleOf } from "./connectors.ts";

// What can be added: the plugins of every marketplace the harness knows, from `claude plugin list --available --json`.

const OFFICIAL = "claude-plugins-official";
const DIRECTORY = "anthropic-plugin-directory";
const OFFICIAL_CODE = "https://github.com/anthropics/claude-plugins-official";

/**
 * - official: Anthropic's own marketplace
 * - marketplace: one the person or their company added to Claude Code
 * - directory: the open directory, where anyone publishes
 */
export type Shelf = "official" | "marketplace" | "directory";

export type CatalogEntry = {
  /** "linear@claude-plugins-official": what `claude plugin install` takes. */
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly shelf: Shelf;
  readonly marketplace: string;
  /** It connects a service: it brings an MCP server. */
  readonly service: boolean;
  readonly installs: number;
  /** Where its code is; "" when the marketplace does not say. */
  readonly code: string;
};

/** What a search found. The rest are only counted. */
export type CatalogFound = {
  readonly entries: readonly CatalogEntry[];
  readonly more: number;
  readonly others: readonly CatalogEntry[];
  readonly moreOthers: number;
};

type RawEntry = {
  readonly pluginId?: string;
  readonly name?: string;
  readonly description?: string;
  readonly marketplaceName?: string;
  readonly source?: string | { readonly url?: string; readonly repo?: string; readonly path?: string };
  readonly installCount?: number;
};

const shelfOf = (marketplace: string): Shelf =>
  marketplace === OFFICIAL ? "official" : marketplace === DIRECTORY ? "directory" : "marketplace";

const codeOf = (entry: RawEntry): string => {
  const source = entry.source;
  if (typeof source === "string") {
    return entry.marketplaceName === OFFICIAL ? `${OFFICIAL_CODE}/tree/main/${source.replace(/^\.\//, "")}` : "";
  }
  const url = (source?.url ?? (source?.repo ? `https://github.com/${source.repo}` : "")).replace(/\.git$/, "");
  if (!/^https:\/\//.test(url)) return "";
  return source?.path && url.startsWith("https://github.com/") ? `${url}/tree/HEAD/${source.path}` : url;
};

/** The same code wherever it is listed, whatever branch the link names. */
const sameCode = (code: string): string => code.toLowerCase().replace(/\/tree\/(main|head)\//, "/");

/** `services`: ids of the plugins known to bring a server; empty when the harness does not tell. */
export const parseCatalogEntries = (value: unknown, services: ReadonlySet<string>): readonly CatalogEntry[] => {
  const raw = ((value ?? {}) as { readonly available?: readonly RawEntry[] }).available ?? [];
  const entries = raw.flatMap((e): readonly CatalogEntry[] => {
    if (!e.pluginId || !e.name) return [];
    const description = e.description ?? "";
    return [
      {
        id: e.pluginId,
        name: e.name,
        title: titleOf(e.name, description),
        description,
        shelf: shelfOf(e.marketplaceName ?? ""),
        marketplace: e.marketplaceName ?? "",
        service: services.has(e.pluginId),
        installs: e.installCount ?? 0,
        code: codeOf(e),
      },
    ];
  });
  const official = new Set(entries.filter(e => e.shelf === "official" && e.code).map(e => sameCode(e.code)));
  return entries.filter(e => e.shelf !== "directory" || !official.has(sameCode(e.code)));
};

export type CatalogQuery = {
  readonly text: string;
  /** Without a text: only what connects a service, or every plugin. A text always looks through all. */
  readonly all: boolean;
  readonly limit: number;
};

const rankIn = (entry: CatalogEntry, typed: string): number => {
  const names = [entry.name.toLowerCase(), entry.title.toLowerCase()];
  if (names.includes(typed)) return 0;
  if (names.some(n => n.startsWith(typed))) return 1;
  return names.some(n => n.includes(typed)) ? 2 : 3;
};

/** Every word typed has to be in the name or the description; the closest name first, then the most installed. */
export const findInCatalog = (entries: readonly CatalogEntry[], query: CatalogQuery): CatalogFound => {
  const typed = query.text.trim().toLowerCase();
  const words = typed.split(/\s+/).filter(Boolean);
  const known = entries.some(e => e.service);
  const own = (e: CatalogEntry) => query.all || !known || e.service || e.shelf === "marketplace";
  const matches = (e: CatalogEntry) => {
    const text = `${e.name} ${e.title} ${e.description}`.toLowerCase();
    return words.every(w => text.includes(w));
  };
  const found = words.length > 0 ? entries.filter(matches) : entries.filter(e => e.shelf !== "directory" && own(e));
  const sorted = found
    .map(entry => ({ entry, rank: words.length > 0 ? rankIn(entry, typed) : 0 }))
    // The rest as the marketplace lists it: the directory has no counts, but starts with what is used most.
    .sort((a, b) => a.rank - b.rank || b.entry.installs - a.entry.installs)
    .map(({ entry }) => entry);
  const main = sorted.filter(e => e.shelf !== "directory");
  const others = sorted.filter(e => e.shelf === "directory");
  return {
    entries: main.slice(0, query.limit),
    more: Math.max(0, main.length - query.limit),
    others: others.slice(0, query.limit),
    moreOthers: Math.max(0, others.length - query.limit),
  };
};

/** What only the harness's own cache of its catalog tells about a plugin. */
export type Hints = {
  /** Ids of the plugins that bring an MCP server. */
  readonly services: ReadonlySet<string>;
  readonly descriptions: ReadonlyMap<string, string>;
};

export const NO_HINTS: Hints = { services: new Set(), descriptions: new Map() };

type CachedPlugin = {
  readonly components?: { readonly mcpServers?: readonly unknown[] };
  readonly marketplace_entry?: { readonly description?: string };
};

/** The hints in that cache; none when it reads otherwise. */
export const parseHints = (value: unknown): Hints => {
  type Cache = { readonly catalog?: { readonly plugins?: Readonly<Record<string, CachedPlugin>> } };
  const plugins = Object.entries(((value ?? {}) as Cache).catalog?.plugins ?? {});
  return {
    services: new Set(plugins.filter(([, p]) => (p.components?.mcpServers?.length ?? 0) > 0).map(([id]) => id)),
    descriptions: new Map(plugins.map(([id, p]) => [id, p.marketplace_entry?.description ?? ""])),
  };
};
