# Instructions for agents

mag is an Electron app over Claude Code; [docs/how-it-works.md](docs/how-it-works.md) says how it is built,
[CONTRIBUTING.md](CONTRIBUTING.md) what a pull request needs.

- Check with `pnpm lint`, `pnpm typecheck` and `pnpm test`. When the change touches how the app starts, runs sessions or is
  packed, also `pnpm run app` and `pnpm smoke`.
- Never start the app on the person's own workspace or data: `pnpm dev` with `MAG_WORKSPACE` and `MAG_USER_DATA` set to
  folders made for it, and `MAG_BACKGROUND=1` when nobody has to see the window.
- `pnpm run install-app` replaces the mag the person works in: run it only when they ask for it.
- Tests use the stand-in for `claude` in `src/main/stand-in`, never the real one.
- This repository is public. No names of private projects, no home folders, no addresses, no keys: not in code, tests,
  pictures, commits or pull requests. Examples are about an invented shop.
- `main` takes only pull requests with a green CI. Never push a tag `v*`: it makes a release (docs/releasing.md).
- Branches are named `pr/<name>`. A pull request's title is one sentence that says what is so now, not what was done.
- When behaviour changes, the page in `docs` that describes it changes in the same pull request.
- A call from the window to the main process is a line in `ApiChannels` (`src/shared/types.ts`); `src/shared` has no
  side effects.
- The text in `src/main/agent-tools.ts` and `src/main/context.ts` is a prompt: change it with the same care as code.
- One word per concept, from [docs/glossary.md](docs/glossary.md); formats in `.mag` keep reading the old shape.
