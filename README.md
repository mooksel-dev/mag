# mag

A workspace over [Claude Code](https://code.claude.com/docs), for macOS. mag keeps your projects, the work in them and
your sessions in order, and remembers what you decided, so a new session starts knowing it.

Claude Code itself stays as it is: every session in mag is your own interactive `claude`, with your settings, skills,
plugins, MCP servers and modes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/public/img/mag-claude-code-workspace-dark.webp">
  <img alt="mag: topics and their sessions on the left, the chat of a topic in the middle, and its state, work and decisions on the right" src="site/public/img/mag-claude-code-workspace-light.webp">
</picture>

- **Topics are folders.** A project, a feature, anything you work on: a folder with a `context.md`, nested as deep as you
  like. Each has a chat of its own and the sessions that do its work.
- **It remembers what you decided.** What you settle in a chat is written into the topic's list of decisions, resting on
  your own words, with Undo. Every later session is told.
- **You see what needs you.** One mark per session: it works, it waits for you, it has an answer you have not read, it
  broke off.
- **Sessions know of each other.** Work that ends comes back to the chat that gave it; a decision that changes reaches the
  sessions that work by it.
- **Schedules** start a session at their times, with a recipe you wrote.
- **Plain files.** All of it is Markdown in a `.mag` folder in your workspace. Read it, edit it, keep it in git.

mag is an independent project. It is not made, endorsed or supported by Anthropic. "Claude" and "Claude Code" are
Anthropic's names, used here to say what mag works with.

## Install

> The first release is not out yet, so the links below lead nowhere for now. Until then, [build it](#build-it).

You need macOS 13 or later and [Claude Code](https://code.claude.com/docs/en/setup), signed in: `claude` has to work in
your terminal. mag has no account of its own, and uses your plan or key only through Claude Code.

1. Download mag for [Apple Silicon](https://github.com/mooksel-dev/mag/releases/latest/download/mag-mac-arm64.dmg) or for
   [Intel](https://github.com/mooksel-dev/mag/releases/latest/download/mag-mac-x64.dmg).
2. Open the file and drag mag to Applications.
3. Open mag and choose a workspace folder, usually the one that holds your repositories. mag adds a `.mag` folder there and
   touches nothing else in it.

Then write to the workspace's own chat, or make a topic with `+`. mag updates itself: a newer version is downloaded in the
background and goes in when you quit.

## Read more

- [Guide](docs/guide.md): the window, schedules, connectors, what an agent can do in mag.
- [How a topic remembers and coordinates](docs/memory.md)
- [The workspace format](docs/workspace-format.md): the files, for reading and editing by hand.
- [How it works](docs/how-it-works.md): hooks, the terminal, what goes over the network.

## Build it

You need Node 22.18 or later and pnpm (`corepack enable` brings the right one).

```sh
pnpm install
pnpm dev              # the app in dev mode, with settings of its own
pnpm typecheck
pnpm test
pnpm run app          # an app for this Mac: dist/mac-arm64/mag.app
pnpm smoke            # starts that app and has a message answered in it, without a model
```

A build of your own is not notarised and takes no updates.

## What it does not do

- Linux and Windows, or coding agents other than Claude Code.
- Schedules while mag is quit, and runs started by anything but time.
- Notifications.
- Editing files inside mag (Edit opens them in your editor), and moving a topic to another place in the tree.
- Sessions started outside mag: a plain `claude` in a terminal gets nothing from it.

## Taking part

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Something that could harm people who use mag goes
to [SECURITY.md](SECURITY.md) instead of an issue.

mag is under the [MIT license](LICENSE). What it is built from, and under which licenses, is in
[docs/licenses.md](docs/licenses.md).
