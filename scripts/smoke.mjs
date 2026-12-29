// Starts a packaged app and has a message answered in it, with a stand-in for claude: no model, no network, and folders of
// its own. What only shows once the app is packed and signed shows here: node-pty and its helper running from inside it,
// the hooks, the window.
//   node scripts/smoke.mjs [path to mag.app] [--screenshot file.png]
import { spawn } from "node:child_process";
import { createServer } from "node:net";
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
// Started as from the Dock, mag has to ask the shell for its environment. There are two claudes, each with a node beside
// it, and only an interactive shell finds the right ones first.
const zsh = join(home, "zsh");
const claude = (name, does) => {
  const dir = join(home, name);
  mkdirSync(dir);
  writeFileSync(join(dir, "claude"), `#!/bin/sh\n${does}\n`);
  chmodSync(join(dir, "claude"), 0o755);
  writeFileSync(join(dir, "node"), `#!/bin/sh\necho ${name}\n`);
  chmodSync(join(dir, "node"), 0o755);
  return dir;
};
// The person's Claude Code has a key helper, and it fails with a key in what it prints and in what it complains of.
const KEY = "shop-key-4f9a71c2";
mkdirSync(join(home, "claude-config"));
writeFileSync(join(home, "key-helper"), `echo ${KEY}; echo "refresh failed for ${KEY}: fetch is not defined" >&2; exit 7\n`);
writeFileSync(join(home, "claude-config/settings.json"), JSON.stringify({ apiKeyHelper: `sh '${join(home, "key-helper")}'` }));
mkdirSync(zsh);
writeFileSync(join(zsh, ".zprofile"), `export PATH='${claude("old", "echo An old claude; exit 1")}':"$PATH"\n`);
writeFileSync(join(zsh, ".zshrc"), `export PATH='${claude("new", `case "$1" in --version) echo "2.1.358 (Claude Code)"; exit;; auth) echo '{ "loggedIn": true }'; exit;; esac\nexec '${process.execPath}' '${standIn}' "$@"`)}':"$PATH"\n`);
const { SHLVL: _, MAG_CLAUDE: __, ...inherited } = process.env;

