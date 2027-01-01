# Glossary

One word for one thing. The docs, the text in the app and the text agents read use the word in bold; "In the code"
says what it is called there. Where the code has another word for the same thing, it is named here, and the docs keep
to the one in bold.

## The workspace and its topics

- **workspace:** The one folder all your work in mag is in, usually the one that holds your repositories: each of them
  is a topic there. mag keeps everything of its own in its `.mag` folder. In the code: `Workspace`, `root`;
  `src/main/workspace.ts`.
- **chosen folder:** A folder you picked to be the workspace, as mag sees it before it opens it: a workspace already,
  one repository, or a folder whose repositories can each become a topic. In the code: `ChosenFolder`, `lookAt` in
  `src/main/chosen.ts`; `workspace:look`, `workspace:open`.
- **joined workspace:** A workspace that became a topic of another one, with its topics, decisions, sessions and
  journal; the folder it was in is that topic's working folder. In the code: `joinWorkspace` in `src/main/join.ts`,
  `JoinedWorkspace`.
- **topic:** A folder under `.mag/topics` with a `context.md`: a project, a feature, anything you work on. `.mag/topics`
  itself is the workspace's own topic. In the code: `Topic`; its `path` is `"payments/refunds"`, `""` for the workspace.
- **subtopic:** A topic inside another one. What the topics above it say holds for it too. In the code:
  `Topic.children`; "above" is `Above`, `chainOf`.
- **moved topic:** A topic put under another one, with its subtopics, sessions and schedules. Its path changes, and
  everything that names it by its path is written anew. In the code: `moveTopic`, `movedPath`, `topic:move`;
  `memory.moved`.
- **topic made of a session:** A subtopic made for a talk that has grown into a direction of its own, with the session and
  those under it that you ticked. In the code: `createTopicOfSession` in `src/main/topic-of-session.ts`,
  `topic:of-session`; `Session.describes` until the session was asked for the description.
- **order:** Which topic stands before which among those in one topic, as you put them; its `context.md` keeps it. A
  place in it, or in a topic, is a `Spot` in the code; `putInOrder`, `subfolders` in `src/main/workspace.ts`.
- **`context.md`:** The topic's file that says what it is: what it is for, for whom, and what it must not be or look
  like. A topic has no goal beside it; what is aimed at just now is in the state. It may open with front matter
  (`title`, `summary`, `cwd`, `order`). The docs call its text the description. In the code: the text is the `brief`
  (`TopicPage.brief`, `BriefNote`, `brief:undo`); the tool is `write_context`.
- **working folder:** The folder a topic's sessions run in: the `cwd` its `context.md` names, else that of the nearest
  topic above, else the workspace folder. Claude Code takes its `CLAUDE.md`, skills and own memory from it. A session
  keeps the one it started in. In the code: `resolveCwd`, `cwdTopic`, `setTopicFolder`; `StoredSession.cwd`,
  `folderOf`; what it gives is a `Folder`, read by `folderFacts` in `src/main/folder.ts`.
- **context:** What a session is given at its start, and again after `/clear` and a compaction: the description, the
  decisions, the state, what is open, in parts. In the code: `Context`, `CONTEXT_PARTS`, `buildContext` in
  `src/main/context.ts`.
- **goes by:** Said of a session and the topic it reads and records by: the one it last started in. It stands in the topic
  it is listed under, which is another one after a move, until it starts again. The window says "Still has the context of
  Refunds, until it starts again". In the code: `memory.goesBy`,
  `Session.goesBy` while the two differ; `startAgain` in `src/main/sessions.ts`.
- **seen, told:** What mag knows a session to have. Seen: a state or a description, as the session got it whole or wrote
  it; it writes over a file only while that says the same. Told: of each decision in its topic and above, whether it got
  all its words, only the first ones, or nothing, at its start, as news or with a message close to it. Both begin anew
  with each start. In the code: `src/main/seen.ts`; `Given` in `src/shared/fit.ts`, `src/main/news.ts`.
- **state:** `state.md`: where the topic's work stands, in a few lines, rewritten and not added to. Not the status of a
  session. In the code: `TopicFiles.state`; the tool is `write_state`; one that was written is a `StateWrite`.
