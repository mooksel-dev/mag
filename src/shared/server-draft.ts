// A server of the person's own, read from whatever its guide gives: an address, a `claude mcp add` line, a command that
// runs it, or the JSON of an mcpServers block.

export type RemoteConfig = {
  readonly type: "http" | "sse" | "ws";
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly oauth?: Readonly<Record<string, unknown>>;
};

export type LocalConfig = {
  readonly type: "stdio";
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
};

/** As `claude mcp add-json` takes it. */
export type ServerConfig = RemoteConfig | LocalConfig;

export type ServerDraft = { readonly name: string; readonly config: ServerConfig };

/** The harness takes letters, digits, "-" and "_" in a name. */
export const cleanName = (name: string): string => name.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");

/** "https://mcp.linear.app/mcp" is linear. */
const nameFromUrl = (url: string): string => {
  const host = new URL(url).hostname;
  if (/^[\d.]+$/.test(host) || host === "localhost") return "local";
  const parts = host.split(".").filter(p => !/^(www|mcp|api|app)$/.test(p));
  return cleanName((parts.length > 1 ? parts.slice(0, -1).at(-1) : parts[0]) ?? "server");
};

const RUNNERS: ReadonlySet<string> = new Set(["npx", "bunx", "uvx", "pipx", "pnpm", "yarn", "bun", "uv", "docker", "node", "deno", "python", "python3"]);
const PLAIN_WORDS: ReadonlySet<string> = new Set(["mcp", "server", "mcp-server", "latest", "run", "dlx", "exec", "tool", "index.js", "main.py"]);

/** "npx -y @playwright/mcp@latest" is playwright. */
const nameFromCommand = (command: string, args: readonly string[]): string => {
  const own = command.split("/").at(-1) ?? "";
  const words = (RUNNERS.has(own) ? args : [own, ...args])
    .filter(a => !a.startsWith("-") && !a.includes("=") && !/^https?:/.test(a))
    .map(a => a.replace(/(?<=.)@[^/@]*$/, ""))
    .flatMap(a => [a.split("/").at(-1) ?? "", a.split("/").at(-2)?.replace(/^@/, "") ?? ""])
    .filter(a => a !== "" && !PLAIN_WORDS.has(a) && !RUNNERS.has(a));
  const short = (words[0] ?? "").replace(/\.(js|mjs|ts|py)$/, "").replace(/^(mcp-server-|server-|mcp-)|(-mcp-server|-server|-mcp)$/g, "");
  return cleanName(short) || "server";
};

/** Words of a shell line: quotes, backslashes and a line that goes on after "\". */
export const shellWords = (line: string): readonly string[] => {
  const words: string[] = [];
  let word: string | null = null;
  let quote = "";
  const text = line.replace(/\\\r?\n/g, " ");
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === "\"" && /["\\$`]/.test(text.charAt(i + 1))) word = (word ?? "") + text.charAt(++i);
      else word = (word ?? "") + c;
    } else if (c === "\"" || c === "'") {
      quote = c;
      word ??= "";
    } else if (c === "\\") word = (word ?? "") + text.charAt(++i);
    else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? "") + c;
  }
  return word === null ? words : [...words, word];
};

const remote = (url: string, type?: string, headers: Readonly<Record<string, string>> = {}): RemoteConfig => ({
  type: type === "sse" || type === "ws" ? type : type === undefined && /\/sse\/?$/.test(url) ? "sse" : "http",
  url,
  ...(Object.keys(headers).length > 0 && { headers }),
});

const local = (command: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): LocalConfig => ({
  type: "stdio",
  command,
  args,
  ...(Object.keys(env).length > 0 && { env }),
});

const strings = (value: unknown): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries((value ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]));

const isUrl = (text: string): boolean => /^https?:\/\/[^\s/]+\S*$/.test(text) && URL.canParse(text);

