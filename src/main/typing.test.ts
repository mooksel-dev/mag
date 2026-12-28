import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { HookEvent, Session } from "../shared/types.ts";

// With a stand-in for the harness that writes down every key it gets, as it gets it.
const HOME = mkdtempSync(join(tmpdir(), "mag-typing-"));
const STAND = join(HOME, "claude");
const KEYS = join(HOME, "keys");
writeFileSync(STAND, `#!/bin/sh\nstty raw -echo\nexec cat > '${KEYS}'\n`);
chmodSync(STAND, 0o755);
process.env.MAG_CLAUDE = STAND;
process.env.SHELL = "/bin/sh";
const { createSessions, fixSpawnHelper } = await import("./sessions.ts");
const { ensureWorkspace } = await import("./workspace.ts");
const { PUT_ASIDE } = await import("../shared/draft.ts");

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 80 && !ready(); i++) await wait(50);
};

test("what the person has typed and not sent is put aside before mag types, and nothing is when the prompt is empty", async () => {
  fixSpawnHelper();
  ensureWorkspace(HOME);
  const sessions = createSessions({
    root: HOME,
    settings: "{}",
    tools: "{}",
    cwdOf() {
      return HOME;
    },

    harnessTitle() {
      return "";
    },
    onData() {
      return undefined;
    },
    onChange() {
      return undefined;
    },
  });
  const { id }: Session = sessions.start("", "hello", {}, {});
  const hook = (name: string) => sessions.hook(id, { hook_event_name: name, session_id: id } as HookEvent);
  const typed = (): string => (existsSync(KEYS) ? readFileSync(KEYS, "utf8") : "");
  await until(() => existsSync(KEYS));
  await wait(100);
  hook("SessionStart");
  hook("Stop");
  sessions.send(id, "From mag", "mag");
  await until(() => typed().endsWith("\r"));
  assert.equal(typed(), "From mag\r");
  sessions.write(id, "do NOT deploy unless ");
  sessions.send(id, "From an agent", "agent");
  await until(() => typed().endsWith("agent\r"));
  assert.equal(typed(), `From mag\rdo NOT deploy unless ${PUT_ASIDE}From an agent\r`);
  // Begun while a question was open: the words stand there all the same.
  sessions.write(id, "\r");
  hook("Stop");
  sessions.setStatus(id, "needs-you");
  sessions.write(id, "and not");
  sessions.setStatus(id, "your-turn");
  sessions.send(id, "The third", "mag");
  await until(() => typed().endsWith("third\r"));
  assert.ok(typed().endsWith(`and not${PUT_ASIDE}The third\r`), typed());
  // The person's own long message is typed, for a paste is marked as somebody else's words; an agent's goes in as one.
  sessions.write(id, "\r");
  hook("Stop");
  const long = `First line, see @src/main\n\n${"слово ".repeat(300)}end\nand @src/last`;
  sessions.send(id, long, "owner");
  sessions.send(id, "One\ntwo", "agent");
  await until(() => typed().endsWith("two\x1b[201~\r"));
  assert.ok(typed().endsWith(`${long} \r\x1b[200~One\ntwo\x1b[201~\r`), typed().slice(-300));
  // Enter would pick the file from the list the harness opens for it, and the message would wait for the next one.
  const picture = "@/shop/.mag/journal/pictures/a-1.png";
  sessions.send(id, picture, "owner");
  sessions.send(id, "/context", "owner");
  await until(() => typed().endsWith("context\r"));
  assert.ok(typed().endsWith(`${picture} \r/context\r`), typed().slice(-300));
  sessions.dispose();
});
