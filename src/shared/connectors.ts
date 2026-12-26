// What the person's sessions are connected to, read from the harness's own commands: `claude mcp list` (servers and
// whether they answer) and `claude plugin list --json` (plugins, which may bring servers with them).

/**
 * How a server stands:
 * - on: it answers
 * - sign-in: it wants the person to sign in
 * - failed: it does not answer; the detail says why
 * - asks: a project's server the person has not approved yet
 * - off: turned off for this folder
 * - untrusted: not tried, as the person has not trusted this folder in a session yet
 * - unchecked: not tried
 * - blank: it has no address yet
 */
export type ServerState = "on" | "sign-in" | "failed" | "asks" | "off" | "untrusted" | "unchecked" | "blank";

export type Server = {
  /** The harness's name for it, which its commands take: "sentry", "plugin:linear:linear", "claude.ai Gmail". */
  readonly name: string;
  /** Its address, or the command that runs it. */
  readonly target: string;
  readonly state: ServerState;
  readonly detail: string;
};

/** A plugin as `claude plugin list --json` gives it; only what mag reads. */
export type InstalledPlugin = {
  readonly id: string;
  readonly scope: string;
  readonly enabled: boolean;
  readonly displayName?: string;
  readonly mcpServers?: Readonly<Record<string, unknown>>;
  readonly mcpServerNamespace?: string;
  readonly errors?: readonly string[];
  readonly hasUserConfig?: boolean;
  readonly requiredByOrganization?: boolean;
};

export type Origin = "claude.ai" | "plugin" | "own";

/** One thing the person connected: a server of their own, a connector from claude.ai, or a plugin with all it brings. */
export type Connection = {
  /** The plugin's id, or the server's name. */
  readonly key: string;
  readonly title: string;
  readonly origin: Origin;
  readonly on: boolean;
  /** Where a plugin is installed, as its commands take it; "" for a server. */
  readonly scope: string;
  /** It can be taken out from here. */
  readonly removable: boolean;
  readonly options: boolean;
  readonly servers: readonly Server[];
  /** Variables its servers read a key from and that are not set. */
  readonly keys: readonly string[];
  readonly errors: readonly string[];
};

/** A sign-in under way: its page is open in the browser. */
export type SignIn = {
  readonly server: string;
  /** The page, when the harness printed it: for a browser that did not open. */
  readonly url: string;
  /** The harness only opened the page and left (a claude.ai connector): the next check tells whether it is done. */
  readonly left: boolean;
};

export type Connectors = {
  /** When the list was last read; "" before the first time. */
  readonly checkedAt: string;
  readonly checking: boolean;
  /** Why the list could not be read. */
  readonly error: string;
  readonly connections: readonly Connection[];
  /** What the harness warns about in the configuration, in its words. */
  readonly notes: readonly string[];
  readonly signIns: readonly SignIn[];
  /** Keys of what is being added, changed or removed right now. */
  readonly busy: readonly string[];
  /** What went wrong last, by key. */
  readonly failures: Readonly<Record<string, string>>;
  /** Open sessions that started before a change and do not have it yet. */
  readonly stale: readonly string[];
};

export const NO_CONNECTORS: Connectors = {
  checkedAt: "",
  checking: false,
  error: "",
  connections: [],
  notes: [],
  signIns: [],
  busy: [],
  failures: {},
  stale: [],
};

/** An option a plugin asks for (its userConfig), a key among them. */
export type PluginOption = {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly secret: boolean;
  readonly required: boolean;
  readonly set: boolean;
  /** The saved value; "" for a secret. */
  readonly value: string;
  readonly choices: readonly string[];
};

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
export const plain = (text: string): string => text.replace(ANSI, "").replace(/\r/g, "");

const LINE = /^(\S.*?): (?:(.*?) - )?((?:[✔✘!⏸⊘]\s|(?:- )?(?:Not checked|not configured)).*)$/;
const NOTE = /warning|missing|conflict|whitespace|reserved|not set/i;

const STATES: readonly { readonly words: RegExp; readonly state: ServerState }[] = [
  { words: /needs authentication/i, state: "sign-in" },
  { words: /pending approval/i, state: "asks" },
  { words: /disabled/i, state: "off" },
  { words: /not trusted/i, state: "untrusted" },
  { words: /not checked/i, state: "unchecked" },
  { words: /not configured/i, state: "blank" },
  { words: /✔/, state: "on" },
];

/** "✘ Failed to connect: HTTP 404 …" without its sign. */
const detailOf = (status: string): string => status.replace(/^[✔✘!⏸⊘]\s*/, "").trim();

export const parseServers = (output: string): { readonly servers: readonly Server[]; readonly notes: readonly string[] } => {
  const lines = plain(output).split("\n").map(l => l.trim()).filter(Boolean);
  const read = lines.map(line => ({ line, match: LINE.exec(line) }));
  return {
    servers: read.flatMap(({ match }) => {
      if (!match) return [];
      const [, name = "", target = "", status = ""] = match;
      const state = STATES.find(s => s.words.test(status))?.state ?? "failed";
      return [{ name, target: target.replace(/ \((HTTP|SSE)\)$/, ""), state, detail: state === "failed" ? detailOf(status) : "" }];
    }),
    notes: read.filter(({ line, match }) => !match && NOTE.test(line)).map(({ line }) => line),
  };
};

