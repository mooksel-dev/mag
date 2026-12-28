import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Connectors } from "../shared/connectors.ts";
import { createConnectors, failureOf, jsonIn, pageIn } from "./connectors.ts";
import { fixSpawnHelper } from "./sessions.ts";

// As the app does when it starts: these tests may run before it ever has.
fixSpawnHelper();
// The harness's own files are read from here, not from the home of whoever runs the tests.
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "mag-claude-"));

/** Stands in for the harness: it answers as `claude` does, and keeps what was added in a file of its own. */
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs')
const file = __dirname + '/state.json'
const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { plugins: {}, servers: {}, signed: [], ran: [] }
const args = process.argv.slice(2)
const input = args.at(-1) === '-' || args.includes('--values-stdin') ? fs.readFileSync(0, 'utf8') : ''
// Several of these run at once: none may read a file another one is half way through writing.
const save = () => { fs.writeFileSync(file + '.' + process.pid, JSON.stringify(state)); fs.renameSync(file + '.' + process.pid, file) }
if (args[1] !== 'list') { state.ran.push(input ? [...args, input] : args); save() }
const say = (text) => process.stdout.write(text + '\\n')
const result = (command, ok, message) => { say(JSON.stringify({ command, outcome: ok ? 'ok' : 'failed', message })); process.exitCode = ok ? 0 : 1 }
const [group, verb, id] = args
if (group === 'plugin' && verb === 'list') {
  say('hello from the profile')
  const installed = Object.entries(state.plugins).map(([id, enabled]) => ({ id, scope: 'user', enabled, mcpServerNamespace: id.split('@')[0], mcpServers: { main: { url: 'https://x' } }, hasUserConfig: id.startsWith('keyed') }))
  const one = (name) => ({ pluginId: name + '@claude-plugins-official', name, description: '', marketplaceName: 'claude-plugins-official', source: './plugins/' + name })
  say(JSON.stringify(args.includes('--available') ? { installed, available: [one('linear'), one('keyed')].filter((p) => !(p.pluginId in state.plugins)) } : installed, null, 2))
} else if (group === 'plugin' && verb === 'install') {
  if (id.startsWith('broken')) result('install', false, '✘ Failed to install plugin "broken": no such commit')
  else { state.plugins[id] = true; save(); result('install', true, 'done') }
} else if (group === 'plugin' && verb === 'uninstall') { delete state.plugins[id]; save(); result('uninstall', true, 'done') }
else if (group === 'plugin' && verb === 'disable') { state.plugins[id] = false; save(); result('disable', true, 'done') }
else if (group === 'plugin' && verb === 'configure') say(JSON.stringify({ schema: { token: { title: 'Token', sensitive: true } }, configured: [] }))
else if (verb === 'list') {
  say('Checking MCP server health…\\n')
  const line = (name, url) => say(name + ': ' + url + ' (HTTP) - ' + (state.signed.includes(name) ? '✔ Connected' : '! Needs authentication'))
  for (const [id, on] of Object.entries(state.plugins)) if (on) line('plugin:' + id.split('@')[0] + ':main', 'https://x')
  for (const [name, c] of Object.entries(state.servers)) line(name, c.url)
} else if (verb === 'add-json') {
  const name = args[4]
  if (state.servers[name]) { process.stderr.write('MCP server ' + name + ' already exists in user config\\n'); process.exitCode = 1 }
  else { state.servers[name] = JSON.parse(input); save(); say('Added') }
} else if (verb === 'remove') { delete state.servers[id]; save(); say('Removed') }
else if (verb === 'login') {
  if (!process.stdout.isTTY) { say('not an interactive terminal'); process.exit(1) }
  say('Opening https://auth.example/authorize?client_id=1&redirect_uri=http%3A%2F%2Flocalhost for ' + id)
  if (id === 'stuck') setInterval(() => {}, 1000)
  else if (id === 'refused') { say('✘ The server refused the sign-in'); process.exit(1) }
  else setTimeout(() => { state.signed.push(id); save(); say('Signed in') }, 150)
}
`;

const setUp = () => {
  const root = mkdtempSync(join(tmpdir(), "mag-connectors-"));
  const bin = join(root, "claude.cjs");
  writeFileSync(bin, FAKE);
  chmodSync(bin, 0o755);
  process.env.SHELL = "/bin/sh";
  const seen: Connectors[] = [];
  const env = () => Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const hub = createConnectors({
    bin() {
      return bin;
    },
    root,
    env,
    onChange(s) {
      return seen.push(s);
    },
    running() {
      return ["one", "two"];
    },
  });
  const file = join(root, "state.json");
  const ran = () => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { readonly ran: readonly (readonly string[])[] }).ran : []);
  const until = async (what: string, fn: () => boolean) => {
    for (let i = 0; i < 200 && !fn(); i++) await new Promise(done => setTimeout(done, 25));
    assert.ok(fn(), what);
  };
  const stateOf = (server: string) => hub.state().connections.flatMap(c => c.servers).find(s => s.name === server)?.state;
  return { hub, seen, ran, until, stateOf };
};

const LINEAR = "linear@claude-plugins-official";

test("adding a plugin installs it and goes straight on to its sign-in", async () => {
  const { hub, seen, until, stateOf } = setUp();
  assert.deepEqual((await hub.search({ text: "lin", all: false, limit: 5 })).entries.map(e => e.id), [LINEAR]);
  assert.equal(await hub.add(LINEAR), false);
  await until("the sign-in shows its page", () => hub.state().signIns[0]?.url.startsWith("https://auth.example/authorize") === true);
  await until("signed in", () => stateOf("plugin:linear:main") === "on" && !hub.state().checking);
  assert.deepEqual([hub.state().signIns, hub.state().busy, hub.state().failures], [[], [], {}]);
  assert.ok(seen.some(s => s.busy.includes(LINEAR)));
  // Open sessions load it once, and are asked no more.
  assert.deepEqual(hub.state().stale, ["one", "two"]);
  assert.deepEqual(hub.catchUp("one"), ["/reload-plugins --force", "/mcp reconnect all"]);
  assert.deepEqual([hub.catchUp("one"), hub.state().stale], [[], ["two"]]);
  hub.gone("two");
  assert.deepEqual(hub.state().stale, []);
  await hub.turn(LINEAR, false);
  assert.deepEqual(hub.state().connections.map(c => [c.on, c.servers.length]), [[false, 0]]);
  await hub.remove(LINEAR);
  assert.deepEqual(hub.state().connections, []);
});

test("a plugin installed before the catalog was read is offered again once it is removed", async () => {
  const { hub } = setUp();
  const offered = async () => (await hub.search({ text: "lin", all: false, limit: 5 })).entries.map(e => e.id);
  await hub.add(LINEAR);
  assert.deepEqual(await offered(), []);
  await hub.remove(LINEAR);
  assert.deepEqual(await offered(), [LINEAR]);
});

test("a plugin that wants a key says so before any sign-in; a failed install says why", async () => {
  const { hub } = setUp();
  assert.equal(await hub.add("keyed@claude-plugins-official"), true);
  assert.deepEqual(hub.state().signIns, []);
  assert.equal(await hub.add("broken@claude-plugins-official"), false);
  assert.deepEqual(hub.state().failures, { "broken@claude-plugins-official": "Failed to install plugin \"broken\": no such commit" });
});

test("a server of one’s own: its key goes in through stdin, not on the command line", async () => {
  const { hub, ran, until, stateOf } = setUp();
  const draft = { name: "crm", config: { type: "http", url: "https://crm.example/mcp", headers: { Authorization: "Bearer secret" } } } as const;
  assert.equal(await hub.addOwn(draft), true);
  assert.deepEqual(ran()[0], ["mcp", "add-json", "--scope", "user", "crm", "-", JSON.stringify(draft.config)]);
  await until("signed in", () => stateOf("crm") === "on");
  assert.equal(await hub.addOwn(draft), false);
  assert.deepEqual(hub.state().failures, { "new:crm": "MCP server crm already exists in user config" });
  await hub.remove("crm");
  assert.equal(stateOf("crm"), undefined);
});

test("a sign-in can be cancelled, and a refused one says why", async () => {
  const { hub, until } = setUp();
  hub.signIn("stuck");
  await until("open", () => hub.state().signIns[0]?.url !== "");
  hub.cancelSignIn("stuck");
  assert.deepEqual([hub.state().signIns, hub.state().failures], [[], {}]);
  hub.signIn("refused");
  await until("refused", () => hub.state().failures.refused === "The server refused the sign-in");
  await until("checked", () => !hub.state().checking);
  hub.dispose();
});

test("claude that is not there", async () => {
  const root = mkdtempSync(join(tmpdir(), "mag-connectors-"));
  const hub = createConnectors({
    bin() {
      return "no-such-claude";
    },
    root,
    env() {
      return { PATH: "/usr/bin:/bin" };
    },
    onChange() {
      return undefined;
    },
    running() {
      return [];
    },
  });
  await hub.refresh();
  assert.match(hub.state().error, /no-such-claude/);
  await assert.rejects(hub.search({ text: "", all: false, limit: 5 }), /no-such-claude/);
});

test("what the commands print", () => {
  assert.deepEqual(jsonIn("[profile] hi\n{\"a\":\n1}\n"), { a: 1 });
  assert.equal(jsonIn("nothing"), undefined);
  const ran = (out: string, code = 0, err = "") => failureOf({ code, out, err });
  assert.equal(ran("Runs: curl x\n{\"outcome\":\"failed\",\"message\":\"Not installed: needs a yes\"}", 1), "Not installed: needs a yes");
  assert.equal(ran("{\"outcome\":\"failed\",\"alreadyInGoalState\":true}", 1), "");
  assert.equal(ran("", 1, "a\n✘ b\n"), "b");
  assert.equal(pageIn("see https://x.dev or \x1b[4mhttps://x.dev/authorize?a=1\x1b[0m"), "https://x.dev/authorize?a=1");
});
