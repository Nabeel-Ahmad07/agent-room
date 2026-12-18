// Room logic. All room state lives in a private GitHub repo
// ("agentic-room-hq") on the room creator's account:
//   room          = one issue labelled `room`
//   tasks         = issues labelled `task` + `room-<n>` + `status:<x>`
//   events/chat   = comments carrying a hidden JSON tag
// To move to a server later, re-implement the exported functions.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, apiOrNull, whoami } from "./gh.js";

export const HQ_NAME = "agentic-room-hq";
const STATUSES = ["open", "in-progress", "review", "changes", "done"];
const STATUS_COLORS = { open: "0e8a16", "in-progress": "fbca04", review: "1d76db", changes: "d93f0b", done: "5319e7" };

// ---------- local session (per project folder) ----------
const HOME = process.env.AGENTIC_ROOM_HOME || path.join(os.homedir(), ".agentic-room");
const SESS_FILE = path.join(HOME, "sessions.json");
export const projectDir = () => {
  const p = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  return process.platform === "win32" ? p.toLowerCase() : p; // Windows paths are case-insensitive
};

function readAll() { try { return JSON.parse(fs.readFileSync(SESS_FILE, "utf8")); } catch { return {}; } }
export function getSession() { return readAll()[projectDir()] || null; }
export function saveSession(s) {
  const all = readAll();
  if (s) all[projectDir()] = s; else delete all[projectDir()];
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(SESS_FILE, JSON.stringify(all, null, 2));
}
function need() {
  const s = getSession();
  if (!s) throw new Error("This folder isn't in a room yet. Create one (room_create) or join one with a code (room_join).");
  return s;
}

// ---------- tagged comments ----------
const TAG = /<!-- agentic-room (\{.*?\}) -->/s;
export const meta = (text) => { const m = TAG.exec(text || ""); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };
const tag = (obj, human) => `${human}\n\n<!-- agentic-room ${JSON.stringify(obj)} -->`;
const setMeta = (body, obj) => (TAG.test(body) ? body.replace(TAG, `<!-- agentic-room ${JSON.stringify(obj)} -->`) : tag(obj, body));

async function comment(s, issue, obj, human) {
  return api("POST", `repos/${s.hq}/issues/${issue}/comments`, { body: tag({ room: s.room, ...(s.sid ? { sid: s.sid } : {}), ...obj }, human) });
}
async function allComments(s, issue) {
  let out = [], page = 1;
  for (;;) {
    const batch = await api("GET", `repos/${s.hq}/issues/${issue}/comments?per_page=100&page=${page}`);
    out = out.concat(batch);
    if (batch.length < 100) return out;
    page++;
  }
}