- **cannot be read now:** Said of a file that a `context.md` names and that is not there, or that does not open: nobody
  knows what it says, which is not the same as nothing. In the code: `cannotBeRead` in `src/main/workspace.ts`,
  `unreadable`.
- **decision:** Something you settled that holds after today, written into the topic's `decisions.md` or the list its
  repository keeps. In the code: `record_decision`; `src/main/decisions.ts`.
- **entry:** One decision as it stands in a file: a list item, a table row or a dated line, with an id such as `^k3v9`.
  In the code: `Entry` in `src/shared/decisions.ts`.
- **in force:** The kind of a decision that holds. In the code: `EntryKind` `"force"`; `decided` for the tool.
- **leaning:** The kind of a decision you tend to and have not settled. In the code: `EntryKind` `"leaning"`.
- **turned down:** The kind of an option you said no to. It stays as one line under "Dropped", so that nobody offers it
  again. In the code: `EntryKind` `"dropped"`; `rejected` for the tool.
- **history:** `decisions-history.md`: what a later decision replaced or changed, and by what. In the code: `historyOf`,
  `Replaced`, `Amended`.
- **receipt:** The line under your message that says what was recorded from it, with Change and Undo; also that a
  description or a state was rewritten, with Undo. In the code: `Receipt`, `BriefNote`, `MessageNote`.
- **backlog:** `backlog.md`: what is still to be done in the topic, as a checklist the sessions read and keep. The window
  has no tasks: only what stands there under "Waiting on you" is on the page, as what only you can do. In the code:
  `TopicFiles.backlog`; `onlyYouIn`, `TopicPage.onlyYou`.
- **journal:** Your messages and what was recorded from them, in `.mag/journal`, one file per session, only added to. It
  stays on this computer. In the code: `src/shared/journal.ts` reads it, `src/main/journal.ts` writes it.
- **held, handed:** Where mag has a message Claude has not confirmed. Held: it waits in mag, and Claude does not have it.
  Handed: it went to Claude Code, and until the transcript has it nobody knows whether Claude began on it; the same is
  so of one from an older mag, which did not write down where it had it. In the code:
  `PutLine`, `Message.put`; `Unsent.unclear` for one whose process is gone.
- **not sorted:** A message of yours that no session has looked through yet for decisions; also one a session recorded
  something from without saying that this was all. In the code: `Waiting`, `Unsorted`; sorted by `record_decision` with
  `last`, by `no_decision` or by `message:settle`.

## Sessions

- **session:** A piece of work in a topic: one interactive `claude` in a terminal of its own, with its conversation. In
  the code: `Session`, `StoredSession`; `src/main/sessions.ts`.
- **Claude Code:** The program every session runs. In the code: the harness, in every comment and in the text agents
  read; `CLAUDE_BIN`.
- **agent:** The model at work in a session, as distinct from the session's row and process. In the code: "agent" in
  comments and tool texts.
- **an agent a session sent:** A helper the agent starts for one errand (Claude Code calls it a subagent): it has a
  conversation of its own and hands a report back, and leaves nothing in the list of sessions. An agent can send
  agents too. In the code: `AgentRun` on the call that sent it; `src/shared/agents.ts`, `src/main/agents.ts`.
- **the person:** You: whoever sits at the window. In the code: `"owner"` in `Author`; "the person" in comments and
  prompts.
- **child:** A session started from another one. It starts clean; a fork starts with a copy of the parent's
  conversation. Started by the person, or a fork, it runs with the model, effort and permission mode its parent has
  then; one an agent starts, with the model and effort that agent picked (`Session.agentPick`). In the code:
  `Session.parent`, `Session.fork`, `Launch`; `passesOn` in `src/main/sessions.ts`.
- **given work:** A message of another session's agent that has a session do something. It is unfinished from when
  Claude Code took it until a turn for it ends with nothing left that brings the session back by itself. What a session
  writes to the one that began it is no given work. In the code: `createGivenWork` in `src/main/given-work.ts`;
  `Journal.open` for what is unfinished.
- **report:** What a turn for given work ended with, on its way to the session that gave it. In the code: an `End` with
  `wake` and the `message` it answers, written as the journal's line `ended` and told once `given` names it;
  `waitingIn` in `src/shared/ends.ts`, `src/main/ends.ts`; `Report` for one that waits for a session you closed.
