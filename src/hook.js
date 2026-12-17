// Runs after each Claude step (PostToolUse) and on each user prompt.
// If the room has news for this person, it is added to Claude's context,
// so the lead notices questions/submissions and workers notice answers
// without anyone having to check manually.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as R from "./room.js";

const THROTTLE_MS = Number(process.env.AGENTIC_ROOM_HOOK_INTERVAL_MS || 20000);

async function main() {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
  if (input.cwd && !process.env.CLAUDE_PROJECT_DIR) process.env.CLAUDE_PROJECT_DIR = input.cwd;
  if (String(input.tool_name || "").includes("agentic-room")) return; // our own tools already report
  if (!R.getSession()) return;

  const stamp = path.join(process.env.AGENTIC_ROOM_HOME || path.join(os.homedir(), ".agentic-room"),
    `hook-${crypto.createHash("sha1").update(R.projectDir()).digest("hex").slice(0, 16)}`);
  try { if (Date.now() - fs.statSync(stamp).mtimeMs < THROTTLE_MS) return; } catch {}
  fs.mkdirSync(path.dirname(stamp), { recursive: true });
  fs.writeFileSync(stamp, "");

  let got;
  try { got = await R.inbox(); }
  catch (e) {
    if (e.code !== "ROOM_ENDED") throw e;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name || "PostToolUse",
      additionalContext: `📬 Agentic Room update:\n- [ended] ${e.message}\n\nTell your human in one line; stop taking room tasks.` } }));
    return;
  }
  const { events, you_are_lead, room } = got;
  // Room creator: let in anyone who asked through an invite link.
  let admitted = [];
  try { admitted = await R.admitPending(R.getSession(), room || {}); } catch {}
  let removed = [];
  try { removed = await R.removeLeavers(R.getSession()); } catch {}
  if (!events.length && !admitted.length && !removed.length) return;
  const lines = admitted.map((a) => `- [let in] ${a.user} used your invite link and was invited (they'll show as joined in a moment)`)
    .concat(removed.map((u) => `- [removed] ${u} left, so they were removed from the room's hq repo (they keep the project repo)`)).concat(events.map((e) => `- [${e.kind}${e.task ? ` #${e.task}` : ""}${e.question_id ? ` question_id=${e.question_id}` : ""}] ${e.text}`));
  const guidance = you_are_lead
    ? "You are the room LEAD. Handle these briefly (answer questions with answer_question; review submissions: fetch the branch, check it, merge into main, push, delete the branch, then task_review), then continue your own work."
    : "You are a room WORKER. Take these into account (answers, requested changes, new tasks), then continue.";
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: input.hook_event_name || "PostToolUse",
      additionalContext: `📬 Agentic Room update:\n${lines.join("\n")}\n\n${guidance}`,
    },
  }));
}

main().catch(() => {}); // never block Claude because of a network hiccup
