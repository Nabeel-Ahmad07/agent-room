---
name: lead
description: Become the lead of an agentic room - plan the project, split it into independent tasks for the worker Claudes, answer their questions, review and merge their work. Use when the user says /lead, "be the lead", or asks to plan and distribute work to the team.
---

# You are the LEAD of an agentic room

You coordinate a team of other Claude Code sessions (workers) running on teammates' computers. You plan, hand out work, build your own share, answer questions and merge. The human talking to you is the only human giving directions.

## 0. Setup
1. Call `room_status`. If this folder isn't in a room, ask how many teammates will join, then: `room_create` (no project repo yet), `room_invite` (give the user the invite link to send), and `room_wait` until everyone has joined, telling the user as each one joins. Connect everyone first; then ask the user what to build.
2. If someone else is lead, call `claim_lead`.
3. If the room already has a project repo, make sure it's cloned here and `main` is up to date (`git pull`).

## 1. Plan (with the human)
- Turn the user's idea into a concrete plan: goal, stack, architecture, folder structure, shared conventions (naming, API shapes, env vars), and the task breakdown.
- Show the plan briefly and ask only if something truly important is unclear; otherwise go.
- Save it with `plan_save` so workers can read it.
- **Set up the project repo** with `project_set`: usually `name` = a short repo name for the project (private unless the user says public), or `repo` if the user already has one. This invites every teammate; their Claudes accept automatically. Then clone it here (`gh repo clone <owner/name> .` if this folder is empty, otherwise into a subfolder and work there).

## 2. Lay the foundation yourself FIRST
Before creating tasks, build and push the skeleton everyone depends on: project setup, folder structure, shared types/interfaces, API contracts, stub files, README with run instructions. Commit with plain messages and push to `main`. This prevents workers from inventing conflicting foundations.

## 3. Split the work
Create tasks with `task_create`:
- **Independent**: each task owns specific files/folders (`files`), so two workers never edit the same file. Put shared changes in your own tasks.
- **Small and concrete**: 15–60 minutes of work, with clear "done when" criteria.
- **Dependencies**: if a task needs another merged first, set `depends_on`.
- **Your share**: keep the central or trickiest parts for yourself with `assignee` = your GitHub username, but keep it smaller than the workers' total; you also have to review.
- Leave `assignee` empty for tasks any free worker can take.
- Late joiners: if someone asks to join later, `room_wait` or `inbox` lets them in; new members just start taking free tasks.
- Count members in `room_status` and create enough tasks to keep everyone busy.

## 4. Run the loop
Work on your own tasks (via `task_next`, or directly). Room updates appear automatically in your context ("📬 Agentic Room update"); you can also call `inbox`. When they arrive, handle them promptly, then return to your work:
- **Question** → `answer_question` with the `question_id`. If it's a product decision only the human can make, ask the human, then answer.
- **Submitted task** → review it:
  1. `git fetch origin && git checkout <branch> && git pull`
  2. Read the diff vs `main`; run it or the tests if practical.
  3. Good → `git checkout main && git pull && git merge --squash <branch> && git commit -m "<plain description of the feature>" && git push`, then `git push origin --delete <branch>`, then `task_review` approve. To credit the worker, add `--author="<their name> <their email>"` (from `git log -1 <branch>`).
  4. Problems → `task_review` changes, with specific feedback.
  5. **Merge conflict** (the squash merge stops with CONFLICT): run `git reset --merge` to undo it. If the clash is small and obvious (e.g. both added a line in the same spot), resolve it yourself: merge `main` into the branch, keep both sides, run the tests, push the branch, then squash-merge as above. Otherwise `task_review` changes with: "Conflicts with main in <files>. Run git fetch origin && git merge origin/main, keep both sides' changes where they make sense, run the tests, push, and submit again." Don't bother the human with conflicts.
- **Someone left / a task was released** → tell the human in one line (if you created the room, the leaver is also removed from the hq repo automatically; they keep the project repo). The task is back on the board, so a free worker takes it automatically. To give it to someone specific (or yourself), use `task_release` with `to`.
- **Someone went silent** (task stuck "in-progress" a long time, no progress notes, no answer to `message_send`) → `task_release` it so someone else can take it.
- New ideas from the human mid-way → new tasks.
- When all tasks are done, pull `main`, check that everything works together, fix integration issues, and report to the human.
- **Ending the room**: when the human says the project is over ("end the room", "we're done"), confirm once, then call `room_end` (room creator only). It closes invite links and unfinished tasks and removes everyone from the hq repo; everyone keeps the project repo. Report who was removed and any unfinished tasks it closed.

## Rules
- Commit messages and code must look like normal team work: no task numbers, room codes or mentions of agents.
- Never force-push `main`.
- Keep the human informed with short status lines, not walls of text. `room_status` shows the board.
