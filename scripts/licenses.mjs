// The licenses of everything that ships in the app: mag's own parts are bundled out of these packages, so their notices have
// to come along. Writes out/THIRD-PARTY-LICENSES.txt, which goes into the app; fails on a license that is not on the list
// below, so that a dependency that would bind mag's users to more is noticed in the pull request that brings it.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** What the bundle is made of; the rest of package.json only builds or tests it. */
const SHIPPED = ["@xterm/addon-fit", "@xterm/headless", "@xterm/xterm", "electron", "electron-updater", "highlight.js", "lucide-react", "mermaid", "node-pty", "react", "react-dom"];
const FINE = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "BlueOak-1.0.0", "Unlicense", "Python-2.0", "(MPL-2.0 OR Apache-2.0)"]);
/** Its package.json names none; its LICENSE file does. */
const NAMED_IN_FILE = { khroma: "MIT" };

const manifest = dir => JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

/** Where a package finds another one: up from its own folder, as node looks. */
const find = (from, name) => {
  for (let dir = from; ; dir = dirname(dir)) {
    const at = join(dir, "node_modules", name);
    if (existsSync(join(at, "package.json"))) return realpathSync(at);
    if (dirname(dir) === dir) return null;
  }
};

const packages = new Map();
const add = (dir) => {
  const about = manifest(dir);
  const key = `${about.name}@${about.version}`;
  if (packages.has(key)) return;
  const files = readdirSync(dir).filter(f => /^(licen[cs]e|notice|copying)/i.test(f));
  packages.set(key, {
    license: about.license ?? NAMED_IN_FILE[about.name] ?? "none named",
    text: files.map(f => readFileSync(join(dir, f), "utf8").trim()).join("\n\n"),
  });
  // electron's own dependencies only download it.
  if (about.name === "electron") return;
  for (const name of Object.keys(about.dependencies ?? {})) {
    const next = find(dir, name);
    // Types are not in the bundle.
    if (next && !name.startsWith("@types/")) add(next);
  }
};
for (const name of SHIPPED) {
  const dir = find(ROOT, name);
  if (!dir) throw new Error(`${name} is not installed: run pnpm install`);
  add(dir);
}

const list = [...packages].sort(([a], [b]) => a.localeCompare(b));
const odd = list.filter(([, p]) => !FINE.has(p.license));
if (odd.length > 0) {
  console.error(`Not on the list of licenses in scripts/licenses.mjs:\n${odd.map(([name, p]) => `  ${name}: ${p.license}`).join("\n")}`);
  process.exit(1);
}
const line = "-".repeat(80);
mkdirSync(join(ROOT, "out"), { recursive: true });
writeFileSync(
  join(ROOT, "out/THIRD-PARTY-LICENSES.txt"),
  [
    "mag is under the MIT license (see LICENSE). It contains the software below, each under its own license. The licenses of",
    "Chromium, which is part of Electron, are in LICENSES.chromium.html.",
    ...list.map(([name, p]) => `${line}\n${name} (${p.license})\n\n${p.text || "No license text in the package."}`),
    "",
  ].join("\n\n"),
);
console.log(`${list.length} packages: out/THIRD-PARTY-LICENSES.txt`);