// ---------- setup helpers ----------
async function ensureLabel(hq, name, color = "ededed") {
  try { await api("POST", `repos/${hq}/labels`, { name, color }); } catch (e) { if (e.status !== 422) throw e; }
}
async function ensureHq(me) {
  const hq = `${me}/${HQ_NAME}`;
  if (!(await apiOrNull("GET", `repos/${hq}`))) {
    await api("POST", "user/repos", {
      name: HQ_NAME, private: true, has_issues: true, auto_init: true,
      description: "Private coordination space for agentic-room (tasks, questions, status). Managed automatically.",
    });
  }
  for (const st of STATUSES) await ensureLabel(hq, `status:${st}`, STATUS_COLORS[st]);
  await ensureLabel(hq, "room", "000000");
  await ensureLabel(hq, "task", "c5def5");
  return hq;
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
function parseRepo(s) {
  const m = String(s).trim().replace(/\.git$/, "").match(/(?:github\.com[/:])?([\w.-]+)\/([\w.-]+)\/?$/);
  if (!m) throw new Error(`"${s}" doesn't look like a GitHub repo (owner/name or URL).`);
  return `${m[1]}/${m[2]}`;
}
export function parseCode(code) {
  const m = String(code).trim().match(/^([\w.-]+)(?:\/([\w.-]+))?#(\d+)$/);
  if (!m) throw new Error(`"${code}" isn't a room code. Codes look like  owner#7  or  owner/agentic-room-hq#7.`);
  return { hq: `${m[1]}/${m[2] || HQ_NAME}`, room: Number(m[3]) };
}
const codeOf = (s) => (s.hq.endsWith(`/${HQ_NAME}`) ? `${s.hq.split("/")[0]}#${s.room}` : `${s.hq}#${s.room}`);

// ---------- room ----------
export async function roomCreate({ project, name, invite: users = [] } = {}) {
  const me = await whoami();
  const sid = crypto.randomUUID().slice(0, 8);
  const projectRepo = project ? parseRepo(project) : null; // usually set later by the lead (project_set)
  const hq = await ensureHq(me);
  const issue = await api("POST", `repos/${hq}/issues`, {
    title: `Room: ${name || projectRepo || "new project"}`,
    body: tag({ kind: "room", project: projectRepo, lead: me, lead_sid: sid, created_by: me },
      `Agentic Room${projectRepo ? ` for **${projectRepo}**` : ""}. Managed by agentic-room; tasks are issues labelled with this room.`),
    labels: ["room"],
  });
  await ensureLabel(hq, `room-${issue.number}`, "bfdadc");
  const s = { hq, room: issue.number, me, project: projectRepo, sid, lastSeen: new Date().toISOString() };
  saveSession(s);
  const jc = await comment(s, s.room, { kind: "joined", user: me }, `${me} created the room and is the lead.`);
  saveSession({ ...s, lastSeen: jc.created_at, seenAtLast: [jc.id] }); // use GitHub's clock, not the local one
  const invites = {};
  for (const u of users.map((x) => x.replace(/^@/, "")).filter(Boolean)) {
    invites[u] = { hq: await invite(hq, u), ...(projectRepo ? { project: await invite(projectRepo, u) } : {}) };
  }
  return { code: codeOf(s), project: projectRepo, lead: me, invites,
    next: "Make an invite link with room_invite, then room_wait until everyone has joined. The lead sets up the project repo with project_set once it has the task." };
}

/** Join with a room code (owner#7) or an invite link (a gist URL from room_invite). */
export async function roomJoin({ code, wait_seconds = 180 }) {
  const gid = parseInvite(code);
  return gid ? joinByInvite(gid, wait_seconds) : joinByCode(code);
}

async function joinByCode(code) {
  const { hq, room } = parseCode(code);
  const me = await whoami();
  const project0 = await apiOrNull("GET", `repos/${hq}/issues/${room}`);
  // Accept any pending invitations for the HQ (and later the project) automatically.
  const invs = (await apiOrNull("GET", "user/repository_invitations?per_page=100")) || [];
  const accepted = [];
  const acceptFor = async (full) => {
    for (const i of invs) if (i.repository?.full_name?.toLowerCase() === full.toLowerCase()) {
      await api("PATCH", `user/repository_invitations/${i.id}`); accepted.push(full);
    }
  };
  await acceptFor(hq);
  const issue = project0 || (await apiOrNull("GET", `repos/${hq}/issues/${room}`));
  if (!issue) throw new Error(`Can't see room ${code}. Ask the room creator to invite your GitHub username (${me}).`);
  const m = meta(issue.body);
  if (!m || m.kind !== "room") throw new Error(`${code} is not an agentic room.`);
  if (m.project) await acceptFor(m.project);
  const s = { hq, room, me, project: m.project, sid: crypto.randomUUID().slice(0, 8) };
  saveSession(s);
  const jc = await comment(s, room, { kind: "joined", user: me }, `${me} joined the room.`);
  saveSession({ ...s, lastSeen: jc.created_at, seenAtLast: [jc.id] }); // use GitHub's clock, not the local one
  return { code: codeOf(s), project: m.project || null, lead: m.lead, you: me, accepted_invites: accepted,
    ...(m.project ? {} : { note: "No project repo yet: the lead creates it once it has the task. Call task_next to wait for work." }) };
}

// ---------- invite links ----------
// An invite link is a secret gist: unlisted, readable by anyone with the URL, and any signed-in
// GitHub user can comment on it. The joiner posts a "join_request" comment; the room creator's
// Claude (room_wait, or the hook) invites that GitHub user to the HQ and project repos and replies
// "admitted"; the joiner then accepts the invites and joins. Limited uses + expiry.
const INVITE_FILE = "agentic-room-invite.json";
const PLUGIN_SOURCE = "Nabeel-Ahmad07/agentic-room";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function parseInvite(text) {
  const m = String(text).match(/gist\.github(?:usercontent)?\.com\/(?:[\w-]+\/)?([0-9a-f]{20,})/i);
  return m ? m[1] : null;
}
async function readInvite(gid) {
  const g = await apiOrNull("GET", `gists/${gid}`);
  if (!g) return null;
  try { const info = JSON.parse(g.files?.[INVITE_FILE]?.content || "{}"); return info.kind === "agentic-room-invite" ? info : null; }
  catch { return null; }
}
const gistComments = (gid) => api("GET", `gists/${gid}/comments?per_page=100`);
const gistComment = (gid, obj, human) => api("POST", `gists/${gid}/comments`, { body: tag(obj, human) });
/** Logins currently in a room: joined and not left since. Tracked per folder (sid), so leaving one folder keeps your others. */
function activeMembers(comments) {
  const live = new Map(); // sid (or login) -> login
  for (const c of comments) {
    const x = meta(c.body);
    if (x?.kind !== "joined" && x?.kind !== "left") continue;
    const login = x.user || c.user.login, key = x.sid || `login:${login}`;
    if (x.kind === "joined") live.set(key, login);
    else for (const [k, v] of live) if (k === key || (!x.sid && v === login)) live.delete(k);
  }
  return [...new Set(live.values())];
}

/**
 * hq owner only: remove people who left this room from the hq repo, so they can't read the rooms any more.
 * They keep the project repo (it's their work too). Someone still active in another room of this hq stays.
 */
/** Lowercased logins active in any other open room of this hq. */
async function activeInOtherRooms(s) {
  const set = new Set();
  const rooms = (await api("GET", `repos/${s.hq}/issues?labels=room&state=open&per_page=100`)).filter((i) => i.number !== s.room && !i.pull_request);
  for (const r of rooms) for (const u of activeMembers(await allComments(s, r.number))) set.add(u.toLowerCase());
  return set;
}

/**
 * Room creator: end the room for good. Closes invite links, closes the room and its unfinished tasks,
 * and removes everyone from the hq repo (except people still in another of your rooms).
 * Everyone keeps the project repo. Nothing is deleted.
 */
export async function roomEnd({ reason = "" } = {}) {
  const s = need();
  if (!isHqOwner(s)) throw new Error(`Only the room creator (${s.hq.split("/")[0]}) can end the room, because only they can remove people from ${s.hq}. To stop working in it yourself, use room_leave.`);
  const { issue, meta: m } = await roomInfo(s);
  if (!actsForOwner(s, m)) throw new Error(`Only the lead's folder can end the room. Say "end the room" in the folder where you created it. To stop working here, use room_leave.`);
  const comments = await allComments(s, s.room);
  const people = new Set();
  for (const c of comments) { const x = meta(c.body); if (x?.kind === "joined" && x.user) people.add(x.user); }
  // People let in through this room's links who never joined still hold an hq invitation.
  const admitted = new Set();
  for (const gid of m.invites || []) {
    try { for (const c of await gistComments(gid)) { const x = meta(c.body); if (x?.kind === "admitted" && x.user) admitted.add(x.user.toLowerCase()); } } catch {}
    try { await api("DELETE", `gists/${gid}`); } catch (e) { if (e.status !== 404) throw e; }
  }
  const unfinished = [];
  for (const t of await listTaskIssues(s)) {
    if (t.state !== "open") continue;
    unfinished.push({ id: t.number, title: t.title, status: statusOf(t) });
    await comment(s, t.number, { kind: "ended", task: t.number }, "Closed because the room ended.");
    await api("PATCH", `repos/${s.hq}/issues/${t.number}`, { state: "closed" });
  }
  await comment(s, s.room, { kind: "ended", user: s.me, to: "all" },
    `${s.me} ended the room.${reason ? ` ${reason}` : ""} Thanks, everyone! ${m.project ? `The project repo ${m.project} stays as it is, and everyone keeps access to it.` : ""}`.trim());
  m.invites = []; m.ended = new Date().toISOString();
  await api("PATCH", `repos/${s.hq}/issues/${s.room}`, { body: setMeta(issue.body, m), state: "closed" });
  const elsewhere = await activeInOtherRooms(s);
  const removed = [], kept = [];
  for (const user of people) {
    if (user.toLowerCase() === s.me.toLowerCase()) continue;
    if (elsewhere.has(user.toLowerCase())) { kept.push(user); continue; }
    try { if (await isCollaborator(s.hq, user)) { await api("DELETE", `repos/${s.hq}/collaborators/${user}`); removed.push(user); } } catch {}
  }
  try {
    for (const inv of (await api("GET", `repos/${s.hq}/invitations?per_page=100`)) || []) {
      const u = inv.invitee?.login;
      if (u && admitted.has(u.toLowerCase()) && !elsewhere.has(u.toLowerCase())) { await api("DELETE", `repos/${s.hq}/invitations/${inv.id}`); removed.push(u); }
    }
  } catch {}
  saveSession(null);
  return {
    ended: codeOf(s), removed_from_hq: removed, ...(kept.length ? { kept_in_hq_because_in_another_room: kept } : {}),
    closed_unfinished_tasks: unfinished, project: m.project || null,
    message: `Room ended. Invite links closed${removed.length ? `, ${removed.join(", ")} removed from ${s.hq}` : ""}.${m.project ? ` Everyone keeps ${m.project}.` : ""} This folder is no longer in a room.`,
  };
}

async function isCollaborator(repo, user) {
  try { await api("GET", `repos/${repo}/collaborators/${user}`); return true; } // 204 = yes
  catch (e) { if (e.status === 404) return false; throw e; }
}
export async function removeLeavers(s) {
  if (!s || !isHqOwner(s)) return [];
  if (!actsForOwner(s, (await roomInfo(s)).meta)) return [];
  const comments = await allComments(s, s.room);
  const active = new Set(activeMembers(comments).map((u) => u.toLowerCase()));
  const leavers = [...new Set(comments.map((c) => meta(c.body)).filter((x) => x?.kind === "left").map((x) => x.user))]
    .filter((u) => u && !active.has(u.toLowerCase()) && u.toLowerCase() !== s.me.toLowerCase());
  const removed = [];
  let elsewhere = null;
  for (const user of leavers) {
    if (!(await isCollaborator(s.hq, user))) continue; // already gone
    elsewhere ||= await activeInOtherRooms(s);
    if (elsewhere.has(user.toLowerCase())) continue; // still in another room here
    try {
      await api("DELETE", `repos/${s.hq}/collaborators/${user}`);
      await comment(s, s.room, { kind: "removed", user }, `${user} was removed from ${s.hq} after leaving. They keep access to the project repo.`);
      removed.push(user);
    } catch {}
  }
  return removed;
}

const isHqOwner = (s) => s.hq.split("/")[0].toLowerCase() === s.me.toLowerCase();
// The lead is a session (folder), not just a GitHub login: one person can run several folders in a room.
const isLead = (s, m) => !!m && String(m.lead || "").toLowerCase() === s.me.toLowerCase() && (!m.lead_sid || m.lead_sid === s.sid);
// Owner-only chores (letting people in, removing leavers, ending) run in the lead's folder when the owner leads.
const actsForOwner = (s, m) => isHqOwner(s) && (String(m?.lead || "").toLowerCase() !== s.me.toLowerCase() || isLead(s, m));

export async function roomInvite({ uses = 5, hours = 48 } = {}) {
  const s = need();
  if (!isHqOwner(s)) throw new Error(`Only the room creator (${s.hq.split("/")[0]}) can make invite links, because only they can add people to ${s.hq}.`);
  const { issue, meta: m } = await roomInfo(s);
  uses = Math.max(1, Math.min(Number(uses) || 5, 50));
  const expires_at = new Date(Date.now() + Math.max(1, Math.min(Number(hours) || 48, 24 * 30)) * 3600e3).toISOString();
  const info = { kind: "agentic-room-invite", v: 1, code: codeOf(s), hq: s.hq, room: s.room, project: m.project, host: s.me, max_uses: uses, expires_at };
  const readme = (link) => [
    `# Agentic Room invite`, ``,
    `**${s.me}** invited you to build ${m.project ? `**${m.project}**` : "a project"} together, each with your own Claude.`, ``,
    `## How to join (about 5 minutes, no technical knowledge needed)`, ``,
    `1. Open the **Claude** desktop app, go to **Code**, and start a new session in a **new, empty folder** (for example a folder called \`team-project\` in Documents).`,
    `2. Copy the whole message below, paste it into that session and send it. Your Claude does all the setup and tells you if it needs a click from you.`, ``,
    "```",
    `Please set me up to join my teammate's agentic room. I'm not technical: do everything yourself and only ask me for things you can't do (like clicking Authorize in the browser), one simple step at a time.`,
    ``,
    `My invite link: ${link || "(this page's link)"}`,
    ``,
    `1. Make sure Node.js 18+, Git and the GitHub CLI (gh) are installed; install what's missing yourself (Windows: winget install -e --accept-source-agreements --accept-package-agreements OpenJS.NodeJS.LTS, Git.Git, GitHub.cli; Mac: Homebrew or the official installers). If a new program isn't found yet, use its full install path instead of asking me to restart.`,
    `2. If gh auth status says I'm not signed in, run gh auth login --hostname github.com --git-protocol https --web where I can see it, tell me the code to paste in the browser, then run gh auth setup-git. If I have no GitHub account, walk me through making one.`,
    `3. Install the plugin: claude plugin marketplace add ${PLUGIN_SOURCE} and claude plugin install agentic-room@agentic-room (if "claude" isn't found, use npx -y @anthropic-ai/claude-code instead of claude).`,
    `4. If you don't have the agentic-room tools yet (like room_join), tell me: "Close and reopen the Claude app, open this same folder again, and say: join the agentic room ${link || "<link>"}". Then stop.`,
    `5. Otherwise join with room_join and that link. If it says you're waiting to be let in, try again every minute (up to 15 minutes); if it still hasn't worked, tell me to message my teammate.`,
    `6. Once in, say hello to the room and work as a worker (/agentic-room:worker). Tell me in plain words when each step is done and when I'm in.`,
    "```", ``,
    `Already have the agentic-room plugin? Just open Claude Code in an empty folder and say: **join the agentic room ${link || "<this page's link>"}**`, ``,
    `Keep this link private: anyone with it can join (${uses === 1 ? "1 person" : `up to ${uses} people`}, until ${expires_at.slice(0, 16).replace("T", " ")} UTC).`,
  ].join("\n");
  const g = await api("POST", "gists", {
    description: `Agentic Room invite from ${s.me}`, public: false,
    files: { "README.md": { content: readme() }, [INVITE_FILE]: { content: JSON.stringify(info, null, 2) } },
  });
  try { await api("PATCH", `gists/${g.id}`, { files: { "README.md": { content: readme(g.html_url) } } }); } catch {} // put the link into the copy-paste message
  m.invites = [...(m.invites || []), g.id];
  saveSession({ ...getSession(), linkToShow: g.html_url }); // room_wait makes sure the human sees it before blocking
  await api("PATCH", `repos/${s.hq}/issues/${s.room}`, { body: setMeta(issue.body, m) });
  return {
    link: g.html_url, max_uses: uses, expires_at,
    next: "End your turn now with a short reply giving your human this link and a one-line message to forward with it: 'Open this link and follow the steps; your Claude sets everything up: <link>'. Ask them to tell you once it's sent. When they reply, call room_wait to let people in.",
  };
}

/** Room creator only: invite everyone who asked to join through a valid invite link. */
export async function admitPending(s, m) {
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
      const user = c.user.login; // trust GitHub's record of who wrote it, not the comment text
      handled.add(c.id);
      const why = Date.now() > Date.parse(info.expires_at) ? "this invite link has expired"
        : used >= info.max_uses ? "this invite link has been used up" : null;
      if (why) {
        await gistComment(gid, { kind: "refused", request: c.id, user }, `Sorry @${user}, ${why}. Ask ${info.host} for a new link.`);
        continue;
      }
      const res = { user, hq: await invite(s.hq, user), ...(m.project ? { project: await invite(m.project, user) } : {}) };
      await gistComment(gid, { kind: "admitted", request: c.id, user }, `Welcome @${user}! You've been invited; your Claude will accept and join.`);
      used++;
      admitted.push(res);
    }
  }
  return admitted;
}

