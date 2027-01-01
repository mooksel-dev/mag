// Opens mag on the made-up workspace, in a window nobody sees, and steers it over Chrome's debugging protocol.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { seed } from "./seed.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const sleep = ms => new Promise(done => setTimeout(done, ms));

export const openMag = async ({ app, home, width = 1440, height = 900 }) => {
  const { root, config, data } = seed(home);
  mkdirSync(join(home, "zsh"), { recursive: true });
  // Of this computer's environment only what a program needs: nothing of its owner gets into a picture.
  const env = {
    HOME: home,
    USER: "shop",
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
  const electron = app ?? (await import("electron")).default;
  const args = app ? [] : [join(here, "../..")];
  const child = spawn(electron, [...args, "--remote-debugging-port=0", "--force-color-profile=srgb", "--lang=en-GB"], { env, stdio: "ignore" });
  const stopped = new Promise(done => child.once("close", done));
  const stop = () => child.kill();
  process.once("exit", stop);
  const close = async () => {
    process.off("exit", stop);
    if (child.exitCode === null && child.signalCode === null) stop();
    await stopped;
  };
  let failed;
  child.once("error", (error) => {
    failed = error;
  });
  // Only steer the new window. A fixed port might lead to another copy of mag.
  const activePort = join(data, "DevToolsActivePort");
  const target = async () => {
    for (let i = 0; i < 150; i++) {
      if (failed) throw failed;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("mag quit before the window opened");
      if (existsSync(activePort)) {
        const port = readFileSync(activePort, "utf8").split("\n")[0];
        const list = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json(), () => []);
        const page = list.find(t => t.type === "page" && t.url.includes("renderer"));
        if (page) return page;
      }
      await sleep(200);
    }
    throw new Error("mag did not open");
  };
  try {
    const page = await target();
    return await connect(page.webSocketDebuggerUrl, width, height, close);
  } catch (error) {
    await close();
    throw error;
  }
};

const connect = async (url, width, height, close) => {
  const socket = new WebSocket(url);
  await new Promise((done, fail) => {
    socket.addEventListener("open", done, { once: true });
    socket.addEventListener("error", () => fail(new Error("Cannot connect to mag")), { once: true });
  });
  let count = 0;
  const waiting = new Map();
  socket.addEventListener("close", () => {
    for (const { fail } of waiting.values()) fail(new Error("mag closed before it answered"));
    waiting.clear();
  });
  socket.addEventListener("message", ({ data: text }) => {
    const { id, result, error } = JSON.parse(text);
    const done = waiting.get(id);
    waiting.delete(id);
    if (error) done?.fail(new Error(error.message));
    else done?.ok(result);
  });
  const call = (method, params = {}) =>
    new Promise((ok, fail) => {
      if (socket.readyState !== WebSocket.OPEN) return fail(new Error("mag is no longer open"));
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
    for (let i = 0; i < 150; i++) {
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
    async close() {
      socket.close();
      await close();
    },
    invoke(channel, ...args) {
      return run((c, a) => globalThis.mag.invoke(c, ...a), channel, args);
    },
    async size(w, h, deviceScaleFactor = 2) {
      await call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor, mobile: false });
    },
    async picture(clip) {
      return Buffer.from((await call("Page.captureScreenshot", { format: "webp", quality: 86, ...(clip && { clip: { ...clip, scale: 1 } }) })).data, "base64");
    },
  };
};
