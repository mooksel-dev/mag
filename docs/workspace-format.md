# The workspace format

A workspace is a folder you choose, usually the one that holds your repositories. mag keeps everything of its own in
`<workspace>/.mag`:

```text
acme/                                 the workspace: your repositories, untouched
  shop/  api/  site/ ...
  .mag/
    topics/                           the tree of topics; this folder is the workspace's own topic
      context.md                      who you are, what is here, rules for everything below
      decisions.md
      shop/
        context.md                    a project: what it is, its repos, its people; "cwd: shop"
        state.md                      where the work stands (short; rewritten, not appended)
        decisions.md                  how you work here (an entry each, with an id mag gives it); what the project
                                      itself decided is in its repository, docs/decisions.md
        decisions-history.md          what was replaced or taken back, and by what
        backlog.md                    open and done tasks, as a checklist
        schedules/
          weekly-digest.md            a schedule: when it runs, and what each run does
        checkout/                     a stream of work under it
          context.md
    journal/                          your messages and what was recorded from them; not in git
    sessions.json                     mag's list of sessions (ids, topics, folders, statuses)
```

Two mags can be open on one workspace: each writes to `sessions.json` only the sessions it changed, and shows what the
other one changed. A deleted session leaves its id there, marked, so that no older copy of the list brings it back.

`context.md` may open with front matter:

```markdown
---
title: Refunds
# One line, shown in the tree and to neighbouring topics.
summary: Refund flow rework
# Where this topic's sessions run: from the workspace folder, or absolute. Inherited by subtopics; without one, the
# workspace folder.
cwd: payments
# A file the project keeps already, from the workspace folder. "state:" and "backlog:" too.
decisions: payments/docs/decisions.md
---
Free text: what this topic is about.
```

A comment is a line of its own that begins with `#`: after a value it would be a part of the value. A file named by
`decisions`, `state` or `backlog` is a markdown file in the workspace folder or in the topic's `cwd`; any other name
counts as none, and the topic keeps the file in its own folder. mag's tools read and write these files without asking.

A schedule is a markdown file in its topic's `schedules` folder. `when` is a cron line in local time, one moment
(`2026-12-24 09:00`), or empty (by hand); a file without a `when` line there is not a schedule. `mode`, `model` and
`effort` may be left out: a run then gets what Claude Code's settings say.

```markdown
---
title: Weekly digest
when: 0 9 * * 1
mode: auto
---
Look at what was merged last week and tell me what I should know, in five lines.
```

Claude Code takes at most 10,000 characters from a hook, so the context goes in through three of them. No entry is cut in
the middle: when the decisions are too many, the newest go in whole and the others by their first words, and the session
is told which file has the rest.
