import { execFile } from 'node:child_process'
import type { FoundClaude } from '../shared/types.ts'

// Whether there is a claude to work with, for the first screen: a person who opens mag before they have Claude Code
// should read that there, not as the answer to their first message.

const LOOK_MS = 20_000

const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`

/** Through the login shell, as the sessions run; "" when it did not work. */
const said = (bin: string, args: readonly string[], env: Record<string, string>): Promise<string> =>
  new Promise((resolve) =>
    execFile(process.env.SHELL || '/bin/zsh', ['-l', '-c', `exec ${[bin, ...args].map(quote).join(' ')}`], { env, encoding: 'utf8', timeout: LOOK_MS }, (error, out) =>
      resolve(error && out === '' ? '' : out),
    ),
  )

export const findClaude = async (bin: string, env: Record<string, string>): Promise<FoundClaude> => {
  const version = /\d+\.\d+\.\d+/.exec(await said(bin, ['--version'], env))?.[0] ?? ''
  if (version === '') return { version: '', signedIn: false }
  // Its exit code says it too, but an older one does not know the command: only a plain "no" counts.
  return { version, signedIn: !/"loggedIn":\s*false/.test(await said(bin, ['auth', 'status'], env)) }
}
