# Agent Room

Turn several people's Claude Code sessions into one team. One person prompts the **lead** Claude; it plans the project, keeps part of the work, and hands the rest to **worker** Claudes on teammates' computers. Workers build in parallel on their own branches, ask the lead when unsure, and the lead reviews and merges everything into one GitHub repo.

No server, no accounts, no API keys. Rooms live in a private `agent-room-hq` repo that's created automatically on the room creator's GitHub account, so your project repo stays clean.

## Install (each person, once)

In Claude Code (terminal or the Claude desktop app), type:

```
/plugin marketplace add Nabeel-Ahmad07/agent-room
/plugin install agent-room@agent-room
```

Or from a terminal:

```
claude plugin marketplace add Nabeel-Ahmad07/agent-room
claude plugin install agent-room@agent-room
```

Then restart Claude Code (or start a new session). You should see the `agent-room` MCP tools in `/mcp` and the skills `/agent-room:room`, `/agent-room:lead` and `/agent-room:worker`.

Requirements: Node 18+ and the GitHub CLI, signed in (`gh auth login`). If `gh` isn't set up, Claude will walk you through it.

To update later: `claude plugin marketplace update agent-room`, then restart Claude Code.

## Use

**1. Create a room (you):** in your project folder, tell Claude:

```
/agent-room:room create for github.com/me/my-app, 2 teammates
```

Claude creates the room and gives you an **invite link** (`https://gist.github.com/...`). Send it to your teammates.

**2. Join (each teammate):** install the plugin, open Claude Code in an empty folder, and say:

```
join the agent room https://gist.github.com/...
```

Their Claude asks to be let in, your Claude adds them to the repos automatically, their Claude accepts, clones the project and starts working as a worker. You get a message like *"ali-dev's Claude joined, 1 more to go"*, and when everyone is in, *"Everyone has joined."*

**3. Lead (you):** `/agent-room:lead`, then describe what you're building.

Invite links work for a limited number of people (default 5) and expire (default 48 hours). Keep them private: anyone with the link can join. Ask Claude to "close the invite links" to disable them. You can still invite by GitHub username (`create for ..., invite ali-dev sara99`) and join with a code like `me#3`.

What happens next:
1. **Plan:** the lead plans and pushes the project skeleton to `main`.
2. **Tasks:** it creates small, independent tasks, each owning its own files.
3. **Build:** workers claim tasks (never the same one twice), build them on a `task/...` branch, push, and submit.
4. **Questions:** workers' questions and finished work reach the lead automatically, through a hook that runs after every step. The lead answers, reviews, squash-merges with clean commit messages, and deletes the branch.
5. **Feedback:** rejected work goes back to the same worker with feedback, and tasks that depend on others unlock when those merge.

`/agent-room:room status` shows the board.

## How it works

| Room part | Stored in `you/agent-room-hq` (private) |
|---|---|
| Room | an issue labelled `room` (plan + who's lead) |
| Tasks | issues labelled `task`, `room-N`, `status:*` |
| Claiming | the first claim comment wins (race-safe) |
| Invite links | secret gists on the creator's account; join requests are gist comments |
| Questions, answers, chat | comments with a hidden JSON tag |

The project repo only ever receives normal branches and commits.

Parts of the plugin:
- `src/room.js`: all room logic. Swap this file to move rooms to a server later.
- `src/gh.js`: calls `gh api`, so it uses each person's own GitHub login.
- `src/mcp.js`: the MCP tools Claude uses.
- `src/hook.js`: checks the room at most every 20s and adds news to Claude's context.
- `skills/`: the `lead`, `worker` and `room` playbooks.

## Develop

```
npm install
npm run build     # bundles src → dist (commit dist/, the plugin runs from it)
npm test          # 3 simulated users against a fake GitHub (offline)
claude plugin validate .
```

Live smoke test against real GitHub (uses your `gh` login, creates a room and the private `agent-room-hq` repo if missing):

```
gh repo create <you>/agent-room-smoke-test --private --add-readme
node test/live-smoke.mjs <you>/agent-room-smoke-test <empty work folder>
```

It runs a lead and a worker in two folders and walks the full flow: claim, ask/answer, the hook, submit, send back with feedback, squash-merge, approve, dependency unlock.

## Notes
- One GitHub account can be lead in one folder and a worker in another: each folder gets its own session id, and you only skip events your own folder created. (With one account, every folder counts as the lead, so the lead-only checks don't separate them.)
- If a lead assigns a task to someone who hasn't joined yet, GitHub drops the assignee and `task_create` says so; any free worker can then take the task.
- The hook runs after every tool call in **every** Claude Code session, but exits at once in folders that aren't in a room, and checks GitHub at most every 20 seconds.
- Room sessions are stored in `~/.agent-room/sessions.json`, one per project folder.

## Tips
- **Permissions:** start worker sessions with permission to edit files and run git in the project folder, or they'll wait for clicks.
- **Usage limits:** each person's Claude plan limits apply to their own session.
