import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { HookEvent } from "../shared/types.ts";
import { CONTEXT_PARTS, SOURCE_PARTS, WHAT_TO_KEEP, type ContextName, type SourcePart } from "./context.ts";

// The harness's hooks call mag here, on 127.0.0.1 only. SessionStart comes through a command hook (curl), since the
// harness runs only command hooks on it, and gets the topic's context back, a part from each hook (context.ts says why);
// every other event comes as an HTTP hook, and its answer can tell the session something. Before a compaction it cannot:
// what the summary has to keep is taken only from what a command hook prints.
// Each request carries mag's own id of the session in a header, so a session keeps its row after /clear gives it a
// new harness id.
//
// mag's tools for agents (mcp.ts) are served here too, under /mcp. There a session says who it is with its key, which
// only its own process has.

const SESSION_HEADER = "x-mag-session";
export const SESSION_ENV = "MAG_SESSION";
/** The name mag's tools go by in the harness: mcp__mag__start_session. */
const TOOLS_SERVER = "mag";
export const KEY_HEADER = "x-mag-key";
export const KEY_ENV = "MAG_KEY";

const START_PARTS = [...CONTEXT_PARTS, ...SOURCE_PARTS] as const;

type HookHandlers = {
  /** A part of the context for a session that starts, resumes, clears or compacts; "" for nothing. */
  context(magId: string, event: HookEvent, part: ContextName | SourcePart): string;
  /** Returns what to tell the session with this event; "" for nothing. */
  event(magId: string, event: HookEvent): string;
  /**
   * A PermissionRequest: resolves with the hook's answer (its whole body), or null to leave it to the harness's own
   * prompt. `gone` resolves when the harness stops waiting (it was interrupted, it timed out, it quit).
   */
  permission(magId: string, event: HookEvent, gone: Promise<void>): Promise<unknown>;
  /** Whether the switch of the model that is about to be made is the person's pick in mag: nothing is left to confirm. */
  switching(magId: string, event: HookEvent): boolean;
  /** A message to mag's tools from the session with this key; null when it wants no answer, undefined for no such key. */
  tools(key: string, message: unknown): Promise<unknown>;
  /** A request could not be answered: nobody reads the 500 the harness gets. */
  failed?(error: unknown): void;
};

export type HookServer = {
  readonly port: number;
  close(): void;
};

const MAX_BODY = 1_000_000;

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) req.destroy(new Error("hook body too large"));
      else chunks.push(chunk);
    });
    req.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });

const reply = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(body === null ? "" : JSON.stringify(body));
};

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const SESSION_ID = /^[\w-]{1,128}$/;

const parseEvent = (text: string): HookEvent | null => {
  const value = parse(text);
  if (typeof value !== "object" || value === null || !("hook_event_name" in value)) return null;
  const event = value as HookEvent;
  // The harness's id of the conversation names files: it is an id, or the event is not the harness's.
  return event.session_id === undefined || SESSION_ID.test(event.session_id) ? event : null;
};

const answerTools = async (handlers: HookHandlers, req: IncomingMessage, res: ServerResponse) => {
  // It has nothing to say by itself, so there is no stream to open.
  if (req.method !== "POST") return reply(res, 405, null);
  const answer = await handlers.tools(String(req.headers[KEY_HEADER] ?? ""), parse(await readBody(req)));
  if (answer === undefined) return reply(res, 403, { error: "not a session of this mag" });
  return reply(res, answer === null ? 202 : 200, answer);
};