- **continue:** To have a new session go on from a closed one, or from a report that waits for one. It starts with that
  one's last answer, or the report, and is no child of it. Not the same as open again, which goes on with the same
  conversation, nor as going on by itself. In the code: `StartedFrom.continues`; `Source`, `SourceRef`;
  `src/main/sources.ts`, `src/renderer/src/sources.tsx`.
- **take over:** To put a new session in the place of a closed one that gave work out: its open child sessions in that
  topic stand under the new one, and the given work you leave ticked reports to it. It counts once the new session's first
  message was taken. In the code: `StartedFrom.tookOver`, `StartedFrom.tookWork`; the kind `coordinator` of a source.
- **whose it is:** A session is the one's that took it over last, else the one's it was started from; given work is the
  one's that took it over last, else the one's that gave it. In the code: `src/shared/whose.ts`, which every reader asks.
- **panel of a session:** What a session has, on the right of its chat: where it comes from, sessions, agents, what
  still runs, what came out. In the code: `SessionPanel`; the place on the right is shared with a file and an agent's
  conversation.
- **transcript:** The file Claude Code writes for a conversation. The chat is read from it; mag never writes to it. In
  the code: `findTranscript`, `transcriptReader`.
- **copy of a conversation:** What mag keeps of a transcript, in `.mag/journal/copies`: all that was said, and a line
  for each step, with the addresses of the pull requests it made. It is read when Claude Code has deleted the
  transcript, and no session goes on from it. In the code: `createCopies` in `src/main/copies.ts`, `keptItems`,
  `withLost` in `src/shared/conversation-copy.ts`.
- **turn:** From a message to the end of the answer to it. In the code: `nextStatus`; `rowsOf` in `src/shared/turns.ts`.
- **status:** Where a session stands, as its hooks say: `starting`, `working`, `needs-you`, `your-turn`, `closed`. In
  the code: `SessionStatus`, `nextStatus`.
- **mark:** The one sign a session has in every list: needs you, works, stopped, unread, waits, done. The tree draws none
  for done, which most are. Stopped is one whose last turn broke off on an error, and one that was cut off. In the code:
  `Mark` (there it is `failed`), `markOf` in `src/shared/status.ts`.
- **signal:** A mark you must not miss: needs you, stopped, unread or at work, in this order. Sessions with one are
  always listed, but for older runs of a schedule that stopped or were not read: they are a number on the latest run. A
  folded session shows the first of these its hidden ones have. In the code: `SIGNALS`, `signalOf` in
  `src/shared/tree.ts`.
- **folded session:** One whose sessions under it you put away into its row in the tree. A folded topic is apart from it.
  In the code: `TreeInput.foldedSessions`, `SessionRow.group`; kept in the window's `mag.folded-sessions`.
- **going back:** Taking a conversation to before a message of yours, to say it in other words or to go on from an
  earlier answer. Claude Code does it, in its `/rewind`. In the code: `goBack`, `session:go-back`, `placesIn` in
  `src/shared/go-back.ts`; what the conversation went back from is a `ChatItem` of the kind `left`.
- **permission mode:** How much a session does without asking, as Claude Code has it: Ask first, Accept edits, Plan,
  Auto, Bypass. In the code: `PermissionMode`: `default`, `acceptEdits`, `plan`, `auto`, `bypassPermissions`.
- **ask:** Something Claude Code asks before it goes on: a tool to allow, a question, a plan to approve. The work waits
  for the answer. The docs say "a permission, a question, a plan". In the code: `Ask`, `AskAnswer`, `createAsks`; the
  `PermissionRequest` hook; `ask:answer`.
- **dialog:** Something Claude Code opens in its terminal in the place of its prompt, and tells no hook of: an offer after
  a turn, a menu, a page of settings. It takes the keys, so what you send waits until it is gone. In the code:
  `Session.dialog`, `hasDialog` in `src/shared/screen-ask.ts`.
