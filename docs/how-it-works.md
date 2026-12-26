# How it works

- The main process runs an HTTP server on `127.0.0.1` (a random port). Each session gets
  `claude --session-id <id> --settings '<hooks>'`: the hooks are merged by the harness with your own. Those of `SessionStart`
  are command hooks (the harness runs only command hooks there) that post their input to mag with `curl` and print the
  context mag answers; the others are HTTP hooks. Every call carries `x-mag-session`, so a session keeps its row in mag
  when `/clear` gives it a new harness id.
- Sessions run in a pseudo-terminal (node-pty) through your login shell, so they get your PATH and environment. When
  mag itself was started from inside a Claude Code session, the variables that session set for its children are
  dropped first.
- mag's tools are served by the same HTTP server (`/mcp`), given to a session with `--mcp-config`. A session is known by
  a random key in its process's environment; the key is in no file. Where an organization manages the MCP servers
  itself (`managed-mcp.json`), Claude Code leaves mag's out and sessions work without these tools.
- A drawing is kept nowhere else than in the transcript, as the call that made it. Before it is shown, mag opens it in a
  window nobody sees and sends it back when words do not fit or a script fails. In the chat it is a sandboxed frame of
  its own origin (`mag-drawing://`) whose policy lets it load nothing and go nowhere: it has no network and does not reach
  mag.
- What is on, and until when each schedule is done, is in the app's own data folder (`schedules.json`).
- A permission is asked twice at once, in the chat and in the harness's terminal: mag holds the `PermissionRequest`
  hook open until you answer in either.
- The Connectors page runs `claude mcp list`, `claude plugin list --json` and the like in the workspace folder, through
  your login shell. A sign-in (`claude mcp login`) runs in a pseudo-terminal, as it wants one. Which plugins connect a
  service is read from Claude Code's cache of its catalog; without it the page shows all of them.
- A session's process lives as long as mag; quitting mag ends it, and your next message brings it back. Closing the
  window only hides it: the main process holds the sessions and the schedules.
- What a step changed outside this computer is read off its command or the tool's name (`src/shared/outside-steps.ts`), so
  mag can miss one.
- One mag runs for its data folder. Starting it again opens the window of the one that runs, so no schedule runs twice.
- mag looks for a newer version of itself on GitHub ten seconds after it starts and every four hours, and downloads it in
  the background. macOS puts it in place only when it is signed by the same team as the one that runs. It goes in when you
  quit mag, or at once with Restart. Besides that mag sends nothing anywhere: what goes to a model, goes there from Claude
  Code.

## Variables

For development and tests; in everyday use none of them is needed.

| Variable | What it does |
|---|---|
| `MAG_CLAUDE` | another `claude` to run, by path or name |
| `MAG_WORKSPACE` | opens this workspace without asking |
| `MAG_USER_DATA` | another folder for the app's own data (settings, window state, which schedules are on) |
| `MAG_BACKGROUND=1` | starts without showing the window |
| `MAG_RENEW`, `MAG_RENEW_AT`, `MAG_RENEW_QUIET_MS` | the swap in place of a compaction, see [memory.md](memory.md) |

A build that is not packaged (`pnpm dev`) keeps its data in a folder of its own, `mag-dev`, so that it does not touch the
workspace you have open in the app you use.
