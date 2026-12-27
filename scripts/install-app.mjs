// Puts the newest main on this Mac in the place of the mag that is there, for whoever both uses mag and works on it:
// a change can be tried in their own work without a release. It is built and checked in a folder of its own, so it does
// not matter what is checked out here or who works in it. The new app takes its place once mag is quit, and opens.
//   node scripts/install-app.mjs [the folder it goes into; /Applications when left out]
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LOOK_MS = 500;
/** What an app opened from Finder has. With more, mag would take the terminal or the session this was run in for its own. */
const FROM_FINDER = ["HOME", "LOGNAME", "PATH", "SHELL", "SSH_AUTH_SOCK", "TMPDIR", "USER"];

const waits = process.argv[2] === "--when-quit";
const folder = resolve(process.argv[waits ? 3 : 2] ?? "/Applications");
const app = join(folder, "mag.app");
/** Beside the app, so that putting it in its place is one rename. */
const next = join(folder, ".mag-next.app");

const build = () => {
  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  git("fetch", "--quiet", "origin", "main");
  const commit = git("rev-parse", "--short", "origin/main");
  console.log(`mag as of ${git("log", "-1", "--format=%h %s", "origin/main")}`);

  const home = mkdtempSync(join(tmpdir(), "mag-install-"));
  const source = join(home, "mag");
  // Ctrl-C ends the step that runs; what was made is still cleared away.
  process.on("SIGINT", () => {});
  try {
    git("worktree", "add", "--quiet", "--detach", source, "origin/main");
    const pnpm = (...args) => execFileSync("pnpm", args, { cwd: source, stdio: "inherit" });
    pnpm("install", "--frozen-lockfile");
    // About mag shows it in brackets after the version. Only digits would be read as a number.
    pnpm("run", "app", `-c.buildVersion=main-${commit}`);
    pnpm("smoke");
    rmSync(next, { recursive: true, force: true });
    execFileSync("mv", [join(source, `dist/mac${process.arch === "arm64" ? "-arm64" : ""}/mag.app`), next]);
  } finally {
    rmSync(home, { recursive: true, force: true });
    git("worktree", "prune");
  }
};

/** -a: also when this was run in a session of that very mag. */
const isRunning = () => {
  try {
    execFileSync("pgrep", ["-a", "-f", `^${join(app, "Contents/MacOS/mag").replace(/[.+*?^$()[\]{}|\\]/g, "\\$&")}`]);
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
};

const putInPlace = () => {
  const mine = join(folder, `.mag-new-${process.pid}.app`);
  const old = join(folder, `.mag-old-${process.pid}.app`);
  // The command was run twice, and the other one was first.
  if (!existsSync(next)) return false;
  renameSync(next, mine);
  const replaces = existsSync(app);
  if (replaces) renameSync(app, old);
  try {
    renameSync(mine, app);
  } catch (error) {
    if (replaces) renameSync(old, app);
    rmSync(mine, { recursive: true, force: true });
    throw error;
  }
  rmSync(old, { recursive: true, force: true });
  return true;
};

const open = () => {
  const env = Object.fromEntries(FROM_FINDER.flatMap(name => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
  execFileSync("open", [app], { env });
};

/** The terminal it was started in may be gone by now, so what goes wrong is said in a window. */
const whenQuit = async () => {
  try {
    while (isRunning()) await new Promise(done => setTimeout(done, LOOK_MS));
    if (putInPlace()) open();
  } catch (error) {
    const words = `${error.message}\n\nIf macOS did not allow it: System Settings > Privacy & Security > App Management. Then run pnpm run install-app again.`;
    execFileSync("osascript", ["-e", "on run {words}", "-e", "display alert \"The new mag was not installed\" message words as critical", "-e", "end run", words]);
  }
};

if (waits) {
  await whenQuit();
} else {
  build();
  const running = isRunning();
  // On its own from here: quitting mag also ends the session or the terminal this may run in.
  spawn(process.execPath, [SELF, "--when-quit", folder], { cwd: folder, detached: true, stdio: "ignore" }).unref();
  console.log(running ? "Ready. Quit mag (⌘Q): the new one takes its place and opens." : "Ready. It takes its place now and opens.");
}
