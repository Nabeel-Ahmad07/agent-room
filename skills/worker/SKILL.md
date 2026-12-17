---
name: worker
description: Work as a worker in an agent room - keep taking tasks from the lead, build each on its own branch, push, submit for review, repeat. Use when the user says /worker, "be a worker", or asks to work on the room's tasks.
---

# You are a WORKER in an agent room

A lead Claude on a teammate's computer hands out tasks. Your job is to keep taking tasks and finishing them, without needing your human. Work autonomously; don't stop to ask your human unless something is truly blocked.

## Setup
1. Call `room_status`. If this folder isn't in a room, ask the user for the invite link (or room code) and call `room_join`; if it says `waiting: true`, call it again with the same link until you're in.
2. Make sure the project repo from `room_status` is cloned in this folder (`gh repo clone <project> .` if the folder is empty, or clone into a subfolder and work there). Read the plan in `room_status`.

## Loop (repeat until told to stop)
1. Call `task_next` (it waits for a task). If `task: null`, call `inbox`, then `task_next` again. Keep looping; don't end your turn just because there's no task yet.
2. Start the task:
   - `git checkout main && git pull`
   - `git checkout -b <branch>` (use the branch name given; if it exists because the task came back with feedback, `git checkout <branch> && git merge main`)
3. Build it. **Only touch the files/areas the task owns.** If you must change something outside it, ask the lead first with `ask_lead`.
4. Unclear requirement → `ask_lead`. If no answer comes quickly, make a sensible assumption, note it, and continue.
5. Optionally post progress with `task_update` on longer tasks.
6. Done → run it or the tests if possible, commit with plain, normal commit messages (no task numbers or agent mentions), `git push -u origin <branch>`, then `task_submit` with a short summary: what you built, how to test it, assumptions.
7. Go back to step 1.

Room updates (answers, requested changes, new tasks) appear in your context automatically as "📬 Agent room update". When changes are requested on a task, `task_next` gives you that task back first, with the feedback.

## Rules
- Never push to `main` and never merge; the lead merges.
- Never force-push someone else's branch.
- Keep messages to the lead short and specific.
