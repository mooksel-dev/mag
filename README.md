# mag

[mag](https://mag.mooksel.dev/) is a workspace over [Claude Code](https://code.claude.com/docs) for macOS. It keeps
your sessions together by project and gives new sessions the decisions you made along the way.

Every session in mag is your own interactive `claude`, with your settings, skills, plugins, MCP servers and modes.

This README and the [session guide](https://mag.mooksel.dev/sessions.html) describe `main`. The [downloads](#install)
are the [latest release](https://github.com/mooksel-dev/mag/releases/latest). You can [build from source](#build-it)
to use what is on `main` before it is released.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/public/img/mag-claude-code-workspace-dark.webp">
  <img alt="The Pickup topic in mag. One session asks how long to hold a map while another checks stock." src="site/public/img/mag-claude-code-workspace-light.webp">
</picture>

- **One workspace for all your work.** Choose the folder that holds your repositories. Each repository you pick becomes
  a topic. If one is elsewhere, give its topic that working folder.
- **Topics are folders.** Each has a `context.md`, a page that shows where the work stands, and the sessions that do it.
  A topic can have topics of its own.
- **You see what needs you.** Fold a session in the tree to hide its child sessions. The row still shows the most
  important mark among them. Press ⌘J to go to the next session that needs you.
- **Sessions work together.** Work comes back to the session that gave it out. If you closed that session, the report
  waits on the topic's page. A new session can go on from the report or take over coordination.
- **A topic remembers what you decided.** A decision rests on your words, with Change and Undo under your message.
  New sessions get the topic's context. When a decision changes, the sessions that work by it are told.
- **Schedules** start a session at their times, with a recipe you wrote.
- **Plain files.** The topic's description, state and decisions are Markdown. You can edit them and
  [keep the topics in git](docs/workspace-format.md#what-to-keep-in-git). The session list and journal stay on this Mac.
- **⌘K searches across sessions.** When Claude Code removes a transcript, you can still read and search
  [mag's local copy](docs/memory.md#when-claude-code-deletes-a-transcript) of the conversation.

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
3. Open mag and choose a workspace folder, usually the one that holds your repositories. mag adds a `.mag` folder.
   In 0.4.0, use `+` to make a topic. On `main`, pick the repositories that should become topics. Workspaces you made
   for individual repositories come in with their topics and sessions.

Write in a topic to start a session there. The released app downloads updates in the background and puts them in place
when you quit.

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
