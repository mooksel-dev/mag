import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  connectionsOf,
  isOnClaudeAi,
  newServer,
  NO_CONNECTORS,
  parseOptions,
  parseServers,
  plain,
  type Connection,
  type Connectors,
  type InstalledPlugin,
  type PluginOption,
  type Server,
} from "../shared/connectors.ts";
import { findInCatalog, NO_HINTS, parseCatalogEntries, parseHints, type Hints, type CatalogEntry, type CatalogFound, type CatalogQuery } from "../shared/plugin-catalog.ts";
import type { ServerDraft } from "../shared/server-draft.ts";
import { runProc, type Proc } from "./proc.ts";

// Connectors: a window over the harness's own `claude mcp` and `claude plugin` commands. mag keeps no list of its own,
// so whatever is added here is there in any terminal too, and the other way round. Everything is added for the person
// (user scope): every folder has it.

const LIST_MS = 60_000;
const CHANGE_MS = 180_000;
const CATALOG_FRESH_MS = 15 * 60_000;
/** Wide enough that no sign-in address is broken into lines. */
const LOGIN_COLS = 2000;
const LOGIN_TAIL = 20_000;
const FAILURE_CHARS = 300;

export type Ran = { readonly code: number; readonly out: string; readonly err: string };

const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;
const shell = (): string => process.env.SHELL || "/bin/zsh";

