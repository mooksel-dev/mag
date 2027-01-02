# How it works

- The main process runs an HTTP server on `127.0.0.1` (a random port). Each session gets `claude --session-id <id>
  --settings '<hooks>'`: the hooks are merged by the harness with your own. Those of `SessionStart` are command hooks
  (the harness runs only command hooks there) that post their input to mag with `curl` and print the context mag
  answers; the others are HTTP hooks. `PreCompact` has one of each: only what a command prints tells the harness what
  its summary has to keep. Every call carries `x-mag-session`, so a session keeps its row in mag when `/clear` gives it
  a new harness id.
- Sessions run in a pseudo-terminal (node-pty), with the PATH and environment of your own terminal, and with the first
  `claude` that PATH has. An app opened from the Dock has neither, so mag asks your shell once, as it starts: an
  interactive login shell, which reads `~/.zprofile` and `~/.zshrc`. When that one does not answer within eight seconds
  or ends before it does, mag asks a login shell that is not interactive. That one can have other folders first in its
  PATH, and so another `claude` or `node` than your terminal: the Claude Code button at the bottom of the sidebar then
  says "Not your terminal's environment". After a change in those files, quit mag and open it again. When mag itself was
  started from inside a Claude Code session, the variables that session set for its children are dropped.
- mag's tools are served by the same HTTP server (`/mcp`), given to a session with `--mcp-config`. A session is known by
  a random key in its process's environment; the key is in no file. Where an organization manages the MCP servers
  itself (`managed-mcp.json`), Claude Code leaves mag's out and sessions work without these tools.
- A drawing is kept nowhere else than in the transcript, as the call that made it. Before it is shown, mag opens it in a
  window nobody sees and sends it back when words do not fit or a script fails. In the chat it is a sandboxed frame of
  its own origin (`mag-drawing://`) whose policy lets it load nothing and go nowhere: it has no network and does not
  reach mag.
- An HTML file is shown in the viewer the same way: a sandboxed frame under `mag-page://`, where the page's folder has
  a random name, so that pages of two folders are strangers to each other and to mag. The page is served what stands in
  that folder and is of a kind a page loads (styles, scripts, pictures, fonts, sound), by its real place, so a link in
  the folder is no way out of it and none to what is hidden. It shows a picture or a stylesheet without being let to
  read it, as a page opened from the disk in a browser does. Its content policy allows nothing from anywhere else, and
  a second header, `Connection-Allowlist`, keeps it from connecting anywhere but to itself: WebRTC, which the content
  policy does not speak of, reaches no server (`pnpm smoke` tries). The frame cannot open a window or leave its address.
  A link the person clicks in the page is told to the window by a script mag puts first into the page, signed with a
  key the page's own scripts cannot learn, and only for a click the browser says a person made; the window then opens
  the file beside or the address in the browser.
- What is on, and until when each schedule is done, is in the app's own data folder (`schedules.json`).
- The Claude Code button at the bottom of the sidebar shows the `claude` that sessions run (its path and version), the
  `node` their PATH has, where the environment is from, and any other `claude` further down the PATH. A path typed
  there is run instead; it is kept in mag's settings, and sessions that run keep the one they were started with.
- When Claude Code says that your `apiKeyHelper` script is failing, mag runs that script once more, as the session does:
  by a shell, in the session's folder, with its environment. Under the error it shows the command, how it ended, what it
  wrote to stderr and which `node` it got. What the script prints is a key: mag reads it only to take it out of the
  rest, along with anything that looks like a key or token, and neither shows nor writes it. mag never signs in with it.
- A permission is asked twice at once, in the chat and in the harness's terminal: mag holds the `PermissionRequest`
  hook open until you answer in either.
- The Connectors page runs `claude mcp list`, `claude plugin list --json` and the like in the workspace folder, with the
  same `claude` and environment. A sign-in (`claude mcp login`) runs in a pseudo-terminal, as it wants one. Which
  plugins connect a service is read from Claude Code's cache of its catalog; without it the page shows all of them.