- **need:** A session that a session proposes to start, close or open again: only your word does it, so it stands at
  the end of the chat with two buttons and marks the session until you press one. The docs say "what a session
  proposes". A question is no need: it is in the answer, or an ask. In the code: `Need`, `Session.needs`,
  `need:answer`; `Session.proposal` is the id of the need a session was created from. A `sessions.json` of before
  2026-12-28 also has needs of the kinds `ask` and `seen` (questions) and `Need.past`: they mark nothing; the chat of
  the session shows their words until you write there.
- **hook:** A call Claude Code makes to mag at an event of a session: it started, a tool ran, the turn ended. Status and
  context both come this way. In the code: `HookEvent`; `hookSettings` and `startHookServer` in
  `src/main/hook-server.ts`.
- **mag's tools:** What an agent can do in mag: one MCP server named `mag`, served by the main process. A tool's full
  name is `mcp__mag__<name>`. In the code: `TOOLS` in `src/main/agent-tools.ts`; `TOOLS_SERVER`; `src/main/mcp.ts`.
- **stand-in:** A script that behaves like `claude` without a model or a network. The tests and `pnpm smoke` run it. In
  the code: `src/main/stand-in/claude.mjs`.

## What becomes of a session

Words that are easy to mix up. "Closed" means two things in the code; the docs use it only for the first.

- **closed:** You chose Close, or said so in a session. Its process ends, and it is listed only under
  All. Its conversation, its journal and its row are kept, and what was going then, until it begins a turn. Open again,
  or a message to it, brings it back. In the code: put away (`putAway`, `session:put-away`); it sets `hidden: true` and
  the status `closed`; what stopped is `Session.stopped`, its words are in `src/shared/closing.ts`.
- **hidden:** Not open: a session you closed, or one that has not run here yet. It has no mark. In the code:
  `Session.hidden`, `startsHidden`; the mark `quiet`.
- **without a process:** The status `closed`: nothing runs, and the next message resumes the conversation
  (`claude --resume`). Every session is so after mag quits, also one that is still open. In the code:
  `SessionStatus` `"closed"`; `rest` ends a process and changes nothing else.
- **cut off:** Its process ended while it was going: mag was closed, the process broke off, or you had the session start
  again in another topic in the middle of its work. In the code: `Session.ended`, `CutOff`; `src/shared/process-end.ts`;
  of one that started again `Session.stopped`, `isCutByStartingAgain` in `src/shared/status.ts`.
- **going on by itself:** mag has a session go on without you, once: one it cut off, after it was closed, and one whose
  turn the usage limit broke off, when that is over. In the code: `haveItGoOn`, `toGoOn`, `createGoOn` in
  `src/main/go-on.ts`; `goOnText`, `limitOverText`, `isGoOn` for what the session is told.
- **usage limit:** How much Claude answers you in some hours or a week, by your plan; Claude Code refuses a turn over it,
  and mostly says until when. In the code: `USAGE_LIMIT`, `limit` on the refusal in the chat; `Session.goesOn` while a
  session waits for its end, `Session.leftAtLimit` for why one does not, `Session.refusedUntil` while
  mag begins no turn there.
- **deleted:** Out of mag for good. Its transcripts, its copies and its journal go to the Trash, and its id stays in
  `sessions.json`, marked, so that no older copy of the list brings it back. Its child sessions stay. A transcript
  another session goes on with is kept. In the code: `remove`, `session:delete`, `delete_session`; a row with
  `"deleted": true`.

A deleted topic is its folder in the Trash, with every session in it deleted. In the code: `topic:delete`.

## Schedules and connectors

- **schedule:** A file in a topic's `schedules` folder: when it runs, and with what. Whether it is on is kept on this
  computer, not in the file. In the code: `Schedule`, `ScheduleDraft`; `src/main/schedules.ts`.
- **recipe:** The text of a schedule: the first message of every run. In the code: `ScheduleDraft.recipe`.
- **run:** A session a schedule started, by the clock or by hand. It is a session like any other. In the code:
  `Session.schedule`, `Session.hand`; `runsOf`, `startRun`. What the last one came to is told to the next: `cameTo` in
  `src/main/last-run.ts`, the part `last-run` of the context.
- **connector:** An MCP server or a plugin of your Claude Code. mag keeps no list of its own. In the code: `Connectors`,
  `Connection`; `src/main/connectors.ts`.