const child = spawn(program, ["--remote-debugging-port=0"], {
  env: {
    ...inherited,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    SHELL: "/bin/zsh",
    ZDOTDIR: zsh,
    MAG_BACKGROUND: "1",
    MAG_USER_DATA: join(home, "data"),
    // No workspace is named: mag asks for one, and the folder a person would pick is what this file says.
    MAG_CHOOSES: join(home, "chooses"),
    STAND_IN: home,
    CLAUDE_CONFIG_DIR: join(home, "claude-config"),
    // Nothing is opened in another app on the screen of whoever runs this: what would be is written down.
    MAG_OPENS: join(home, "opens"),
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

/** The window's page, or a frame of another origin in it, over Chromium's own debugging protocol. */
const connect = async (port, isIt = p => p.type === "page" && p.url.startsWith("file:")) => {
  const page = await until("the window", async () => {
    const pages = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json(), () => []);
    return pages.find(isIt);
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
  // The first screen asks for the folder. One with a repository in it is shown as the workspace it would become, with
  // that repository as a topic; one that is a workspace already opens as it is.
  mkdirSync(join(home, "work/shop-web/.git"), { recursive: true });
  writeFileSync(join(home, "chooses"), join(home, "work"));
  await until("the first screen", () => page.run(`document.querySelector('.empty-app .btn.primary') !== null`));
  await page.run(`document.querySelector('.empty-app .btn.primary').click()`);
  await until("the repository in the chosen folder", () => page.run(`document.querySelector('.first-pick')?.textContent === 'shop-web'`));
  if (existsSync(join(home, "work/.mag"))) throw new Error("A folder that was only looked at got a .mag");
  writeFileSync(join(home, "chooses"), root);
  await page.run(`[...document.querySelectorAll('.first-ways .link')].find(b => b.textContent === 'Choose another folder').click()`);
  await until("the sidebar", () => page.run(`document.querySelector('.side .ws')?.textContent === 'Shop'`));
  await page.run(`mag.invoke('session:start', 'payments', 'hello')`);
  await until("an answer", () => page.run(`mag.invoke('session:list').then((all) => all.some((s) => s.lastMessage === 'Answer to: hello'))`));
  if (!readFileSync(join(home, "context"), "utf8").includes("How the shop is paid.")) throw new Error("The session was not told about its topic");
  // The window says which claude that was, which node goes with it, and that there is another one.
  const here = await page.run(`mag.invoke('claude:here')`);
  const wanted = { path: join(home, "new/claude"), node: join(home, "new/node"), others: [join(home, "old/claude")], from: "interactive" };
  for (const [name, value] of Object.entries(wanted)) {
    if (JSON.stringify(here[name]) !== JSON.stringify(value)) throw new Error(`claude:here has ${name} ${JSON.stringify(here[name])}, not ${JSON.stringify(value)}`);
  }
  await until("the Claude Code button to say it", () => page.run(`document.querySelector('.claude-chip')?.textContent === '2 claudes in PATH'`));
  // A file dropped into the message box goes to the session by its own path, which the window has only from Electron.
  const dropped = join(home, "price list.zip");
  writeFileSync(dropped, "12345");
  await page.run(`mag.invoke('session:list').then(([s]) => document.querySelector('[data-session="' + s.id + '"]').click())`);
  const box = await until("the message box", () => page.run(`(() => { const r = document.querySelector('.composer')?.getBoundingClientRect(); return r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null; })()`));
  for (const type of ["dragEnter", "dragOver", "drop"]) await page.call("Input.dispatchDragEvent", { type, ...box, data: { items: [], files: [dropped], dragOperationsMask: 1 } });
  await until("the dropped file over the text", () => page.run(`document.querySelector('.composer .put-file')?.textContent === 'price list.zip5 B'`));
  await page.run(`document.querySelector('.composer .send:not(.stop)').click()`);
  await until("the file's path in the session", async () => (await page.run(`mag.invoke('session:list').then(([s]) => s.lastMessage)`)).includes(`@"${dropped}"`));
  // In the chat the file is its name, and a click opens it beside. mag does not show an archive: it names the app that
  // does, which only macOS knows, and that button opens the file there.
  await until("the file in the chat", () => page.run(`document.querySelector('.msg-user .put-file button') !== null`));
  await page.run(`document.querySelector('.msg-user .put-file button').click()`);
  const opener = await until("the viewer to name the app the file opens in", () => page.run(`document.querySelector('.viewer .head b')?.textContent === 'price list.zip' && document.querySelector('.viewer .head .btn')?.textContent`));
  if (!opener.startsWith("Open in ")) throw new Error(`The viewer's button says "${opener}"`);
  await page.run(`document.querySelector('.viewer .head .btn').click()`);
  await until("the file to go to its app", () => existsSync(join(home, "opens")) && readFileSync(join(home, "opens"), "utf8") === `open ${dropped}\n`);
  // A page Claude names opens beside as the page it is: served to a frame of its own, with what stands in its folder.
  mkdirSync(join(root, "site"));
  writeFileSync(join(root, "site/index.html"), "<!doctype html><title>no script</title><script src=\"site.js\"></script><h1>Shop</h1>");
  // The page tries to reach a server of its own, by a request and by WebRTC, which no content policy speaks of.
  let reached = 0;
  const outside = createServer((socket) => {
    reached++;
    socket.destroy();
  });
  await new Promise(done => outside.listen(0, "127.0.0.1", done));
  const there = `127.0.0.1:${outside.address().port}`;
  writeFileSync(join(root, "site/site.js"), `document.title = 'The shop page'; fetch('http://${there}/').catch(() => 0); const peer = new RTCPeerConnection({ iceServers: [{ urls: 'turn:${there}?transport=tcp', username: 'shop', credential: 'shop' }] }); peer.createDataChannel('x'); peer.createOffer().then(offer => peer.setLocalDescription(offer));`);
  writeFileSync(join(home, "script"), JSON.stringify([{ on: "PAGE", say: "The page is `site/index.html`." }]));
  await page.run(`mag.invoke('session:list').then(([s]) => mag.invoke('session:send', s.id, 'PAGE'))`);
  await until("the page's name in the answer", () => page.run(`document.querySelector('.msg-ai code.path')?.textContent === 'site/index.html'`));
  await page.run(`document.querySelector('.msg-ai code.path').click()`);
  await until("the page in the viewer", () => page.run(`document.querySelector('.viewer iframe.page')?.src.startsWith('mag-page://')`));
  const frame = await connect(port, p => p.url.startsWith("mag-page://"));
  await until("the page's own script to run in its frame", () => frame.run(`document.title === 'The shop page'`));
  // The page is a stranger to mag: it has no way to the window's calls.
  if ((await frame.run(`typeof window.mag + ' ' + origin`)) !== "undefined null") throw new Error("The page in the viewer is not kept apart from mag");
  // Unhindered, the page's WebRTC is at that server within a second.
  await new Promise(done => setTimeout(done, 3000));
  outside.close();
  if (reached > 0) throw new Error(`The page in the viewer reached a server outside, ${reached} times`);
  // A key helper that fails: the chat says why, without the key.
  await page.run(`mag.invoke('session:list').then(([s]) => (document.querySelector('[data-session="' + s.id + '"]').click(), mag.invoke('session:send', s.id, 'NOKEY')))`);
  const why = await until("the reason under the helper's error", () => page.run(`document.querySelector('.helper-why pre') && document.querySelector('.helper-why').textContent`));
  if (!why.includes("ended with code 7") || !why.includes("fetch is not defined") || !why.includes(join(home, "new/node"))) throw new Error(`The helper's failure is not explained: ${why}`);
  const seen = `${await page.run("document.documentElement.outerHTML")}${said}`;
  if (seen.includes(KEY)) throw new Error("The key the helper printed is in the window or in what mag wrote");
  if (shot) {
    await page.run(`document.querySelector('.claude-chip').click()`);
    await new Promise(done => setTimeout(done, 1500));
    writeFileSync(shot, Buffer.from((await page.call("Page.captureScreenshot")).data, "base64"));
  }
  console.log(`${app}: starts, asks for the workspace, runs a session, shows its answer, takes a dropped file and opens it, shows a page, shows its claude and why a key helper fails`);
} finally {
  const gone = new Promise(done => (child.exitCode === null && child.signalCode === null ? child.once("exit", done) : done()));
  child.kill();
  await Promise.race([gone, new Promise(done => setTimeout(done, 5000))]);
  child.kill("SIGKILL");
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
