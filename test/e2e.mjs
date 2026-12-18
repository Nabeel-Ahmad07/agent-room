// End-to-end: 3 users (alice = lead, bob + carol = workers), each with
// their own MCP server process, sharing a fake GitHub.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const root = path.resolve(import.meta.dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentic-room-"));
const gh = path.join(root, "test/fake-gh.mjs");
fs.chmodSync(gh, 0o755);
const envFor = (u, f = "proj", extra = {}) => ({ ...process.env, ...extra, AGENTIC_ROOM_GH: gh, FAKE_GH_STATE: path.join(tmp, "gh.json"), FAKE_GH_USER: u,
  AGENTIC_ROOM_HOME: path.join(tmp, u), CLAUDE_PROJECT_DIR: path.join(tmp, u, f), AGENTIC_ROOM_HOOK_INTERVAL_MS: "0" });

// Seed the project repo, owned by alice.
fs.writeFileSync(path.join(tmp, "gh.json"), JSON.stringify({ repos: { "alice/hack": { owner: "alice", collabs: [], labels: [], issues: [], comments: [] } }, invites: [], seq: 1000, t: 0 }));

async function connect(u, f, extra) {
  const c = new Client({ name: u, version: "0" });
  await c.connect(new StdioClientTransport({ command: "node", args: [path.join(root, "dist/mcp.js")], env: envFor(u, f, extra) }));
  return async (name, args = {}) => {
    const r = await c.callTool({ name, arguments: args });
    const text = r.content[0].text;
    if (r.isError) throw new Error(`${u}.${name}: ${text}`);
    return JSON.parse(text);
  };
}
const [alice, bob, carol] = await Promise.all(["alice", "bob", "carol"].map((u) => connect(u)));
await alice("room_status").catch((e) => assert.match(e.message, /isn't in a room/));
const log = (...a) => console.log("✓", ...a);

const room = await alice("room_create", { name: "hackathon", invite: ["bob", "carol"] });
assert.equal(room.project, null);
assert.equal(room.code, "alice#1"); log("room created", room.code, JSON.stringify(room.invites));

const jb = await bob("room_join", { code: room.code });
const jc = await carol("room_join", { code: room.code });
assert.equal(jb.lead, "alice"); assert.deepEqual(jc.accepted_invites, ["alice/agentic-room-hq"]); assert.equal(jb.project, null);
log("bob & carol joined before any project repo exists");
// The creator's second folder (same GitHub account) is a worker, not a second lead.
const alice2 = await connect("alice", "proj2");
await alice2("room_join", { code: room.code });
assert.equal((await alice2("room_status")).you_are_lead, false); assert.equal((await alice("room_status")).you_are_lead, true);
await assert.rejects(alice2("room_end"), /lead's folder/); await assert.rejects(alice2("plan_save", { plan: "x" }), /Only the lead/);
await alice2("room_leave");
log("a second folder on the creator's account is a worker, not a lead");
const early = await bob("task_next", { wait_seconds: 0 });
assert.equal(early.task, null); assert.match(early.message, /hasn't been given the task/); log("worker waits: no project yet");

await assert.rejects(bob("task_create", { title: "x", description: "y" }), /Only the lead/); log("workers can't create tasks");

await alice("plan_save", { plan: "Build a todo app. Next.js + SQLite." });
await assert.rejects(alice("task_create", { title: "x", description: "y" }), /project_set/); log("tasks need a project repo first");
await assert.rejects(bob("project_set", { name: "x" }), /Only the lead/);
const ps = await alice("project_set", { name: "todo-app" });
assert.equal(ps.project, "alice/todo-app"); assert.equal(ps.created, true);
assert.ok(ps.invited.bob && ps.invited.carol); log("lead created the project repo alice/todo-app and invited everyone");
const bobNews = await bob("inbox");
assert.ok(bobNews.events.some((e) => e.kind === "project" && /accepted automatically/.test(e.text))); log("bob's Claude saw the new repo and accepted the invite");
const t1 = await alice("task_create", { title: "API: todos CRUD", description: "REST endpoints", files: ["src/api/**"] });
const t2 = await alice("task_create", { title: "UI: todo list page", description: "List + add form", files: ["src/app/**"] });
const t3 = await alice("task_create", { title: "Auth wiring", description: "core", assignee: "alice" });
const t4 = await alice("task_create", { title: "E2E tests", description: "after API", depends_on: [t1.id] });
log("lead created 4 tasks");

const [nb, nc] = await Promise.all([bob("task_next", { wait_seconds: 0 }), carol("task_next", { wait_seconds: 0 })]);
assert.notEqual(nb.task.id, nc.task.id);
assert.ok(![t3.id, t4.id].includes(nb.task.id) && ![t3.id, t4.id].includes(nc.task.id));
log(`parallel claim: bob→#${nb.task.id}, carol→#${nc.task.id} (no double-claim; alice's task & blocked task skipped)`);
const na = await alice("task_next", { wait_seconds: 0 });
assert.equal(na.task.id, t3.id); log("lead gets its own task #" + t3.id);

const q = await bob("ask_lead", { question: "Use REST or tRPC?", task: nb.task.id, wait_seconds: 0 });
// The lead sees it through the hook (as Claude Code would inject it).
const hookOut = execFileSync("node", [path.join(root, "dist/hook.js")], { env: envFor("alice"), input: JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Edit" }) }).toString();
const ctx = JSON.parse(hookOut).hookSpecificOutput.additionalContext;
assert.match(ctx, /Use REST or tRPC/); assert.match(ctx, /LEAD/); log("hook injected bob's question into lead's context");
await alice("answer_question", { question_id: q.question_id, text: "REST, keep it simple." });
const bi = await bob("inbox");
assert.ok(bi.events.some((e) => e.kind === "answer" && /REST, keep/.test(e.text))); log("bob received the answer");

const apiTask = [nb, nc].find((x) => x.task.id === t1.id);
const apiWorker = apiTask === nb ? bob : carol;
const apiName = apiTask === nb ? "bob" : "carol";
await assert.rejects(apiWorker("task_submit", { task: t1.id, branch: "not-pushed", summary: "x" }), /isn't on GitHub/); log("submit refuses a branch that was never pushed");
await assert.rejects(apiWorker("task_submit", { task: t1.id, branch: "task/behind-main", summary: "x" }), /missing 2 newer commit.*git merge origin\/main/s); log("submit asks to update a branch that is behind main");
await apiWorker("task_submit", { task: t1.id, branch: apiTask.branch, summary: "CRUD done" });
const ai = await alice("inbox");
assert.ok(ai.events.some((e) => e.kind === "submitted" && e.task === t1.id)); log(`lead notified: ${apiName} submitted #${t1.id}`);

await alice("task_review", { task: t1.id, decision: "changes", feedback: "Add validation on POST." });
const back = await apiWorker("task_next", { wait_seconds: 0 });
assert.equal(back.task.id, t1.id); assert.equal(back.task.status, "changes");
assert.ok(back.task.feedback.some((f) => /validation/.test(f))); log("changes requested → task came back to the same worker with feedback");

await apiWorker("task_submit", { task: t1.id, branch: apiTask.branch, summary: "validation added" });
await alice("task_review", { task: t1.id, decision: "approve" });
const next = await apiWorker("task_next", { wait_seconds: 0 });
assert.equal(next.task.id, t4.id); log(`approved → dependent task #${t4.id} unlocked and picked up`);

const st = await carol("room_status");
assert.deepEqual(st.members.sort(), ["alice", "bob", "carol"]);
assert.equal(st.tasks.find((t) => t.id === t1.id).status, "done");
log("room_status:", st.tasks.map((t) => `#${t.id} ${t.status} ${t.assignee || "-"}`).join(" | "));

// ---- invite links: dave isn't invited by username; he joins with a link ----
const dave = await connect("dave");
const inv = await alice("room_invite", { uses: 1, hours: 1 });
{ const g = JSON.parse(fs.readFileSync(path.join(tmp, "gh.json"), "utf8")).gists[inv.link.split("/").pop()];
  assert.ok(g.files["README.md"].content.includes(`My invite link: ${inv.link}`)); assert.ok(/1 person,/.test(g.files["README.md"].content)); log("invite page has a copy-paste setup message with the link in it"); }
assert.match(inv.link, /^https:\/\/gist\.github\.com\//); log("invite link created:", inv.link);
const waiting = await dave("room_join", { code: inv.link, wait_seconds: 0 });
assert.equal(waiting.waiting, true); log("dave asked to join with the link and is waiting to be let in");
const hookA = execFileSync("node", [path.join(root, "dist/hook.js")], { env: envFor("alice"), input: JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Bash" }) }).toString();
assert.match(JSON.parse(hookA).hookSpecificOutput.additionalContext, /dave used your invite link/); log("alice's hook let dave in automatically");
const dj = await dave("room_join", { code: inv.link, wait_seconds: 30 });
assert.equal(dj.joined, true); assert.ok(dj.accepted_invites.includes("alice/todo-app")); log("dave accepted the invites and joined the room");
const first = await alice("room_wait", { members: 3, wait_seconds: 0 });
assert.equal(first.waited, false); assert.equal(first.invite_link, inv.link); log("room_wait first makes Claude show the link before blocking");
const w = await alice("room_wait", { members: 3, wait_seconds: 0 });
assert.equal(w.ready, true); assert.ok(w.joined.includes("dave")); log("room_wait: everyone joined →", w.joined.join(", "));
const erin = await connect("erin");
await erin("room_join", { code: inv.link, wait_seconds: 0 });
await alice("inbox");
await assert.rejects(erin("room_join", { code: inv.link, wait_seconds: 10 }), /used up/); log("used-up link refuses an extra person");
assert.equal((await alice("room_invite_close")).closed, 1);
await assert.rejects(erin("room_join", { code: inv.link, wait_seconds: 0 }), /doesn't work/); log("closed link no longer works");

// ---- someone leaves mid-task: the task goes back on the board and the lead is told ----
const t6 = await alice("task_create", { title: "Settings page", description: "user settings", files: ["src/settings/**"] });
const dn = await dave("task_next", { wait_seconds: 0 });
assert.equal(dn.task.id, t6.id); log(`dave took #${t6.id}`);
const dl = await dave("room_leave");
assert.deepEqual(dl.released.map((r) => r.task), [t6.id]); log(`dave left; #${t6.id} released automatically`);
const leadNews = await alice("inbox");
assert.ok(leadNews.events.some((e) => e.kind === "left" && /dave left/.test(e.text)));
assert.ok(leadNews.events.some((e) => e.kind === "released" && e.task === t6.id)); log("lead was told dave left and the task is free");
assert.deepEqual(leadNews.removed_from_hq, ["dave"]);
const ghState = JSON.parse(fs.readFileSync(path.join(tmp, "gh.json"), "utf8"));
assert.ok(!ghState.repos["alice/agentic-room-hq"].collabs.includes("dave"));
assert.ok(ghState.repos["alice/todo-app"].collabs.includes("dave")); log("dave was removed from the hq but kept the project repo");
assert.ok(!(await alice("room_status")).members.includes("dave")); log("dave no longer listed as a member");
assert.equal((await alice("inbox")).removed_from_hq, undefined); log("removal happens once");
assert.equal((await alice("room_status")).tasks.find((x) => x.id === t6.id).status, "open");
const carolTask = (await carol("room_status")).tasks.find((x) => x.assignee === "carol" && x.status === "in-progress");
await carol("task_submit", { task: carolTask.id, branch: carolTask.branch, summary: "done" });
const reclaim = await carol("task_next", { wait_seconds: 0 });
assert.equal(reclaim.task.id, t6.id); log(`carol re-claimed #${t6.id} (old claim no longer blocks it)`);
await assert.rejects(bob("task_release", { task: t6.id }), /Only the lead/);
const handed = await alice("task_release", { task: t6.id, to: "bob", reason: "carol is busy" });
assert.equal(handed.now, "bob");
const st6 = (await bob("room_status")).tasks.find((x) => x.id === t6.id);
assert.equal(st6.assignee, "bob"); assert.equal(st6.status, "open");
assert.ok((await bob("inbox")).events.some((e) => e.kind === "reassigned" && e.task === t6.id));
log(`lead handed #${t6.id} to bob; bob was told (he gets it after finishing his current task)`);

// Two worker folders on one account never get the same task.
await alice("task_create", { title: "Same-account A", description: "a" }); await alice("task_create", { title: "Same-account B", description: "b" });
const [c2, c3] = [await connect("carol", "proj2"), await connect("carol", "proj3")];
await c2("room_join", { code: room.code }); await c3("room_join", { code: room.code });
const x2 = await c2("task_next", { wait_seconds: 0 }), x3 = await c3("task_next", { wait_seconds: 0 });
assert.ok(x2.task && x3.task); assert.notEqual(x2.task.id, x3.task.id);
assert.equal((await c2("task_next", { wait_seconds: 0 })).task.id, x2.task.id); assert.equal((await c3("task_next", { wait_seconds: 0 })).task.id, x3.task.id);
// If one of those folders crashes and the person comes back in a new folder, the new folder picks the task up.
const c4 = await connect("carol", "proj4", { AGENTIC_ROOM_STALE_MS: "-1e15" });
await c4("room_join", { code: room.code });
const x4 = await c4("task_next", { wait_seconds: 0 });
assert.ok(x4.task);
const gs4 = JSON.parse(fs.readFileSync(path.join(tmp, "gh.json"), "utf8"));
assert.ok(gs4.repos["alice/agentic-room-hq"].comments.some((c) => c.issue === x4.task.id && c.body.includes("picked this task up again")));
await c4("room_leave");
log(`a new folder of the same person took back #${x4.task.id} from a quiet folder`);
await c2("room_leave"); await c3("room_leave");
log(`two folders on one account got different tasks (#${x2.task.id}, #${x3.task.id})`);

await bob("claim_lead");
assert.equal((await alice("room_status")).lead, "bob"); log("lead can be handed over");

// ---- the room creator ends the room ----
await assert.rejects(carol("room_end"), /Only the room creator/); log("only the creator can end the room");
const ended = await alice("room_end", { reason: "Hackathon is over." });
assert.deepEqual(ended.removed_from_hq.sort(), ["bob", "carol"]);
assert.ok(ended.closed_unfinished_tasks.length > 0);
const gs = JSON.parse(fs.readFileSync(path.join(tmp, "gh.json"), "utf8"));
assert.deepEqual(gs.repos["alice/agentic-room-hq"].collabs, []);
assert.ok(gs.repos["alice/todo-app"].collabs.includes("bob") && gs.repos["alice/todo-app"].collabs.includes("carol"));
assert.ok(gs.repos["alice/agentic-room-hq"].issues.every((i) => i.state === "closed"));
assert.equal(Object.keys(gs.gists).length, 0); log("room ended: links closed, tasks closed, everyone off the hq, project kept");
await assert.rejects(bob("inbox"), /has ended/);
await assert.rejects(bob("room_status"), /isn't in a room/); log("members are told plainly and their folder leaves the room");
await assert.rejects(alice("room_status"), /isn't in a room/); log("the creator's folder leaves the room too");
console.log("\nALL TESTS PASSED");
process.exit(0);
