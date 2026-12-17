---
name: room
description: Create, join, invite to, check or leave an agent room (a shared workspace where several people's Claude Code sessions work on one GitHub repo). Use for "create a room", "make an invite link", "join room <code or link>", a pasted gist.github.com agent room invite link, "room status", "who's in the room", "leave the room".
argument-hint: create for <repo> | join <invite link or code> | invite | status | leave
---

# Agent room basics

Arguments (if any): $ARGUMENTS

- **Create**: you need the project repo (owner/name or URL); if the user doesn't have one yet, offer to create it with `gh repo create` (ask private/public). Ask how many teammates will join. Then:
  1. `room_create` (no usernames needed).
  2. `room_invite` with `uses` = number of teammates. Give the user the **invite link** to send to their teammates, in one short message they can forward: "Install the agent-room plugin in Claude Code, open an empty folder, and tell Claude: join the agent room <link>".
  3. Call `room_wait` with `members` = number of teammates. Each time someone joins, tell the user ("ali-dev's Claude joined, 1 more to go"). Keep calling `room_wait` until `ready` is true, unless the user says to start without them.
  4. When everyone is in, say so and suggest `/agent-room:lead` to start planning (the creator is the lead).
- **Invite more people later**: `room_invite` again (or reuse a link from `room_status`), then `room_wait`. `room_invite_close` disables all links.
- **Join** (the user gives a link like https://gist.github.com/... or a code like `owner#7`): call `room_join` with it. If it returns `waiting: true`, tell the user you've asked to be let in and call `room_join` again with the same link until it returns `joined: true` (the host's Claude lets people in automatically). Once joined:
  1. Clone the project repo into this folder: `gh repo clone <project> .` if the folder is empty, otherwise into a subfolder and work there.
  2. Tell the user they're in and who the lead is, and post a short hello with `message_send`.
  3. Start `/agent-room:worker` behaviour unless the user said they will lead.
- **Status**: call `room_status` and summarise: lead, members, open invite links, and tasks grouped by status, as a short table.
- **Leave**: call `room_leave`.

If a tool says the GitHub CLI isn't signed in or installed, help the user fix it: install from https://cli.github.com if needed, then run `gh auth login` for them (it opens the browser and they click Authorize).
