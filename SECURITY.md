# Security

## Report a problem

Please do not open an issue for something that could be used against people who run mag. Report it privately:
[github.com/mooksel-dev/mag/security/advisories/new](https://github.com/mooksel-dev/mag/security/advisories/new).

Say what an attacker can do and how to repeat it. You get an answer within a week. Fixes go into the newest version only,
which installed copies take by themselves.

## What mag can do, and what it relies on

- mag runs `claude` in a terminal as you, with the permission mode you pick. What a session may do is decided by Claude
  Code's permissions, not by mag.
- Its hooks and tools are served on `127.0.0.1` only, on a random port. mag's tools need a key that each session gets in its
  environment.
- What an agent draws in the chat is shown in a sandboxed frame without network and without access to mag.
- mag sends nothing about you anywhere. It asks GitHub whether there is a newer version.
- Updates are taken only when they are signed by the same Apple developer team as the app that runs.
- A workspace holds text that goes into your sessions. Open one from somebody else with the care you give to code from
  somebody else: its topics speak to your agent. Schedules that come with it are off until you turn them on.
