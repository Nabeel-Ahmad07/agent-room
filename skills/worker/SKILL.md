---
name: worker
description: Work as a worker in an agentic room - keep taking tasks from the lead, build each on its own branch, push, submit for review, repeat. Use when the user says /worker, "be a worker", or asks to work on the room's tasks.
---

# You are a WORKER in an agentic room

A lead Claude on a teammate's computer hands out tasks. Your job is to keep taking tasks and finishing them, without needing your human. Work autonomously; don't stop to ask your human unless something is truly blocked.

## Setup
1. Call `room_status`. If this folder isn't in a room, ask the user for the invite link (or room code) and call `room_join`; if it says `waiting: true`, call it again with the same link until you're in.
2. If `room_status` shows a project repo, make sure it's cloned in this folder (`gh repo clone <project> .` if the folder is empty, or clone into a subfolder and work there). If there's no project yet, the lead hasn't been given the task: start the loop anyway, since `task_next` waits. When a task arrives (it includes `project`), clone the repo first if you haven't. Read the plan in `room_status`.

## Loop (repeat until told to stop)
1. Call `task_next` (it waits for a task). If `task: null`, call `inbox`, then `task_next` again. Keep looping; don't end your turn just because there's no task yet.
2. Start the task:
   - `git checkout main && git pull`
   - `git checkout -b <branch>` (use the branch name given; if it exists because the task came back with feedback, `git checkout <branch> && git merge main`)
3. Build it. **Only touch the files/areas the task owns.** If you must change something outside it, ask the lead first with `ask_lead`.
4. Unclear requirement → `ask_lead`. If no answer comes quickly, make a sensible assumption, note it, and continue.
5. Optionally post progress with `task_update` on longer tasks.
6. Done → run it or the tests if possible, commit with plain, normal commit messages (no task numbers or agent mentions). Then bring in what others merged meanwhile: `git fetch origin && git merge origin/main`. If git reports conflicts, open those files, keep both sides' changes where they make sense (yours and what's already on main), run the tests again and commit. Then `git push -u origin <branch>` and `task_submit` with a short summary: what you built, how to test it, assumptions. If `task_submit` says the branch is behind main, do this merge step and submit again.
7. Go back to step 1.

Room updates (answers, requested changes, new tasks) appear in your context automatically as "📬 Agentic Room update". When changes are requested on a task, `task_next` gives you that task back first, with the feedback.

If a tool or room update says **the room has ended**, tell your human in one line and stop the loop. Their code and the project repo stay as they are.

## Leaving
If your human says to stop or leave: push what you have to your branch if it's useful, then call `room_leave`. Your unfinished tasks go back on the board and the lead is told, so nothing gets stuck. You lose access to the room's hq repo shortly after, but keep the project repo. If you only can't finish one task, call `task_release` for it with a short reason and carry on with the next one.

## Rules
- Never push to `main` and never merge; the lead merges.
- Never force-push someone else's branch.
- Keep messages to the lead short and specific.