const configFrom = (value: unknown): ServerConfig | null => {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Readonly<Record<string, unknown>>;
  const url = raw.url ?? raw.serverUrl;
  if (typeof url === "string" && url) {
    const oauth = raw.oauth as RemoteConfig["oauth"];
    return { ...remote(url, typeof raw.type === "string" ? raw.type : undefined, strings(raw.headers)), ...(oauth && { oauth }) };
  }
  if (typeof raw.command !== "string" || !raw.command) return null;
  return local(raw.command, Array.isArray(raw.args) ? raw.args.map(String) : [], strings(raw.env));
};

const fallbackName = (config: ServerConfig): string => {
  if (config.type === "stdio") return nameFromCommand(config.command, config.args);
  return URL.canParse(config.url) ? nameFromUrl(config.url) : "server";
};

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const fromJson = (text: string): readonly ServerDraft[] => {
  // A guide may show the block without its outer braces.
  const value = parsed(text) ?? parsed(`{${text.replace(/,\s*$/, "")}}`);
  if (typeof value !== "object" || value === null) return [];
  const one = configFrom(value);
  if (one) return [{ name: fallbackName(one), config: one }];
  const raw = value as Readonly<Record<string, unknown>>;
  const servers = (raw.mcpServers ?? raw.servers ?? raw) as Readonly<Record<string, unknown>>;
  return Object.entries(servers).flatMap(([name, v]) => {
    const config = configFrom(v);
    return config ? [{ name: cleanName(name) || fallbackName(config), config }] : [];
  });
};

const VALUE_FLAGS: Readonly<Record<string, string>> = {
  "-s": "scope",
  "--scope": "scope",
  "-t": "transport",
  "--transport": "transport",
  "-e": "env",
  "--env": "env",
  "-H": "header",
  "--header": "header",
  "--callback-port": "port",
  "--client-id": "client",
};

/** What follows `claude mcp add` or `claude mcp add-json`. The scope is dropped: mag adds for every folder. */
const fromAdd = (words: readonly string[], json: boolean): readonly ServerDraft[] => {
  const flags: Record<string, readonly string[]> = {};
  const rest: string[] = [];
  let i = 0;
  for (; i < words.length && words[i] !== "--"; i++) {
    const [flag = "", inline] = (words[i] ?? "").split(/=(.*)/s);
    const kind = VALUE_FLAGS[flag];
    // Once the command is named, what follows is the command's own.
    if (rest.length >= 2 && !isUrl(rest[1] ?? "")) rest.push(words[i] ?? "");
    else if (kind) flags[kind] = [...(flags[kind] ?? []), inline ?? words[++i] ?? ""];
    else if (flags.env && /^[A-Za-z_]\w*=/.test(words[i] ?? "")) flags.env = [...flags.env, words[i] ?? ""];
    else if (!flag.startsWith("-")) rest.push(words[i] ?? "");
  }
  const [name = "", first = "", ...more] = [...rest, ...words.slice(i + 1)];
  if (json) return fromJson(first).map(d => ({ ...d, name: cleanName(name) }));
  if (!name || !first) return [];
  const split = (list: readonly string[] = [], by: RegExp) =>
    Object.fromEntries(list.map(x => x.split(by)).map(([k = "", ...v]) => [k.trim(), v.join("").trim()]));
  if (!isUrl(first)) return [{ name: cleanName(name), config: local(first, more, split(flags.env, /=(.*)/s)) }];
  const oauth = { ...(flags.client?.[0] && { clientId: flags.client[0] }), ...(flags.port?.[0] && { callbackPort: Number(flags.port[0]) }) };
  const config = remote(first, flags.transport?.[0], split(flags.header, /:(.*)/s));
  return [{ name: cleanName(name), config: { ...config, ...(Object.keys(oauth).length > 0 && { oauth }) } }];
};

