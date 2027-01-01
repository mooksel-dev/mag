// The little of the Model Context Protocol that mag's tools need: a session's harness posts one JSON-RPC message at a
// time and gets its answer in the response. mag keeps nothing between two calls.

export type Tool = {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** JSON schemas of what it takes, by name. */
  readonly input: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly required?: readonly string[];
  /** It only looks: it changes nothing. */
  readonly looks?: boolean;
  readonly deletes?: boolean;
  /** It changes something, and runs without asking: the person sees what it did and can take it back. */
  readonly free?: boolean;
  /** It may answer with all that a file says. */
  readonly long?: boolean;
};

export type Args = Readonly<Record<string, unknown>>;

export type ToolServer = {
  readonly instructions: string;
  readonly tools: readonly Tool[];
  /** What the tool did or found, as text; throws with why it could not. */
  call(name: string, args: Args): Promise<string>;
  /** Hears of a call that came to nothing, also for its arguments; what there is to add to the reason, "" for nothing. */
  refused(name: string, args: Args): string;
};

const PROTOCOL = "2025-06-18";
const NO_METHOD = -32601;
const BAD_REQUEST = -32600;

type Message = {
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: { readonly protocolVersion?: string; readonly name?: string; readonly arguments?: Args };
};

const describe = (tool: Tool): unknown => ({
  name: tool.name,
  title: tool.title,
  description: tool.description,
  inputSchema: { type: "object", properties: tool.input, required: tool.required ?? [], additionalProperties: false },
  annotations: { readOnlyHint: tool.looks === true, destructiveHint: tool.deletes === true, openWorldHint: false },
  // The harness hides most tools behind a search. One the session uses all the time is there from the start.
  ...((tool.free || tool.long) && { _meta: { ...(tool.free && { "anthropic/alwaysLoad": true }), ...(tool.long && { "anthropic/maxResultSizeChars": ANSWER_MAX }) } }),
});

/** What is wrong with the arguments; "" when they fit. A model reads it and tries again. */
const misfit = (tool: Tool, args: Args): string => {
  const missing = (tool.required ?? []).find(name => args[name] === undefined);
  if (missing) return `"${missing}" is missing`;
  for (const [name, value] of Object.entries(args)) {
    const schema = tool.input[name];
    if (!schema) return `There is no "${name}": it takes ${Object.keys(tool.input).join(", ") || "nothing"}`;
    const choices = schema.enum as readonly unknown[] | undefined;
    if (choices && !choices.includes(value)) return `"${name}" is one of ${choices.map(c => JSON.stringify(c)).join(", ")}`;
    const type = Array.isArray(value) ? "array" : value === null ? "other" : typeof value;
    if (schema.type !== type) return `"${name}" has to be ${schema.type === "array" ? "an" : "a"} ${String(schema.type)}`;
    const items = (schema.items as { readonly type?: string } | undefined)?.type;
    if (Array.isArray(value) && items && value.some(v => typeof v !== items)) return `"${name}" has to be an array of ${items}s`;
  }
  return "";
};

/** The harness cuts the middle out of an error over 10,000 characters; the rest is for what it puts around it. */
const ERROR_MAX = 9_000;
/** An answer goes to the session whole up to so much, when the tool says so; a longer one the harness puts into a file. */
export const ANSWER_MAX = 100_000;

const say = (text: string, isError = false): unknown => ({ content: [{ type: "text", text }], isError });

const callTool = async (server: ToolServer, name: string, args: Args): Promise<unknown> => {
  const tool = server.tools.find(t => t.name === name);
  if (!tool) return say(`mag has no tool "${name}"`, true);
  const refuse = (why: string): unknown => {
    const text = [why, server.refused(name, args)].filter(Boolean).join("\n");
    // One that is too long for an error goes as a plain answer: its words say that nothing was done.
    return say(text, text.length <= ERROR_MAX);
  };
  const wrong = misfit(tool, args);
  if (wrong) return refuse(wrong);
  try {
    return say(await server.call(name, args));
  } catch (e) {
    return refuse((e as Error).message);
  }
};

const resultOf = (server: ToolServer, message: Message): Promise<unknown> | unknown => {
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: message.params?.protocolVersion ?? PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: "mag", version: "3" },
        instructions: server.instructions,
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools: server.tools.map(describe) };
    case "tools/call":
      return callTool(server, message.params?.name ?? "", message.params?.arguments ?? {});
    default:
      return undefined;
  }
};

/** The answer to a message; null for one that wants none (a notification). */
export const answerMcp = async (server: ToolServer, value: unknown): Promise<unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { jsonrpc: "2.0", id: null, error: { code: BAD_REQUEST, message: "expected one JSON-RPC message" } };
  }
  const message = value as Message;
  if (message.id === undefined || message.id === null) return null;
  const result = await resultOf(server, message);
  return result === undefined
    ? { jsonrpc: "2.0", id: message.id, error: { code: NO_METHOD, message: `no method ${message.method}` } }
    : { jsonrpc: "2.0", id: message.id, result };
};