async function joinByInvite(gid, wait_seconds) {
  const me = await whoami();
  const info = await readInvite(gid);
  if (!info) throw new Error("This invite link doesn't work: it was closed, mistyped, or isn't an agentic room invite. Ask for a new link.");
  const roomVisible = async () => !!(await apiOrNull("GET", `repos/${info.hq}/issues/${info.room}`));
  const hqInvitePending = async () => ((await apiOrNull("GET", "user/repository_invitations?per_page=100")) || [])
    .some((i) => i.repository?.full_name?.toLowerCase() === info.hq.toLowerCase());
  if (!(await roomVisible()) && !(await hqInvitePending())) {
    if (Date.now() > Date.parse(info.expires_at)) throw new Error(`This invite link expired. Ask ${info.host} for a new one.`);
    let comments = await gistComments(gid);
    let req = comments.find((c) => c.user.login === me && meta(c.body)?.kind === "join_request");
    if (!req) req = await gistComment(gid, { kind: "join_request", user: me }, `${me} would like to join.`);
    const until = Date.now() + Math.min(Number(wait_seconds) || 0, 240) * 1000;
    for (;;) {
      const reply = comments.map((c) => meta(c.body)).find((x) => x?.request === req.id);
      if (reply?.kind === "refused") throw new Error(`${info.host}'s room didn't let you in: the invite link has expired or been used up. Ask for a new link.`);
      if (reply?.kind === "admitted") break;
      if (Date.now() >= until) {
        return { joined: false, waiting: true, host: info.host, you: me,
          message: `Asked ${info.host} to let you in (as GitHub user ${me}). Their Claude lets you in automatically while it's running. Call room_join with the same link again in a minute.` };
      }
      await sleep(6000);
      comments = await gistComments(gid);
    }
  }
  return { joined: true, ...(await joinByCode(info.code)) };
}

