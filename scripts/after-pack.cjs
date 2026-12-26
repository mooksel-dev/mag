const { chmodSync, readdirSync, rmSync } = require("node:fs");
const { join } = require("node:path");

// Before the app is signed: of node-pty only this Mac's kind stays, and its helper can be run. From the registry it comes
// without that bit, and once the app is signed and in Applications it may not be ours to set.

const ARCHS = { 1: "x64", 3: "arm64" };

module.exports = ({ appOutDir, arch, packager }) => {
  const own = `darwin-${ARCHS[arch]}`;
  const prebuilds = join(appOutDir, `${packager.appInfo.productFilename}.app`, "Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds");
  if (!readdirSync(prebuilds).includes(own)) throw new Error(`node-pty has no build for ${own}`);
  for (const name of readdirSync(prebuilds)) if (name !== own) rmSync(join(prebuilds, name), { recursive: true });
  chmodSync(join(prebuilds, own, "spawn-helper"), 0o755);
};
