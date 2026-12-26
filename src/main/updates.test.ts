import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { UpdateState } from "../shared/types.ts";
import { createUpdates, updateWords, type NativeUpdater } from "./updates.ts";

/** electron-updater as far as mag uses it; `play` is what one look does. */
const setUp = (play: (events: EventEmitter) => Promise<void>) => {
  const events = new EventEmitter();
  const did = { looks: 0, installs: 0 };
  const feed = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on(event: string, listener: () => void) {
      return events.on(event, listener);
    },
    async checkForUpdates() {
      did.looks++;
      await play(events);
    },
    quitAndInstall() {
      did.installs++;
    },
  };
  const mac = new EventEmitter();
  const native = { feed, mac } as unknown as NativeUpdater;
  const seen: UpdateState["kind"][] = [];
  const updates = createUpdates(native, state => void seen.push(state.kind));
  updates.dispose();
  return { feed, mac, events, did, seen, updates };
};

test("a newer version comes in the background, waits for the person, and goes in when they say so or quit", async () => {
  const { feed, mac, events, did, seen, updates } = setUp(async e => void e.emit("update-available", { version: "0.2.0" }));
  assert.equal(feed.autoInstallOnAppQuit, true);
  assert.deepEqual(await updates.look(), { kind: "downloading", version: "0.2.0" });
  updates.install();
  assert.equal(did.installs, 0);
  // Downloaded is not ready yet: macOS has to take it first.
  events.emit("update-downloaded", { version: "0.2.0" });
  assert.equal(updates.state().kind, "downloading");
  mac.emit("update-downloaded");
  assert.deepEqual(updates.state(), { kind: "ready", version: "0.2.0" });
  // Another look does not download it again, and an error after it does not take it away.
  await updates.look();
  events.emit("error", new Error("offline"));
  assert.equal(did.looks, 1);
  assert.equal(updates.state().kind, "ready");
  updates.install();
  assert.equal(did.installs, 1);
  assert.deepEqual(seen, ["downloading", "ready"]);
});

test("looks at the same time are one; a failed one is said and the next one tries again", async () => {
  let offline = true;
  const { did, updates } = setUp(async (e) => {
    if (offline) throw new Error("net::ERR_INTERNET_DISCONNECTED\n    at somewhere");
    e.emit("update-not-available", { version: "0.1.0" });
  });
  const [a, b] = await Promise.all([updates.look(), updates.look()]);
  assert.equal(did.looks, 1);
  assert.deepEqual([a.kind, b.kind], ["failed", "failed"]);
  assert.equal(updateWords(a, "0.1.0").detail, "net::ERR_INTERNET_DISCONNECTED");
  offline = false;
  assert.deepEqual(await updates.look(), { kind: "latest" });
});

test("a build from the sources takes no updates", async () => {
  const updates = createUpdates(null, () => assert.fail());
  assert.deepEqual(await updates.look(), { kind: "off" });
  updates.install();
});