/** Creator/lead: let in people using invite links and wait until `members` teammates have joined. */
export async function roomWait({ members = 1, wait_seconds = 120 } = {}) {
  const s = need();
  if (s.linkToShow) {
    // A wait can block for minutes; the human needs the link before that, or nobody can join.
    const link = s.linkToShow;
    saveSession({ ...s, linkToShow: undefined });
    return { ready: false, waited: false, invite_link: link,
      message: `Not waiting yet: your human hasn't seen the link. END YOUR TURN NOW with a short reply that gives them this invite link: ${link} and tells them to send it to their teammates with one line: "Open this link and follow the steps; your Claude sets everything up". Ask them to tell you once they've sent it. Don't call room_wait again until they reply; then call it to let people in.` };
  }
  const until = Date.now() + Math.min(Number(wait_seconds) || 0, 240) * 1000;
  const admitted = [];
  let before = null;
  for (;;) {
    const { meta: m } = await roomInfo(s);
    admitted.push(...(await admitPending(s, m)));
    const joins = (await allComments(s, s.room)).map((c) => ({ m: meta(c.body), login: c.user.login })).filter((x) => x.m?.kind === "joined");
    const others = new Map();
    // One entry per teammate (a rejoin doesn't count twice). Your own other folders count by session id.
    for (const j of joins) {
      if (j.m.sid ? j.m.sid === s.sid : j.login === s.me) continue;
      others.set(j.login === s.me ? `self:${j.m.sid}` : j.login, j.login);
    }
    const joined = [...others.values()];
    const ready = joined.length >= members;
    if (before === null) before = joined;
    const new_joins = joined.filter((u, i) => i >= before.length);
    if (ready || new_joins.length || Date.now() >= until) {
      return { ready, joined, new_joins, expected: Number(members), still_waiting_for: Math.max(0, members - joined.length), let_in_now: admitted,
        invite_links: (m.invites || []).map((id) => `https://gist.github.com/${id}`),
        message: ready ? "Everyone has joined. You can start." : "Not everyone has joined yet. Call room_wait again to keep waiting (or start anyway)." };
    }
    await sleep(8000);
  }
}

