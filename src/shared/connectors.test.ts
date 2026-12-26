import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionsOf, parseOptions, parseServers, titleOf, type InstalledPlugin } from "./connectors.ts";

const LIST = `Checking MCP server health…

claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected
plugin:linear:linear: https://mcp.linear.app/mcp (HTTP) - ! Needs authentication
notes: npx -y notes - mcp - ✘ Failed to connect: spawn npx - ENOENT
team: https://team.example/mcp (HTTP) - ⏸ Pending approval (run \`claude\` here and approve when asked)
old: node old.js - ⊘ Disabled for this project (re-enable via /mcp)
local: node a.js - Not checked
hub: hub mcp - - Not checked (folder not trusted; run \`claude\` here)
later: not configured
Warning: missing environment variables: TFE_TOKEN
`;

test("the servers of claude mcp list, whatever is in their names and commands", () => {
  const { servers, notes } = parseServers(LIST);
  assert.deepEqual(servers.map(s => [s.name, s.state]), [
    ["claude.ai Gmail", "on"],
    ["plugin:linear:linear", "sign-in"],
    ["notes", "failed"],
    ["team", "asks"],
    ["old", "off"],
    ["local", "unchecked"],
    ["hub", "untrusted"],
    ["later", "blank"],
  ]);
  assert.equal(servers[1]?.target, "https://mcp.linear.app/mcp");
  assert.equal(servers.find(s => s.name === "hub")?.target, "hub mcp");
  assert.deepEqual([servers[2]?.target, servers[2]?.detail], ["npx -y notes - mcp", "Failed to connect: spawn npx - ENOENT"]);
  assert.deepEqual(notes, ["Warning: missing environment variables: TFE_TOKEN"]);
  assert.deepEqual(parseServers("No MCP servers configured. Use `claude mcp add` to add a server."), { servers: [], notes: [] });
});

const plugin = (id: string, more: Partial<InstalledPlugin> = {}): InstalledPlugin => ({ id, scope: "user", enabled: true, ...more });

test("a plugin and the servers it brings are one connection", () => {
  const plugins = [
    plugin("linear@claude-plugins-official", { mcpServers: { linear: { type: "http" } }, mcpServerNamespace: "linear" }),
    plugin("github@claude-plugins-official", {
      mcpServers: { github: { headers: { Authorization: "Bearer ${GITHUB_TOKEN}" }, args: ["${CLAUDE_PLUGIN_ROOT}/x", "${PORT:-80}"] } },
    }),
    plugin("superpowers@claude-plugins-official", { enabled: false }),
    plugin("rules@company", { scope: "managed" }),
    plugin("cc-plugin-privacy@builtin"),
  ];
  const list = connectionsOf(parseServers(LIST).servers, plugins, new Map([["github@claude-plugins-official", "Official GitHub server"]]));
  const of = (key: string) => list.find(c => c.key === key);
  assert.deepEqual(of("linear@claude-plugins-official")?.servers.map(s => [s.name, s.state]), [["plugin:linear:linear", "sign-in"]]);
  assert.equal(of("plugin:linear:linear"), undefined);
  // Its server is not in the list yet: known only from the plugin.
  assert.deepEqual(of("github@claude-plugins-official")?.servers.map(s => s.state), ["unchecked"]);
  assert.deepEqual([of("github@claude-plugins-official")?.title, of("github@claude-plugins-official")?.keys], ["GitHub", ["GITHUB_TOKEN"]]);
  assert.deepEqual([of("superpowers@claude-plugins-official")?.on, of("rules@company")?.removable], [false, false]);
  assert.deepEqual([of("claude.ai Gmail")?.title, of("claude.ai Gmail")?.origin, of("claude.ai Gmail")?.removable], ["Gmail", "claude.ai", false]);
  assert.deepEqual([of("notes")?.origin, of("notes")?.removable], ["own", true]);
  assert.equal(list.some(c => c.key.endsWith("@builtin")), false);
});

test("a name is written as its description spells it", () => {
  assert.equal(titleOf("github", "Official GitHub MCP server for repository management."), "GitHub");
  assert.equal(titleOf("render", "Deploy to Render."), "Render");
  assert.equal(titleOf("aws-serverless", "Build with AWS Serverless tools"), "AWS Serverless");
  assert.equal(titleOf("chrome-devtools-mcp", "Control a live browser"), "Chrome Devtools MCP");
  assert.equal(titleOf("notion", "a notion of time"), "Notion");
});

test("the options a plugin asks for", () => {
  const options = parseOptions({
    schema: { token: { type: "string", title: "API token", sensitive: true, required: true }, region: { type: "string", options: ["eu", "us"] } },
    inputs: { token: "never shown", region: "eu" },
    configured: ["region"],
  });
  assert.deepEqual(options.map(o => [o.key, o.title, o.secret, o.required, o.set, o.value, o.choices.length]), [
    ["token", "API token", true, true, false, "", 0],
    ["region", "region", false, false, true, "eu", 2],
  ]);
  assert.deepEqual(parseOptions(null), []);
});
