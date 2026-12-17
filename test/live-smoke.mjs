// LIVE smoke test against real GitHub (uses your `gh` login). Not part of `npm test`.
// Usage: node test/live-smoke.mjs <owner/test-repo> <workdir> [path/to/plugin/dist]
// The test repo must already exist with at least one commit on main.
// It creates a room (and agentic-room-hq if missing), two tasks, and walks lead + worker
// through claim → ask/answer → submit → changes → resubmit → squash-merge → approve.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const [repo, work, distArg] = process.argv.slice(2);
if (!repo || !work) { console.error("usage: node test/live-smoke.mjs <owner/repo> <workdir> [dist dir]"); process.exit(2); }
const dist = path.resolve(distArg || path.join(import.meta.dirname, "..", "dist"));
const dirs = { lead: path.join(work, "smoke-lead"), worker: path.join(work, "smoke-worker") };
for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
const env = (who) => ({ ...process.env, CLAUDE_PROJECT_DIR: dirs[who], AGENTIC_ROOM_HOOK_INTERVAL_MS: "0" });
const log = (...a) => console.log("✓", ...a);
const git = (cwd, ...a) => execFileSync("git", a, { cwd, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();

async function connect(who) {
  const c = new Client({ name: who, version: "0" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(dist, "mcp.js")], env: env(who), cwd: dirs[who] }));
  return async (name, args = {}) => {
    const r = await c.callTool({ name, arguments: args });
    const text = r.content[0].text;
    if (r.isError) throw new Error(`${who}.${name}: ${text}`);
    return JSON.parse(text);
  };
}
const hook = (who, event = "PostToolUse") => {
  const out = execFileSync(process.execPath, [path.join(dist, "hook.js")], { env: env(who),
    input: JSON.stringify({ hook_event_name: event, tool_name: "Edit", cwd: dirs[who] }) }).toString();
  return out ? JSON.parse(out).hookSpecificOutput.additionalContext : "";
};

const lead = await connect("lead"), worker = await connect("worker");

const room = await lead("room_create", { project: repo, name: "smoke-test" });
log("room created:", room.code);
await lead("plan_save", { plan: "Smoke test: add two small text files." });
const tA = await lead("task_create", { title: "Add hello file", description: "Create hello.txt saying hello.", files: ["hello.txt"], acceptance: "hello.txt exists" });
const tB = await lead("task_create", { title: "Add bye file", description: "Create bye.txt.", files: ["bye.txt"], depends_on: [tA.id] });
log(`lead created tasks #${tA.id} and #${tB.id} (#${tB.id} waits for #${tA.id})`);

await worker("room_join", { code: room.code });
assert.ok((await worker("room_leave")).left);
await worker("room_join", { code: room.code });
log("worker joined, left, re-joined with", room.code);

const n1 = await worker("task_next", { wait_seconds: 0 });
assert.equal(n1.task.id, tA.id, "worker should get task A (B is blocked)");
log(`worker claimed #${n1.task.id} → branch ${n1.branch}`);

const q = await worker("ask_lead", { question: "Lowercase or capitalised hello?", task: tA.id, wait_seconds: 0 });
const ctx = hook("lead");
assert.match(ctx, /Lowercase or capitalised/); log("hook injected the worker's question into the lead's context");
await lead("answer_question", { question_id: q.question_id, text: "Lowercase." });
const wi = await worker("inbox");
assert.ok(wi.events.some((e) => e.kind === "answer" && /Lowercase/.test(e.text))); log("worker received the answer");

const wclone = path.join(dirs.worker, "repo");
if (!fs.existsSync(wclone)) execFileSync("gh", ["repo", "clone", repo, wclone], { stdio: "ignore" });
git(wclone, "checkout", "main"); git(wclone, "pull", "-q");
git(wclone, "checkout", "-B", n1.branch);
fs.writeFileSync(path.join(wclone, "hello.txt"), "Hello\n");
git(wclone, "add", "hello.txt"); git(wclone, "commit", "-q", "-m", "Add hello file");
await assert.rejects(worker("task_submit", { task: tA.id, branch: n1.branch, summary: "x" }), /isn't on GitHub/);
log("submit refused before the branch was pushed");
git(wclone, "push", "-q", "-u", "origin", n1.branch);
await worker("task_submit", { task: tA.id, branch: n1.branch, summary: "Added hello.txt" });
assert.match(hook("lead"), /submitted/); log("hook told the lead about the submission");

await lead("task_review", { task: tA.id, decision: "changes", feedback: "Use lowercase as agreed." });
const back = await worker("task_next", { wait_seconds: 0 });
assert.equal(back.task.id, tA.id); assert.ok(back.task.feedback.some((f) => /lowercase/.test(f)));
log("changes requested → task came back to the worker with feedback");
fs.writeFileSync(path.join(wclone, "hello.txt"), "hello\n");
git(wclone, "commit", "-q", "-am", "Use lowercase greeting"); git(wclone, "push", "-q");
await worker("task_submit", { task: tA.id, branch: n1.branch, summary: "Lowercased" });

const lclone = path.join(dirs.lead, "repo");
if (!fs.existsSync(lclone)) execFileSync("gh", ["repo", "clone", repo, lclone], { stdio: "ignore" });
git(lclone, "fetch", "-q", "origin"); git(lclone, "checkout", "-q", "main"); git(lclone, "pull", "-q");
git(lclone, "merge", "--squash", `origin/${n1.branch}`); git(lclone, "commit", "-q", "-m", "Add hello file");
git(lclone, "push", "-q"); git(lclone, "push", "-q", "origin", "--delete", n1.branch);
await lead("task_review", { task: tA.id, decision: "approve" });
log("lead squash-merged into main, deleted the branch, approved");

const n2 = await worker("task_next", { wait_seconds: 0 });
assert.equal(n2.task.id, tB.id); log(`dependent task #${tB.id} unlocked and claimed`);
const st = await lead("room_status");
log("board:", st.tasks.map((t) => `#${t.id} ${t.status}`).join(" | "), "| members:", st.members.join(", "));
console.log(`\nLIVE SMOKE TEST PASSED. Room ${room.code}. HQ: ${st.hq_url}`);
process.exit(0);
