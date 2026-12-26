import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Catalog, CommandChoice, ModelChoice } from "../shared/types.ts";

// The models and commands a session can pick, as its harness lists them: a short `claude -p` in the session's folder
// answers the SDK's `initialize` request with both (its /model list and every slash command, skill and custom command
// of that folder), without a request to the model. Asked once per folder.

const ASK_MS = 20_000;
/** The shell's code for a command it cannot find. */
const NOT_FOUND = 127;

const NO_CLAUDE = "there is no claude";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The catalog in an `initialize` response; what it does not list is left out. */
export const parseCatalog = (response: unknown): Catalog => {
  const r = (response ?? {}) as { readonly models?: unknown; readonly commands?: unknown };
  const models: ModelChoice[] = (Array.isArray(r.models) ? r.models : []).flatMap((m: Record<string, unknown>) => {
    const value = text(m?.value);
    if (!value) return [];
    return [
      {
        value,
        label: text(m.displayName) || value,
        description: text(m.description),
        model: text(m.resolvedModel) || value,
        efforts: Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.filter(e => typeof e === "string") : [],
      },
    ];
  });
  const commands: CommandChoice[] = (Array.isArray(r.commands) ? r.commands : []).flatMap(
    (c: Record<string, unknown>) =>
      text(c?.name) ? [{ name: text(c.name), description: text(c.description), hint: text(c.argumentHint) }] : [],
  );
  return { models, commands: [...commands].sort((a, b) => a.name.localeCompare(b.name)) };
};

const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;

const ask = (bin: string, cwd: string, env: Record<string, string>): Promise<Catalog> =>
  new Promise((resolve, reject) => {
    const args = [bin, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
    // Through the login shell, as the sessions run: the person's PATH finds their claude.
    const shell = process.env.SHELL || "/bin/zsh";
    const child = spawn(shell, ["-l", "-c", `exec ${args.map(quote).join(" ")}`], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let over = false;
    const done = (error: Error | null, catalog?: Catalog) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      if (error || !catalog) reject(error ?? new Error("no catalog"));
      else resolve(catalog);
    };
    const timer = setTimeout(() => done(new Error("claude did not answer initialize")), ASK_MS);
    child.on("error", e => done(e));
    child.on("close", code => done(code === NOT_FOUND ? new Error(NO_CLAUDE) : new Error("claude exited before initialize")));
    child.stdin.on("error", () => undefined);
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        const j = JSON.parse(line) as { readonly type?: string; readonly response?: { readonly request_id?: string; readonly response?: unknown } };
        if (j.type === "control_response" && j.response?.request_id === "catalog") done(null, parseCatalog(j.response.response));
      } catch {
        // Not a line of the protocol.
      }
    });
    child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: "catalog", request: { subtype: "initialize" } })}\n`);
  });

export const createCatalogs = (bin: string, env: () => Record<string, string>) => {
  const asked = new Map<string, Promise<Catalog>>();
  return {
    /** The folder's catalog; with a problem instead when the harness cannot be asked (asked again next time). */
    async of(cwd: string): Promise<Catalog> {
      const known = asked.get(cwd);
      if (known) return known;
      const next = ask(bin, cwd, env()).catch((error: unknown): Catalog => {
        asked.delete(cwd);
        return { models: [], commands: [], problem: error instanceof Error && error.message === NO_CLAUDE ? "missing" : "silent" };
      });
      asked.set(cwd, next);
      return next;
    },
  };
};
