import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { checkHelper, helperOf, withoutKeys } from "./key-helper.ts";

const DIR = mkdtempSync(join(tmpdir(), "mag-helper-"));
after(() => rmSync(DIR, { recursive: true, force: true }));

const KEY = "shop-key-4f9a71c2";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJzaG9wIjoib3BlbiJ9.c2lnbmF0dXJl";

/** A folder with a node of its own, and a helper that asks `env` for node as a script with a shebang does. */
const withNode = (name: string, does: string) => {
  const bin = join(DIR, name);
  mkdirSync(bin);
  writeFileSync(join(bin, "node"), `#!/bin/sh\n${does}\n`);
  chmodSync(join(bin, "node"), 0o755);
  return bin;
};

test("a helper that fails is shown with its code, its complaint and the node it got, and never with a key", async () => {
  // An old node first in the PATH: it prints part of a key, then fails as one without fetch does, quoting a token.
  const old = withNode("old", `echo ${KEY}; echo "ReferenceError: fetch is not defined (Authorization: Bearer ${TOKEN} and key ${KEY})" >&2; exit 1`);
  const fresh = withNode("new", `echo ${KEY}`);
  const failed = await checkHelper("/usr/bin/env node refresh", DIR, { PATH: `${old}:${fresh}:/usr/bin:/bin` });
  assert.deepEqual(failed, {
    command: "/usr/bin/env node refresh",
    code: 1,
    stderr: "ReferenceError: fetch is not defined (Authorization: Bearer ••• and key •••)",
    empty: false,
    node: join(old, "node"),
  });
  assert.ok(!JSON.stringify(failed).includes(KEY) && !JSON.stringify(failed).includes("eyJ"));

  // With the folders in the terminal's order the same helper works, and nothing of the key comes back either.
  const works = await checkHelper("/usr/bin/env node refresh", DIR, { PATH: `${fresh}:${old}:/usr/bin:/bin` });
  assert.deepEqual(works, { command: "/usr/bin/env node refresh", code: 0, stderr: "", empty: false, node: join(fresh, "node") });
});

test("a helper that hangs, prints nothing or is not there says so", async () => {
  const env = { PATH: "/usr/bin:/bin" };
  assert.equal((await checkHelper("sleep 30", DIR, env, 300)).code, null);
  assert.equal((await checkHelper("true", DIR, env)).empty, true);
  const none = await checkHelper("no-such-helper key", DIR, env);
  assert.equal(none.code, 127);
  assert.match(none.stderr, /not found/);
});

test("what looks like a key is hidden whoever printed it", () => {
  assert.equal(withoutKeys("401 for sk-ant-api03-abcdefgh and 0123456789abcdef0123456789abcdef01"), "401 for ••• and •••");
  assert.equal(withoutKeys("at /usr/local/lib/node_modules/shop/refresh.js:12"), "at /usr/local/lib/node_modules/shop/refresh.js:12");
  assert.equal(withoutKeys("helper --token sk-live-12345678"), "helper --token •••");
});

test("the helper is the one Claude Code would take: the folder's settings before the person's", () => {
  const home = join(DIR, "home");
  const cwd = join(DIR, "shop");
  const settings = (dir: string, name: string, value: unknown) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), JSON.stringify(value));
  };
  const env = { HOME: home };
  assert.equal(helperOf(cwd, env, join(DIR, "managed")), "");
  settings(join(home, ".claude"), "settings.json", { apiKeyHelper: "mine key" });
  assert.equal(helperOf(cwd, env, join(DIR, "managed")), "mine key");
  settings(join(cwd, ".claude"), "settings.json", { apiKeyHelper: "shop key" });
  assert.equal(helperOf(cwd, env, join(DIR, "managed")), "shop key");
  settings(join(DIR, "other"), "settings.json", { apiKeyHelper: "other key" });
  assert.equal(helperOf(join(DIR, "elsewhere"), { ...env, CLAUDE_CONFIG_DIR: join(DIR, "other") }, join(DIR, "managed")), "other key");
});
