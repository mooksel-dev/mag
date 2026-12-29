# mag

A workspace over [Claude Code](https://code.claude.com/docs), for macOS. mag keeps your projects, the work in them and
your sessions in order, and remembers what you decided, so a new session starts knowing it.

Claude Code itself stays as it is: every session in mag is your own interactive `claude`, with your settings, skills,
plugins, MCP servers and modes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/public/img/mag-claude-code-workspace-dark.webp">
  <img alt="mag: topics and their sessions on the left, and the page of one topic: what needs you, how its sessions stand, and its decisions" src="site/public/img/mag-claude-code-workspace-light.webp">
</picture>

- **One workspace for all your work.** Not one per repository: the folder that holds your repositories is the workspace,
  and each repository is a topic in it.
- **Topics are folders.** A project, a feature, anything you work on: a folder with a `context.md`, nested as deep as you
  like. Each has a page that shows how it stands, and the sessions that do its work.
- **It remembers what you decided.** What you settle in a session is written into the topic's list of decisions, resting on
  your own words, with Undo. Every later session is told.
- **You see what needs you.** One mark per session: it works, it waits for you, it has an answer you have not read, it
  broke off.
- **Sessions know of each other.** Work that ends comes back to the one that gave it; a decision that changes reaches the
  sessions that work by it.
- **Schedules** start a session at their times, with a recipe you wrote.
- **Plain files.** All of it is Markdown in a `.mag` folder in your workspace. Read it, edit it, and keep the topics
  (`.mag/topics`) in git. The list of sessions and the journal of your words are for this computer only:
  [what to keep in git](docs/workspace-format.md#what-to-keep-in-git).

mag is an independent project. It is not made, endorsed or supported by Anthropic. "Claude" and "Claude Code" are
Anthropic's names, used here to say what mag works with.

## Install

You need macOS 13 or later and [Claude Code](https://code.claude.com/docs/en/setup), signed in: `claude` has to work in
your terminal. mag has no account of its own, and uses your plan or key only through Claude Code.

mag is written against Claude Code 2.1 and checks no version: it starts with the `claude` your terminal finds. What it
uses of Claude Code is listed in [how it works](docs/how-it-works.md#what-mag-needs-from-claude-code).

1. Download mag for [Apple Silicon](https://github.com/mooksel-dev/mag/releases/latest/download/mag-mac-arm64.dmg) or for
   [Intel](https://github.com/mooksel-dev/mag/releases/latest/download/mag-mac-x64.dmg).
2. Open the file and drag mag to Applications.
3. Open mag and choose the folder that holds your repositories. It becomes your workspace, one for all your work, and
   each repository in it becomes a topic. mag adds a `.mag` folder there and touches nothing else in it. Workspaces
   you made one for each repository come in with their topics and sessions.

Then write in a topic what you want done: that starts a session in its repository. Make more topics with `+`, for
anything you work on. mag updates itself: a newer version is downloaded in the background and goes in when you quit.

## Read more

- [Guide](docs/guide.md): the window, schedules, connectors, what an agent can do in mag.
- [How a topic remembers and coordinates](docs/memory.md)
- [The workspace format](docs/workspace-format.md): the files, for reading and editing by hand.
- [How it works](docs/how-it-works.md): hooks, the terminal, what goes over the network, and a map of the code.
- [Glossary](docs/glossary.md): what each word means, and its name in the code.

## Build it

You need Node 24 or later and pnpm (`corepack enable` brings the right one).

```sh
pnpm install
pnpm dev              # the app in dev mode, with settings of its own
pnpm lint
pnpm typecheck
pnpm test
pnpm run app          # an app for this Mac: dist/mac-arm64/mag.app (dist/mac/mag.app on Intel)
pnpm smoke            # starts that app and has a message answered in it, without a model
```

A build of your own is not notarised and takes no updates.

To use mag as it is on `main`, without waiting for a release:

```sh
pnpm run install-app
```

It builds and checks the newest `main` in a folder of its own, so what you have checked out does not matter, and puts the app
in Applications in the place of the mag that is there. When mag runs, that happens once you quit it, and the new one opens.
Your workspace and settings stay. **mag > About mag** says which commit it was made from. To go back to the released one,
download it again.

## What it does not do

- Linux and Windows, or coding agents other than Claude Code.
- Schedules while mag is quit, and runs started by anything but time.
- Notifications.
- Editing files inside mag (Edit opens them in your editor).
- Sessions started outside mag: a plain `claude` in a terminal gets nothing from it.

## Taking part

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Something that could harm people who use mag goes
to [SECURITY.md](SECURITY.md) instead of an issue.

mag is under the [MIT license](LICENSE). What it is built from, and under which licenses, is in
[docs/licenses.md](docs/licenses.md).
