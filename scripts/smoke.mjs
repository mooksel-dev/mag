// Starts a packaged app and has a message answered in it, with a stand-in for claude: no model, no network, and folders of
// its own. What only shows once the app is packed and signed shows here: node-pty and its helper running from inside it,
// the hooks, the window.
//   node scripts/smoke.mjs [path to mag.app] [--screenshot file.png]
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// An app for Intel on Apple silicon is translated at its first start, which takes most of a minute.
const WAIT_MS = 120_000;
const args = process.argv.slice(2);
const shotAt = args.indexOf("--screenshot");
const shot = shotAt < 0 ? null : resolve(args.splice(shotAt, 2)[1]);
const app = resolve(args[0] ?? `dist/mac-${process.arch}/mag.app`);
const program = join(app, "Contents/MacOS/mag");
if (!existsSync(program)) throw new Error(`No app at ${app}: build one with pnpm run app`);

const home = mkdtempSync(join(tmpdir(), "mag-smoke-"));
const root = join(home, "shop");
mkdirSync(join(root, ".mag/topics/payments"), { recursive: true });
writeFileSync(join(root, ".mag/topics/context.md"), "---\ntitle: Shop\n---\nA small shop.\n");
writeFileSync(join(root, ".mag/topics/payments/context.md"), "---\ntitle: Payments\n---\nHow the shop is paid.\n");
const standIn = fileURLToPath(new URL("../src/main/stand-in/claude.mjs", import.meta.url));
// Started as from the Dock, mag has to ask the shell for its environment. There are two claudes, and only an interactive
// shell finds the right one first.
const zsh = join(home, "zsh");
const claude = (name, does) => {
  const dir = join(home, name);
  mkdirSync(dir);
  writeFileSync(join(dir, "claude"), `#!/bin/sh\n${does}\n`);
  chmodSync(join(dir, "claude"), 0o755);
  return dir;
};
mkdirSync(zsh);
writeFileSync(join(zsh, ".zprofile"), `export PATH='${claude("old", "echo An old claude; exit 1")}':"$PATH"\n`);
writeFileSync(join(zsh, ".zshrc"), `export PATH='${claude("new", `exec '${process.execPath}' '${standIn}' "$@"`)}':"$PATH"\n`);
const { SHLVL: _, MAG_CLAUDE: __, ...inherited } = process.env;

const child = spawn(program, ["--remote-debugging-port=0"], {
  env: {
    ...inherited,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    SHELL: "/bin/zsh",
    ZDOTDIR: zsh,
    MAG_BACKGROUND: "1",
    MAG_USER_DATA: join(home, "data"),
    MAG_WORKSPACE: root,
    STAND_IN: home,
    CLAUDE_CONFIG_DIR: join(home, "claude-config"),
  },
  stdio: ["ignore", "inherit", "pipe"],
});
let said = "";
child.stderr.on("data", (data) => {
  said += data;
});

const until = async (what, look) => {
  const end = Date.now() + WAIT_MS;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`mag ended (${child.exitCode ?? child.signalCode}) before ${what}\n${said}`);
    if (Date.now() > end) throw new Error(`Waited in vain for ${what}\n${said}`);
    await new Promise(done => setTimeout(done, 200));
  }
};

/** The window's page, over Chromium's own debugging protocol. */
const connect = async (port) => {
  const page = await until("the window", async () => {
    const pages = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json(), () => []);
    return pages.find(p => p.type === "page" && p.url.startsWith("file:"));
  });
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, failed) => {
    socket.onopen = done;
    socket.onerror = failed;
  });
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const answer = JSON.parse(data);
    waiting.get(answer.id)?.(answer);
  };
  let last = 0;
  const call = (method, params = {}) =>
    new Promise((done, failed) => {
      const id = ++last;
      waiting.set(id, answer => (answer.error ? failed(new Error(answer.error.message)) : done(answer.result)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  return {
    call,
    async run(code) {
      const { result, exceptionDetails } = await call("Runtime.evaluate", { expression: `(async () => (${code}))()`, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
  };
};

try {
  const port = await until("the app to start", () => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(said)?.[1]);
  const page = await connect(port);
  await until("the sidebar", () => page.run(`document.querySelector('.side .ws')?.textContent === 'Shop'`));
  await page.run(`mag.invoke('session:start', 'payments', 'hello')`);
  await until("an answer", () => page.run(`mag.invoke('session:list').then((all) => all.some((s) => s.lastMessage === 'Answer to: hello'))`));
  if (!readFileSync(join(home, "context"), "utf8").includes("How the shop is paid.")) throw new Error("The session was not told about its topic");
  if (shot) {
    await page.run(`document.querySelector('[data-topic="payments"]').click()`);
    await new Promise(done => setTimeout(done, 1500));
    writeFileSync(shot, Buffer.from((await page.call("Page.captureScreenshot")).data, "base64"));
  }
  console.log(`${app}: starts, runs a session and shows its answer`);
} finally {
  const gone = new Promise(done => (child.exitCode === null && child.signalCode === null ? child.once("exit", done) : done()));
  child.kill();
  await Promise.race([gone, new Promise(done => setTimeout(done, 5000))]);
  child.kill("SIGKILL");
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
