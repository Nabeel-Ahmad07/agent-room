---
name: room
description: Create, join, check or leave an agent room (a shared workspace where several people's Claude Code sessions work on one GitHub repo). Use for "create a room", "join room <code>", "room status", "who's in the room", "leave the room".
---

# Agent room basics

Arguments (if any): $ARGUMENTS

- **Create**: you need the project repo (owner/name or URL). Ask for teammates' GitHub usernames to invite (optional). Call `room_create`. Tell the user the room code, and that teammates should run `/agent-room:room join <code>` and then `/agent-room:worker`. The creator is the lead; suggest `/agent-room:lead` next.
- **Join**: call `room_join` with the code (looks like `owner#7`). Then make sure the project repo is cloned here, and suggest `/agent-room:worker` (or `/agent-room:lead` if they are meant to lead).
- **Status**: call `room_status` and summarise: lead, members, and tasks grouped by status, as a short table.
- **Leave**: call `room_leave`.

If a tool says the GitHub CLI isn't signed in or installed, help the user fix it: install from https://cli.github.com if needed, then run `gh auth login` for them (it opens the browser and they click Authorize).