/** The JSON a command printed, after whatever the person's profile or the command said before it. */
export const jsonIn = (out: string): unknown => {
  const lines = plain(out).split("\n");
  for (const [i, line] of lines.entries()) {
    if (!/^[[{]/.test(line)) continue;
    try {
      return JSON.parse(lines.slice(i).join("\n"));
    } catch {
      // A line of something else.
    }
  }
  return undefined;
};

/** What a failed command said, in a line. */
const lastWords = (text: string): string => {
  const lines = plain(text).split("\n").map(l => l.trim().replace(/^[✔✘!]\s*/, "")).filter(Boolean);
  const said = lines.at(-1) ?? "";
  return said.length > FAILURE_CHARS ? `${said.slice(0, FAILURE_CHARS)}…` : said;
};

type Result = { readonly outcome?: string; readonly message?: string; readonly alreadyInGoalState?: boolean };

/** Why the command did not do it; "" when it did. */
export const failureOf = (ran: Ran): string => {
  const line = plain(ran.out).trimEnd().split("\n").at(-1) ?? "";
  const result = (line.startsWith("{") ? jsonIn(line) : undefined) as Result | undefined;
  if (result?.outcome === "ok" || result?.alreadyInGoalState) return "";
  if (result?.outcome) return lastWords(result.message ?? "") || "It did not work";
  return ran.code === 0 ? "" : lastWords(ran.err) || lastWords(ran.out) || `claude ended with code ${ran.code}`;
};

/** The page a sign-in opened: the longest address in what it printed. */
export const pageIn = (text: string): string =>
  (plain(text).match(/https:\/\/[^\s"'<>]+/g) ?? []).reduce((long, url) => (url.length > long.length ? url : long), "");

/** The harness's own cache, read as it is: without it, or with another shape of it, only these hints are missing. */
const readHints = (): Hints => {
  const file = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "plugins", "plugin-catalog-cache.json");
  try {
    return existsSync(file) ? parseHints(JSON.parse(readFileSync(file, "utf8"))) : NO_HINTS;
  } catch {
    return NO_HINTS;
  }
};

/** What an open session has to do to have a change: load the plugins again, or try again what wanted a sign-in. */
type Catching = "reload" | "reconnect";
/** In the order they are typed. Loading again costs the session one full read of its conversation: the person's click. */
const COMMANDS: Readonly<Record<Catching, string>> = { reload: "/reload-plugins --force", reconnect: "/mcp reconnect all" };

export type ConnectorsDeps = {
  readonly bin: string;
  readonly root: string;
  readonly env: () => Record<string, string>;
  readonly onChange: (state: Connectors) => void;
  /** Sessions whose process runs now. */
  readonly running: () => readonly string[];
};

export type ConnectorsHub = ReturnType<typeof createConnectors>;

export const createConnectors = (deps: ConnectorsDeps) => {
  let state = NO_CONNECTORS;
  let servers: readonly Server[] = [];
  let checking: Promise<void> | null = null;
  let again = false;
  let catalog: { readonly at: number; readonly entries: Promise<readonly CatalogEntry[]> } | null = null;
  /** Changes go one after another: each writes the same settings files. */
  let line: Promise<unknown> = Promise.resolve();
  const logins = new Map<string, Proc>();
  const stale = new Map<string, ReadonlySet<Catching>>();

  const set = (patch: Partial<Connectors>) => {
    state = { ...state, ...patch };
    deps.onChange(state);
  };

  /** Runs a command through the login shell, as the sessions run: the person's PATH and environment. */
  const run = (script: string, ms: number, input = ""): Promise<Ran> =>
    new Promise((resolve) => {
      const child = spawn(shell(), ["-l", "-c", script], { cwd: deps.root, env: deps.env() });
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        err += "\nClaude Code did not answer in time";
        child.kill();
      }, ms);
      child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
      child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ code: 1, out, err: e.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, out, err });
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(input);
    });

  const claude = (args: readonly string[], ms: number, input?: string) => run(`exec ${[deps.bin, ...args].map(quote).join(" ")}`, ms, input);

  /** Which of the variables are not set where the sessions run. */
  const unset = async (names: readonly string[]): Promise<ReadonlySet<string>> => {
    if (names.length === 0) return new Set();
    const ran = await run(`for v in ${names.join(" ")}; do printenv "$v" >/dev/null || echo "$v"; done`, LIST_MS);
    const said = new Set(ran.out.split("\n").map(l => l.trim()));
    return new Set(names.filter(n => said.has(n)));
  };

  const publishStale = () => set({ stale: [...stale.keys()] });

  const changed = (what: Catching) => {
    for (const id of deps.running()) stale.set(id, new Set([...(stale.get(id) ?? []), what]));
    publishStale();
  };

  const check = async () => {
    const listing = claude(["mcp", "list"], LIST_MS);
    const ran = await claude(["plugin", "list", "--json"], LIST_MS);
    const read = jsonIn(ran.out);
    if (!Array.isArray(read)) {
      set({ error: failureOf(ran) || "Claude Code did not list its plugins", checkedAt: new Date().toISOString() });
      return;
    }
    const plugins = read as readonly InstalledPlugin[];
    const missing = await unset([...new Set(connectionsOf([], plugins).flatMap(c => c.keys))]);
    const { descriptions } = readHints();
    const show = (): readonly Connection[] =>
      connectionsOf(servers, plugins, descriptions).map(c => ({ ...c, keys: c.keys.filter(k => missing.has(k)) }));
    // The harness leaves the installed out of its catalog: one that is gone is in it again only when it is read anew.
    if (state.connections.some(c => c.origin === "plugin" && !plugins.some(p => p.id === c.key))) catalog = null;
    // The plugins are known in a moment; whether the servers answer takes seconds.
    set({ connections: show() });
    const listed = await listing;
    const failure = failureOf(listed);
    const found = parseServers(`${listed.out}\n${listed.err}`);
    if (!failure) servers = found.servers;
    const done = state.signIns.filter(s => s.left && servers.some(x => x.name === s.server && x.state === "on"));
    set({
      connections: show(),
      // A key that is not set is told where it is missing.
      notes: found.notes.filter(n => ![...missing].some(k => n.includes(k))),
      error: failure,
      checkedAt: new Date().toISOString(),
      signIns: state.signIns.filter(s => !done.includes(s)),
    });
    if (done.length > 0) changed("reconnect");
  };

  const refresh = (): Promise<void> => {
    again = checking !== null;
    checking ??= (async () => {
      set({ checking: true });
      do {
        again = false;
        await check();
      } while (again);
    })().finally(() => {
      checking = null;
      set({ checking: false });
    });
    return checking;
  };

  const fail = (key: string, why: string) => {
    const { [key]: _, ...rest } = state.failures;
    set({ failures: why ? { ...rest, [key]: why } : rest });
  };

  /** Makes one change in its turn; true when it was made. */
  const change = (key: string, args: readonly string[], input?: string): Promise<boolean> => {
    fail(key, "");
    set({ busy: [...state.busy, key] });
    const made = line.then(async () => {
      try {
        const why = failureOf(await claude(args, CHANGE_MS, input));
        fail(key, why);
        if (!why) await refresh();
        return !why;
      } catch (error) {
        fail(key, error instanceof Error ? error.message : String(error));
        return false;
      } finally {
        // Whatever went wrong, the next change gets its turn.
        set({ busy: state.busy.filter(k => k !== key) });
      }
    });
    line = made;
    return made;
  };

  const find = (key: string): Connection => {
    const found = state.connections.find(c => c.key === key);
    if (!found) throw new Error(`Nothing is connected as ${key}`);
    return found;
  };

  const endLogin = (server: string) => {
    const pty = logins.get(server);
    logins.delete(server);
    pty?.kill();
    set({ signIns: state.signIns.filter(s => s.server !== server) });
  };

  /** Signs in as `claude mcp login` does: it opens the browser and waits there for the person. It wants a terminal. */
  const signIn = (server: string) => {
    endLogin(server);
    fail(server, "");
    const script = `exec ${[deps.bin, "mcp", "login", server].map(quote).join(" ")}`;
    const pty = runProc(shell(), ["-l", "-c", script], { name: "xterm-256color", cols: LOGIN_COLS, rows: 40, cwd: deps.root, env: deps.env() });
    logins.set(server, pty);
    set({ signIns: [...state.signIns, { server, url: "", left: false }] });
    let said = "";
    const mine = () => logins.get(server) === pty;
    const update = (patch: { readonly url?: string; readonly left?: boolean }) =>
      set({ signIns: state.signIns.map(s => (s.server === server ? { ...s, ...patch } : s)) });
    pty.onData((data) => {
      said = (said + data).slice(-LOGIN_TAIL);
      const url = pageIn(said);
      if (mine() && url !== (state.signIns.find(s => s.server === server)?.url ?? "")) update({ url });
    });
    pty.onExit((exitCode) => {
      if (!mine()) return;
      logins.delete(server);
      if (exitCode === 0 && isOnClaudeAi(server)) update({ left: true });
      else set({ signIns: state.signIns.filter(s => s.server !== server) });
      if (exitCode === 0 && !isOnClaudeAi(server)) changed("reconnect");
      if (exitCode !== 0) fail(server, lastWords(said) || "The sign-in did not finish");
      void refresh();
    });
  };

  /** The only thing left between the person and the service is a sign-in: open it. */
  const signInIfAlone = (key: string) => {
    const wants = state.connections.find(c => c.key === key)?.servers.filter(s => s.state === "sign-in") ?? [];
    if (wants.length === 1 && wants[0]) signIn(wants[0].name);
  };

  const options = async (id: string): Promise<readonly PluginOption[]> =>
    parseOptions(jsonIn((await claude(["plugin", "configure", id, "--json"], LIST_MS)).out));

  const readCatalog = async (): Promise<readonly CatalogEntry[]> => {
    const ran = await claude(["plugin", "list", "--available", "--json"], LIST_MS);
    const read = jsonIn(ran.out);
    if (read === undefined) throw new Error(failureOf(ran) || "Claude Code did not list its catalog");
    return parseCatalogEntries(read, readHints().services);
  };

  return {
    state: (): Connectors => state,
    refresh,

    async search(query: CatalogQuery): Promise<CatalogFound> {
      if (!catalog || Date.now() - catalog.at > CATALOG_FRESH_MS) catalog = { at: Date.now(), entries: readCatalog() };
      const asked = catalog;
      try {
        return findInCatalog(await asked.entries, query);
      } catch (e) {
        if (catalog === asked) catalog = null;
        throw e;
      }
    },

    /** Installs a plugin; true when it wants something filled in before it works. */
    async add(id: string): Promise<boolean> {
      if (!(await change(id, ["plugin", "install", id, "--json"]))) return false;
      changed("reload");
      // What is installed is not among the available any more.
      const wants = state.connections.find(c => c.key === id)?.options ? await options(id) : [];
      if (wants.some(o => !o.set && (o.required || o.secret))) return true;
      signInIfAlone(id);
      return false;
    },

    /** Adds a server of the person's own. Its config goes in through stdin: a key in it is in no process list. */
    async addOwn(draft: ServerDraft): Promise<boolean> {
      const added = await change(newServer(draft.name), ["mcp", "add-json", "--scope", "user", draft.name, "-"], JSON.stringify(draft.config));
      if (added) signInIfAlone(draft.name);
      return added;
    },

    async remove(key: string): Promise<void> {
      const target = find(key);
      for (const s of target.servers) endLogin(s.name);
      const plugin = target.origin === "plugin";
      const args = plugin ? ["plugin", "uninstall", key, "--scope", target.scope, "--json"] : ["mcp", "remove", key];
      if ((await change(key, args)) && plugin) changed("reload");
    },

    async turn(key: string, on: boolean): Promise<void> {
      if (await change(key, ["plugin", on ? "enable" : "disable", key, "--json"])) changed("reload");
    },

    options,

    /** Saves what the person filled in, again through stdin; true when it is saved. */
    async configure(id: string, values: Readonly<Record<string, string>>): Promise<boolean> {
      if (!(await change(id, ["plugin", "configure", id, "--values-stdin"], JSON.stringify(values)))) return false;
      changed("reload");
      signInIfAlone(id);
      return true;
    },

    signIn,
    cancelSignIn: endLogin,

    async signOut(server: string): Promise<void> {
      await change(server, ["mcp", "logout", server]);
    },

    /** What to type in an open session for it to have the changes; it counts as done. */
    catchUp(id: string): readonly string[] {
      const what = stale.get(id);
      stale.delete(id);
      publishStale();
      return (Object.keys(COMMANDS) as Catching[]).filter(c => what?.has(c)).map(c => COMMANDS[c]);
    },

    /** The session's process ended: the next one starts with everything. */
    gone(id: string) {
      if (stale.delete(id)) publishStale();
    },

    dispose() {
      for (const pty of logins.values()) pty.kill();
      logins.clear();
    },
  };
};
