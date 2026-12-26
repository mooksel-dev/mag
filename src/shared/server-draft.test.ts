import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldsOf, fillIn, isBlankValue, readDrafts, targetOf } from "./server-draft.ts";

test("an address is a remote server named after its host", () => {
  assert.deepEqual(readDrafts(" https://mcp.linear.app/mcp "), [{ name: "linear", config: { type: "http", url: "https://mcp.linear.app/mcp" } }]);
  assert.equal(readDrafts("https://mcp.asana.com/sse")[0]?.config.type, "sse");
  assert.equal(readDrafts("http://localhost:3845/mcp")[0]?.name, "local");
});

test("a claude mcp add line from a guide", () => {
  assert.deepEqual(readDrafts("claude mcp add --transport http corridor https://app.corridor.dev/api/mcp --header \"Authorization: Bearer YOUR_KEY\" -s project"), [
    { name: "corridor", config: { type: "http", url: "https://app.corridor.dev/api/mcp", headers: { Authorization: "Bearer YOUR_KEY" } } },
  ]);
  assert.deepEqual(readDrafts("$ claude mcp add my-server -e API_KEY=a=b REGION=eu \\\n  -- npx -y some-server --flag -s x"), [
    { name: "my-server", config: { type: "stdio", command: "npx", args: ["-y", "some-server", "--flag", "-s", "x"], env: { API_KEY: "a=b", REGION: "eu" } } },
  ]);
  assert.deepEqual(readDrafts("claude mcp add files npx -y files-mcp -e x")[0]?.config, { type: "stdio", command: "npx", args: ["-y", "files-mcp", "-e", "x"] });
  assert.deepEqual(readDrafts("claude mcp add --client-id abc --callback-port 8080 -t http own https://x.dev/mcp")[0]?.config, {
    type: "http",
    url: "https://x.dev/mcp",
    oauth: { clientId: "abc", callbackPort: 8080 },
  });
  assert.deepEqual(readDrafts(`claude mcp add-json weather '{"type":"http","url":"https://api.weather.com/mcp"}'`), [
    { name: "weather", config: { type: "http", url: "https://api.weather.com/mcp" } },
  ]);
});

test("the JSON of a guide: a whole file, a bare block, one server", () => {
  const block = "\"github\": { \"command\": \"docker\", \"args\": [\"run\", \"-i\"], \"env\": { \"TOKEN\": \"<token>\" } }";
  const github = { name: "github", config: { type: "stdio", command: "docker", args: ["run", "-i"], env: { TOKEN: "<token>" } } };
  assert.deepEqual(readDrafts(`{ "mcpServers": { ${block}, "x": { "url": "https://x.dev/sse" } } }`), [github, { name: "x", config: { type: "sse", url: "https://x.dev/sse" } }]);
  assert.deepEqual(readDrafts(`${block},`), [github]);
  assert.equal(readDrafts("{ \"command\": \"npx\", \"args\": [\"-y\", \"@acme/notes-mcp\"] }")[0]?.name, "notes");
  assert.deepEqual(readDrafts("{ \"mcpServers\": "), []);
});

test("a command is a local server named after its package", () => {
  const name = (line: string) => readDrafts(line)[0]?.name;
  assert.deepEqual(["npx @playwright/mcp@latest", "uvx mcp-server-git --repository .", "npx -y chrome-devtools-mcp@1.2.0", "/usr/local/bin/notes serve"].map(name), [
    "playwright",
    "git",
    "chrome-devtools",
    "notes",
  ]);
});

test("words to search for are no server", () => {
  for (const text of ["", "linear", "issue tracker", "node", "https", "claude mcp", "claude mcp add x"]) assert.deepEqual(readDrafts(text), [], text);
});

test("what a guide leaves to fill in", () => {
  for (const value of ["YOUR_API_KEY", "Bearer YOUR-TOKEN", "your key", "<token>", "${input:key}", "Bearer ", "", "xxxx", "sk-..."]) assert.equal(isBlankValue(value), true, value);
  for (const value of ["eu", "Bearer sk-1a2b", "yourself-is-fine9"]) assert.equal(isBlankValue(value), false, value);
});

test("a server in one line", () => {
  assert.equal(targetOf({ type: "stdio", command: "npx", args: ["-y", "a b"] }), "npx -y \"a b\"");
});

test("what is filled in goes where the guide left it open", () => {
  const local = readDrafts("claude mcp add x -e API_KEY=YOUR_KEY -e REGION=eu -e EXTRA=<optional> -- npx x --token YOUR_TOKEN")[0]!.config;
  assert.deepEqual(fieldsOf(local).map(f => [f.id, f.value, f.hint, f.secret, f.required]), [
    ["env:API_KEY", "", "YOUR_KEY", true, false],
    ["env:REGION", "eu", "", false, false],
    ["env:EXTRA", "", "<optional>", false, false],
    ["arg:2", "", "YOUR_TOKEN", true, true],
  ]);
  assert.deepEqual(fillIn(local, { "env:API_KEY": " k1 ", "arg:2": "t1" }), {
    type: "stdio",
    command: "npx",
    args: ["x", "--token", "t1"],
    env: { API_KEY: "k1", REGION: "eu" },
  });
  const remote = readDrafts("claude mcp add -t http x https://x.dev/mcp -H \"Authorization: Bearer YOUR_KEY\"")[0]!.config;
  assert.deepEqual(fillIn(remote, { "header:Authorization": "k1" }), { type: "http", url: "https://x.dev/mcp", headers: { Authorization: "Bearer k1" } });
  assert.deepEqual(fillIn(remote, { "header:Authorization": "Token k1" }), { type: "http", url: "https://x.dev/mcp", headers: { Authorization: "Token k1" } });
  // An address alone: a key only when one is given, else the sign-in.
  const bare = readDrafts("https://mcp.linear.app/mcp")[0]!.config;
  assert.deepEqual(fieldsOf(bare).map(f => [f.label, f.required]), [["Key", false]]);
  assert.deepEqual(fillIn(bare, {}), bare);
  assert.deepEqual(fillIn(bare, { "header:Authorization": "k1" }), { ...bare, headers: { Authorization: "Bearer k1" } });
});