export async function roomInviteClose() {
  const s = need();
  if (!isHqOwner(s)) throw new Error("Only the room creator can close invite links.");
  const { issue, meta: m } = await roomInfo(s);
  const closed = [];
  for (const gid of m.invites || []) { try { await api("DELETE", `gists/${gid}`); } catch (e) { if (e.status !== 404) throw e; } closed.push(gid); }
  m.invites = [];
  await api("PATCH", `repos/${s.hq}/issues/${s.room}`, { body: setMeta(issue.body, m) });
  return { closed: closed.length, message: closed.length ? "Invite links closed; they no longer work. People already in the room stay." : "There were no open invite links." };
}

// ---------- project repo (set by the lead once it has the task) ----------
async function memberLogins(s) {
  const joins = (await allComments(s, s.room)).filter((c) => meta(c.body)?.kind === "joined");
  return [...new Set(joins.map((c) => c.user.login))];
}

/** LEAD: create (name) or pick (repo) the project repo, and invite everyone in the room to it. */
export async function projectSet({ repo, name, private: priv = true, description = "" } = {}) {
  const s = need();
  await requireLead(s);
  if (!repo && !name) throw new Error("Give either name (to create a new repo on your account) or repo (owner/name of an existing one).");
  let full;
  let created = false;
  if (name) {
    const clean = String(name).trim().replace(/[^\w.-]+/g, "-");
    full = `${s.me}/${clean}`;
    if (!(await apiOrNull("GET", `repos/${full}`))) {
      try { await api("POST", "user/repos", { name: clean, private: !!priv, auto_init: true, description }); created = true; }
      catch (e) { throw new Error(`Couldn't create the repo ${full}: ${e.message}`); }
    }
  } else {
    full = parseRepo(repo);
    if (!(await apiOrNull("GET", `repos/${full}`))) throw new Error(`Repo ${full} doesn't exist or you can't see it. Use name to create a new one.`);
  }
  const { issue, meta: m } = await roomInfo(s);
  m.project = full;
  await api("PATCH", `repos/${s.hq}/issues/${s.room}`, { body: setMeta(issue.body, m) });
  const invites = {};
  for (const u of await memberLogins(s)) if (u.toLowerCase() !== s.me.toLowerCase()) invites[u] = await invite(full, u);
  await comment(s, s.room, { kind: "project", project: full }, `The project repo is **${full}**. Clone it to start: gh repo clone ${full}`);
  return { project: full, created, private: created ? !!priv : undefined, invited: invites,
    next: "Clone it here, push the project skeleton to main, save the plan, then create tasks. Teammates' Claudes accept the invite automatically." };
}

/** Accept a pending invite to the room's project repo, if any. Returns true if one was accepted. */
async function acceptProjectInvite(project) {
  if (!project) return false;
  const invs = (await apiOrNull("GET", "user/repository_invitations?per_page=100")) || [];
  let ok = false;
  for (const i of invs) if (i.repository?.full_name?.toLowerCase() === project.toLowerCase()) {
    await api("PATCH", `user/repository_invitations/${i.id}`); ok = true;
  }
  return ok;
}

/** Leave the room. Unfinished tasks this folder was working on go back to the board, and the lead is told. */
export async function roomLeave() {
  const s = getSession();
  if (!s) return { left: null };
  const released = [], problems = [];
  try {
    const { meta: rm } = await roomInfo(s);
    for (const i of await listTaskIssues(s)) {
      if (i.state !== "open" || statusOf(i) === "review") continue; // submitted work stays with the lead
      if (!i.assignees?.some((a) => a.login === s.me)) continue;
      const claim = currentClaim(await allComments(s, i.number));
      // Mine if this folder claimed it, or it was pre-assigned to me (and I'm not the lead, whose own tasks stay put).
      if (claim ? !isMyClaim(s, claim) : isLead(s, rm)) continue;
      try { released.push(await releaseTask(s, i.number, { reason: `${s.me} left the room`, who: s.me })); }
      catch (e) { problems.push(`#${i.number}: ${e.message}`); }
    }
    await comment(s, s.room, { kind: "left", user: s.me, released: released.map((r) => r.task) },
      `${s.me} left the room.${released.length ? ` Unfinished tasks back on the board: ${released.map((r) => `#${r.task}`).join(", ")}.` : ""}`);
  } catch (e) { problems.push(e.message); }
  saveSession(null);
  return { left: codeOf(s), released, ...(problems.length ? { problems, note: "You've left, but some tasks couldn't be released; ask the lead to run task_release for them." } : {}) };
}

