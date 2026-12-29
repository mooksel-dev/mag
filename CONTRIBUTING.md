# Contributing

Thank you for looking into it. mag is young: a clear report of what went wrong is worth as much as code.

## Issues

- **Something is broken:** say what you did, what you saw and what you expected, with the versions of mag, macOS and Claude
  Code. mag writes errors nobody was ready for to `~/Library/Application Support/mag/errors.log`, and beside it, in
  `heard.log`, every event Claude Code sent for a session with the status before and after it (no message, no command,
  no path): for a session that was shown wrongly, the lines of that minute say why.
- **Something is missing:** say what you are trying to do, before how it could look.
- Take names, paths and messages you would not show to strangers out of logs and screenshots. Issues are public.

## Pull requests

For anything larger than a small fix, open an issue first, so that you do not build what will not be taken.

1. Fork the repository and make a branch. In a fork it has any name; a branch in this repository is named `pr/<name>`
   (`pr/docs`, `pr/schedule-times`), and others are refused.
2. `pnpm install`, then `pnpm dev`. The dev build keeps its settings apart from the mag you use. Give it a workspace of its
   own too, not the one you work in: `MAG_WORKSPACE` and the other variables are in
   [docs/how-it-works.md](docs/how-it-works.md#variables).
3. Before you push: `pnpm lint`, `pnpm typecheck` and `pnpm test`. When the change touches how the app starts, runs
   sessions or is packed, also `pnpm run app` and `pnpm smoke`.
4. Open the pull request. CI runs the same on macOS; for a first contribution a maintainer starts it.

Every change to `main` goes through a pull request with a green CI. Pull requests are squashed into one commit, and the
title becomes its message. The title is one sentence that says what is so now, for the person who uses mag, not what
was done:

- "A message stopped before Claude began to answer comes back to the box", not "Fix interrupt handling";
- "⌘K finds what is written and what was said, not only names", not "Add full-text search".

`git log --oneline` has more of them.

What makes one easy to take:

- One thing at a time, and the reason for it in the description.
- A test for what was broken or is new. The tests run a stand-in for `claude` (`src/main/stand-in`), so none needs a model,
  an account or the network.
- Simpler than before, where that is possible. Take out or replace what does not work, instead of covering it up.
- A dependency only when it carries its weight. What ships in the app needs a license from the list in
  `scripts/licenses.mjs`.

It is fine to write code with an agent. You answer for it all the same: read it, run it, and be able to say why it is so.

## The code

| Where | What |
|---|---|
| `src/main` | the main process: sessions, hooks, the topic's files, schedules, connectors, mag's tools for agents |
| `src/renderer` | the window, in React |
| `src/shared` | what both use: types, and logic without side effects |
| `src/preload` | the bridge between them |
| `site` | the website |

[docs/how-it-works.md](docs/how-it-works.md) says how the parts meet, follows a message from the window to the answer,
and has a map of the modules. Comments say why, not what. Text people read in the app is plain, short English.

### What to keep to

- **`src/shared` has no side effects.** No file system, no Electron, no DOM: the main process, the window and the tests
  all load it. What reads or writes goes to `src/main`.
- **A call from the window to the main process is a line in `ApiChannels`** (`src/shared/types.ts`), with a handler in
  `registerIpc` (`src/main/index.ts`). The window calls it with `api().invoke`; nothing else crosses.
- **The text of a tool and of the context is a prompt.** What stands in `src/main/agent-tools.ts` (names, descriptions,
  answers) and in `src/main/context.ts` is read by a model in every session. Change it with the same care as code: say
  in the pull request what a session did differently, and run the tests that quote it.
- **Docs change with the behaviour.** A pull request that changes what mag does changes the page in `docs` that says
  so, and the README when it is named there.
- **Formats on disk keep reading the old shape.** `.mag` folders made by an earlier mag are in use: `sessions.json`,
  the journal, schedules, front matter and the app's own `schedules.json`. Read what was written before, and write the
  new shape only from then on (`asSession` in `src/main/sessions.ts` is one such case).
- **One word per concept.** [docs/glossary.md](docs/glossary.md) has the words and their names in the code. Use them in
  docs, in the app's text and in what agents read; a new concept gets its line there.

### How it is written

`pnpm lint` checks these, and `pnpm lint:fix` puts right what it can (quotes, semicolons, spacing):

1. Types are `type`, not `interface`.
2. Functions are arrows: `const f = (...) => ...`. No `function`, no classes: a type and a factory that returns an object.
3. A member of an object that is a function is a method, `name() { ... }`, in the object and in its type.
4. Properties of a type are `readonly`. One that has to change says why in an `eslint-disable-next-line` comment.
5. A constant of a module is `UPPER_CASE`, a function `camelCase`, a React component `PascalCase`.
6. No `console` in the app, and no import that nothing uses.
7. Double quotes, semicolons, two spaces.

By contributing you agree that your work is under the [MIT license](LICENSE), as the rest of mag.