- A session's process lives as long as mag. Closing the window only hides it: the main process holds the sessions and
  the schedules. Quitting mag ends it; [what was going goes on](#when-mag-was-closed) when mag is open again, and any
  other session with your next message.
- Resumed, Claude Code takes the model of the last answer. A model that was picked and has not answered yet is kept in
  the session's row (`nextModel`) and passed with `--model` until it has.
- Resumed, Claude Code takes the permission mode the session had, but after "Ask first" the one its settings name, when
  they name one. A mode picked while the session has no process is kept in its row (`nextMode`) and passed with
  `--permission-mode`, at each start until a hook says that the session runs in another one. Bypass is never passed so.
- What a step changed outside this computer is read off its command or the tool's name (`src/shared/outside-steps.ts`),
  so mag can miss one.
- One mag runs for its data folder. Starting it again opens the window of the one that runs, so no schedule runs twice.
- mag looks for a newer version of itself on GitHub ten seconds after it starts and every four hours, and downloads it
  in the background. macOS puts it in place only when it is signed by the same team as the one that runs. It goes in
  when you quit mag, or at once with Restart. Besides that mag sends nothing anywhere: what goes to a model, goes there
  from Claude Code.

## What mag needs from Claude Code

mag is written against Claude Code 2.1. It checks no version: the first screen only shows what `claude --version` says
and whether `claude auth status` reports a login (`src/main/find-claude.ts`). It relies on these:

- **Flags** of an interactive `claude` (`launchArgs` and `launch` in `src/main/sessions.ts`): `--session-id`,
  `--resume`, `--fork-session`, `--name`, `--model`, `--effort`, `--permission-mode`, `--settings`, `--mcp-config`, and
  a first message after `--`.
- **Hooks** (`hookSettings` in `src/main/hook-server.ts`): command hooks on `SessionStart` and `PreCompact`; HTTP hooks
  on `UserPromptSubmit`, `PostToolUse`, `Stop`, `StopFailure`, `Interrupt`, `Notification`, `PreCompact`, `PostCompact`,
  `PreModelSwitch`, `PostModelSwitch`, `SessionEnd` and `PermissionRequest`; `additionalContext` in a hook's answer; and
  `permissions.allow` in `--settings` for the tools of mag that run without asking.
- **What `--resume` brings back:** the timers that repeat (`recurring` in the `session_crons` of a `Stop`), the
  permission mode and the model of the last answer, unless `--permission-mode` and `--model` say others; that no turn
  begins by it; and the words of its notice of what the last process did not finish (`isLostNote` in
  `src/shared/transcript.ts`).
- **`/model` and `/effort`** typed into a session that runs. While its cache is warm Claude Code asks in its terminal
  whether to switch the model; for a switch mag typed, the `PreModelSwitch` hook answers that it may, as the picker has
  said what it costs (`shared/switch-cost.ts`): the tokens of the last request and how long the provider keeps them, both
  from the transcript, by a list of prices that is looked at again with every release.
- **Settings, read only** (`main/claude-settings.ts`): `apiKeyHelper`, and what decides where a chat is compacted
  (`autoCompactEnabled`, `autoCompactWindow`, `modelSettings`), beside `CLAUDE_CODE_AUTO_COMPACT_WINDOW` and
  `DISABLE_AUTO_COMPACT` of the environment. No hook tells that place, so `main/compacts-at.ts` works it out as Claude
  Code's documentation describes it.
- **An MCP server over HTTP** given with `--mcp-config`, with a header taken from the environment. Two things a tool
  says in its metadata (`src/main/mcp.ts`): `anthropic/alwaysLoad`, for one the session uses all the time, as Claude
  Code hides most tools behind a search; and `anthropic/maxResultSizeChars`, for one that may answer with a whole file,
  as Claude Code puts a long answer into a file of its own else. It cuts the middle out of a tool's error over 10,000
  characters, so mag gives a longer refusal as a plain answer.
- **The transcript** in `~/.claude/projects/<folder>/<id>.jsonl`, or under `CLAUDE_CONFIG_DIR` when that is set. mag
  only reads it; what it does not know it leaves out (`src/shared/transcript.ts`). One line of it is the refusal of the
  usage limit, with when that is over: [When the usage limit breaks off a turn](#when-the-usage-limit-breaks-off-a-turn)
  has its fields.
- **The agents' files** beside a transcript, in `<id>/subagents/`: `agent-<agent>.jsonl`, written like a transcript with
  the agent's id on its lines, and `agent-<agent>.meta.json`, of which mag reads `toolUseId`, `description`,
  `agentType`, `model` and `parentAgentId`. Of the agent itself the transcript it was sent from says the rest: its id
  in what the call got back (`toolUseResult.agentId`, with `status: "async_launched"` for one in the background), and
  its end as a line `queue-operation` with a `<task-notification>` (`task-id`, `tool-use-id`, `status`, `usage`),
  written at that moment. An agent hands its report back with the tool `SubagentHandback`. mag listens to no hook for
  agents: `SubagentStop` does not come for one that was stopped, so a hook could not say that an agent still works.
- **The terminal's screen:** the footer's words for the permission mode and the effort (`src/shared/session-info.ts`),
  the questions Claude Code asks only there, and whether something of its own stands where its prompt was: a line on the
  keys ("esc to cancel") under the last rule, and no prompt. Also what the person has typed into that prompt, as what
  Claude Code proposes there itself is dim, and whether a draft is put aside: "draft stashed" above it
  (`src/shared/screen-ask.ts`). These read what Claude Code 2.1 draws, so another version can show them differently; the
  terminal itself always works.
- **Keys:** Esc stops a turn, Shift+Tab switches the permission mode, Ctrl+S puts a draft aside. F13 does nothing there,
  and mag types it between the others (`PART`, `src/shared/draft.ts`): when Claude Code reads 64 characters or more in
  one go, it takes all between two escape sequences for a paste and an Enter in it for a new line, and only what stands
  there by itself for a key.
- **Commands** for the Connectors page and the pickers: `claude mcp list`, `add-json`, `remove`, `login` and `logout`;
  `claude plugin list`, `install`, `uninstall` and `configure`; and a short `claude -p` that lists the models and the
  slash commands (`src/main/catalog.ts`).

## The life of a message

From Enter in the window to the answer in the chat. The names are files under `src` and what they export.

1. **The window.** `Composer` (`renderer/src/composer.tsx`) takes Enter and gives the text to `ChatView`
   (`renderer/src/chat-view.tsx`). It shows the message at once and calls `api().invoke("session:send", id, text)`. The
   first message of a new session goes through `"session:start"` instead (`renderer/src/app.tsx`), or through
   `"session:continue"` when it goes on from a closed one or a report.
2. **The bridge.** `preload/index.ts` passes the call to `ipcRenderer.invoke`. In the main process `registerIpc`
   (`main/index.ts`) has a handler for every line of `ApiChannels` (`shared/types.ts`); this one calls
   `sessions.send(id, text, "owner")`.
3. **The journal first.** `send` (`main/sessions.ts`) calls `onSay`, and `said` in `main/journal.ts` appends the
   message to `.mag/journal/<session>.jsonl` before anything is typed. A message the harness never takes is not lost.
   Its id stays the same however often it is sent. Where mag has it stands in lines of their own (`PutLine`): `held`,
   written with the message, and `handed` right before it goes to Claude Code. From `handed` until the transcript has
   it, nobody knows whether Claude began on it. A message with no such line is from an older mag, and nobody knows of
   that one either. Of two mags on one workspace only the one whose line was first sends a message.
4. **Into the terminal.** With no process, `goOn` starts `claude --resume` with the message as its first one. While the
   session starts or asks something, the message waits in a queue. Otherwise mag looks at the terminal's screen
   (`look`, `main/screen.ts`), as Claude Code opens dialogs of its own there and no hook says so. With one open the
   session has `dialog`, and the message waits until the screen shows the prompt again. Without one `type` writes it to
   the pseudo-terminal (`main/proc.ts`), a message of the person key by key, one of an agent or of mag as a paste.
   Claude Code that is busy reads late, and then all that has come in one go: an Enter that is read together with its
   words is a new line, or a yes to a question that has come up. So mag goes by what the screen shows and not by the
   clock. Enter follows once the end of the message stands in the prompt (`showsText`, `shared/screen-ask.ts`), and a
   long message is typed in portions that a terminal holds while nobody reads, each once the one before it stands there.
   The next message waits until the words are gone from the prompt. A portion that does not show there as it was typed
   counts as read ten seconds after something was drawn, so that a screen that is drawn in another way holds no message
   back. When a dialog comes up meanwhile, there is no Enter until it is answered, and none at all when it took the
   words: then the message is not sent. A message that is not in the transcript after twenty quiet seconds
   (`quietSince`) is shown as one that did not reach Claude, and the session has `missed`. Claude Code sometimes takes
   several messages as one, as what is left standing in its prompt has the next one typed behind it: `reconcile`
   (`main/journal.ts`) ties each of them to that one, and none counts as lost. What the person has typed in the terminal
   and not sent is put aside before the words with Ctrl+S, and Claude Code brings it back after them
   (`shared/draft.ts`). mag reads it off the screen (`draftOn`) and adds the keys that nothing was drawn for yet: by the
   keys alone it would not know that an Enter of theirs answered a question. With a draft aside, Ctrl+S in an empty
   prompt would bring that back, so mag presses it only over words that are there. With nothing aside it does nothing
   there, and mag presses it whenever there may be words.
   What was handed to a process that is gone, and is in no transcript, "may not have reached Claude" (`unclear`). mag
   does not send it again by itself. Send again does (`sendAgain`, `main/go-on.ts`), once however often it is pressed,
   and not when the transcript has it meanwhile. It permits one sending: the message is `held` again, so when mag is
   gone before it was typed, it goes in by itself when the session goes on. When mag ends a process, or one ends before
   it was ready, and no hook at all came since a message was handed over, Claude did not begin on it, and it is `held`
   again too (`takeBack`, `main/sessions.ts`); not in a session whose hooks do not reach mag.
   A command that is a prompt or a program (`/refund order 7`, `! ls`) is followed as a message is, by its line in the
   transcript. One of Claude Code's own that begins no turn (`/compact`, `/model`; `isOwnCommand` in `main/journal.ts`)
   that is sent while mag or Claude Code ends is not followed: not each of them leaves a line. A skill or command of
   yours or of the project with such a name runs in its place and is followed; mag knows it by its folder or file name,
   not by a `name` in its front matter, and does not look at a plugin's or an organization's.
5. **Hooks come back.** Claude Code posts `UserPromptSubmit` to `/event` on mag's server (`main/hook-server.ts`), with
   `x-mag-session`. The handler in `main/index.ts` gives it to `sessions.hook`, where `nextStatus` (`shared/status.ts`)
   makes the session `working`, and to `memory.told` (`main/memory.ts`), whose answer goes back as `additionalContext`:
   decisions that changed, the decisions closest to the message, work that ended, messages not sorted yet. `PostToolUse`
   follows each step. `PermissionRequest` goes to `/permission` and is held open by `createAsks` (`main/asks.ts`) until
   the person answers (`"ask:answer"`). `Stop` ends the turn: the status becomes `your-turn`, and its
   `last_assistant_message` is the session's line in the tree. [What Claude Code says, and what mag
   shows](#what-claude-code-says-and-what-mag-shows) has every event.
6. **The list changes.** Every change of a session is written to `.mag/sessions.json` (`main/session-file.ts`) and
   sent to the window on `sessions:changed`.
7. **The chat is read from the transcript.** `useChat` (`renderer/src/conversation.tsx`) asks `"session:chat"` when the
   main process says `chat:changed`: `createChatWatch` (`main/chat-watch.ts`) watches the transcript and the journal of
   the chats the window reads. It also asks when the session's status changes, and every few seconds while the session
   runs, for what no watch saw. `createTranscripts` (`main/transcript.ts`) reads
   only what was added to the file, and `transcriptReader` (`shared/transcript.ts`) turns its lines into `ChatItem`s.
   What a transcript no longer has comes from mag's copy (`main/copies.ts`, `withLost` in `shared/conversation-copy.ts`).
   `memory.chat` adds what the journal knows of each message (what was recorded from it, what was never sent), and where
   Claude Code will sum the chat up (`main/compacts-at.ts`). The call carries a stamp and returns `null` when nothing
   changed. `rowsOf` (`shared/turns.ts`) folds the items into the rows the chat draws, and `Markdown`
   (`renderer/src/ui/markdown-view.tsx`) draws the answer. A block of code is coloured after the page has shown
   (`renderer/src/ui/highlight.ts`).
8. **An agent the session sent is read from what Claude Code keeps of it.** The call that sent it carries what the
   transcript says (`AgentRun` in `shared/transcript.ts`): the agent's id, and how it ended once a line says so. While
   no line does, `useAgentsNow` (`renderer/src/agents.tsx`) asks `"session:agents"`: `createAgents` (`main/agents.ts`)
   finds the agent's file by the call, reads its last step from the end of the file, and says whether it wrote since
   the session's process began (`runningSince` in `main/sessions.ts`). Only then is it shown as working
   (`agentStates` in `shared/agents.ts`); one that no line says ended and nothing runs any more "did not finish". A
   second watch tells the window on `agents:changed` when something in the folder is written to, a few times a second
   at most. The agent's conversation (`"agent:read"`, `renderer/src/agent-view.tsx`) is read by the same
   `transcriptReader`, which takes the agent's lines, its task as what was said to it and its report as its answer.

The terminal view shows the same process: its output comes on `pty:data` into an xterm (`renderer/src/terminals.ts`),
and keys go back on `pty:input`.

## What Claude Code says, and what mag shows

A session's status and mark come from the hook events of its own turn (`src/shared/status.ts`, applied in `hook` in
`src/main/sessions.ts`). Every event is one of three kinds, and mag tells them apart before any rule reads it:

- **The session's own:** it has no `agent_id`. Only these begin and end its turn.
- **Of an agent the session sent** (`agent_id` is set; also of the agents Claude Code runs for itself, to sum up or to
  find a title): its steps and its end are not the session's. It can ask the person, and go on past what it asked; the
  session is then where it was when the asking began (`statusAfterSentAgent`). Its model and effort are not the
  session's either.
- **A prompt nobody wrote:** Claude Code begins a turn by itself with a `UserPromptSubmit` whose prompt is a
  `<task-notification>` (something the session ran has ended: finished, failed or stopped) or the prompt of a timer
  the session set. The turn is the session's own; the words are no one's (`isNobodys`).

| Claude Code says (the session's own) | The status after it | What else it settles |
|---|---|---|
| `SessionStart` (`startup`, `resume`, `fork`) | `your-turn`; `working` when it starts with a message | nothing runs behind it any more, except, after `resume`, the timers that repeat |
| `SessionStart` (`clear`, `compact`) | as it was | from here on it goes by the topic it stands in |
| `UserPromptSubmit` | `working` | a task notification takes its task off what runs behind the session |
| `PostToolUse` | `working` | a turn that broke off is past |
| `PermissionRequest`; `Notification` of a permission, a dialog, an agent that needs input | `needs-you` | |
| `Stop` | `your-turn` | what it said; what still runs and which timers are set; unread, also while agents it sent still work |
| `StopFailure` in a turn | `your-turn` | the turn broke off; with the error `rate_limit`, whether it [goes on by itself](#when-the-usage-limit-breaks-off-a-turn) |
| `StopFailure` between turns | as it was | nothing: a request of the harness's own failed, no turn did |
| `Interrupt` | `your-turn` | the message goes back to the box when its answer had not begun |
| `PreCompact`, `PostCompact` (`manual`) | `working`, then `your-turn` | "Compacting the chat…" |
| `PreCompact`, `PostCompact` (`auto`) | as it was | |
| `Notification` (`idle_prompt`) | `your-turn` if it was `working` | |
| `PostModelSwitch` | as it was | the model |
| `SessionEnd` (`clear`, `resume`) | as it was | |
| `SessionEnd` (anything else) | `closed` | nothing runs behind it; in the middle of a turn, that it was cut off |

Of an agent the session sent, a `PermissionRequest` or one of those notifications makes the session `needs-you`, and
`PostToolUse`, `Stop`, `StopFailure` or `Interrupt` puts it back. Nothing else of such an agent changes the session.

Claude Code has more events than mag listens to (`PreToolUse`, `PostToolUseFailure`, `PostToolBatch`, `SubagentStart`,
`SubagentStop`, `InstructionsLoaded`, `ConfigChange` and others): none says something about the turn that the ones
above do not. `/effort`, `/context`, `/cost`, `/status` and a `!` command send no event at all.

What no event says, and what mag shows then:

| What happens | How mag knows | What it shows |
|---|---|---|
| No hook reaches mag, though Claude Code runs | its terminal has a footer, or its transcript grows, and no `SessionStart` came | `deaf`: a note in the chat says that nothing of what it does reaches mag |
| Claude Code opens something of its own in its terminal (a question, a menu) | the screen (`hasDialog`) | `dialog`: the yellow dot; what is sent waits |
| A message was typed and never taken | twenty quiet seconds and no such line in the transcript, nor one it is a part of | `missed`: the yellow dot, "Did not reach Claude" |
| A message was handed over and never confirmed, and the process is gone | no such line in the transcript; in the journal `handed`, or nothing on where an older mag had it | "May not have reached Claude" and what ended while it was on its way (`unsentWords`), also beside the next process, and `missed`, so the yellow dot, until you press Send again or Drop or close the session |
| The process ends in the middle of a turn | the pseudo-terminal's exit | the red `!` and why |
| An agent the session sent ends, fails or is stopped | the transcript and the agent's files, not a hook: `SubagentStop` does not come for one that was stopped | its own row in the chat |
| A command left running ends in a turn that is then stopped | the task notification that began that turn | it is off the list |
| A turn ends and neither `Stop` nor `Interrupt` arrives | `idle_prompt`, a minute later | `working` until then |

`src/main/recorded/` holds what Claude Code 2.1.358 really sent in fourteen runs (a plain turn, a background command,
a background agent, an agent that asks, a timer, compactions, a stop), and `recorded.test.ts` holds the rules against
them: the stand-in sends no event of an agent and no prompt of the harness's own. For a new version of Claude Code the
runs are recorded again, with a hook on every event that appends its input to a file.

Each event and the status before and after it is written to `heard.log` beside `errors.log` (`src/main/heard.ts`),
without anything that was written or run: when a session was shown wrongly, that file says what mag had been told.

## When mag was closed

What a session did when mag was closed stands in its row: at quitting mag writes it down (`ended.was`), after a crash
the row still says it. The next mag to open the workspace has those sessions go on (`src/main/go-on.ts`), if no other
mag has it open, once it knows your terminal's environment, one every second and a half, the latest first. Until its
turn a session is shown as starting.

| When mag was closed, the session | What happens |
|---|---|
| was in a turn | it is told so and that it should look at what is done and go on; one that had asked you something, to ask again |
| was done, and an agent, a command or a timer that goes off once was left | it is told what stopped, and starts again what is still needed |
| was done, and only timers that repeat were left | its process starts, and Claude Code sets them again; nothing is said |
| had been sent a message mag still held | the message goes in after that; alone, when it was to begin the turn |
| had been handed a message, and nothing says whether Claude began on it | that one waits for you. What was sent after it is not sent by itself either while that one stands there: it "did not reach Claude" until you press Send or Drop. The session goes on without them, or is left to you when the message was to begin the turn |
| was done, also when its process was just starting with no message, or you had closed it | nothing |

Claude Code begins no turn when it only resumes a conversation, so the session has to be told something. The message is
mag's (`goOnText` in `src/shared/process-end.ts`), stands in the chat as one small line, and may be answered with
"Nothing needed", which is not shown. The line names what stopped: all that still ran at the session's last `Stop`; what
was started in the very turn that was cut off mag does not know. Claude Code notes what stopped too, a command without
its name. Next to a line that names something such a note reads as the same said twice, and the chat leaves it out. Where
mag named nothing or said nothing, as after you closed the session yourself, it is shown (`rowsOf` in
`src/shared/turns.ts`). In the place of a result that was cut off Claude Code puts a line of its own, as an error; such
a step is shown as cut off and a question as not answered, and neither as failed (`CUT_OFF` in
`src/shared/transcript.ts`). When mag was closed again and again while a question waited, the question and that line
stand in the chat once, where they came last. A session that gave work to others is told nothing of a break: they go on
as well, and it hears of their end as always. It hears that one stopped when that one does not go on. A run of a
schedule goes on like any session, and a time of that schedule missed meanwhile waits until the run is over.

Some are left to you, with Have it go on in the chat: a session that was going on by itself for less than five minutes
when mag crashed, one you stopped while it waited for its turn, one that a mag up to 0.4 cut off some time before it was
last closed, and one that could not be made to go on (`errors.log` says why). One whose process did not start has that
button too, and goes on with the next start of mag. One whose turn was to begin with a message that Claude may have
begun on waits with Send again and Drop on that message. The message says that mag was closed, so no card says it a
second time (`isToldByMessage`); the card with Have it go on appears once no message stands there unsent. After Drop, or
when the transcript turns out to have the message, the session still waits for that button. Which of these it was stands
in the session's row, `ended.leftToPerson`.

## When the usage limit breaks off a turn

Claude Code ends the turn with `StopFailure` and the error `rate_limit`, and writes its refusal into the transcript: a
line with `isApiErrorMessage`, `error: "rate_limit"`, the status 429 and, in `quotaLimits.resetsAt` or
`apiErrorParams.rate_limit_info.resetsAt`, when the limit is over, in seconds. That is its estimate. The line can come a
moment after the event, so mag looks for it a few times (`atLimit` in `src/main/memory.ts`).

When the time is known, to come and no more than forty days away, the transcript has the beginning of that turn, every
step of it has its result, and the turn was not itself begun by mag after a limit, the session's row in `sessions.json`
gets

    "goesOn": { "at": "…", "after": "<the line of the refusal>", "model": "…", "mode": "…" }

with the model and the permission mode it had. Else the row gets `leftAtLimit`, why it does not go on by itself; the chat
says that in words (`leftAtLimitWords` in `src/shared/usage-limit.ts`).

`goesOn` goes, and `leftAtLimit` says why where the person has to know, when a turn begins, when you press Don't, stop
or close the session or take the conversation back, when it asks you something, when the conversation is cleared, and
when its model or permission mode is another one (`whyNotAnyMore`). Another effort changes nothing.

The clock that runs the schedules also looks for sessions whose time has come (`tick` in `src/main/go-on.ts`), as mag
does when it opens and when the computer wakes. The mag that runs the session's process does it; for one without a
process, only a mag that has the workspace to itself. A process that is gone is started first and told at a later look,
when its terminal has shown what it runs with. Nothing is sent before the session has been silent for twenty seconds
with its prompt free: not over a dialog, and not beside a message on its way. Right before that mag looks once more at
the model, the mode and the transcript: a turn after the refusal means that this is over. The model and the mode are
looked at a last time before the first key, also when that one puts a draft of yours aside.

In one write the row then loses `goesOn` and gets `magHadItGoOnAt`, and after that the message is sent
(`limitOverText`). When mag crashes soon after, the session is left to you, as after mag was closed. While `goesOn`
stands, a session does not go on because mag was closed: it does so at its time, and the message also names what ended
with its process.

A session with `goesOn` is still at the work another one gave it: nothing is reported, also when mag starts. When the
field goes and mag did not have the session go on, the end of that turn is written into the journal then. A run of a
schedule with `goesOn` counts as going, and a time of that schedule that comes meanwhile waits until the run is over.

Until its next turn the row also keeps

    "refusedUntil": { "at": "…", "model": "…" }

also when `goesOn` is gone or never was. As long as that time has not come and the session has that model, mag begins no
turn in it by itself (`isRefusedAt` in `src/shared/usage-limit.ts`): Claude Code would only refuse it. Ends of work it
gave out wait, and what stopped with mag is left to you (`leftToPerson: "limit"`). Your own message goes in at once,
with those ends. Another model, or the time, lets them wake the session; after Don't or Stop the time alone does not,
only an end that comes after it, which then brings the others along.

A mag from before this passes these fields over and leaves them in the row. It shows such a session as one that broke off
and may run turns there; the next mag that knows the field finds them in the transcript, and sends nothing.

## The modules

Factories (`createSessions`, `createMemory`, …) are put together in `src/main/index.ts`. Only `index.ts`,
`drawings.ts`, `leaves.ts` and `menu.ts` load Electron, so the tests run the rest in plain Node.

### `src/main`

| File | What it is responsible for |
|---|---|
| `index.ts` | the app: the window, the IPC handlers, opening a workspace, quitting, and wiring everything below |
| `sessions.ts` | the sessions: starting and resuming `claude`, typing messages, status from hooks, closing, deleting |
| `session-file.ts` | reading and writing `.mag/sessions.json`, also when two mags share it |
| `proc.ts` | a program in a pseudo-terminal (node-pty) |
| `screen.ts` | what stands on a terminal's screen, as lines |
| `hook-server.ts` | the HTTP server for hooks and for mag's tools, and the settings a session is started with |
| `asks.ts` | permission requests and questions held open until the person answers |
| `heard.ts` | `heard.log`: every hook event and what mag made of it, for looking up later |
| `context.ts` | the text a session is given at its start, in parts |
| `workspace.ts` | the `.mag` folder: topics, their files and paths, the working folder |
| `chosen.ts` | a folder before it is the workspace: whether it is one already, a repository, or holds repositories |
| `join.ts` | a workspace that becomes a topic of another one: its topics, sessions, journal and what was on of its schedules |
| `frontmatter.ts` | the front matter of a `context.md` |
| `folder.ts` | what a working folder gives a session, read from its files: rules, skills, hooks, servers, Claude Code's memory |
| `memory.ts` | the topic's memory: the page, the chat with its receipts, what each session is told |
| `decisions.ts` | recording, changing and undoing decisions in the topics' files |
| `journal.ts` | writing the journal of the person's words |
| `go-back.ts` | taking a conversation back in Claude Code's own menu, read off its terminal |
| `news.ts` | what each open session was told of the decisions it works by, and telling it what changed |
| `seen.ts` | the states and descriptions each session has as their files say them, so that it writes over nothing it does not know |
| `state-length.ts` | who made a state long, for the one word about what that costs |
| `ends.ts` | telling a session that work it gave out has ended |
| `given-work.ts` | whose a turn is: which given work it was for, or the person's own |
| `sources.ts` | a new session that goes on from a closed one or a report, or takes the place of one: what it is given, what it takes over |
| `outside.ts` | decisions that changed in a file without mag |
| `people.ts` | whose decision it is, in a repository several people commit to |
| `copies.ts` | mag's copies of conversations, for when Claude Code has deleted its transcripts |
| `last-run.ts` | what a run of a schedule came to, for the next one |
| `topic-of-session.ts` | a topic made of a session, and taking that back |
| `removals.ts` | what goes to the Trash with a deleted session, also when that was broken off |
| `safe-write.ts` | changing a file that others write to at the same time |
| `transcript.ts` | finding and reading Claude Code's transcripts |
| `chat-watch.ts` | telling the window when the files a chat is read from change |
| `agents.ts` | the agents a session sent, read from the files Claude Code keeps of them |
| `find.ts` | the search over what is written and what was said |
| `schedules.ts`, `schedule-files.ts` | running schedules by the clock; their files |
| `agent-tools.ts`, `mcp.ts` | mag's tools for agents; the part of MCP they need |
| `connectors.ts`, `catalog.ts` | the Connectors page over `claude mcp` and `claude plugin`; what can be picked |
| `drawings.ts` | serving and checking what the `draw` tool drew |
| `pictures.ts`, `files.ts` | pictures put to a message; a file for the viewer, and what a file put to a message is now |
| `leaves.ts` | what leaves mag for another app: a file opened in its app or shown in Finder, a link in the browser, and the name of that app |
| `pages.ts` | serving an HTML file and what stands in its folder to the viewer's frame |
| `at-files.ts` | the files of a folder, as git lists them, for `@` in the message box |
| `login-env.ts`, `login-shell.ts` | the environment of your own terminal; starting a program of yours with it |
| `find-claude.ts` | whether there is a `claude` |
| `key-helper.ts` | why an `apiKeyHelper` fails: run once more, shown without the key |
| `claude-settings.ts`, `compacts-at.ts` | the settings files Claude Code reads for a session; where it sums a chat up by itself |
| `settings.ts`, `updates.ts`, `menu.ts` | the app's settings, its updates, its menu |
| `one-mag.ts` | whether another mag has the workspace open, and when it was last closed |
| `go-on.ts` | having the sessions go on that mag cut off as it was closed, and those the usage limit broke off; sending a message again that Claude does not have, or may not have |
| `stand-in/claude.mjs`, `stand-in/set-up.ts`, `stand-in/mag.ts`, `stand-in/limit.ts`, `stand-in/talk-id.ts` | the stand-in for `claude` that the tests and `pnpm smoke` run; what the tests share to run it, a whole mag without its window, the usage limit, and ids for conversations |

### `src/shared`

Logic without side effects: no file system, no Electron, no DOM. Both sides and the tests load it.

| File | What it is responsible for |
|---|---|
| `types.ts` | the types both sides share, and `ApiChannels`: every call from the window to the main process |
| `status.ts` | a session's status after a hook event, whose event it is, and its mark |
| `transcript.ts`, `turns.ts`, `tail.ts` | a transcript as chat items; items as turns, and as the rows of the chat; only what was said |
| `conversation-copy.ts` | what a copy of a conversation keeps of the chat, and how it follows its transcript |
| `agents.ts` | how an agent a session sent stands, and what its row says |
| `decisions.ts`, `fit.ts` | reading and changing a file of decisions; fitting texts into a hook's limit |
| `journal.ts` | the journal's lines, and reading them |
| `needs.ts` | what a session proposed and only the person's word does |
| `asks.ts`, `ask-always.ts`, `screen-ask.ts` | what a session asks, in words, for its card and its row; "don't ask again"; a question read off the terminal, and whether something stands in the place of the prompt |
| `closing.ts` | what closing a session stops, and what goes on without it, in words |
| `ends.ts`, `process-end.ts`, `nothing-needed.ts`, `news.ts` | words for work that ended, a process that ended and the message that has its session go on, an answer the person does not need, decisions that changed |
| `usage-limit.ts` | a turn the usage limit broke off: its refusal in the transcript, until when the limit stands, and when the session goes on by itself or why not |
| `schedule.ts`, `when.ts` | runs and permission modes of schedules; cron lines and moments |
| `connectors.ts`, `plugin-catalog.ts` | what `claude mcp` and `claude plugin` print |
| `server-draft.ts` | a server of the person's own, read from its guide |
| `tree.ts`, `search.ts`, `find.ts` | the sidebar's tree, ⌘K by name, finding words in a text |
| `whose.ts`, `roles.ts`, `source.ts` | whose a session and given work are now; what a session is to the others; what a new one goes on from |
| `results.ts`, `session-index.ts` | what the work came to, for the page, and how a session stands, in words: what it wants of the person, why it stopped, what it waits for; what a session holds, for its panel |
| `folder.ts` | how the window names a working folder and says what it gives a session |
| `session-info.ts`, `start-picks.ts` | model, effort, mode and context of a session; what a topic's next session starts with |
| `switch-cost.ts`, `context-used.ts` | what another model costs a chat now; how much of its room a chat has used |
| `go-back.ts`, `reply.ts` | where a conversation can go back to, and reading the menu of `/rewind`; a reply's quote |
| `draft.ts`, `pictures.ts`, `drawing.ts` | a draft in the terminal; pictures and files in a message; a drawing's page |
| `page.ts` | an HTML file shown as a page: its address, what it may load, where its links lead |
| `at-files.ts` | a file being named with `@` in a message: where it is typed, which files fit, the best first |
| `kept-drafts.ts` | what is typed and not sent, with what is picked for the one session it starts, as it is kept between two runs of the app, and by which place: a topic's box, or what it goes on from |
| `outside-steps.ts` | which steps changed something outside this computer |
| `topic-files.ts`, `quit.ts`, `time.ts` | the backlog as a list; what quitting cuts off; times in words |

### `src/renderer/src`

| File | What it is responsible for |
|---|---|
| `main.tsx`, `app.tsx` | the entry; the window's state, its keys, and which place is shown |
| `sidebar.tsx`, `palette.tsx`, `crumbs.tsx` | the tree, ⌘K, the way down to a place |
| `topic-view.tsx`, `topic-page.tsx` | a topic: its page and the box that starts a session |
| `knowledge.tsx`, `page-parts.tsx` | what the topic remembers for its sessions, in one line of the page; sections, folds and rows |
| `session-view.tsx`, `chat-view.tsx` | a session as chat or terminal; the chat |
| `conversation.tsx` | reading the chat (`useChat`) and drawing its rows |
| `composer.tsx`, `drafts.ts`, `at-files.ts` | the message box with its menus for `/` and `@`; what is typed and not sent; the files asked for |
| `acts.tsx` | what one can do with a message: reply, edit, go back to it, copy |
| `sources.tsx` | what a new session goes on from, above its box, and what a session it takes the place of had given out |
| `run-bar.tsx`, `start-options.ts` | model, effort, permission mode and context under the box |
| `catalog.ts`, `model-chips.tsx`, `started-row.tsx` | the models and commands there are; the lists of models and efforts; a session the agent started, as a line in its chat |
| `ask-card.tsx`, `screen-card.tsx` | an ask of the harness: through its hook, or read off its terminal |
| `needs-card.tsx`, `which-card.tsx` | a session a session proposes to start or close; two statements to pick from |
| `receipts.tsx`, `work.tsx`, `steps.tsx`, `trace.tsx`, `ended.tsx` | what stands under and between messages |
| `agents.tsx`, `agent-view.tsx` | an agent's row and the line of those at work; an agent's conversation beside the chat |
| `prose.tsx`, `mermaid.tsx`, `drawing.tsx`, `pictures.tsx`, `clamp.tsx` | text, diagrams, pictures and files in the chat |
| `terminals.ts` | one xterm per session |
| `schedule-page.tsx`, `connectors-page.tsx`, `plugin-options.tsx` | a schedule's page; the Connectors page |
| `viewer.tsx`, `session-panel.tsx`, `panel-shown.ts` | a file beside the chat; the panel of a session, and whether it is shown |
| `file-acts.ts` | what a click on a file does, wherever the file stands, and the words of its menu |
| `layers.ts` | what is open over the window: Esc closes the one on top, and the window's own keys wait |
| `first-screen.tsx`, `update-line.tsx` | before there is a workspace, and what a chosen folder becomes; a newer mag |
| `folder-line.tsx` | "Runs in …" under a box: the working folder, what it gives, and where to change it; "Still has the context of …" under the chat of a moved session |
| `claude-pick.tsx`, `helper-why.tsx` | which `claude` sessions run; why its key helper fails |
| `ui/` | parts without mag in them: the Markdown reader (`markdown.ts`, `markdown-view.tsx`), code in its colours (`highlight.ts`), panes, tokens |
| `copies-told.tsx` | the one notice that mag copies what is said in every session |
| the rest | small parts: menus, popovers, icons, the theme, stored view state |

### `src/preload`

| File | What it is responsible for |
|---|---|
| `index.ts` | the bridge: `window.mag` with `invoke`, the terminal's `write` and `resize`, the listeners, and `pathOf` for a file dropped into the window |
| `api.ts` | `api()`, the typed way to that bridge from the window |

## Variables

For development and tests; in everyday use none of them is needed.

| Variable | What it does |
|---|---|
| `MAG_CLAUDE` | another `claude` to run, by path or name; goes before the one set in the window |
| `MAG_WORKSPACE` | opens this workspace without asking |
| `MAG_USER_DATA` | another folder for the app's own data (settings, window state, which schedules are on) |
| `MAG_BACKGROUND=1` | starts without showing the window |
| `MAG_LOGIN_ENV=1` | asks the shell for its environment also when mag was started from a terminal |
| `MAG_GATHER_MS` | how long ends of work are gathered before a session is told of them, in place of twenty seconds |
| `MAG_OPENS` | a file: what mag would open in another app or show in Finder is written there, a line each, and nothing leaves mag; what it would put into the Trash goes to a folder beside that file |
| `MAG_CHOOSES` | a file: the folder it names is what the person "chose" where mag would show the system's folder dialog (for the workspace, for a topic or a session), and the dialog is not shown |
| `MAG_SHOTS_KEEP` | for `site/shots/shoot.mjs`: keeps the folder it made, to look into |

mag sets two itself, in the environment of each session's process, and reads neither:

| Variable | What it is |
|---|---|
| `MAG_SESSION` | mag's id of the session; the hooks send it back as `x-mag-session` |
| `MAG_KEY` | the key the session shows mag's tools, as `x-mag-key`; new with every start |

`site/shots/app.mjs` sets `MAG_SHOTS_NODE` for its own stand-in (`site/shots/claude`): the Node to run it with.

A build that is not packaged (`pnpm dev`) keeps its data in a folder of its own, `mag-dev`, so that it does not touch
the workspace you have open in the app you use.
