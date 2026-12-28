import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

// How mag starts a program of the person's: claude, above all. The environment it is given is that of their own terminal
// (login-env.ts), and the program is the first one its PATH finds, started as it is. No shell stands between: a login
// shell would read its files again and put its own folders first, and so find another claude than their terminal does.

const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;

export const loginShell = (env: Readonly<NodeJS.ProcessEnv>): string => env.SHELL || "/bin/zsh";

const isProgram = (file: string): boolean => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/** Where the environment's PATH has the program; "" for nowhere. */
const placeOf = (program: string, path = ""): string =>
  (isAbsolute(program) ? [program] : program.includes("/") ? [] : path.split(":").filter(isAbsolute).map(dir => join(dir, program))).find(isProgram) ?? "";

type Command = { readonly file: string; readonly args: readonly string[] };

/**
 * What to start for this command. A program the PATH does not have is left to the login shell: it may have been installed
 * since mag started, and when it was not, the shell ends with the code that says so.
 */
export const commandOf = ([program = "", ...args]: readonly string[], env: Readonly<NodeJS.ProcessEnv>): Command => {
  const file = placeOf(program, env.PATH);
  return file ? { file, args } : { file: loginShell(env), args: ["-l", "-c", `exec ${[program, ...args].map(quote).join(" ")}`] };
};