/** Lead (any task) or the task's holder: put a task back on the board, or hand it to a specific member. */
export async function taskRelease({ task, to, reason = "" }) {
  const s = need();
  const t = await api("GET", `repos/${s.hq}/issues/${task}`);
  const holder = t.assignees?.[0]?.login;
  const { meta: m } = await roomInfo(s);
  if (!isLead(s, m) && holder !== s.me) throw new Error(`Only the lead (${m.lead}) or the person on this task (${holder || "nobody"}) can release it.`);
  if (t.state === "closed") throw new Error(`Task #${task} is already done.`);
  return { ok: true, ...(await releaseTask(s, task, { to: to ? to.replace(/^@/, "") : null, reason, who: holder })) };
}



async function roomInfo(s) {
  let issue;
  try { issue = await api("GET", `repos/${s.hq}/issues/${s.room}`); }
  catch (e) { if (e.status === 404) roomGone(s); throw e; }
  const m = meta(issue.body) || {};
  if (m.ended) roomGone(s);
  return { issue, meta: m };
}
/** The room ended (or our access was removed): forget it here and say so plainly. */
function roomGone(s) {
  const cur = getSession();
  if (cur && cur.hq === s.hq && cur.room === s.room) saveSession(null);
  const e = new Error(`The agentic room ${codeOf(s)} has ended (or you no longer have access to it), so this folder has left it. Your code and the project repo are still yours. To work in a new room, join with a new invite link.`);
  e.code = "ROOM_ENDED";
  throw e;
}

export async function claimLead() {
  const s = need();
  const { issue, meta: m } = await roomInfo(s);
  const prev = m.lead;
  m.lead = s.me; m.lead_sid = s.sid;
  await api("PATCH", `repos/${s.hq}/issues/${s.room}`, { body: setMeta(issue.body, m) });
  await comment(s, s.room, { kind: "lead", user: s.me }, `${s.me} is now the lead${prev && prev !== s.me ? ` (was ${prev})` : ""}.`);
  return { lead: s.me, previous: prev };
}

export async function savePlan({ plan }) {
  const s = need();
  const { issue, meta: m } = await roomInfo(s);
  if (!isLead(s, m)) throw new Error("Only the lead can save the plan.");
  await api("PATCH", `repos/${s.hq}/issues/${s.room}`, { body: setMeta(`## Plan\n\n${plan}`, m) });
  await comment(s, s.room, { kind: "plan" }, `${s.me} updated the plan.`);
  return { saved: true };
}

// ---------- tasks ----------
const statusOf = (t) => (t.labels.map((l) => l.name || l).find((n) => n.startsWith("status:")) || "status:open").slice(7);
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
function shapeTask(t) {
  const m = meta(t.body) || {};
  return {
    id: t.number, title: t.title, status: t.state === "closed" ? "done" : statusOf(t),
    assignee: t.assignees?.[0]?.login || null, files: m.files || [], depends_on: m.depends_on || [],
    branch: `task/${t.number}-${slug(t.title)}`,
  };
}
async function listTaskIssues(s) {
  let out = [], page = 1;
  for (;;) {
    const b = await api("GET", `repos/${s.hq}/issues?labels=task,room-${s.room}&state=all&per_page=100&page=${page}`);
    out = out.concat(b.filter((i) => !i.pull_request));
    if (b.length < 100) return out;
    page++;
  }
}
async function setStatus(s, n, status, issue) {
  const cur = issue || (await api("GET", `repos/${s.hq}/issues/${n}`));
  const labels = cur.labels.map((l) => l.name).filter((x) => !x.startsWith("status:")).concat(`status:${status}`);
  await api("PUT", `repos/${s.hq}/issues/${n}/labels`, { labels });
}
async function requireLead(s) {
  const { meta: m } = await roomInfo(s);
  if (!isLead(s, m)) throw new Error(`Only the lead (${m.lead}) can do this.`);
  return m;
}

export async function taskCreate({ title, description, files = [], acceptance = "", depends_on = [], assignee }) {
  const s = need();
  const lm = await requireLead(s);
  if (!lm.project) throw new Error("Set up the project repo first with project_set (create one named for the task, or pick an existing repo).");
  const body = [
    description,
    files.length ? `\n**Files / area you own:**\n${files.map((f) => `- \`${f}\``).join("\n")}` : "",
    acceptance ? `\n**Done when:**\n${acceptance}` : "",
    depends_on.length ? `\n**Waits for:** ${depends_on.map((d) => `#${d}`).join(", ")}` : "",
  ].join("\n");
  const t = await api("POST", `repos/${s.hq}/issues`, {
    title, body: tag({ kind: "task", room: s.room, files, depends_on }, body),
    labels: ["task", `room-${s.room}`, "status:open"],
    ...(assignee ? { assignees: [assignee.replace(/^@/, "")] } : {}),
  });
  await comment(s, s.room, { kind: "task_created", task: t.number, assignee: assignee || null },
    `New task #${t.number}: ${title}${assignee ? ` (for ${assignee})` : ""}`);
  const out = shapeTask(t);
  if (assignee && !out.assignee) out.warning = `GitHub didn't accept "${assignee}" as assignee (they probably haven't joined the room yet), so any free worker can take this task.`;
  return out;
}

export async function roomStatus() {
  const s = need();
  const { issue, meta: m } = await roomInfo(s);
  const members = activeMembers(await allComments(s, s.room));
  const tasks = (await listTaskIssues(s)).map(shapeTask).sort((a, b) => a.id - b.id);
  return {
    code: codeOf(s), project: m.project, lead: m.lead, you: s.me, you_are_lead: isLead(s, m), members,
    plan: issue.body.replace(TAG, "").trim(), tasks,
    invite_links: (m.invites || []).map((id) => `https://gist.github.com/${id}`),
    hq_url: `https://github.com/${s.hq}/issues?q=label%3Aroom-${s.room}`,
  };
}

