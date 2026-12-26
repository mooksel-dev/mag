// Whatever mag runs of the person's (claude, above all) goes through their login shell: it then has their PATH and
// environment, as in their own terminal.

const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;

export const loginShell = (): string => process.env.SHELL || "/bin/zsh";

/** What the login shell is started with, to become this command. */
export const asCommand = (args: readonly string[]): string[] => ["-l", "-c", `exec ${args.map(quote).join(" ")}`];
