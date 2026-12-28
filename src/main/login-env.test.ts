import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { findClaude } from "./find-claude.ts";
import { loginEnv } from "./login-env.ts";
import { commandOf, othersOf, placeOf } from "./login-shell.ts";

const HOMES = mkdtempSync(join(tmpdir(), "mag-homes-"));
after(() => rmSync(HOMES, { recursive: true, force: true }));

const says = (env: Readonly<Record<string, string>>) => async () =>
  `Welcome!\n__MAG_ENV_START__${Object.entries(env).map(([k, v]) => `${k}=${v}\0`).join("")}__MAG_ENV_END__`;

test("an app opened from Finder gets the path and what the person's shell sets; what it has already stays", async () => {
  const env = await loginEnv(
    { PATH: "/usr/bin:/bin", LANG: "uk_UA.UTF-8" },
    says({ PATH: "/opt/homebrew/bin:/usr/bin", ANTHROPIC_BASE_URL: "https://gateway", LANG: "C", PWD: "/", NOTE: "two\nlines=here" }),
  );
  assert.deepEqual(env, { env: { ANTHROPIC_BASE_URL: "https://gateway", NOTE: "two\nlines=here", PATH: "/opt/homebrew/bin:/usr/bin:/bin" }, way: "interactive" });
});

test("a shell that says nothing in time changes nothing", async () => {
  assert.equal(await loginEnv({ PATH: "/bin" }, async () => Promise.reject(new Error("timeout"))), null);
  assert.equal(await loginEnv({ PATH: "/bin" }, async () => "no markers"), null);
});

test("a real shell answers", async () => {
  const env = (await loginEnv({ HOME: mkdtempSync(join(HOMES, "home-")), PATH: "/mine", SHELL: "/bin/sh" }))?.env;
  assert.ok(env?.PATH?.includes("/mine") && env.PATH.includes("/bin"), JSON.stringify(env?.PATH));
});

/** A home with two claudes: a login shell finds the old one first, and an interactive one the new one. */
const homeWith = (interactive: string) => {
  const home = mkdtempSync(join(HOMES, "home-"));
  const claude = (name: string, version: string): string => {
    const dir = join(home, name);
    mkdirSync(dir);
    // And a node beside each: what a script that claude starts runs on, a key helper among them.
    for (const program of ["claude", "node"]) {
      writeFileSync(join(dir, program), `#!/bin/sh\necho "${version} (Claude Code)"\n`);
      chmodSync(join(dir, program), 0o755);
    }
    return dir;
  };
  const login = `export PATH="${claude("old", "2.1.100")}:$PATH" SHOP=open\n`;
  const rc = `echo Welcome\nexport PATH="${claude("new", "2.1.358")}:$PATH"\n${interactive}\n`;
  writeFileSync(join(home, ".zprofile"), login);
  writeFileSync(join(home, ".zshrc"), rc);
  writeFileSync(join(home, ".bash_profile"), `${login}case $- in *i*) . ~/.bashrc;; esac\n`);
  writeFileSync(join(home, ".bashrc"), rc);
  return home;
};

/** The claude mag would run in that home, and how it came by its environment. */
const versionFound = async (shell: string, interactive: string, timeoutMs?: number) => {
  const system = { HOME: homeWith(interactive), SHELL: shell, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  const theirs = await loginEnv(system, undefined, timeoutMs);
  assert.equal(theirs?.env.SHOP, "open");
  const env = { ...system, ...theirs?.env };
  const { version } = await findClaude("claude", env);
  // The node is the one beside that claude, and the other installation is seen.
  const side = version === "2.1.358" ? "new" : "old";
  assert.equal(placeOf("claude", env.PATH), join(system.HOME, side, "claude"));
  assert.equal(placeOf("node", env.PATH), join(system.HOME, side, "node"));
  assert.deepEqual(othersOf("claude", env.PATH), [join(system.HOME, side === "new" ? "old" : "new", "claude")].filter(() => theirs?.way === "interactive"));
  return `${version} ${theirs?.way}`;
};

for (const shell of ["/bin/zsh", "/bin/bash"]) {
  test(`${shell}: the claude of the person's terminal is run, not an older one that a login shell finds first`, async () => {
    assert.equal(await versionFound(shell, ""), "2.1.358 interactive");
  });

  test(`${shell}: a startup file that hangs, asks or ends the shell leaves what a login shell has`, async () => {
    const began = Date.now();
    assert.equal(await versionFound(shell, "trap '' TERM; sleep 60", 1500), "2.1.100 login");
    assert.ok(Date.now() - began < 15_000);
    assert.equal(await versionFound(shell, "read answer </dev/tty; read answer; exit 3"), "2.1.100 login");
  });
}

test("a program the PATH does not have is left to the login shell, which may have it by now", async () => {
  const env = { HOME: homeWith(""), SHELL: "/bin/zsh", PATH: "/usr/bin:/bin" };
  assert.deepEqual(commandOf(["claude", "it's"], env), { file: "/bin/zsh", args: ["-l", "-c", "exec 'claude' 'it'\\''s'"] });
  assert.equal((await findClaude("claude", env)).version, "2.1.100");
  assert.deepEqual(commandOf(["claude", "it's"], { ...env, PATH: `/none:${env.HOME}/new` }), { file: join(env.HOME, "new", "claude"), args: ["it's"] });
});