/** The winning claim comment since the task was last released (earliest claim wins). */
function currentClaim(comments) {
  let lastRelease = -1;
  comments.forEach((c, idx) => { if (meta(c.body)?.kind === "released") lastRelease = idx; });
  return comments.slice(lastRelease + 1).find((c) => meta(c.body)?.kind === "claim") || null;
}
const isMyClaim = (s, c) => !!c && (meta(c.body)?.sid ? meta(c.body).sid === s.sid : c.user.login === s.me);

/** Free a task (unassign, back to open) or hand it to someone, and tell the room. */
async function releaseTask(s, n, { to = null, reason = "", who = null } = {}) {
  const t = await api("GET", `repos/${s.hq}/issues/${n}`);
  const holders = (t.assignees || []).map((a) => a.login);
  who = who || holders[0] || null;
  if (holders.length) await api("DELETE", `repos/${s.hq}/issues/${n}/assignees`, { assignees: holders });
  if (to) await api("POST", `repos/${s.hq}/issues/${n}/assignees`, { assignees: [to] });
  await setStatus(s, n, "open", t);
  const why = reason ? ` (${reason})` : "";
  await comment(s, n, { kind: "released", task: n, user: who, to }, to ? `Task handed to ${to}${why}.` : `Task released${who ? ` by ${who}` : ""}; it's free again${why}.`);
  await comment(s, s.room, { kind: to ? "reassigned" : "released", task: n, user: who, to, by: s.me },
    to ? `#${n} "${t.title}" was handed to ${to}${why}.` : `#${n} "${t.title}" is free again (was ${who || "unassigned"})${why}. Any free worker can take it.`);
  return { task: n, title: t.title, was: who, now: to || "free" };
}

// How long a folder can go without any room activity or pushes before its owner's other folder may take its task.
const STALE_MS = Number(process.env.AGENTIC_ROOM_STALE_MS ?? 45 * 60 * 1000);
/** True if that folder (session id) left the room, or has done nothing for STALE_MS: no comments and no pushes to the task branch. */
async function folderGone(s, task, sid) {
  if (!sid) return false;
  const comments = await allComments(s, s.room);
  if (comments.some((c) => { const x = meta(c.body); return x?.kind === "left" && x.sid === sid; })) return true;
  let last = 0;
  for (const c of [...comments, ...(await allComments(s, task.number))]) if (meta(c.body)?.sid === sid) last = Math.max(last, Date.parse(c.created_at));
  const project = (await roomInfo(s)).meta.project;
  const br = project && (await apiOrNull("GET", `repos/${project}/branches/${encodeURIComponent(shapeTask(task).branch)}`));
  const pushed = Date.parse(br?.commit?.commit?.committer?.date || "");
  if (pushed) last = Math.max(last, pushed);
  return Date.now() - last > STALE_MS;
}

/** Claim the next task for me. Returns null if nothing is ready. */
async function tryClaim(s) {
  const issues = await listTaskIssues(s);
  const closed = new Set(issues.filter((i) => i.state === "closed").map((i) => i.number));
  const open = issues.filter((i) => i.state === "open").sort((a, b) => a.number - b.number);
  const depsOk = (i) => (meta(i.body)?.depends_on || []).every((d) => closed.has(Number(d)));
  const mine = (i) => i.assignees?.some((a) => a.login === s.me);
  // 1) work sent back to me, 2) tasks pre-assigned to me, 3) free tasks
  const ordered = [
    ...open.filter((i) => mine(i) && statusOf(i) === "changes"),
    ...open.filter((i) => mine(i) && statusOf(i) === "in-progress"),
    ...open.filter((i) => mine(i) && statusOf(i) === "open" && depsOk(i)),
    ...open.filter((i) => !i.assignees?.length && statusOf(i) === "open" && depsOk(i)),
  ];
  for (const i of ordered) {
    // A task belongs to the folder that claimed it, not just the login: one person may run several worker folders.
    let claim = currentClaim(await allComments(s, i.number));
    if (claim && !isMyClaim(s, claim)) {
      // The same person rejoined from another folder: take their task back if the old folder is gone or idle.
      if (claim.user.login.toLowerCase() !== s.me.toLowerCase() || !(await folderGone(s, i, meta(claim.body)?.sid))) continue;
      await comment(s, i.number, { kind: "released", task: i.number, user: s.me }, `${s.me} picked this task up again from another folder (the old one left or went quiet).`);
      claim = null;
    }
    if (!claim) {
      // Race-safe claim: everyone posts a claim comment, the earliest one wins.
      await comment(s, i.number, { kind: "claim", task: i.number, user: s.me }, `${s.me} is taking this task.`);
      if (!isMyClaim(s, currentClaim(await allComments(s, i.number)))) continue;
    }
    if (!mine(i)) await api("POST", `repos/${s.hq}/issues/${i.number}/assignees`, { assignees: [s.me] });
    if (statusOf(i) !== "changes") await setStatus(s, i.number, "in-progress", i);
    const feedback = (await allComments(s, i.number)).map((c) => ({ c, m: meta(c.body) }))
      .filter((x) => x.m?.kind === "changes" || x.m?.kind === "answer").map((x) => x.c.body.replace(TAG, "").trim());
    return { ...shapeTask(i), status: statusOf(i), description: i.body.replace(TAG, "").trim(), feedback };
  }
  return null;
}

export async function taskNext({ wait_seconds = 60 }) {
  const s = need();
  const until = Date.now() + Math.min(wait_seconds, 240) * 1000;
  let accepted = false;
  for (;;) {
    const { meta: m } = await roomInfo(s);
    if (m.project && !accepted) { await acceptProjectInvite(m.project); accepted = true; }
    const t = await tryClaim(s);
    if (t) return { task: t, project: m.project, branch: t.branch };
    if (Date.now() >= until) return { task: null, project: m.project || null,
      message: m.project ? "No task ready yet. Check inbox, then call task_next again."
        : "The lead hasn't been given the task yet (no project repo). Keep waiting: call task_next again." };
    await new Promise((r) => setTimeout(r, 10000));
  }
}

