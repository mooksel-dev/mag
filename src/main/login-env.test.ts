import assert from "node:assert/strict";
import { test } from "node:test";
import { loginEnv } from "./login-env.ts";

const says = (env: Readonly<Record<string, string>>) => async () =>
  `Welcome!\n__MAG_ENV_START__${Object.entries(env).map(([k, v]) => `${k}=${v}\0`).join("")}__MAG_ENV_END__`;

test("an app opened from Finder gets the path and what the person's shell sets; what it has already stays", async () => {
  const env = await loginEnv(
    { PATH: "/usr/bin:/bin", LANG: "uk_UA.UTF-8" },
    "/bin/zsh",
    says({ PATH: "/opt/homebrew/bin:/usr/bin", ANTHROPIC_BASE_URL: "https://gateway", LANG: "C", PWD: "/", NOTE: "two\nlines=here" }),
  );
  assert.deepEqual(env, { ANTHROPIC_BASE_URL: "https://gateway", NOTE: "two\nlines=here", PATH: "/opt/homebrew/bin:/usr/bin:/bin" });
});

test("a shell that says nothing in time changes nothing", async () => {
  assert.equal(await loginEnv({ PATH: "/bin" }, "/bin/zsh", async () => Promise.reject(new Error("timeout"))), null);
  assert.equal(await loginEnv({ PATH: "/bin" }, "/bin/zsh", async () => "no markers"), null);
});

test("a real shell answers", async () => {
  const env = await loginEnv({ PATH: "/mine" }, "/bin/sh");
  assert.ok(env?.PATH?.includes("/mine") && env.PATH.includes("/bin"), JSON.stringify(env?.PATH));
});
