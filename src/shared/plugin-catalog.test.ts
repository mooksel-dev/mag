import assert from "node:assert/strict";
import { test } from "node:test";
import { findInCatalog, parseCatalogEntries, parseHints } from "./plugin-catalog.ts";

const official = (name: string, description: string, installCount: number) => ({
  pluginId: `${name}@claude-plugins-official`,
  name,
  description,
  marketplaceName: "claude-plugins-official",
  source: `./plugins/${name}`,
  installCount,
});
const listed = (name: string, description: string, url: string, path?: string) => ({
  pluginId: `${name}@anthropic-plugin-directory`,
  name,
  description,
  marketplaceName: "anthropic-plugin-directory",
  source: { source: "url", url, path },
});

const RAW = {
  available: [
    official("superpowers", "Skills", 900),
    official("linear", "Linear issue tracking", 50),
    official("slack", "Slack messages, linear threads", 100),
    { pluginId: "deploys@company", name: "deploys", marketplaceName: "company", source: { source: "github", repo: "company/tools" } },
    listed("linear", "A copy of the official one", "https://github.com/anthropics/claude-plugins-official", "plugins/linear"),
    listed("linear-pro", "Another take", "https://github.com/someone/linear-pro.git"),
    { name: "no id" },
  ],
};
const HINTS = parseHints({
  catalog: { plugins: { "linear@claude-plugins-official": { components: { mcpServers: ["linear"] }, marketplace_entry: { description: "Linear" } }, "slack@claude-plugins-official": { components: { mcpServers: ["slack"] } }, "superpowers@claude-plugins-official": { components: { mcpServers: [] } } } },
});
const SERVICES = HINTS.services;
const names = (list: readonly { readonly name: string }[]) => list.map(e => e.name);

test("browsing shows what connects a service, the most installed first; all shows every plugin but the directory’s", () => {
  const entries = parseCatalogEntries(RAW, SERVICES);
  assert.deepEqual(names(findInCatalog(entries, { text: "", all: false, limit: 9 }).entries), ["slack", "linear", "deploys"]);
  const all = findInCatalog(entries, { text: "", all: true, limit: 2 });
  assert.deepEqual([names(all.entries), all.more, all.others.length], [["superpowers", "slack"], 2, 0]);
  // The harness's hint is gone: everything is shown rather than nothing.
  assert.equal(findInCatalog(parseCatalogEntries(RAW, new Set()), { text: "", all: false, limit: 9 }).entries.length, 4);
});

test("a search looks through everything: the closest name first, the directory apart and without copies", () => {
  const found = findInCatalog(parseCatalogEntries(RAW, SERVICES), { text: " Linear", all: false, limit: 9 });
  assert.deepEqual([names(found.entries), names(found.others)], [["linear", "slack"], ["linear-pro"]]);
  assert.deepEqual(names(findInCatalog(parseCatalogEntries(RAW, SERVICES), { text: "superpowers", all: false, limit: 9 }).entries), ["superpowers"]);
});

test("every entry says where its code is", () => {
  const code = Object.fromEntries(parseCatalogEntries(RAW, SERVICES).map(e => [e.id, e.code]));
  assert.equal(code["linear@claude-plugins-official"], "https://github.com/anthropics/claude-plugins-official/tree/main/plugins/linear");
  assert.equal(code["linear-pro@anthropic-plugin-directory"], "https://github.com/someone/linear-pro");
  assert.equal(code["deploys@company"], "https://github.com/company/tools");
  assert.deepEqual(parseCatalogEntries(null, SERVICES), []);
  assert.equal(HINTS.descriptions.get("linear@claude-plugins-official"), "Linear");
  assert.equal(parseHints("something else").services.size, 0);
});