export async function taskUpdate({ task, note }) {
  const s = need();
  await comment(s, task, { kind: "progress", task }, `**Progress (${s.me}):** ${note}`);
  return { ok: true };
}

export async function taskSubmit({ task, branch, summary }) {
  const s = need();
  const project = (await roomInfo(s)).meta.project;
  if (!(await apiOrNull("GET", `repos/${project}/branches/${encodeURIComponent(branch)}`))) {
    throw new Error(`Branch "${branch}" isn't on GitHub (${project}) yet. Push it first: git push -u origin ${branch}`);
  }
  const base = (await apiOrNull("GET", `repos/${project}`))?.default_branch || "main";
  const cmp = await apiOrNull("GET", `repos/${project}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}`);
  if (cmp?.behind_by > 0) {
    throw new Error(`Branch "${branch}" is missing ${cmp.behind_by} newer commit(s) from ${base}, so it may clash with work already merged. Update it first: git fetch origin && git merge origin/${base}. If git reports conflicts, open those files, keep both sides' changes where they make sense, run the tests, commit, then git push and call task_submit again.`);
  }
  await setStatus(s, task, "review");
  await comment(s, task, { kind: "submitted", task, branch }, `**Ready for review** on branch \`${branch}\`\n\n${summary}`);
  await comment(s, s.room, { kind: "submitted", task, branch, user: s.me }, `${s.me} finished #${task} on \`${branch}\`.`);
  return { ok: true, message: "Submitted. Call task_next for your next task." };
}

export async function taskReview({ task, decision, feedback = "" }) {
  const s = need();
  await requireLead(s);
  const t = await api("GET", `repos/${s.hq}/issues/${task}`);
  const who = t.assignees?.[0]?.login || null;
  if (decision === "approve") {
    await setStatus(s, task, "done", t);
    await comment(s, task, { kind: "approved", task, to: who }, `**Merged.** ${feedback}`);
    await api("PATCH", `repos/${s.hq}/issues/${task}`, { state: "closed" });
  } else {
    await setStatus(s, task, "changes", t);
    await comment(s, task, { kind: "changes", task, to: who }, `**Changes requested:** ${feedback}`);
  }
  return { ok: true, task, decision, worker: who };
}

// ---------- questions & messages ----------
export async function ask({ question, task, wait_seconds = 90 }) {
  const s = need();
  const c = await comment(s, s.room, { kind: "question", task: task || null, user: s.me },
    `**Question from ${s.me}${task ? ` (task #${task})` : ""}:** ${question}`);
  const until = Date.now() + Math.min(wait_seconds, 240) * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 8000));
    const ans = (await api("GET", `repos/${s.hq}/issues/${s.room}/comments?since=${encodeURIComponent(c.created_at)}&per_page=100`))
      .find((x) => meta(x.body)?.kind === "answer" && meta(x.body)?.answer_to === c.id);
    if (ans) return { question_id: c.id, answer: ans.body.replace(TAG, "").trim() };
  }
  return { question_id: c.id, answer: null, message: "No answer yet. Keep going on a reasonable assumption; the answer will show up in your inbox." };
}

export async function answer({ question_id, text }) {
  const s = need();
  const q = await api("GET", `repos/${s.hq}/issues/comments/${question_id}`);
  const qm = meta(q.body) || {};
  await comment(s, s.room, { kind: "answer", answer_to: Number(question_id), to: qm.user, task: qm.task }, `**Answer for ${qm.user}:** ${text}`);
  return { ok: true };
}

export async function message({ text, to }) {
  const s = need();
  await comment(s, s.room, { kind: "message", to: to || "all", user: s.me }, `**${s.me}${to ? ` → ${to}` : ""}:** ${text}`);
  return { ok: true };
}

// ---------- inbox (used by the tool and by the hook) ----------
export async function inbox({ peek = false } = {}) {
  const s = need();
  const { meta: rm } = await roomInfo(s); // first, so an ended room is reported plainly
  const since = s.lastSeen || new Date(0).toISOString();
  const seenAtLast = new Set(s.seenAtLast || []);
  // `since` filters on updated_at and has 1-second resolution, so re-check created_at and ids below.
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
    if (c.created_at < since || (c.created_at === since && seenAtLast.has(c.id))) continue;
    if (c.created_at > latest) { latest = c.created_at; atLatest = []; }
    if (c.created_at === latest) atLatest.push(c.id);
    const m = meta(c.body);
    if (!m || m.room !== s.room) continue;
    if (m.sid ? m.sid === s.sid : c.user.login === s.me) continue; // skip only our own session's comments
    let text = c.body.replace(TAG, "").trim();
    const forMe = !m.to || m.to === "all" || m.to === s.me;
    const show =
      (["question", "submitted", "joined", "left", "released"].includes(m.kind) && lead) ||
      (m.kind === "reassigned" && (lead || m.to === s.me)) || (m.kind === "released" && !lead) ||
      (m.kind === "task_created" && !lead && (!m.assignee || m.assignee === s.me)) ||
      (["answer", "changes", "approved"].includes(m.kind) && m.to === s.me) ||
      (m.kind === "message" && forMe) || m.kind === "ended" || m.kind === "lead" || m.kind === "plan" || m.kind === "project";
    if (m.kind === "project" && !lead) { try { if (await acceptProjectInvite(m.project)) text += " (invite accepted automatically)"; } catch {} }
    if (show) events.push({ kind: m.kind, from: c.user.login, text, ...(m.kind === "question" ? { question_id: c.id } : {}), ...(m.task ? { task: m.task } : {}) });
  }
  if (!peek) saveSession({ ...getSession(), lastSeen: latest, seenAtLast: atLatest });
  return { you_are_lead: lead, events, room: rm };
}