const BUILTIN = "@builtin";
/** Installed by the organization, or loaded for one session: not the person's to take out. */
const FIXED_SCOPES: ReadonlySet<string> = new Set(["managed", "session", "synced"]);

const nameIn = (id: string): string => id.split("@")[0] ?? id;

const SHORT = /^(mcp|api|aws|sql|ai|ui|lsp|sdk|pr)$/;
const capital = (word: string): string => (SHORT.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1));

const letters = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * How a plugin's name is written: as its own description spells it ("github" is "GitHub" there), else its words with
 * capitals.
 */
export const titleOf = (name: string, description = ""): string => {
  const words = description.split(/\s+/).map(w => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ""));
  const parts = name.split(/[-_]/).length;
  for (let size = 1; size <= parts; size++) {
    for (let at = 0; at + size <= words.length; at++) {
      const spelled = words.slice(at, at + size).join(" ");
      if (letters(spelled) === letters(name) && /[A-Z]/.test(spelled)) return spelled;
    }
  }
  return name.split(/[-_]/).filter(Boolean).map(capital).join(" ");
};

const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** The variables a plugin's servers read from the person's environment; one with a default is not needed. */
const keysOf = (servers: InstalledPlugin["mcpServers"]): readonly string[] => [
  ...new Set([...JSON.stringify(servers ?? {}).matchAll(VARIABLE)].map(m => m[1] ?? "").filter(v => !v.startsWith("CLAUDE_"))),
];

const CLAUDE_AI = "claude.ai ";
const PLUGIN = "plugin:";

/** The plugins and servers as one list: a plugin with the servers it brings, then every other server by itself. */
export const connectionsOf = (
  servers: readonly Server[],
  plugins: readonly InstalledPlugin[],
  /** What the catalog says of the plugins, for their names as they are written. */
  descriptions: ReadonlyMap<string, string> = new Map(),
): readonly Connection[] => {
  const shown = plugins.filter(p => !p.id.endsWith(BUILTIN));
  const prefixOf = (p: InstalledPlugin) => `${PLUGIN}${p.mcpServerNamespace ?? nameIn(p.id)}:`;
  const fromPlugins = shown.map((p): Connection => {
    const known = servers.filter(s => s.name.startsWith(prefixOf(p)));
    const declared = Object.keys(p.mcpServers ?? {}).map(n => `${prefixOf(p)}${n}`);
    const missing = declared.filter(n => !known.some(s => s.name === n));
    return {
      key: p.id,
      title: p.displayName || titleOf(nameIn(p.id), descriptions.get(p.id)),
      origin: "plugin",
      on: p.enabled,
      scope: p.scope,
      removable: !FIXED_SCOPES.has(p.scope) && !p.requiredByOrganization,
      options: p.hasUserConfig === true,
      servers: p.enabled ? [...known, ...missing.map((name): Server => ({ name, target: "", state: "unchecked", detail: "" }))] : [],
      keys: keysOf(p.mcpServers),
      errors: p.errors ?? [],
    };
  });
  const rest = servers.filter(s => !shown.some(p => s.name.startsWith(prefixOf(p))));
  const alone = rest.map((s): Connection => {
    const web = s.name.startsWith(CLAUDE_AI);
    const plugin = s.name.startsWith(PLUGIN);
    return {
      key: s.name,
      title: web ? s.name.slice(CLAUDE_AI.length) : plugin ? titleOf(s.name.split(":").at(-1) ?? s.name) : s.name,
      origin: web ? "claude.ai" : plugin ? "plugin" : "own",
      on: s.state !== "off",
      scope: "",
      removable: !web && !plugin,
      options: false,
      servers: [s],
      keys: [],
      errors: [],
    };
  });
  return [...fromPlugins, ...alone].sort((a, b) => a.title.localeCompare(b.title));
};

/** claude.ai keeps the server, not this computer. */
export const isOnClaudeAi = (server: string): boolean => server.startsWith(CLAUDE_AI);

/** The key of a server being added: one may be connected under its name already. */
export const newServer = (name: string): string => `new:${name}`;

/** The short name of a server inside its plugin or on claude.ai. */
export const serverTitle = (name: string): string =>
  name.startsWith(CLAUDE_AI) ? name.slice(CLAUDE_AI.length) : name.startsWith(PLUGIN) ? name.split(":").at(-1) ?? name : name;

type RawOption = {
  readonly title?: string;
  readonly description?: string;
  readonly sensitive?: boolean;
  readonly required?: boolean;
  readonly options?: readonly unknown[];
};

/** The options in `claude plugin configure <id> --json`. */
export const parseOptions = (value: unknown): readonly PluginOption[] => {
  const raw = (value ?? {}) as {
    readonly schema?: Readonly<Record<string, RawOption>>;
    readonly inputs?: Readonly<Record<string, unknown>>;
    readonly configured?: readonly string[];
  };
  return Object.entries(raw.schema ?? {}).map(([key, o]) => ({
    key,
    title: o.title || key,
    description: o.description ?? "",
    secret: o.sensitive === true,
    required: o.required === true,
    set: (raw.configured ?? []).includes(key),
    value: o.sensitive ? "" : String(raw.inputs?.[key] ?? ""),
    choices: (o.options ?? []).filter((c): c is string => typeof c === "string"),
  }));
};
