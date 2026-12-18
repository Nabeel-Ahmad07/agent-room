import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);

// src/hook.js
import crypto from "node:crypto";
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";

// src/room.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// src/gh.js
import { execFile } from "node:child_process";
var GH = process.env.AGENTIC_ROOM_GH || "gh";
function run(args, input) {
  return new Promise((resolve, reject) => {
    const [cmd, argv] = /\.m?js$/i.test(GH) ? [process.execPath, [GH, ...args]] : [GH, args];
    const p = execFile(cmd, argv, { maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || "").trim();
        if (err.code === "ENOENT") {
          return reject(new Error("GitHub CLI (gh) is not installed. Install it from https://cli.github.com, run `gh auth login`, then try again."));
        }
        const status = Number((msg.match(/HTTP (\d{3})/) || [])[1]) || void 0;
        if (status === 401 || /not logged|auth login|bad credentials|requires authentication/i.test(msg)) {
          return reject(new Error("GitHub CLI is not signed in (or the login expired). Run `gh auth login` (opens the browser), then try again."));
        }
        let friendly = msg || "gh failed";
        if (status === 404) friendly = `GitHub says "not found": the repo, issue or user doesn't exist, or your GitHub account can't see it (it may need an invite). Details: ${msg}`;
        else if (status === 403 && /rate limit/i.test(msg)) friendly = `GitHub's rate limit was hit. Wait a few minutes and try again. Details: ${msg}`;
        else if (status === 403) friendly = `GitHub refused this: your account doesn't have permission (you may need write access, or to accept an invite). Details: ${msg}`;
        else if (/could not resolve|timeout|ECONNRESET|network/i.test(msg)) friendly = `Couldn't reach GitHub. Check the internet connection and try again. Details: ${msg}`;
        const e = new Error(friendly);
        e.status = status;
        return reject(e);
      }
      resolve(stdout);
    });
    if (input !== void 0) {
      p.stdin.write(input);
    }
    p.stdin.end();
  });
}
async function api(method, path3, body) {
  const args = ["api", "-X", method, "-H", "Accept: application/vnd.github+json", path3];
  if (body !== void 0) args.push("--input", "-");
  const out = await run(args, body !== void 0 ? JSON.stringify(body) : void 0);
  return out.trim() ? JSON.parse(out) : null;
}
async function apiOrNull(method, path3, body) {
  try {
    return await api(method, path3, body);
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

// src/room.js
var HQ_NAME = "agentic-room-hq";
var HOME = process.env.AGENTIC_ROOM_HOME || path.join(os.homedir(), ".agentic-room");
var SESS_FILE = path.join(HOME, "sessions.json");
var projectDir = () => {
  const p = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  return process.platform === "win32" ? p.toLowerCase() : p;
};
function readAll() {
  try {
    return JSON.parse(fs.readFileSync(SESS_FILE, "utf8"));
  } catch {
    return {};
  }
}
function getSession() {
  return readAll()[projectDir()] || null;
}
function saveSession(s) {
  const all = readAll();
  if (s) all[projectDir()] = s;
  else delete all[projectDir()];
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(SESS_FILE, JSON.stringify(all, null, 2));
}
function need() {
  const s = getSession();
  if (!s) throw new Error("This folder isn't in a room yet. Create one (room_create) or join one with a code (room_join).");
  return s;
}
var TAG = /<!-- agentic-room (\{.*?\}) -->/s;
var meta = (text) => {
  const m = TAG.exec(text || "");
  try {
    return m ? JSON.parse(m[1]) : null;
  } catch {
    return null;
  }
};
var tag = (obj, human) => `${human}

<!-- agentic-room ${JSON.stringify(obj)} -->`;
async function comment(s, issue, obj, human) {
  return api("POST", `repos/${s.hq}/issues/${issue}/comments`, { body: tag({ room: s.room, ...s.sid ? { sid: s.sid } : {}, ...obj }, human) });
}
async function allComments(s, issue) {
  let out = [], page = 1;
  for (; ; ) {
    const batch = await api("GET", `repos/${s.hq}/issues/${issue}/comments?per_page=100&page=${page}`);
    out = out.concat(batch);
    if (batch.length < 100) return out;
    page++;
  }
}
async function invite(repo, user) {
  try {
    const r = await api("PUT", `repos/${repo}/collaborators/${user}`, { permission: "push" });
    return r ? "invited (they accept automatically when they join)" : "already has access";
  } catch (e) {
    if (e.status === 404) return `not invited: GitHub user "${user}" or repo ${repo} not found`;
    if (e.status === 403) return `not invited: you can't add people to ${repo}; ask its owner to add ${user}`;
    if (e.status === 422) return `not invited: GitHub refused (is "${user}" the repo owner or already invited?)`;
    return `not invited: ${e.message}`;
  }
}
var codeOf = (s) => s.hq.endsWith(`/${HQ_NAME}`) ? `${s.hq.split("/")[0]}#${s.room}` : `${s.hq}#${s.room}`;
var INVITE_FILE = "agentic-room-invite.json";
async function readInvite(gid) {
  const g = await apiOrNull("GET", `gists/${gid}`);
  if (!g) return null;
  try {
    const info = JSON.parse(g.files?.[INVITE_FILE]?.content || "{}");
    return info.kind === "agentic-room-invite" ? info : null;
  } catch {
    return null;
  }
}
var gistComments = (gid) => api("GET", `gists/${gid}/comments?per_page=100`);
var gistComment = (gid, obj, human) => api("POST", `gists/${gid}/comments`, { body: tag(obj, human) });
function activeMembers(comments) {
  const live = /* @__PURE__ */ new Map();
  for (const c of comments) {
    const x = meta(c.body);
    if (x?.kind !== "joined" && x?.kind !== "left") continue;
    const login = x.user || c.user.login, key = x.sid || `login:${login}`;
    if (x.kind === "joined") live.set(key, login);
    else for (const [k, v] of live) if (k === key || !x.sid && v === login) live.delete(k);
  }
  return [...new Set(live.values())];
}
async function activeInOtherRooms(s) {
  const set = /* @__PURE__ */ new Set();
  const rooms = (await api("GET", `repos/${s.hq}/issues?labels=room&state=open&per_page=100`)).filter((i) => i.number !== s.room && !i.pull_request);
  for (const r of rooms) for (const u of activeMembers(await allComments(s, r.number))) set.add(u.toLowerCase());
  return set;
}
async function isCollaborator(repo, user) {
  try {
    await api("GET", `repos/${repo}/collaborators/${user}`);
    return true;
  } catch (e) {
    if (e.status === 404) return false;
    throw e;
  }
}
async function removeLeavers(s) {
  if (!s || !isHqOwner(s)) return [];
  if (!actsForOwner(s, (await roomInfo(s)).meta)) return [];
  const comments = await allComments(s, s.room);
  const active = new Set(activeMembers(comments).map((u) => u.toLowerCase()));
  const leavers = [...new Set(comments.map((c) => meta(c.body)).filter((x) => x?.kind === "left").map((x) => x.user))].filter((u) => u && !active.has(u.toLowerCase()) && u.toLowerCase() !== s.me.toLowerCase());
  const removed = [];
  let elsewhere = null;
  for (const user of leavers) {
    if (!await isCollaborator(s.hq, user)) continue;
    elsewhere ||= await activeInOtherRooms(s);
    if (elsewhere.has(user.toLowerCase())) continue;
    try {
      await api("DELETE", `repos/${s.hq}/collaborators/${user}`);
      await comment(s, s.room, { kind: "removed", user }, `${user} was removed from ${s.hq} after leaving. They keep access to the project repo.`);
      removed.push(user);
    } catch {
    }
  }
  return removed;
}
var isHqOwner = (s) => s.hq.split("/")[0].toLowerCase() === s.me.toLowerCase();
var isLead = (s, m) => !!m && String(m.lead || "").toLowerCase() === s.me.toLowerCase() && (!m.lead_sid || m.lead_sid === s.sid);
var actsForOwner = (s, m) => isHqOwner(s) && (String(m?.lead || "").toLowerCase() !== s.me.toLowerCase() || isLead(s, m));
async function admitPending(s, m) {
  if (!actsForOwner(s, m) || !(m.invites || []).length) return [];
  const admitted = [];
  for (const gid of m.invites) {
    const info = await readInvite(gid);
    if (!info) continue;
    const comments = await gistComments(gid);
    const replies = comments.map((c) => meta(c.body)).filter((x) => x && (x.kind === "admitted" || x.kind === "refused"));
    const handled = new Set(replies.map((x) => x.request));
    let used = replies.filter((x) => x.kind === "admitted").length;
    for (const c of comments) {
      if (meta(c.body)?.kind !== "join_request" || handled.has(c.id)) continue;
      const user = c.user.login;
      handled.add(c.id);
      const why = Date.now() > Date.parse(info.expires_at) ? "this invite link has expired" : used >= info.max_uses ? "this invite link has been used up" : null;
      if (why) {
        await gistComment(gid, { kind: "refused", request: c.id, user }, `Sorry @${user}, ${why}. Ask ${info.host} for a new link.`);
        continue;
      }
      const res = { user, hq: await invite(s.hq, user), ...m.project ? { project: await invite(m.project, user) } : {} };
      await gistComment(gid, { kind: "admitted", request: c.id, user }, `Welcome @${user}! You've been invited; your Claude will accept and join.`);
      used++;
      admitted.push(res);
    }
  }
  return admitted;
}
async function acceptProjectInvite(project) {
  if (!project) return false;
  const invs = await apiOrNull("GET", "user/repository_invitations?per_page=100") || [];
  let ok = false;
  for (const i of invs) if (i.repository?.full_name?.toLowerCase() === project.toLowerCase()) {
    await api("PATCH", `user/repository_invitations/${i.id}`);
    ok = true;
  }
  return ok;
}
async function roomInfo(s) {
  let issue;
  try {
    issue = await api("GET", `repos/${s.hq}/issues/${s.room}`);
  } catch (e) {
    if (e.status === 404) roomGone(s);
    throw e;
  }
  const m = meta(issue.body) || {};
  if (m.ended) roomGone(s);
  return { issue, meta: m };
}
function roomGone(s) {
  const cur = getSession();
  if (cur && cur.hq === s.hq && cur.room === s.room) saveSession(null);
  const e = new Error(`The agentic room ${codeOf(s)} has ended (or you no longer have access to it), so this folder has left it. Your code and the project repo are still yours. To work in a new room, join with a new invite link.`);
  e.code = "ROOM_ENDED";
  throw e;
}
var STALE_MS = Number(process.env.AGENTIC_ROOM_STALE_MS ?? 45 * 60 * 1e3);
async function inbox({ peek = false } = {}) {
  const s = need();
  const { meta: rm } = await roomInfo(s);
  const since = s.lastSeen || (/* @__PURE__ */ new Date(0)).toISOString();
  const seenAtLast = new Set(s.seenAtLast || []);
  let comments = [];
  for (let page = 1; page <= 10; page++) {
    const b = await api("GET", `repos/${s.hq}/issues/comments?since=${encodeURIComponent(since)}&sort=created&direction=asc&per_page=100&page=${page}`);
    comments = comments.concat(b);
    if (b.length < 100) break;
  }
  const lead = isLead(s, rm);
  const events = [];
  let latest = since, atLatest = [...seenAtLast];
  for (const c of comments) {
    if (c.created_at < since || c.created_at === since && seenAtLast.has(c.id)) continue;
    if (c.created_at > latest) {
      latest = c.created_at;
      atLatest = [];
    }
    if (c.created_at === latest) atLatest.push(c.id);
    const m = meta(c.body);
    if (!m || m.room !== s.room) continue;
    if (m.sid ? m.sid === s.sid : c.user.login === s.me) continue;
    let text = c.body.replace(TAG, "").trim();
    const forMe = !m.to || m.to === "all" || m.to === s.me;
    const show = ["question", "submitted", "joined", "left", "released"].includes(m.kind) && lead || m.kind === "reassigned" && (lead || m.to === s.me) || m.kind === "released" && !lead || m.kind === "task_created" && !lead && (!m.assignee || m.assignee === s.me) || ["answer", "changes", "approved"].includes(m.kind) && m.to === s.me || m.kind === "message" && forMe || m.kind === "ended" || m.kind === "lead" || m.kind === "plan" || m.kind === "project";
    if (m.kind === "project" && !lead) {
      try {
        if (await acceptProjectInvite(m.project)) text += " (invite accepted automatically)";
      } catch {
      }
    }
    if (show) events.push({ kind: m.kind, from: c.user.login, text, ...m.kind === "question" ? { question_id: c.id } : {}, ...m.task ? { task: m.task } : {} });
  }
  if (!peek) saveSession({ ...getSession(), lastSeen: latest, seenAtLast: atLatest });
  return { you_are_lead: lead, events, room: rm };
}

// src/hook.js
var THROTTLE_MS = Number(process.env.AGENTIC_ROOM_HOOK_INTERVAL_MS || 2e4);
async function main() {
  let input = {};
  try {
    input = JSON.parse(fs2.readFileSync(0, "utf8") || "{}");
  } catch {
  }
  if (input.cwd && !process.env.CLAUDE_PROJECT_DIR) process.env.CLAUDE_PROJECT_DIR = input.cwd;
  if (String(input.tool_name || "").includes("agentic-room")) return;
  if (!getSession()) return;
  const stamp = path2.join(
    process.env.AGENTIC_ROOM_HOME || path2.join(os2.homedir(), ".agentic-room"),
    `hook-${crypto.createHash("sha1").update(projectDir()).digest("hex").slice(0, 16)}`
  );
  try {
    if (Date.now() - fs2.statSync(stamp).mtimeMs < THROTTLE_MS) return;
  } catch {
  }
  fs2.mkdirSync(path2.dirname(stamp), { recursive: true });
  fs2.writeFileSync(stamp, "");
  let got;
  try {
    got = await inbox();
  } catch (e) {
    if (e.code !== "ROOM_ENDED") throw e;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: {
      hookEventName: input.hook_event_name || "PostToolUse",
      additionalContext: `\u{1F4EC} Agentic Room update:
- [ended] ${e.message}

Tell your human in one line; stop taking room tasks.`
    } }));
    return;
  }
  const { events, you_are_lead, room } = got;
  let admitted = [];
  try {
    admitted = await admitPending(getSession(), room || {});
  } catch {
  }
  let removed = [];
  try {
    removed = await removeLeavers(getSession());
  } catch {
  }
  if (!events.length && !admitted.length && !removed.length) return;
  const lines = admitted.map((a) => `- [let in] ${a.user} used your invite link and was invited (they'll show as joined in a moment)`).concat(removed.map((u) => `- [removed] ${u} left, so they were removed from the room's hq repo (they keep the project repo)`)).concat(events.map((e) => `- [${e.kind}${e.task ? ` #${e.task}` : ""}${e.question_id ? ` question_id=${e.question_id}` : ""}] ${e.text}`));
  const guidance = you_are_lead ? "You are the room LEAD. Handle these briefly (answer questions with answer_question; review submissions: fetch the branch, check it, merge into main, push, delete the branch, then task_review), then continue your own work." : "You are a room WORKER. Take these into account (answers, requested changes, new tasks), then continue.";
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: input.hook_event_name || "PostToolUse",
      additionalContext: `\u{1F4EC} Agentic Room update:
${lines.join("\n")}

${guidance}`
    }
  }));
}
main().catch(() => {
});