/** The servers in a pasted text; none when it is not a server but words to search for. */
export const readDrafts = (pasted: string): readonly ServerDraft[] => {
  const text = pasted.trim().replace(/^\$\s+/, "");
  if (isUrl(text)) {
    const config = remote(text);
    return [{ name: fallbackName(config), config }];
  }
  if (/^\{|^"[^"]+"\s*:/.test(text)) return fromJson(text);
  const words = shellWords(text);
  if (words[0] === "claude" && words[1] === "mcp" && (words[2] === "add" || words[2] === "add-json")) {
    return fromAdd(words.slice(3), words[2] === "add-json");
  }
  const [command = "", ...args] = words;
  if (args.length === 0 || !(RUNNERS.has(command) || /^[~.]?\//.test(command))) return [];
  return [{ name: nameFromCommand(command, args), config: local(command, args) }];
};

/** A value a guide leaves for the person to fill in: "YOUR_API_KEY", "<token>", "${input:key}", "Bearer xxx". */
export const isBlankValue = (value: string): boolean =>
  /\byour(?=[-_ ]|\b)|<[^>]+>|\$\{[^}]*\}|\bx{3,}\b|\.\.\.|…/i.test(value) || value.replace(/^Bearer/i, "").trim() === "";

/** What the server is, in one line: its address or its command. */
export const targetOf = (config: ServerConfig): string =>
  config.type === "stdio" ? [config.command, ...config.args].map(a => (/\s/.test(a) ? `"${a}"` : a)).join(" ") : config.url;

/** A value the person may fill in before the server is added. */
export type DraftField = {
  /** "env:TOKEN", "header:Authorization", "arg:3". */
  readonly id: string;
  readonly label: string;
  /** What the guide has there already; "" when it is for the person to fill in. */
  readonly value: string;
  /** What the guide shows in its place. */
  readonly hint: string;
  readonly secret: boolean;
  /** The server cannot be added without it. */
  readonly required: boolean;
};

const SECRET = /key|token|secret|auth|pass|credential/i;
const KEY = "Authorization";

const field = (id: string, label: string, given: string, required = false): DraftField => {
  const blank = isBlankValue(given);
  return { id, label, value: blank ? "" : given, hint: blank ? given : "", secret: SECRET.test(label), required };
};

/** What to fill in: every variable and header, and the arguments a guide left open; a key for an address without one. */
export const fieldsOf = (config: ServerConfig): readonly DraftField[] => {
  if (config.type === "stdio") {
    const open = config.args.flatMap((a, i) => {
      if (!isBlankValue(a) || a === "") return [];
      const before = config.args[i - 1] ?? "";
      return [field(`arg:${i}`, before.startsWith("-") ? before.replace(/^-+/, "") : a, a, true)];
    });
    return [...Object.entries(config.env ?? {}).map(([k, v]) => field(`env:${k}`, k, v)), ...open];
  }
  const headers = Object.entries(config.headers ?? {}).map(([k, v]) => field(`header:${k}`, k, v));
  const hasKey = headers.some(h => h.label.toLowerCase() === KEY.toLowerCase());
  return hasKey ? headers : [...headers, { id: `header:${KEY}`, label: "Key", value: "", hint: "", secret: true, required: false }];
};

/** The config with what was filled in; a variable or header left empty is left out. */
export const fillIn = (config: ServerConfig, values: Readonly<Record<string, string>>): ServerConfig => {
  const at = (id: string, given: string) => (values[id] ?? (isBlankValue(given) ? "" : given)).trim();
  if (config.type === "stdio") {
    const env = Object.fromEntries(Object.entries(config.env ?? {}).map(([k, v]) => [k, at(`env:${k}`, v)]).filter(([, v]) => v));
    return local(config.command, config.args.map((a, i) => values[`arg:${i}`]?.trim() || a), env);
  }
  const { headers: given = {}, ...rest } = config;
  const named = Object.keys(given).some(k => k.toLowerCase() === KEY.toLowerCase()) ? given : { ...given, [KEY]: "" };
  const headers = Object.entries(named).flatMap(([k, v]) => {
    const value = at(`header:${k}`, v);
    if (!value) return [];
    // A key alone is a bearer token, unless the guide shows another way to write it.
    const bearer = k.toLowerCase() === KEY.toLowerCase() && (v === "" || /^Bearer/i.test(v)) && !/\s/.test(value);
    return [[k, bearer ? `Bearer ${value}` : value]];
  });
  return { ...rest, ...(headers.length > 0 && { headers: Object.fromEntries(headers) as Record<string, string> }) };
};
