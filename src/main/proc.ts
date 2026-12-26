import { spawn, type IPty, type IPtyForkOptions } from "node-pty";

// A program in a terminal of its own, which may end at any moment. node-pty throws on a write or a resize of one that is
// gone, also before it has said that it is; here that does nothing.

export type Proc = {
  readonly write: (data: string) => void;
  readonly resize: (cols: number, rows: number) => void;
  readonly kill: (signal?: string) => void;
  readonly onData: (listener: (data: string) => void) => void;
  readonly onExit: (listener: (code: number) => void) => void;
};

export const runProc = (file: string, args: readonly string[], options: IPtyForkOptions): Proc => {
  const pty: IPty = spawn(file, [...args], options);
  let gone = false;
  pty.onExit(() => {
    gone = true;
  });
  const quietly = (act: () => void) => {
    if (gone) return;
    try {
      act();
    } catch {
      // It ended a moment ago; onExit says so.
    }
  };
  return {
    write: data => quietly(() => pty.write(data)),
    resize: (cols, rows) => quietly(() => pty.resize(cols, rows)),
    kill: signal => quietly(() => pty.kill(signal)),
    onData: listener => void pty.onData(listener),
    onExit: listener => void pty.onExit(({ exitCode }) => listener(exitCode)),
  };
};

/** One that could not even be started: it says why and ends. */
export const failedProc = (reason: string): Proc => ({
  write: () => undefined,
  resize: () => undefined,
  kill: () => undefined,
  onData: listener => void setTimeout(() => listener(reason), 0),
  onExit: listener => void setTimeout(() => listener(1), 0),
});
