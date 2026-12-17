---
name: room
description: Create, join, invite to, check, leave or end an agentic room (a shared workspace where several people's Claude Code sessions work on one GitHub repo). Use for "create a room", "make an invite link", "join room <code or link>", a pasted gist.github.com agentic room invite link, "room status", "who's in the room", "leave the room", "end the room", "we're done with the room".
argument-hint: create | join <invite link or code> | invite | status | leave | end
---

# Agentic Room basics

Arguments (if any): $ARGUMENTS

- **Create**: no project repo is needed yet (the lead creates it later, once it has the task). Ask how many teammates will join. Then:
  1. `room_create` with no project (only pass `project` if the user names an existing repo they want to use).
  2. `room_invite` with `uses` = number of teammates. **Immediately** write the user a message with the **invite link** and one short line they can forward: "Open this link and follow the steps; your Claude sets everything up: <link>". (The link's page has a copy-paste message that makes their Claude install everything and join.) Do this before anything else and **end your turn there**, asking them to tell you once they've sent it: they can't invite anyone until they see the link.
  3. When they reply (e.g. "sent it", "she's joining"), call `room_wait` with `members` = number of teammates. Each time someone joins, tell the user ("ali-dev's Claude joined, 1 more to go"). Keep calling `room_wait` until `ready` is true, unless the user says to start without them.
  4. When everyone is in, say so: "Everyone's connected. Tell me what to build and I'll plan it, set up the repo and hand out the work." Then act as the lead (`/agentic-room:lead`).
- **Invite more people later**: `room_invite` again (or reuse a link from `room_status`), then `room_wait`. `room_invite_close` disables all links.
- **Join** (the user gives a link like https://gist.github.com/... or a code like `owner#7`): call `room_join` with it. If it returns `waiting: true`, tell the user you've asked to be let in and call `room_join` again with the same link until it returns `joined: true` (the host's Claude lets people in automatically). Once joined:
  1. If the room already has a project repo, clone it into this folder (`gh repo clone <project> .` if empty, otherwise into a subfolder). If not, that's normal: the lead creates it once it gets the task; you'll clone it then.
  2. Tell the user they're in and who the lead is, and post a short hello with `message_send`.
  3. Start `/agentic-room:worker` behaviour unless the user said they will lead.
- **Status**: call `room_status` and summarise: lead, members, open invite links, and tasks grouped by status, as a short table.
- **Leave**: call `room_leave`.
- **End** (the project is over; room creator only): confirm once with the user ("This closes the room for everyone and removes them from your agentic-room-hq; everyone keeps the project repo. End it?"), then call `room_end` and report who was removed and any unfinished tasks it closed. If you're not the creator, suggest `room_leave` instead.

If a tool says the GitHub CLI isn't signed in or installed, help the user fix it: install from https://cli.github.com if needed, then run `gh auth login` for them (it opens the browser and they click Authorize).
