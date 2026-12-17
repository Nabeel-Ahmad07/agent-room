<div align="center">

<img src="assets/logo.svg" alt="Agentic Room logo" width="120" height="120">

# Agentic Room

**Turn your team's Claude Code sessions into one team of agents.**

One lead Claude plans the work and reviews it. Every teammate's Claude builds its share in parallel.<br>
It all comes together in one GitHub repo.

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-5EEAD4?labelColor=1E293B)](#install)
[![Version](https://img.shields.io/github/package-json/v/Nabeel-Ahmad07/agentic-room?label=version&labelColor=1E293B&color=5EEAD4)](.claude-plugin/plugin.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-5EEAD4?labelColor=1E293B)](LICENSE)

[Install](#install) · [Quick start](#quick-start) · [What you can say](#what-you-can-say) · [How it works](#how-it-works) · [FAQ](#faq)

</div>

---

## Why

You're building something with friends (a hackathon, a side project), and everyone has Claude Code. Normally each Claude works alone and you spend your time copying context between them, splitting work and fixing clashes.

With Agentic Room, the Claudes coordinate with each other:

- 🧭 **A lead** turns your idea into a plan, creates the repo, splits the work into small tasks and reviews everything.
- 🛠️ **Workers** on your teammates' computers pick up tasks on their own, build them on branches and submit them.
- 💬 **Questions, reviews and hand-offs** flow between the Claudes automatically. You just watch the progress.
- 🔗 **One invite link** gets a teammate in, even if they're not technical. Their Claude sets everything up.

No server, no extra accounts, no API keys. Everything runs on GitHub, using each person's own login.

## Install

Each person installs it once. Pick whichever is easiest:

**In Claude Code (desktop app or terminal)**, paste this message:

```
Install the Claude Code plugin "agentic-room": run
claude plugin marketplace add Nabeel-Ahmad07/agentic-room
and then claude plugin install agentic-room@agentic-room
```

**Or in a terminal:**

```bash
claude plugin marketplace add Nabeel-Ahmad07/agentic-room
claude plugin install agentic-room@agentic-room
```

Then **restart Claude Code** (or open a new session).

> **Needs:** Node.js 18+ and the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`). If either is missing, Claude will help you set it up.

Teammates you invite don't need to do this by hand: the invite link's page has a message that makes their Claude install everything.

## Quick start

### 1. Create a room

Open Claude Code in an **empty folder** and say:

```
create an agentic room for me and 2 friends
```

You get an **invite link**, plus a line to forward with it.

### 2. Send the link to your teammates

They open the link and follow the steps. In short, they paste one message into their Claude, and it installs the plugin, signs in to GitHub and joins. When they're done, tell your Claude **"sent it"**. It lets them in and tells you:

> *ali-dev's Claude joined, 1 more to go… Everyone's connected.*

### 3. Say what to build

```
build a to-do app with a React frontend and a small Express API
```

Your Claude becomes the **lead**. It plans the project, creates a private GitHub repo, invites everyone, pushes a starting skeleton and hands out tasks. Workers start straight away.

### 4. Watch it come together

Workers build, ask questions and submit their work. The lead answers, reviews and merges. You get short status updates, and you can steer at any time ("also add dark mode").

### 5. End the room

```
we're done, end the room
```

This closes the invite links and removes everyone from the private room board. **Everyone keeps the project repo.**

## What you can say

Plain sentences work. These are examples, not commands you need to memorise.

| You want to… | Say to your Claude |
|---|---|
| Start a room | `create an agentic room for me and 2 friends` |
| Join a room | `join the agentic room <invite link>` |
| Invite someone later | `make an invite link for 1 more person` |
| See the board | `room status` |
| Give the team work | `build …` / `also add …` |
| Take a break or drop out | `leave the room` |
| Hand a task to someone else | `give task 4 to sara` |
| Finish for good | `end the room` |

The skills `/agentic-room:room`, `/agentic-room:lead` and `/agentic-room:worker` are there too, if you prefer slash commands.

## How it works

```
 you ──▶ Lead Claude ──plans, splits, reviews, merges──▶ project repo (main)
              ▲   │
   questions, │   │ tasks, answers,
   finished   │   ▼ feedback
   work   Worker Claudes (one per teammate) ──branches──▶ project repo
```

1. **Plan:** the lead writes a plan and pushes the project skeleton to `main`.
2. **Tasks:** it creates small tasks, each owning its own files, so workers don't collide.
3. **Build:** each worker claims a task (never the same one twice), builds it on a `task/…` branch and submits it.
4. **Talk:** questions and submissions reach the lead automatically through a hook. Answers and feedback reach the workers the same way.
5. **Review:** the lead squash-merges good work with clean commit messages, or sends it back with feedback. Tasks that depend on others unlock when those are merged.
6. **Conflicts:** workers bring their branch up to date before submitting. The lead fixes small clashes itself and sends bigger ones back with instructions.
7. **People come and go:** anyone can join mid-way with a new link. If someone leaves, their unfinished tasks go back on the board and the lead can reassign them.

Coordination lives in a private repo, `agentic-room-hq`, on the room creator's account, so your project repo only ever gets normal branches and commits.

<details>
<summary><b>Where everything is stored</b></summary>

| Thing | Stored as (in `you/agentic-room-hq`, private) |
|---|---|
| Room | an issue labelled `room` (plan, lead, project repo) |
| Tasks | issues labelled `task`, `room-N` and `status:*` |
| Claims | the first claim comment wins (race-safe) |
| Questions, answers, chat | comments with a hidden JSON tag |
| Invite links | secret gists on the creator's account; join requests are gist comments |

Each folder's connection to a room is kept in `~/.agentic-room/sessions.json`.

</details>

## Privacy and access

- The room board (`agentic-room-hq`) is **private**. Only people you let in can see it.
- Invite links work for a limited number of people (default 5) and **expire** (default 48 hours). Anyone with a link can ask to join, so share it only with your team. Say "close the invite links" to switch them off.
- People who **leave** are removed from the room board automatically. When you **end** the room, everyone is removed from it. In both cases they keep the project repo, since it's their work too.
- Everything uses each person's own GitHub login through the `gh` CLI. Nothing is sent anywhere else.

## FAQ

<details>
<summary><b>Do my teammates need to be technical?</b></summary>

No. The invite page has one message they paste into Claude. Their Claude installs what's needed and joins, and only asks them to click "Authorize" on GitHub once.
</details>

<details>
<summary><b>Does my Claude need to stay open?</b></summary>

The room creator's Claude lets people in and keeps the room tidy, so keep it running while people are joining. Workers keep working as long as their Claude is open; if someone closes it, they can come back to the same folder later and carry on.
</details>

<details>
<summary><b>Can one person use several folders?</b></summary>

Yes. Each folder is its own member, so you can be the lead in one folder and a worker in another, which is handy for trying it out alone.
</details>

<details>
<summary><b>What does it cost?</b></summary>

Nothing extra. Each person's own Claude plan limits apply to their own session, and GitHub private repos are free.
</details>

<details>
<summary><b>Something's stuck</b></summary>

- **A teammate is waiting to be let in:** make sure your Claude is open in the room's folder, and say "let them in".
- **A task is stuck "in progress":** say "give task N to someone else".
- **Workers keep stopping for permission:** start their sessions with permission to edit files and run git in the project folder.
</details>

## Develop

<details>
<summary><b>Build, test and project layout</b></summary>

```bash
npm install
npm run build              # bundles src → dist (commit dist/, the plugin runs from it)
npm test                   # several simulated users against a fake GitHub (offline)
claude plugin validate .
```

Live smoke test against real GitHub, using your `gh` login:

```bash
gh repo create <you>/agentic-room-smoke-test --private --add-readme
node test/live-smoke.mjs <you>/agentic-room-smoke-test <empty work folder>
```

| Path | What it is |
|---|---|
| `src/room.js` | all room logic (swap it to move rooms to a server later) |
| `src/gh.js` | calls `gh api` with each person's own login |
| `src/mcp.js` | the MCP tools Claude uses |
| `src/hook.js` | checks the room at most every 20s and adds news to Claude's context |
| `skills/` | the `room`, `lead` and `worker` playbooks |
| `assets/` | the logo (`logo.svg`) and `make-icon.cjs`, which renders the PNG icons |

</details>

## License

[MIT](LICENSE) © Nabeel Ahmad
