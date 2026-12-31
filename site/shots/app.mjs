// Opens mag on the made-up workspace, in a window nobody sees, and steers it over Chrome's debugging protocol.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { seed } from "./seed.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const sleep = ms => new Promise(done => setTimeout(done, ms));

export const openMag = async ({ app, home, port = 9377, width = 1440, height = 900 }) => {
  const { root, config, data } = seed(home);
  mkdirSync(join(home, "zsh"), { recursive: true });
  // Of this computer's environment only what a program needs: nothing of its owner gets into a picture.
  const env = {
    HOME: process.env.HOME,
    USER: process.env.USER,
    TMPDIR: process.env.TMPDIR,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    SHELL: "/bin/zsh",
    LANG: "en_GB.UTF-8",
    SHLVL: "1",
    ZDOTDIR: join(home, "zsh"),
    MAG_USER_DATA: data,
    MAG_WORKSPACE: root,
    MAG_CLAUDE: join(here, "claude"),
    MAG_BACKGROUND: "1",
    MAG_SHOTS_NODE: process.execPath,
    CLAUDE_CONFIG_DIR: config,
    MAG_OPENS: join(home, "opens"),
  };
  const child = spawn(app, [`--remote-debugging-port=${port}`, "--force-color-profile=srgb", "--lang=en-GB"], { env, stdio: "ignore" });
  process.on("exit", () => child.kill());
  const target = async () => {
    for (let i = 0; i < 100; i++) {
      const list = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json(), () => []);
      const page = list.find(t => t.type === "page" && t.url.includes("renderer"));
      if (page) return page;
      await sleep(200);
    }
    throw new Error("mag did not open");
  };
  const socket = new WebSocket((await target()).webSocketDebuggerUrl);
  await new Promise(done => socket.addEventListener("open", done, { once: true }));
  let count = 0;
  let wide = width;
  const waiting = new Map();
  socket.addEventListener("message", ({ data: text }) => {
    const { id, result, error } = JSON.parse(text);
    const done = waiting.get(id);
    waiting.delete(id);
    if (error) done?.fail(new Error(error.message));
    else done?.ok(result);
  });
  const call = (method, params = {}) =>
    new Promise((ok, fail) => {
      const id = ++count;
      waiting.set(id, { ok, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });
  /** Runs a function in the window; what it is given has to be JSON. */
  const run = async (fn, ...args) => {
    const { result, exceptionDetails } = await call("Runtime.evaluate", {
      expression: `(${fn})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = async (fn, ...args) => {
    for (let i = 0; i < 60; i++) {
      if (await run(fn, ...args)) return;
      await sleep(200);
    }
    throw new Error(`never came true: ${fn}`);
  };
  await call("Emulation.setFocusEmulationEnabled", { enabled: true });
  await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await until(() => document.querySelector("[role=\"treeitem\"]") !== null);
  return {
    run,
    until,
    call,
    invoke(channel, ...args) {
      return run((c, a) => globalThis.mag.invoke(c, ...a), channel, args);
    },
    async size(w, h) {
      wide = w;
      await call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: false });
    },
    width() {
      return wide;
    },
    async picture(clip) {
      return Buffer.from((await call("Page.captureScreenshot", { format: "webp", quality: 86, ...(clip && { clip: { ...clip, scale: 1 } }) })).data, "base64");
    },
    async close() {
      socket.close();
      child.kill();
      await new Promise(done => child.once("exit", done));
    },
  };
};