export const startHookServer = (handlers: HookHandlers): Promise<HookServer> =>
  new Promise((done, fail) => {
    const server: Server = createServer(async (req, res) => {
      try {
        // A page in a browser reaches 127.0.0.1 under a name of its own, and says where it is from.
        if (req.headers.host !== `127.0.0.1:${(server.address() as AddressInfo).port}` || req.headers.origin !== undefined) {
          return reply(res, 403, { error: "not for a browser" });
        }
        if (req.url?.startsWith("/mcp")) return await answerTools(handlers, req, res);
        const magId = String(req.headers[SESSION_HEADER] ?? "");
        const event = parseEvent(await readBody(req));
        if (req.method !== "POST" || !event || !magId) return reply(res, 400, { error: "expected a hook event" });
        if (req.url?.startsWith("/permission")) {
          const gone = new Promise<void>(done => res.on("close", () => done()));
          const answer = await handlers.permission(magId, event, gone);
          if (res.writableEnded || res.destroyed) return;
          return reply(res, 200, answer);
        }
        if (req.url?.startsWith("/switch")) {
          return reply(res, 200, handlers.switching(magId, event) ? { hookSpecificOutput: { hookEventName: event.hook_event_name, permissionDecision: "allow" } } : null);
        }
        const part = START_PARTS.find(name => req.url === `/context/${name}`);
        // Every part's hook brings the same event: it is told once.
        const told = part === undefined || part === START_PARTS[0] ? handlers.event(magId, event) : "";
        const text = part === undefined ? told : handlers.context(magId, event, part);
        // An empty 2xx body: the hook decides nothing and says nothing.
        return reply(res, 200, text === "" ? null : { hookSpecificOutput: { hookEventName: event.hook_event_name, additionalContext: text } });
      } catch (error) {
        handlers.failed?.(error);
        // What went wrong is written down by mag; the caller is not told how mag is built.
        return reply(res, 500, { error: "mag could not answer" });
      }
    });
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      done({
        port,
        close() {
          return server.close();
        },
      });
    });
  });

/**
 * How long the harness waits for an answer to a permission or a question asked in the chat. mag gives up a little
 * before (PERMISSION_WAIT_MS) and leaves it to the harness's own prompt, in the terminal.
 */
const PERMISSION_TIMEOUT_S = 3600;
export const PERMISSION_WAIT_MS = (PERMISSION_TIMEOUT_S - 30) * 1000;

/**
 * How long a session that starts waits for its context. Without it the session would know nothing of its topic, and nobody
 * would see that, so a mag that is busy or slow to start is waited for. One that is gone refuses at once.
 */
const CONTEXT_WAIT_S = 60;

const STATUS_EVENTS = [
  "UserPromptSubmit",
  "PostToolUse",
  "Stop",
  "StopFailure",
  "Interrupt",
  "Notification",
  "PostCompact",
  "PostModelSwitch",
  "SessionEnd",
] as const;

/** mag's tools as --mcp-config takes them. The key comes from the session's environment, not from its command line. */
export const toolsConfig = (port: number): string =>
  JSON.stringify({
    mcpServers: { [TOOLS_SERVER]: { type: "http", url: `http://127.0.0.1:${port}/mcp`, headers: { [KEY_HEADER]: `\${${KEY_ENV}}` } } },
  });

/**
 * The settings mag adds to a session it starts, merged by the harness with the person's own: its hooks, and that these
 * tools of mag may run without asking.
 */
export const hookSettings = (port: number, free: readonly string[] = []): string => {
  const base = `http://127.0.0.1:${port}`;
  const curl = (part: ContextName | SourcePart): string => [
    // A proxy of the person's would take the request elsewhere, and the session would start without its topic.
    `curl -sS --noproxy '*' --max-time ${CONTEXT_WAIT_S} -X POST`,
    "-H 'content-type: application/json'",
    `-H "${SESSION_HEADER}: $${SESSION_ENV}"`,
    "--data-binary @-",
    `'${base}/context/${part}'`,
  ].join(" ");
  const http = {
    type: "http",
    url: `${base}/event`,
    timeout: 5,
    headers: { [SESSION_HEADER]: `$${SESSION_ENV}` },
    allowedEnvVars: [SESSION_ENV],
  };
  return JSON.stringify({
    ...(free.length > 0 && { permissions: { allow: free.map(name => `mcp__${TOOLS_SERVER}__${name}`) } }),
    hooks: {
      SessionStart: [{ hooks: START_PARTS.map(part => ({ type: "command", command: curl(part), timeout: CONTEXT_WAIT_S + 5 })) }],
      ...Object.fromEntries(STATUS_EVENTS.map(name => [name, [{ hooks: [http] }]])),
      PreCompact: [{ hooks: [http, { type: "command", command: `echo '${WHAT_TO_KEEP}'`, timeout: 5 }] }],
      PreModelSwitch: [{ hooks: [{ ...http, url: `${base}/switch` }] }],
      PermissionRequest: [{ hooks: [{ ...http, url: `${base}/permission`, timeout: PERMISSION_TIMEOUT_S }] }],
    },
  });
};
